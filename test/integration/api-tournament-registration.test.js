const test = require("node:test");
const assert = require("node:assert/strict");
const { TEST_DATABASE_URL } = require("../helpers/db");
process.env.DATABASE_URL = TEST_DATABASE_URL;
const { getPool, closePool, withClient, withTransaction } = require("../../src/db/pool");
const { migrate } = require("../../src/db/migrate");
const { createRouter } = require("../../src/http/router");
const { createRateLimiter } = require("../../src/http/rate-limit");
const { createAdmission } = require("../../src/resources/admission");
const { loadUserFromRequest } = require("../../src/api/auth");
const routes = require("../../src/api/routes");
const { startApiServer, createClient } = require("../helpers/client");
let server, admin;
const authLimiter = createRateLimiter({ max: 1000, windowMs: 60000 });

test.before(async () => {
  const url = new URL(TEST_DATABASE_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname.includes("test"));
  await migrate(getPool());
});
test.after(closePool);
test.afterEach(async () => { await server?.close(); });
test.beforeEach(async () => {
  await getPool().query("TRUNCATE games, tournaments, player_teams, users RESTART IDENTITY CASCADE");
  authLimiter.reset();
  // Each case reuses the same account IDs, so give it independent request budgets.
  server = await startApiServer(createRouter(routes, {
    withClient, withTransaction, loadUser: loadUserFromRequest, authLimiter, admission: createAdmission()
  }));
  admin = await register("Admin");
  await require("../helpers/access").grantOwner(getPool(), admin);
});
async function expect(request, status = 200) {
  const response = await request;
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
}
async function register(name) {
  const http = createClient(server.baseUrl);
  const { user } = await expect(http.post("/api/register", { name, password: "password123", confirmPassword: "password123", telegramContact: `@${name}` }), 201);
  return { ...user, http };
}
async function cup(overrides = {}, owner = admin) {
  const { tournament } = await expect(owner.http.post("/api/admin/tournaments", {
    name: "Registration Cup", format: "swiss", swissRoundCount: 3, startsAt: "2026-09-18T10:00:00Z", ...overrides
  }), 201);
  await expect(owner.http.post(`/api/admin/tournaments/${tournament.id}/publish`));
  return tournament;
}
const base = (tournament) => `/api/admin/tournaments/${tournament.id}`;
const join = (player, tournament) => player.http.post(`/api/tournaments/${tournament.id}/join`, { faction: "Kommandos" });

test("league deadline closes registration and locks a chosen faction before seeds are published", async () => {
  const a = await register("First"), b = await register("Late");
  const tournamentRules = "Регламент лиги. ".repeat(800).trim();
  const startsAt = new Date(Date.now() + 86400000).toISOString();
  const registrationDeadline = new Date(Date.now() + 3600000).toISOString();
  const options = { startsAt, registrationDeadline, lockFactions: true, fifthTurn: true,
    requireMatchTiebreakers: true, proxyMatch: true, factionRevealMode: "registration_closed" };
  const cup1 = await cup({ ...options, tournamentRules });
  const view = async () => expect(b.http.get(`/api/tournaments/${cup1.slug}`));
  const path = `/api/tournaments/${cup1.id}/my-registration`;
  const before = await view();
  for (const [key, value] of Object.entries(options)) assert.equal(before.tournament[key], value, key);
  assert.equal(before.tournament.description, tournamentRules);
  assert.equal(before.tournament.rulesSummary, tournamentRules);
  await expect(a.http.patch(base(cup1), { registrationDeadline: null }), 403);
  assert.equal((await expect(admin.http.patch(base(cup1), { registrationLimit: 129 }))).tournament.registrationLimit, 129);
  await expect(admin.http.patch(base(cup1), { registrationDeadline: new Date(Date.now() + 172800000).toISOString() }), 400);
  await expect(join(a, cup1));
  const form = await expect(a.http.get(path));
  const edit = { version: form.version, factions: ["Ratlings"], registrationAnswers: {} };
  await expect(a.http.patch(path, edit));
  const current = await expect(a.http.get(path));
  assert.deepEqual(current.factions, ["Ratlings"]);
  await getPool().query("UPDATE tournaments SET registration_deadline=now()-interval '1 second' WHERE id=$1", [cup1.id]);
  await expect(join(b, cup1), 409);
  await expect(a.http.patch(path, { ...edit, version: current.version, factions: ["Deathwatch"] }), 409);
  const { closeDueRegistration } = require("../../src/api/tournaments");
  assert.equal(await withTransaction(closeDueRegistration), true);
  assert.equal(await withTransaction(closeDueRegistration), false);
  const closed = await view();
  assert.equal(closed.tournament.status, "registration_closed");
  assert.equal(closed.participants[0].faction, "Ratlings");
  assert.equal((await expect(a.http.get(path))).factionsLocked, true);
  await expect(admin.http.post(base(cup1) + "/registration/reopen"), 409);
  await expect(admin.http.patch(base(cup1), { registrationDeadline: null }));
  await expect(admin.http.post(base(cup1) + "/registration/reopen"));
  await expect(join(b, cup1));
});

test("an individual contact belongs to one registration and is only returned to tournament managers", async () => {
  const player = await register("Guest"), spectator = await register("Spectator");
  const organizer = await register("Organizer");
  await expect(admin.http.patch(`/api/admin/users/${organizer.id}/permissions`, { canCreateTournaments: true }));
  const event = await cup({}, organizer);
  const enter = registrationContact => player.http.post(`/api/tournaments/${event.id}/join`, {
    faction: "Kommandos", registrationContact
  });
  for (const invalid of ["  ", "x".repeat(81), "bad\u0000text", null, {}]) await expect(enter(invalid), 400);
  const { participant } = await expect(enter("  private   contact  "));
  await expect(enter("other contact"), 409);
  assert.equal((await expect(player.http.get("/api/me"))).user.telegramContact, "@Guest");
  const read = () => expect(admin.http.get(base(event) + "?audit=1"));
  const data = await read();
  assert.equal(data.participants[0].registrationContact, "private contact");
  assert.equal((await expect(organizer.http.get(base(event)))).participants[0].registrationContact, "private contact");
  assert.equal(data.participants[0].user.telegramContact, "@Guest");
  assert.doesNotMatch(JSON.stringify(data.auditEvents), /private contact/);
  await expect(spectator.http.get(base(event)), 403);
  for (const http of [createClient(server.baseUrl), spectator.http, player.http, organizer.http, admin.http]) {
    const detail = await expect(http.get(`/api/tournaments/${event.slug}`));
    assert.doesNotMatch(JSON.stringify(detail), /registrationContact|private contact/);
  }
  const other = await cup();
  await expect(organizer.http.get(base(other)), 403);
  await expect(join(player, other));
  await expect(player.http.patch("/api/me", { telegramContact: "@Changed" }));
  const [legacy] = (await expect(admin.http.get(base(other)))).participants;
  assert.equal(legacy.registrationContact, undefined);
  assert.equal(legacy.user.telegramContact, "@Changed");
  const seat = `${base(event)}/participants/${participant.id}`;
  await expect(admin.http.patch(seat, { proxy: true }));
  const proxy = await read();
  assert.equal(proxy.participants[0].registrationContact, undefined);
  assert.equal(proxy.removedParticipants[0].registrationContact, "private contact");
  await expect(admin.http.patch(seat, { userId: player.id }));
  assert.equal((await read()).participants[0].registrationContact, "private contact");
  await expect(admin.http.patch(seat, { userId: spectator.id }));
  assert.equal((await read()).participants[0].registrationContact, undefined);
});

test("TBD follows the start until a custom deadline is set and works before a date is announced", async () => {
  const player = await register("Later");
  const event = await cup({ tbdAtStart: true, startsAt: null });
  const path = base(event);
  const edit = async patch => (await expect(admin.http.patch(path, patch))).tournament;
  assert.equal(event.tbdAtStart, true);
  assert.equal(event.factionDeadline, null);
  await expect(player.http.post(`/api/tournaments/${event.id}/join`, { factions: [] }));
  const registration = () => expect(player.http.get(`/api/tournaments/${event.id}/my-registration`));
  assert.equal((await registration()).factionsLocked, false);
  await expect(admin.http.patch(path, { tbdAtStart: false }), 409);
  const date = days => new Date(Date.now() + days * 86400000).toISOString();
  const start = date(2), later = date(3), custom = date(1);
  assert.equal((await edit({ startsAt: start })).factionDeadline, start);
  assert.equal((await registration()).factionDeadline, start);
  assert.equal((await edit({ startsAt: later })).factionDeadline, later);
  assert.equal((await edit({ factionDeadline: custom })).tbdAtStart, false);
  assert.equal((await edit({ startsAt: start })).factionDeadline, custom);
  assert.equal((await edit({ tbdAtStart: true })).factionDeadline, start);
  await edit({ startsAt: date(-1) });
  assert.equal((await registration()).factionsLocked, true);
  await expect(admin.http.post("/api/admin/tournaments", { participantMode: "team", format: "swiss",
    swissRoundCount: 3, tbdAtStart: true }), 400);
});

test("TBD reserves a seat until its owner supplies a faction, including after registration closes", async () => {
  const player = await register("Deferred");
  const guest = createClient(server.baseUrl);
  const tournament = await cup({ registrationLimit: 4 });
  const adminPath = base(tournament);
  const path = `/api/tournaments/${tournament.id}`;
  const view = () => expect(guest.get(`/api/tournaments/${tournament.slug}`));
  const defer = () => player.http.post(path + "/join", { factions: [] });
  assert.equal(tournament.factionDeadline, null);
  assert.equal(tournament.factionRevealMode, "first_round");
  assert.equal(tournament.requireMatchTiebreakers, false);
  await expect(defer(), 400);
  const factionDeadline = new Date(Date.now() + 86400000).toISOString();
  await expect(player.http.patch(adminPath, { factionDeadline }), 403);
  await expect(admin.http.patch(adminPath, { factionDeadline, requireMatchTiebreakers: true }));
  assert.equal((await view()).tournament.factionDeadline, factionDeadline);
  assert.equal((await view()).tournament.requireMatchTiebreakers, true);
  const { participant } = await expect(defer());
  assert.deepEqual(participant.factions, []);
  for (const name of ["Amber", "Azure", "Blue"]) await expect(join(await register(name), tournament));
  await expect(join(await register("Extra"), tournament), 409);
  await expect(admin.http.post(adminPath + "/registration/close"));
  const setup = await expect(admin.http.get(adminPath));
  assert.deepEqual(setup.firstRoundEntryIssue, { reason: "pendingFactions", count: 1 });
  assert.ok(setup.participants.find(p => p.id === participant.id).tbd);
  assert.ok((await view()).participants.every(p => p.factionHidden && !p.tbd && !p.factions.length));
  await expect(admin.http.patch(adminPath, { factionDeadline: null }), 409);
  await expect(admin.http.get(adminPath + "/rounds/next/preview"), 409);
  await expect(admin.http.post(adminPath + "/rounds/next"), 409);
  await expect(admin.http.post(adminPath + "/start"), 409);
  const form = await expect(player.http.get(path + "/my-registration"));
  assert.equal(form.factionsLocked, false);
  await expect(player.http.patch(path + "/my-registration", { version: form.version, factions: ["Kasrkin"], registrationAnswers: {} }));
  const prepared = await expect(admin.http.post(adminPath + "/rounds/next"));
  assert.equal(prepared.rounds.length, 1);
  assert.ok((await view()).rounds[0].matches.every(m => m.participantA.factionHidden && m.participantB.factionHidden));
  const started = await expect(admin.http.post(adminPath + "/start"));
  assert.deepEqual((await view()).participants.find(p => p.id === participant.id).factions, ["Kasrkin"]);
  const game = await expect(guest.get("/api/games/" + started.rounds[0].matches[0].gameId));
  assert.equal(game.game.tournament.requireMatchTiebreakers, true);
  await expect(admin.http.patch(adminPath, { factionRevealMode: "manual" }), 409);
});

test("expired TBD preserves the registration, requires a faction for new players and lets the organizer resolve it", async () => {
  const tournament = await cup({ factionDeadline: new Date(Date.now() + 86400000).toISOString(), factionRevealMode: "registration_closed" });
  const player = await register("Reserved");
  const path = `/api/tournaments/${tournament.id}`;
  const { participant } = await expect(player.http.post(path + "/join", { factions: [] }));
  await getPool().query("UPDATE tournaments SET faction_deadline=NOW() - interval '1 minute' WHERE id=$1", [tournament.id]);
  const newcomer = await register("Newcomer");
  await expect(newcomer.http.post(path + "/join", {}), 400);
  await expect(join(newcomer, tournament));
  for (const name of ["Third", "Fourth"]) await expect(join(await register(name), tournament));
  const form = await expect(player.http.get(path + "/my-registration"));
  assert.equal(form.factionsLocked, true);
  await expect(player.http.patch(path + "/my-registration", { version: form.version, factions: ["Kasrkin"], registrationAnswers: {} }), 409);
  await expect(admin.http.post(base(tournament) + "/registration/close"));
  await expect(admin.http.post(base(tournament) + "/rounds/next"), 409);
  await expect(admin.http.patch(base(tournament) + "/participants/" + participant.id, { factions: ["Deathwatch"] }));
  await expect(admin.http.post(base(tournament) + "/rounds/next"));
  const view = await expect(createClient(server.baseUrl).get(`/api/tournaments/${tournament.slug}`));
  assert.deepEqual(view.participants.find(p => p.id === participant.id).factions, ["Deathwatch"]);
  assert.ok(view.rounds[0].matches.every(m => m.participantA.faction && m.participantB.faction));
});

test("manual reveal and registration closure apply to team, roster and tournament views", async () => {
  const tournament = await cup({ participantMode: "team", factionRevealMode: "manual", requireMatchTiebreakers: true });
  const squad = await team("Cobalt");
  const captain = squad.people[0].http;
  const { roster } = await expect(captain.post(`/api/tournaments/${tournament.id}/rosters`, squad.body), 201);
  const guest = createClient(server.baseUrl);
  const check = async hidden => {
    const detail = await expect(guest.get(`/api/tournaments/${tournament.slug}`));
    assert.equal(detail.tournament.requireMatchTiebreakers, true);
    const profile = await expect(guest.get(`/api/teams/${squad.slug}`));
    const single = await expect(guest.get(`/api/rosters/${roster.id}`));
    for (const entry of [detail.rosters[0], profile.rosters[0], single.roster]) {
      assert.ok(entry.members.every(m => Boolean(m.factionHidden) === hidden && m.factionSnapshot === (hidden ? "" : "Kommandos")));
    }
  };
  await check(true);
  await expect(captain.patch(base(tournament), { factionsRevealed: true }), 403);
  await expect(admin.http.patch(base(tournament), { factionsRevealed: true }));
  await check(false);
  await expect(admin.http.patch(base(tournament), { factionRevealMode: "registration_closed" }));
  await check(true);
  await expect(admin.http.post(base(tournament) + "/registration/close"));
  await check(false);
  await expect(admin.http.post(base(tournament) + "/registration/reopen"));
  await check(true);
});

test("optional registration limits are validated, published and editable without changing other settings", async () => {
  for (const registrationLimit of [0, -1, 2.5, "12", true, 2147483648]) {
    await expect(admin.http.post("/api/admin/tournaments", { format: "swiss", swissRoundCount: 3, registrationLimit }), 400);
  }
  await expect(admin.http.post("/api/admin/tournaments", { format: "single_elimination", singleEliminationSize: 8, registrationLimit: 9 }), 400);
  const tournament = await cup({ registrationLimit: 12 });
  const guest = createClient(server.baseUrl);
  assert.equal((await expect(guest.get("/api/tournaments"))).tournaments[0].registrationLimit, 12);
  assert.equal((await expect(guest.get(`/api/tournaments/${tournament.slug}`))).tournament.registrationLimit, 12);
  await expect(admin.http.patch(base(tournament), { description: "Rules" }));
  assert.equal((await expect(admin.http.get(base(tournament)))).tournament.registrationLimit, 12);
  assert.equal((await expect(admin.http.patch(base(tournament), { registrationLimit: null }))).tournament.registrationLimit, null);
  const team = await cup({ participantMode: "team" });
  assert.equal(team.registrationLimit, null);
  assert.equal((await expect(admin.http.patch(base(team), { registrationLimit: 131 }))).tournament.registrationLimit, 131);
});

test("Swiss accepts a bulk list and a 257th registration, enforces only the chosen limit and draws all players", async () => {
  const tournament = await cup({ proxyMatch: true });
  const url = base(tournament);
  const names = Array.from({ length: 256 }, (_, i) => "Player " + (i + 1)).join("\n");
  const batch = await expect(admin.http.post(url + "/participants/bulk", { names }), 201);
  assert.equal(batch.participants.length, 256);
  await expect(join(await register("Last"), tournament));
  assert.equal((await expect(admin.http.patch(url, { registrationLimit: 257 }))).tournament.registrationLimit, 257);
  await expect(admin.http.post(url + "/participants", { displayName: "Extra" }), 409);
  await expect(admin.http.post(url + "/registration/close"));
  const preview = await expect(admin.http.get(url + "/rounds/next/preview"));
  assert.equal(preview.round.matches.length, 129);
  assert.equal(preview.round.matches.filter(m => m.isProxyMatch).length, 1);
  await expect(admin.http.post(url + "/rounds/next"));
  const started = await expect(admin.http.post(url + "/start"));
  assert.equal(started.standings.length, 257);
});

test("the last individual place cannot be claimed twice; withdrawal frees it; admin and bulk additions respect the limit", async () => {
  const tournament = await cup({ registrationLimit: 2 });
  const players = await Promise.all(["Alpha", "Beta", "Gamma"].map(register));
  const responses = await Promise.all(players.map((player) => join(player, tournament)));
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 200, 409]);
  await expect(admin.http.post(`${base(tournament)}/participants`, { displayName: "Extra" }), 409);
  await expect(admin.http.patch(base(tournament), { registrationLimit: 1 }), 409);
  const winner = players[responses.findIndex((response) => response.status === 200)];
  const waiting = players[responses.findIndex((response) => response.status === 409)];
  await expect(winner.http.post(`/api/tournaments/${tournament.id}/withdraw`));
  await expect(join(waiting, tournament));
  await expect(admin.http.patch(base(tournament), { registrationLimit: 3 }));
  await expect(admin.http.post(`${base(tournament)}/participants/bulk`, { names: "Guest A\nGuest B" }), 409);
  const data = await expect(admin.http.get(base(tournament)));
  assert.equal(data.participants.filter((entry) => !["withdrawn", "removed"].includes(entry.status)).length, 2);
});

test("waitlist requires an explicit limit and admits only by organizer or admin confirmation", async () => {
  const organizer = await register("Organizer"), judge = await register("Judge");
  await expect(admin.http.patch(`/api/admin/users/${organizer.id}/permissions`, { canCreateTournaments: true }));
  const event = await cup({ registrationFields: [{ id: "city", type: "text", title: "City", required: true }] }, organizer);
  const url = base(event), path = "/api/tournaments/" + event.id;
  assert.equal(event.waitlistEnabled, false);
  await expect(organizer.http.patch(url, { waitlistEnabled: true }), 400);
  await expect(organizer.http.patch(url, { registrationLimit: 1, waitlistEnabled: true }));
  await expect(organizer.http.post(url + "/judges", { userId: judge.id }));
  await expect(judge.http.patch(url, { waitlistEnabled: false }), 403);
  const a = await register("First"), b = await register("Waiting");
  const enter = p => p.http.post(path + "/join", { faction: "Kommandos", registrationContact: "private contact",
    registrationAnswers: { city: "private city" } });
  await expect(enter(a));
  await expect(join(b, event), 400);
  const { waitlistEntry } = await expect(enter(b));
  await expect(enter(b), 409);
  await expect(enter(a), 409);
  const publicData = await expect(b.http.get("/api/tournaments/" + event.slug));
  const mine = await expect(b.http.get("/api/tournaments?scope=mine"));
  assert.equal(mine.tournaments[0].viewer.waitlistId, waitlistEntry.id);
  assert.equal(mine.tournaments[0].participantCount, 1);
  assert.equal(publicData.tournament.viewer.waitlistPosition, 1);
  assert.equal(publicData.tournament.viewer.participantId, null);
  assert.equal(publicData.participants.length, 1);
  assert.equal(publicData.waitlist[0].userId, b.id);
  assert.doesNotMatch(JSON.stringify(publicData.waitlist), /private|Kommandos/);
  const id = waitlistEntry.id;
  const promote = url + "/waitlist/" + id + "/promote";
  const answers = url + "/registration-answers/waitlist/" + id;
  await expect(a.http.del(path + "/waitlist/" + id), 403);
  await expect(judge.http.get(answers), 403);
  await expect(judge.http.post(promote, { confirmOverLimit: true }), 403);
  await expect(b.http.post(promote, { confirmOverLimit: true }), 403);
  await expect(organizer.http.post(promote), 409);
  await expect(admin.http.post(promote, { confirmOverLimit: "true" }), 409);
  const form = await expect(b.http.get(path + "/my-registration"));
  await expect(b.http.patch(path + "/my-registration", { version: form.version,
    factions: ["Pathfinders"], registrationAnswers: { city: "Edited" } }));
  assert.equal((await expect(organizer.http.get(answers))).answers[0].value, "Edited");
  await expect(organizer.http.post(url + "/registration/close"));
  await expect(organizer.http.post(promote, { confirmOverLimit: true }));
  await expect(admin.http.post(promote, { confirmOverLimit: true }), 404);
  const detail = await expect(admin.http.get(url));
  assert.equal(detail.tournament.registrationLimit, 1);
  assert.equal(detail.participants.length, 2);
  assert.equal(detail.waitlist.length, 0);
  const active = detail.participants.find(p => p.userId === b.id);
  assert.deepEqual(active.factions, ["Pathfinders"]);
  assert.equal(active.registrationContact, "private contact");
  assert.equal((await expect(b.http.get(path + "/my-registration"))).answers.city, "Edited");
  await expect(admin.http.patch(url, { registrationLimit: 1, waitlistEnabled: true }));
});

test("waitlist respects Classified changes, faction locks and ordering across My tournaments pages", async () => {
  const first = await register("Seated"), waiting = await register("Waiting");
  const event = await cup({ registrationLimit: 1, waitlistEnabled: true, lockFactions: true });
  const url = base(event), path = "/api/tournaments/" + event.id;
  await expect(first.http.post(path + "/join", { faction: "Nemesis Claw" }));
  const { waitlistEntry } = await expect(waiting.http.post(path + "/join", { faction: "Kasrkin" }));
  await expect(admin.http.patch(url, { classifiedOnly: true }), 400);
  const form = await expect(waiting.http.get(path + "/my-registration"));
  await expect(waiting.http.patch(path + "/my-registration", {
    version: form.version, factions: ["Nemesis Claw"], registrationAnswers: {}
  }));
  await expect(admin.http.patch(url, { classifiedOnly: true }));
  await expect(admin.http.post(url + "/registration/close"));
  const updated = await expect(waiting.http.get(path + "/my-registration"));
  assert.equal(updated.factionsLocked, true);
  await expect(waiting.http.patch(path + "/my-registration", {
    version: updated.version, factions: ["Ratlings"], registrationAnswers: {}
  }), 409);
  const later = await cup({ name: "Later Cup" });
  await expect(join(waiting, later));
  for (const [page, id] of [[1, later.id], [2, event.id]]) {
    const result = await expect(waiting.http.get("/api/tournaments?scope=mine&limit=1&page=" + page));
    assert.equal(result.pagination.total, 2);
    assert.equal(result.tournaments[0].id, id);
  }
  await expect(admin.http.post(url + "/waitlist/" + waitlistEntry.id + "/promote", { confirmOverLimit: true }));
  const detail = await expect(admin.http.get(url));
  assert.deepEqual(detail.participants.find(p => p.userId === waiting.id).factions, ["Nemesis Claw"]);
});

test("waitlist serializes competing claims, survives vacancies and disabling, and permits withdrawal", async () => {
  const event = await cup({ registrationLimit: 1, waitlistEnabled: true });
  const players = await Promise.all(["Alpha", "Beta", "Gamma"].map(register));
  const entries = await Promise.all(players.map(player => expect(join(player, event))));
  const path = "/api/tournaments/" + event.id;
  const url = base(event);
  const first = players[entries.findIndex(result => result.participant)];
  const queue = entries.flatMap((result, i) => result.waitlistEntry ? [{ id: result.waitlistEntry.id, player: players[i] }] : []);
  assert.equal(queue.length, 2);
  await expect(first.http.post(path + "/withdraw"));
  const fresh = await expect(admin.http.get(url));
  assert.equal(fresh.waitlist.length, 2);
  assert.equal(fresh.participants.filter(p => p.status === "joined").length, 0);
  const late = await register("Late");
  const { waitlistEntry } = await expect(join(late, event));
  await expect(late.http.del(path + "/waitlist/" + waitlistEntry.id));
  await expect(admin.http.post(url + "/waitlist/" + queue[1].id + "/promote"));
  await expect(admin.http.patch(url, { registrationLimit: null }));
  const view = await expect(admin.http.get(url));
  assert.equal(view.tournament.waitlistEnabled, false);
  assert.deepEqual(view.waitlist.map(row => row.id), [queue[0].id]);
  await expect(queue[0].player.http.del(path + "/waitlist/" + queue[0].id));
  assert.equal((await expect(admin.http.get(url))).waitlist.length, 0);
});

test("waitlist does not participate in seeding or check-in and promotion resets prepared pairs", async () => {
  const event = await cup({ registrationLimit: 4, waitlistEnabled: true, checkInEnabled: true });
  const url = base(event);
  for (const name of ["One", "Two", "Three", "Four"]) await expect(join(await register(name), event));
  const spare = await register("Spare");
  const { waitlistEntry } = await expect(join(spare, event));
  const late = await register("AfterStart");
  const queued = await expect(join(late, event));
  await expect(admin.http.post(url + "/registration/close"));
  await expect(spare.http.patch("/api/tournaments/" + event.id + "/check-in", { checkedIn: true }), 403);
  const prepared = await expect(admin.http.post(url + "/rounds/next"));
  assert.equal(prepared.rounds[0].matches.length, 2);
  assert.equal(prepared.participants.length, 4);
  assert.ok(prepared.participants.every(p => p.userId !== spare.id));
  const promote = url + "/waitlist/" + waitlistEntry.id + "/promote";
  await expect(admin.http.post(promote), 409);
  assert.equal((await expect(admin.http.get(url))).rounds.length, 1);
  await expect(admin.http.post(promote, { confirmOverLimit: true }));
  const updated = await expect(admin.http.get(url));
  assert.equal(updated.rounds.length, 0);
  const added = updated.participants.find(p => p.userId === spare.id);
  assert.equal(added.seed, 5);
  assert.equal(added.checkedIn, false);
  await expect(admin.http.post(url + "/rounds/next"));
  const started = await expect(admin.http.post(url + "/start"));
  assert.equal(started.participants.length, 5);
  const admit = url + "/waitlist/" + queued.waitlistEntry.id + "/promote";
  await expect(admin.http.post(admit), 409);
  const { participant } = await expect(admin.http.post(admit, { confirmOverLimit: true }));
  assert.equal(participant.status, "pending_placement");
  assert.equal(participant.userId, late.id);
});

test("team waitlist keeps a complete roster off the draw until manually admitted", async () => {
  const event = await cup({ participantMode: "team", registrationLimit: 1, waitlistEnabled: true });
  const a = await team("Amber"), b = await team("Blue");
  const path = "/api/tournaments/" + event.id;
  const apply = squad => squad.people[0].http.post(path + "/rosters", squad.body);
  await expect(apply(a), 201);
  const { waitlistEntry } = await expect(apply(b), 201);
  await expect(apply(b), 409);
  assert.equal(waitlistEntry.members.length, 3);
  assert.equal((await expect(admin.http.get(base(event)))).rosters.length, 1);
  const player = b.people[1];
  await expect(player.http.del(path + "/waitlist/" + waitlistEntry.id), 403);
  const form = await expect(player.http.get(path + "/my-registration"));
  await expect(player.http.patch(path + "/my-registration", { version: form.version, factions: ["Pathfinders"] }));
  const promote = base(event) + "/waitlist/" + waitlistEntry.id + "/promote";
  await expect(admin.http.post(promote), 409);
  const { roster } = await expect(admin.http.post(promote, { confirmOverLimit: true }), 201);
  assert.equal(roster.captainUserId, b.people[0].id);
  assert.deepEqual(roster.members.find(m => m.userId === player.id).factions, ["Pathfinders"]);
  const detail = await expect(admin.http.get(base(event)));
  assert.equal(detail.rosters.length, 2);
  assert.equal(detail.waitlist.length, 0);
});

test("check-in defaults to IRL and preserves an explicit opt-out", async () => {
  const tts = await cup();
  assert.equal(tts.checkInEnabled, false);
  assert.equal((await expect(admin.http.patch(base(tts), { venueMode: "irl" }))).tournament.checkInEnabled, true);
  const manual = await cup({ venueMode: "irl", checkInEnabled: false });
  assert.equal(manual.checkInEnabled, false);
  assert.equal((await expect(admin.http.patch(base(manual), { description: "Open doors" }))).tournament.checkInEnabled, false);
  const cards = (await expect(admin.http.get("/api/tournaments"))).tournaments;
  assert.equal(cards.find(t => t.id === manual.id).checkInEnabled, false);
  assert.equal(cards.find(t => t.id === tts.id).checkInEnabled, true);
});

test("check-in lets only the entrant and organizers mark attendance without changing pairings", async () => {
  const event = await cup({ venueMode: "irl" });
  assert.equal(event.checkInEnabled, true);
  const player = await register("Onsite"), spectator = await register("Outside");
  const guest = createClient(server.baseUrl);
  const { participant } = await expect(join(player, event));
  const read = () => expect(admin.http.get(base(event)));
  const self = `/api/tournaments/${event.id}/check-in`;
  const path = `${base(event)}/participants/${participant.id}/check-in`;
  const mark = { checkedIn: true };
  const publicPath = `/api/tournaments/${event.slug}`;
  const assertUnavailable = async () => {
    assert.equal((await read()).participants[0].checkedIn, undefined);
    assert.equal((await expect(player.http.get(publicPath))).tournament.myCheckIn, undefined);
    const cards = await expect(player.http.get("/api/tournaments?scope=mine"));
    assert.equal(cards.tournaments.find(t => t.id === event.id).myCheckIn, undefined);
    await expect(player.http.patch(self, mark), 409);
    await expect(admin.http.patch(path, { checkedIn: false }), 409);
  };
  await assertUnavailable();
  await expect(admin.http.post(base(event) + "/registration/close"));
  assert.equal((await read()).participants[0].checkedIn, false);
  await expect(guest.patch(self, mark), 401);
  await expect(spectator.http.patch(self, mark), 403);
  await expect(player.http.patch(path, mark), 403);
  await expect(player.http.patch(self, { ...mark, userId: spectator.id }), 400);
  await expect(player.http.patch(self, { checkedIn: "false" }), 400);
  await expect(admin.http.patch(base(event), { checkInEnabled: 1 }), 400);
  await expect(admin.http.patch(path, { ...mark, expectedUserId: spectator.id }), 409);
  await expect(player.http.patch(self, mark));
  await expect(player.http.patch(self, mark));
  await expect(admin.http.post(base(event) + "/registration/reopen"));
  await assertUnavailable();
  await expect(admin.http.post(base(event) + "/registration/close"));
  for (const url of ["/api/tournaments", "/api/tournaments?scope=mine"]) {
    const { tournaments } = await expect(player.http.get(url));
    assert.equal(tournaments.find(t => t.id === event.id).myCheckIn, true);
  }
  assert.equal((await expect(player.http.get(publicPath))).tournament.myCheckIn, true);
  assert.doesNotMatch(JSON.stringify(await expect(spectator.http.get(publicPath))), /"checkedIn"|"myCheckIn"/);
  assert.equal((await read()).participants[0].checkedIn, true);
  const events = await getPool().query("SELECT actor_user_id FROM tournament_audit_events WHERE event_type='participant_check_in'");
  assert.deepEqual(events.rows, [{ actor_user_id: player.id }]);
  await expect(admin.http.patch(base(event), { checkInEnabled: false }));
  assert.equal((await expect(player.http.get(publicPath))).tournament.myCheckIn, undefined);
  await expect(player.http.patch(self, mark), 409);
  await expect(admin.http.patch(path, mark), 409);
  assert.equal((await read()).participants[0].checkedIn, undefined);
  await expect(admin.http.patch(base(event), { checkInEnabled: true }));
  assert.equal((await read()).participants[0].checkedIn, true);
  await expect(admin.http.patch(path, { checkedIn: false }));
  assert.equal((await expect(player.http.get(publicPath))).tournament.myCheckIn, false);
  await expect(admin.http.post(`${base(event)}/participants/bulk`, { names: "First\nSecond\nThird" }), 201);
  const guestEntry = (await read()).participants.find(p => p.displayName === "First");
  await expect(admin.http.patch(`${base(event)}/participants/${guestEntry.id}/check-in`, { ...mark, expectedUserId: null }));
  assert.equal((await read()).participants.find(p => p.id === guestEntry.id).checkedIn, true);
  const prepared = await expect(admin.http.post(`${base(event)}/rounds/next`));
  await expect(player.http.patch(self, mark));
  const updated = await read();
  assert.deepEqual(updated.rounds, prepared.rounds);
  assert.equal(updated.participants.filter(p => p.checkedIn).length, 2);
  await expect(admin.http.post(`${base(event)}/start`));
  await expect(admin.http.patch(base(event), { checkInEnabled: false }));
  await expect(admin.http.patch(base(event), { checkInEnabled: true }));
  await expect(admin.http.patch(`${base(event)}/participants/${participant.id}`, { proxy: true }));
  assert.equal((await read()).participants.find(p => p.isProxy).checkedIn, undefined);
  await expect(player.http.patch(self, mark), 403);
  await expect(admin.http.patch(path, mark), 409);
  await expect(admin.http.patch(`${base(event)}/participants/${participant.id}`, { userId: player.id }));
  assert.equal((await read()).participants.find(p => p.userId === player.id).checkedIn, true);
  await expect(admin.http.patch(`${base(event)}/participants/${participant.id}`, { userId: spectator.id }));
  assert.equal((await read()).participants.find(p => p.userId === spectator.id).checkedIn, false);
  await expect(admin.http.patch(path, { ...mark, expectedUserId: player.id }), 409);
  await getPool().query("UPDATE tournaments SET status='completed' WHERE id=$1", [event.id]);
  assert.equal((await read()).participants.find(p => p.id === guestEntry.id).checkedIn, true);
  assert.equal((await expect(spectator.http.get(publicPath))).tournament.myCheckIn, undefined);
  await expect(spectator.http.patch(self, mark), 409);
  await expect(admin.http.patch(path, mark), 409);
});

test("organizers and site admins manage payments and see their history, judges only manage attendance", async () => {
  const organizer = await register("Organizer"), judge = await register("Judge"), cashier = await register("SiteAdmin");
  await expect(admin.http.patch(`/api/admin/users/${organizer.id}/permissions`, { canCreateTournaments: true }));
  await expect(admin.http.patch(`/api/admin/users/${cashier.id}/permissions`, { isAdmin: true }));
  const privatePayment = data => assert.doesNotMatch(JSON.stringify(data), /"paid"|registration_payment_update/);
  for (const teamMode of [false, true]) {
    const tournament = await cup({ participantMode: teamMode ? "team" : "individual", checkInEnabled: true }, organizer);
    const url = base(tournament);
    await expect(organizer.http.post(`${url}/judges`, { userId: judge.id }));
    const squad = teamMode ? await team("Arrivals") : null;
    const player = teamMode ? squad.people[0] : await register("Solo");
    const registration = teamMode
      ? await expect(player.http.post(`/api/tournaments/${tournament.id}/rosters`, squad.body), 201)
      : await expect(join(player, tournament));
    privatePayment(registration);
    const entry = registration.roster || registration.participant;
    const kind = teamMode ? "rosters" : "participants";
    const payment = `${url}/${kind}/${entry.id}/payment`;
    const attendance = teamMode ? `${url}/roster-members/${entry.members[0].id}/check-in` : `${url}/participants/${entry.id}/check-in`;
    await expect(organizer.http.patch(payment, { paid: true }));
    await expect(judge.http.patch(payment, { paid: false }), 403);
    await expect(judge.http.patch(attendance, { checkedIn: true }), 409);
    await expect(organizer.http.post(url + "/registration/close"));
    for (const actor of [organizer, judge]) {
      await expect(actor.http.patch(attendance, { checkedIn: actor === organizer }));
      const detail = await expect(actor.http.get(url + "?audit=1"));
      assert.equal(detail.tournament.viewer.canAdmin, true);
      assert.equal(detail.tournament.viewer.canViewPayments, actor === organizer);
      assert.equal(detail.tournament.viewer.canManagePayments, actor === organizer);
      assert.equal((teamMode ? detail.rosters[0].members[0] : detail.participants[0]).checkedIn, actor === organizer);
      if (actor === organizer) {
        assert.equal(detail[kind][0].paid, true);
        assert.match(JSON.stringify(detail.auditEvents), /registration_payment_update/);
      } else privatePayment(detail);
      privatePayment(await expect(actor.http.get(`/api/tournaments/${tournament.slug}`)));
      if (teamMode) {
        privatePayment(await expect(actor.http.get(`/api/rosters/${entry.id}`)));
        privatePayment(await expect(actor.http.get(`/api/teams/${squad.slug}`)));
      } else {
        privatePayment(await expect(actor.http.post(url + "/seeds", { participantIds: [entry.id] })));
        const audit = await expect(actor.http.get(url + "/audit"));
        if (actor === organizer) assert.match(JSON.stringify(audit.events), /registration_payment_update/);
        else privatePayment(audit);
      }
    }
    const detail = await expect(cashier.http.get(url + "?audit=1"));
    assert.equal(detail.tournament.viewer.canViewPayments, true);
    assert.equal(detail.tournament.viewer.canManagePayments, true);
    assert.equal(detail[kind][0].paid, true);
    assert.match(JSON.stringify(detail.auditEvents), /registration_payment_update/);
    await expect(cashier.http.patch(payment, { paid: false }));
    assert.equal((await expect(organizer.http.get(url)))[kind][0].paid, false);
    await expect(cashier.http.patch(payment, { paid: true }));
    await expect(organizer.http.patch(payment, { paid: false }));
    assert.equal((await expect(cashier.http.get(url)))[kind][0].paid, false);
  }
});

test("participant payments persist after completion and leave prepared rounds intact", async () => {
  const tournament = await cup({ registrationLimit: 4 });
  await expect(admin.http.post(`${base(tournament)}/participants/bulk`, { names: "One\nTwo\nThree\nFour" }), 201);
  await expect(admin.http.post(`${base(tournament)}/registration/close`));
  const prepared = await expect(admin.http.post(`${base(tournament)}/rounds/next`));
  const entry = prepared.participants[0];
  assert.equal(entry.paid, false);
  const path = `${base(tournament)}/participants/${entry.id}/payment`;
  const player = await register("Spectator");
  const guest = createClient(server.baseUrl);
  await expect(guest.patch(path, { paid: true }), 401);
  await expect(player.http.patch(path, { paid: true }), 403);
  await expect(admin.http.patch(path, { paid: "true" }), 400);
  await expect(admin.http.patch(path, { paid: true }));
  const data = await expect(admin.http.get(base(tournament)));
  assert.equal(data.participants[0].paid, true);
  assert.deepEqual(data.rounds, prepared.rounds.map((round) => ({ ...round, matches: round.matches.map((match) => ({
    ...match,
    participantA: match.participantA?.id === entry.id ? { ...match.participantA, paid: true } : match.participantA,
    participantB: match.participantB?.id === entry.id ? { ...match.participantB, paid: true } : match.participantB
  })) })));
  assert.doesNotMatch(JSON.stringify(await expect(guest.get(`/api/tournaments/${tournament.slug}`))), /"paid"/);
  const other = await cup();
  await expect(admin.http.patch(`${base(other)}/participants/${entry.id}/payment`, { paid: false }), 404);
  await getPool().query("UPDATE tournaments SET status='completed' WHERE id=$1", [tournament.id]);
  await expect(admin.http.patch(path, { paid: false }));
  assert.equal((await expect(admin.http.get(base(tournament)))).participants[0].paid, false);
  assert.equal((await getPool().query("SELECT COUNT(*)::int AS n FROM tournament_audit_events WHERE event_type='registration_payment_update'")).rows[0].n, 2);
});

async function team(name) {
  const people = [];
  for (let index = 0; index < 3; index++) people.push(await register(`${name}${index}`));
  const { team } = await expect(people[0].http.post("/api/teams", { name }), 201);
  for (const person of people.slice(1)) {
    const { invitation } = await expect(people[0].http.post(`/api/teams/${team.id}/invitations`, { userId: person.id }), 201);
    await expect(person.http.post(`/api/team-invitations/${invitation.id}/accept`));
  }
  return { ...team, people, body: { teamId: team.id, captainUserId: people[0].id, members: people.map((person) => ({ userId: person.id, faction: "Kommandos" })) } };
}

test("team check-in is per person, never for an entire roster or a withdrawn team", async () => {
  const tournament = await cup({ participantMode: "team", checkInEnabled: true });
  const squad = await team("Arrivals");
  const path = `/api/tournaments/${tournament.id}`;
  const { roster } = await expect(squad.people[0].http.post(`${path}/rosters`, squad.body), 201);
  const self = `${path}/check-in`, mark = { checkedIn: true };
  const get = async () => (await expect(admin.http.get(base(tournament)))).rosters[0].members;
  assert.ok((await get()).every(m => m.checkedIn === undefined));
  await expect(squad.people[1].http.patch(self, mark), 409);
  await expect(admin.http.post(base(tournament) + "/registration/close"));
  await expect(squad.people[1].http.patch(self, mark));
  const member = (await get()).find(m => m.userId === squad.people[2].id);
  const button = `${base(tournament)}/roster-members/${member.id}/check-in`;
  await expect(squad.people[0].http.patch(button, mark), 403);
  await expect(admin.http.patch(button, mark));
  assert.deepEqual((await get()).map(m => m.checkedIn), [false, true, true]);
  const publicView = await expect(squad.people[1].http.get(`/api/tournaments/${tournament.slug}`));
  assert.equal(publicView.tournament.myCheckIn, true);
  assert.doesNotMatch(JSON.stringify(publicView.rosters), /"checkedIn"/);
  await expect(squad.people[1].http.patch(self, { checkedIn: false }));
  assert.deepEqual((await get()).map(m => m.checkedIn), [false, false, true]);
  await expect(squad.people[0].http.post(`${path}/rosters/${roster.id}/withdraw`));
  await expect(squad.people[1].http.patch(self, mark), 403);
  await expect(admin.http.patch(button, mark), 409);
});

test("team limits count rosters, serialize competing registrations and allow freed places to be used", async () => {
  const tournament = await cup({ participantMode: "team", registrationLimit: 1 });
  const teams = [await team("Amber"), await team("Blue")];
  const path = `/api/tournaments/${tournament.id}/rosters`;
  const responses = await Promise.all(teams.map((team) => team.people[0].http.post(path, team.body)));
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
  const index = responses.findIndex((response) => response.status === 201);
  const roster = responses[index].body.roster;
  const other = teams[1 - index];
  await expect(admin.http.post(path, other.body), 409);
  await expect(teams[index].people[0].http.post(`${path}/${roster.id}/withdraw`));
  await expect(other.people[0].http.post(path, other.body), 201);
  assert.equal((await expect(admin.http.get(base(tournament)))).rosters.filter((roster) => roster.status !== "withdrawn").length, 1);
});

test("roster payment persists and is private on tournament, roster and team pages", async () => {
  const tournament = await cup({ participantMode: "team", registrationLimit: 4 });
  const squad = await team("Silver");
  const { roster } = await expect(squad.people[0].http.post(`/api/tournaments/${tournament.id}/rosters`, squad.body), 201);
  const path = `${base(tournament)}/rosters/${roster.id}/payment`;
  await expect(squad.people[0].http.patch(path, { paid: true }), 403);
  await expect(admin.http.patch(path, { paid: 1 }), 400);
  await expect(admin.http.patch(path, { paid: true }));
  assert.equal((await expect(admin.http.get(base(tournament)))).rosters[0].paid, true);
  const guest = createClient(server.baseUrl);
  for (const http of [guest, squad.people[0].http]) {
    for (const url of [`/api/tournaments/${tournament.slug}`, `/api/rosters/${roster.id}`, `/api/teams/${squad.slug}`]) {
      assert.doesNotMatch(JSON.stringify(await expect(http.get(url))), /"paid"/);
    }
  }
  const other = await cup({ participantMode: "team" });
  await expect(admin.http.patch(`${base(other)}/rosters/${roster.id}/payment`, { paid: false }), 404);
  await getPool().query("UPDATE tournaments SET status='completed' WHERE id=$1", [tournament.id]);
  await expect(admin.http.patch(path, { paid: false }));
  assert.equal((await expect(admin.http.get(base(tournament)))).rosters[0].paid, false);
  assert.equal((await getPool().query("SELECT COUNT(*)::int AS n FROM player_team_audit_events WHERE event_type='registration_payment_update'")).rows[0].n, 2);
  await require("../../src/db/migrations/028_tournament_registration").up(getPool());
  assert.equal((await expect(admin.http.get(base(tournament)))).rosters[0].paid, false);
});

test("My registration updates the existing seat before start and protects its private answers", async () => {
  const tournament = await cup({ registrationFields: [
    { id: "city", type: "text", title: "City", required: true }
  ] });
  const entrant = await register("Entrant");
  const other = await register("Other");
  const path = `/api/tournaments/${tournament.id}`;
  const { participant } = await expect(entrant.http.post(path + "/join", {
    faction: "Kommandos", registrationAnswers: { city: "Yerevan" }
  }));
  await expect(admin.http.post(base(tournament) + "/registration/close"));
  const form = await expect(entrant.http.get(path + "/my-registration"));
  assert.equal(form.answers.city, "Yerevan");
  const change = { version: form.version, factions: ["Pathfinders"], registrationAnswers: { city: "Gyumri" } };
  await expect(other.http.get(path + "/my-registration"), 403);
  await expect(other.http.patch(path + "/my-registration", change), 403);
  await expect(entrant.http.patch(path + "/my-registration", change));
  const saved = await expect(entrant.http.get(path + "/my-registration"));
  assert.deepEqual(saved.factions, ["Pathfinders"]);
  assert.equal(saved.answers.city, "Gyumri");
  await expect(entrant.http.patch(path + "/my-registration", change), 409);
  const detail = await expect(entrant.http.get(`/api/tournaments/${tournament.slug}`));
  assert.equal(detail.tournament.viewer.participantId, participant.id);
  await getPool().query("UPDATE tournaments SET status='in_progress', started_at=NOW() WHERE id=$1", [tournament.id]);
  await expect(entrant.http.get(path + "/my-registration"), 409);
  await expect(entrant.http.patch(path + "/my-registration", { ...change, version: saved.version }), 409);
});

test("a confirmed personal loss unlocks Swap, concurrent retries spend it once, and the next round gets the team", async () => {
  const tournament = await cup({ swapLimit: 2, swapRequiredLosses: 1, requireResultConfirmation: true });
  const players = [];
  for (const name of ["PlayerAlpha", "PlayerBravo", "PlayerCharlie", "PlayerDelta"]) {
    const player = await register(name);
    await expect(join(player, tournament));
    players.push(player);
  }
  const path = `/api/tournaments/${tournament.id}`;
  const registration = path + "/my-registration";
  const swap = registration + "/swap";
  await expect(admin.http.post(base(tournament) + "/registration/close"));
  await expect(admin.http.post(base(tournament) + "/rounds/next"));
  const started = await expect(admin.http.post(base(tournament) + "/start"));
  const [first, other] = started.rounds[0].matches;
  const winner = players.find(player => player.id === first.participantA.userId);
  const loser = players.find(player => player.id === first.participantB.userId);
  const score = (match) => ({ scores: {
    [match.participantA.userId]: { crit: 5, kill: 5, tac: 5, primary: "crit", faction: "Kommandos", tacOp: "" },
    [match.participantB.userId]: { crit: 1, kill: 1, tac: 1, primary: "crit", faction: "Kommandos", tacOp: "" }
  } });
  await expect(winner.http.post(path + `/matches/${first.id}/result`, score(first)));
  const pending = await expect(loser.http.get(registration));
  assert.equal(pending.swap.losses, 0);
  assert.equal(pending.swap.canUse, false);
  await expect(loser.http.post(swap, { version: pending.version, factions: ["Kasrkin"] }), 409);
  const pendingMatch = (await expect(loser.http.get(`/api/tournaments/${tournament.slug}`))).rounds[0].matches.find(match => match.id === first.id);
  await expect(loser.http.post(path + `/matches/${first.id}/confirm-result`, { expectedMatchRevision: pendingMatch.resultRevision }));
  let form = await expect(loser.http.get(registration));
  assert.equal(form.swap.losses, 1);
  assert.equal(form.swap.effectiveRound, 2);
  const change = { version: form.version, factions: ["Kasrkin"] };
  await expect(admin.http.post(swap, change), 403);
  await expect(loser.http.patch(registration, change), 409);
  await expect(loser.http.post(swap, { ...change, factions: ["Kommandos"] }), 400);
  await expect(loser.http.post(swap, { ...change, registrationAnswers: {} }), 400);
  const repeated = await Promise.all([expect(loser.http.post(swap, change)), expect(loser.http.post(swap, change))]);
  for (const updated of repeated) {
    assert.equal(updated.swap.remaining, 1);
    assert.deepEqual(updated.swap.currentFactions, ["Kommandos"]);
    assert.deepEqual(updated.factions, ["Kasrkin"]);
  }
  await expect(loser.http.post(swap, { ...change, factions: ["Pathfinders"] }), 409);
  await expect(admin.http.patch(base(tournament), { swapRequiredLosses: 2 }));
  assert.equal((await expect(loser.http.get(registration))).swap.canUse, false);
  await expect(admin.http.patch(base(tournament), { swapRequiredLosses: 1 }));
  form = await expect(loser.http.get(registration));
  const final = await expect(loser.http.post(swap, { version: form.version, factions: ["Pathfinders"] }));
  assert.equal(final.swap.remaining, 0);
  await expect(loser.http.post(swap, { version: final.version, factions: ["Kasrkin"] }), 409);
  await expect(admin.http.post(base(tournament) + `/matches/${other.id}/result`, { ...score(other), expectedMatchRevision: other.resultRevision }));
  const next = await expect(admin.http.post(base(tournament) + "/rounds/next"));
  const entrant = next.participants.find(p => p.userId === loser.id);
  assert.deepEqual(entrant.factions, ["Pathfinders"]);
  const firstGame = await getPool().query("SELECT result FROM games WHERE id=$1", [first.gameId]);
  assert.equal(firstGame.rows[0].result.scores[loser.id].faction, "Kommandos");
  assert.deepEqual((await expect(loser.http.get(registration))).swap.currentFactions, ["Pathfinders"]);
});
