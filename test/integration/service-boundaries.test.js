const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { TEST_DATABASE_URL } = require('../helpers/db');
process.env.DATABASE_URL = TEST_DATABASE_URL;
const { getPool, closePool } = require('../../src/db/pool');
const { migrate } = require('../../src/db/migrate');
const { SERVICES } = require('../../src/services/catalog');
const { environments } = require('../../scripts/service-runtime');
const { createClient } = require('../helpers/client');
const root = path.resolve(__dirname, '../..');
const children = new Map();
const allocatedPorts = new Set();
let origin, base;
async function port() {
  // Closing a reservation allows the OS to return the same ephemeral port on
  // the next call. Keep service/gateway assignments distinct before spawning.
  for (;;) {
    const server = net.createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const value = server.address().port;
    await new Promise(resolve => server.close(resolve));
    if (allocatedPorts.has(value)) continue;
    allocatedPorts.add(value);
    return value;
  }
}
async function stop(service) {
  const child = children.get(service);
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    const timeout = setTimeout(() => child.kill('SIGKILL'), 10000);
    child.once('exit', () => { clearTimeout(timeout); resolve(); }); child.kill('SIGTERM');
  });
}
test.before(async () => {
  await migrate(getPool());
  await getPool().query('TRUNCATE tournaments, users RESTART IDENTITY CASCADE');
  base = { ...process.env, DATABASE_URL: TEST_DATABASE_URL, PORT: String(await port()), COOKIE_SECURE: 'false',
    COMPANION_ORIGIN: '', SITE_URL: '', EMAIL_PROVIDER: 'disabled', TELEGRAM_MODE: 'disabled', TELEGRAM_ADMIN_ONLY: 'true' };
  for (const service of SERVICES) {
    base[service.toUpperCase() + '_PORT'] = String(await port());
    base[service.toUpperCase() + '_DB_PASSWORD'] = randomBytes(24).toString('hex');
    process.env[service.toUpperCase() + '_DB_PASSWORD'] = base[service.toUpperCase() + '_DB_PASSWORD'];
  }
  await require('../../scripts/provision-service-roles').provision();
  for (const [service, env] of Object.entries(environments(base, 'ci-services'))) {
    const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    children.set(service, child);
    let errors = ''; child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-5000); });
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try {
        const response = await fetch(`http://127.0.0.1:${env.PORT}/health/ready`);
        if (response.ok && (await response.json()).service === service) { ready = true; break; }
      } catch {}
      if (child.exitCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, `${service} failed to start: ${errors}`);
  }
  origin = `http://127.0.0.1:${base.PORT}`;
});
test.after(async () => { for (const service of [...children.keys()].reverse()) await stop(service); await closePool(); });
const ok = async (promise, status = 200) => { const result = await promise; assert.equal(result.status, status, JSON.stringify(result.body)); return result.body; };
async function waitForNotification(client, type, sourceId) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const { items } = await ok(client.get('/api/notifications'));
    const item = items.find(item => item.type === type && (sourceId === undefined || item.sourceId === sourceId));
    if (item) return item;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.fail(`Notifications service did not deliver ${type}`);
}
test('scoped services share sessions, save prepared rounds and survive a tournament outage', async t => {
  const headers = {};
  const admin = createClient(origin, headers);
  const players = Array.from({ length: 3 }, () => createClient(origin));
  const registration = name => ({ name, password: 'password123', confirmPassword: 'password123', telegramContact: '@test' });
  const user = (await ok(admin.post('/api/register', registration('ServiceAdmin')), 201)).user;
  headers['X-Studio-Account'] = String(user.id);
  headers['X-Training-Account'] = String(user.id);
  headers['X-Weapon-Profile-Account'] = String(user.id);
  await require('../helpers/access').grantOwner(getPool(), user);
  const playerUsers = [];
  for (const [index, player] of players.entries()) {
    playerUsers.push((await ok(player.post('/api/register', registration('ServicePlayer' + index)), 201)).user);
  }
  for (const route of ['/api/session', '/api/me', '/api/notifications', '/api/studio/drafts', '/api/faq', '/api/knowthykt/progress']) await ok(admin.get(route));
  await t.test('feedback receipts work through the gateway with the accounts database role', async () => {
    const submit = '/api/feedback';
    const draft = { screen: 'Calendar', description: 'The month selector is blank.', clientRequestId: randomUUID() };
    await ok(createClient(origin).post(submit, draft), 401);
    const ticket = (await ok(players[0].post(submit, draft), 201)).feedback;
    assert.equal((await ok(players[0].post(submit, draft), 201)).feedback.id, ticket.id);
    assert.equal((await ok(admin.get('/api/admin/feedback'))).feedback.filter(item => item.id === ticket.id).length, 1);
  });
  await t.test('a player deletes the account through the gateway with the accounts database role', async () => {
    const leaver = createClient(origin), remove = '/api/account/delete';
    const { id } = (await ok(leaver.post('/api/register', registration('ServiceLeaver')), 201)).user;
    await ok(leaver.post(remove, { password: 'wrong' }), 403);
    const { rows: [team] } = await getPool().query("INSERT INTO tournaments.player_teams(slug,name,name_key,leader_user_id) VALUES ('leaver','Leaver','leaver',$1) RETURNING id", [id]);
    const refused = await ok(leaver.post(remove, { password: 'password123' }), 409);
    assert.ok(refused.error);
    await getPool().query('UPDATE tournaments.player_teams SET archived_at=NOW() WHERE id=$1', [team.id]);
    await ok(leaver.post(remove, { password: 'password123' }));
    assert.equal((await getPool().query('SELECT 1 FROM accounts.users WHERE id=$1', [id])).rowCount, 0);
    await ok(leaver.post('/api/login', { name: 'ServiceLeaver', password: 'password123' }), 401);
  });
  const weapons = '/api/account/weapon-profiles/shoot';
  await ok(createClient(origin).get(weapons), 401);
  await ok(admin.put(weapons, { name: 'Rifle', model: { numDice: 4, diceStat: 3, normDmg: 3, critDmg: 4, abilities: [] } }));
  assert.equal((await ok(admin.get(weapons))).profiles[0].name, 'Rifle');
  assert.deepEqual((await ok(players[0].get(weapons))).profiles, []);
  assert.equal((await ok(admin.post('/api/miniapp/session'))).authenticated, true);
  // The tournament service reads the owner's game log using its own role.
  assert.deepEqual((await ok(admin.get(`/api/users/${user.id}/statistics`))).recentGames, []);
  await ok(admin.get('/api/miniapp/summary'));
  assert.ok(Array.isArray((await ok(admin.get('/api/miniapp/summary?view=current-match'))).games));
  await ok(players[0].post('/api/miniapp/session'), 403);
  await ok(players[0].get('/api/miniapp/summary'), 403);
  headers['X-CSRF-Token'] = (await ok(admin.get('/api/studio/session'))).csrfToken;
  await t.test('the Studio role saves and publishes a Killzone map through the gateway', async () => {
    const path = '/api/studio/killzone-maps', guest = createClient(origin);
    const document = { version: 1, title: 'Gateway layout', boardId: 'volkus', grid: true, texture: false, objects: [] };
    const { map } = await ok(admin.post(path, { document }), 201);
    await ok(guest.get(path + '/' + map.id), 404);
    const own = await ok(admin.get(path + '?scope=mine'));
    assert.ok(own.maps.some(item => item.id === map.id));
    await ok(admin.patch(path + '/' + map.id, { published: true, revision: map.revision }));
    assert.deepEqual((await ok(guest.get(path + '/' + map.id))).map.document, document);
  });
  const project = require('../../public/studio/model').newProject('service-project', 'Service project');
  await ok(admin.put(`/api/studio/drafts/${project.team.id}`, { project, revision: 0 }));
  const cup = (await ok(admin.post('/api/admin/tournaments', { name: 'Service Cup', startsAt: '2027-01-01T12:00:00Z', format: 'swiss', swissRoundCount: 3 }), 201)).tournament;
  const url = `/api/admin/tournaments/${cup.id}`;
  await ok(admin.post(url + '/publish'));
  await t.test('tournaments read only sealed Studio publications and enforce Custom Allowed at registration', async () => {
    const catalog = '/api/tournaments/approved-kill-teams';
    const guest = createClient(origin);
    const published = await ok(admin.post(`/api/studio/drafts/${project.team.id}/publish`, { project, revision: 1 }));
    const id = published.publicationId;
    const getTeam = async () => (await ok(guest.get(catalog))).teams.find(team => team.id === id);
    assert.equal(await getTeam(), undefined);
    const approval = `/api/studio/admin/library/${id}/approval`;
    await ok(admin.patch(approval, { approved: true, revision: 0, publicationRevision: 1 }));
    const selected = await getTeam();
    assert.equal(selected.name, project.team.name);
    const registration = { faction: selected.value };
    await ok(players[0].post(`/api/tournaments/${cup.id}/join`, registration), 400);
    const { tournament } = await ok(admin.post('/api/admin/tournaments', {
      name: 'Studio Service Cup', startsAt: '2027-02-01T12:00:00Z', format: 'swiss', swissRoundCount: 3, customAllowed: true
    }), 201);
    await ok(admin.post(`/api/admin/tournaments/${tournament.id}/publish`));
    const join = `/api/tournaments/${tournament.id}/join`;
    await ok(players[0].post(join, registration));
    const visibility = `/api/studio/drafts/${project.team.id}/publication`;
    const link = await ok(admin.patch(visibility, { action: 'playtest', revision: published.revision }));
    assert.deepEqual(await getTeam(), selected);
    await ok(guest.get('/api/studio/library/' + id));
    const tester = createClient(origin, { 'X-Studio-Playtest': link.playtestId });
    assert.equal((await ok(tester.get('/api/studio/playtest'))).project.team.name, project.team.name);
    const hidden = await ok(admin.patch(visibility, { action: 'withdraw', revision: link.revision }));
    assert.equal(await getTeam(), undefined);
    await ok(guest.get('/api/studio/library/' + id), 404);
    await ok(players[1].post(join, registration), 400);
    await ok(tester.get('/api/studio/playtest'));
    const restored = await ok(admin.patch(visibility, { action: 'restore', revision: hidden.revision }));
    await ok(tester.get('/api/studio/playtest'));
    await ok(admin.patch(visibility, { action: 'revoke', revision: restored.revision }));
    await ok(tester.get('/api/studio/playtest'), 404);
    assert.equal((await getTeam()).value, selected.value);
    await ok(admin.patch(approval, { approved: false, revision: 1, publicationRevision: 1 }));
    assert.equal(await getTeam(), undefined);
    await ok(players[1].post(join, registration), 400);
  });
  await t.test('league catalog, sources and standings pass through the gateway under the tournaments service role', async () => {
    const guest=createClient(origin);
    const draft={name:'Service League',formats:['solo'],tournamentIds:[cup.id]};
    assert.equal((await ok(admin.post('/api/leagues/preview',draft))).valid,true);
    const {league}=await ok(admin.post('/api/leagues',draft),201);
    assert.deepEqual((await ok(guest.get('/api/leagues/'+league.slug))).league.events.map(e=>e.status),['pending']);
    assert.deepEqual((await ok(guest.get('/api/leagues/'+league.slug+'/standings?track=solo'))).rows,[]);
    assert.ok((await ok(guest.get('/api/tournaments/'+cup.slug))).tournament.leagues.some(item=>item.slug===league.slug));
    await ok(players[0].get('/api/leagues/'+league.id+'/bindings'),403);
  });
  for (const client of [admin, ...players]) await ok(client.post(`/api/tournaments/${cup.id}/join`, { faction: 'Kommandos' }));
  await ok(admin.post(url + '/registration/close'));
  const prepared = await ok(admin.post(url + '/rounds/next'));
  const edited = await ok(admin.post(url + '/rounds/next', { mission: { critOp: 'Loot' } }));
  assert.notEqual(edited.rounds[0].id, prepared.rounds[0].id);
  const preview = await ok(admin.get(url + '/rounds/next/preview'));
  assert.equal(preview.round.mission.critOp, 'Loot');
  const started = await ok(admin.post(url + '/start'));
  await waitForNotification(admin, 'tournament_started');

  await t.test('the home page gets only the signed-in player’s current match through the gateway', async () => {
    const path = '/api/me?view=current-match';
    assert.deepEqual(await ok(createClient(origin).get(path)), { userId: null, match: null });
    const player = playerUsers[0];
    const pairing = started.rounds[0].matches.find(match =>
      [match.participantA.userId, match.participantB.userId].includes(player.id));
    const opponent = pairing.participantA.userId === player.id ? pairing.participantB : pairing.participantA;
    const details = await ok(players[0].get(path + '&userId=' + user.id));
    assert.equal(details.userId, player.id);
    assert.equal(details.match.gameId, pairing.gameId);
    assert.equal(details.match.opponent, opponent.displayName);
    assert.equal(details.match.mode, 'result');
    assert.equal(details.match.mission, 'Loot');
    assert.equal(details.match.roundNumber, 1);
    assert.doesNotMatch(JSON.stringify(details), /telegramContact|emailAccount|faction|playerIds|pendingResult|challenges/);
  });

  await t.test('provider invitations cross services while event creation stays scoped', async () => {
    const [organizer, otherPlayer] = players;
    const organizerId = playerUsers[0].id;
    const logoData = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS1cAAAAASUVORK5CYII=';
    const profile = { name: 'Service Club', city: 'Yerevan', logoData };
    const { provider } = await ok(admin.post('/api/tournament-providers', profile), 201);
    const { provider: otherProvider } = await ok(admin.post('/api/tournament-providers', { ...profile, name: 'Other Service Club' }), 201);
    const { invitation } = await ok(admin.post(`/api/tournament-providers/${provider.id}/invitations`, {
      userId: organizerId, role: 'organizer'
    }), 201);
    const item = await waitForNotification(organizer, 'tournament_provider_invitation', invitation.id);
    assert.equal(item.provider.id, provider.id);

    const accept = `/api/tournament-provider-invitations/${invitation.id}/accept`;
    await ok(otherPlayer.post(accept), 403);
    assert.equal((await ok(organizer.post(accept))).invitation.status, 'accepted');

    const accountsEnv = environments(base, 'ci-services').accounts;
    const db = new Client({ connectionString: accountsEnv.DATABASE_URL });
    await db.connect();
    try {
      for (const table of [
        'tournament_providers',
        'tournament_provider_memberships',
        'tournament_provider_invitations',
        'tournament_provider_audit_events'
      ]) {
        await assert.rejects(db.query('SELECT * FROM tournaments.' + table), { code: '42501' });
      }
    } finally { await db.end(); }
    assert.equal((await ok(organizer.get('/api/session'))).user.id, organizerId);
    const { user: updatedProfile } = await ok(organizer.patch('/api/me', { registerNickname: 'Service organizer' }));
    assert.equal(updatedProfile.registerNickname, 'Service organizer');
    const { user: tournamentUser } = await ok(organizer.get('/api/me'));
    assert.equal(tournamentUser.capabilities.canCreateTournaments, false);
    assert.equal(tournamentUser.capabilities.canCreateProviderEvents, true);
    await ok(admin.patch(`/api/admin/users/${organizerId}/permissions`, { canCreateTournaments: false }));

    const event = { name: 'Provider Service Cup', startsAt: '2027-02-01T12:00:00Z', format: 'swiss', swissRoundCount: 3 };
    const tournamentRoute = '/api/admin/tournaments';
    await ok(organizer.post(tournamentRoute, event), 403);
    await ok(organizer.post(tournamentRoute, { ...event, providerId: otherProvider.id }), 403);
    const { tournament } = await ok(organizer.post(tournamentRoute, { ...event, providerId: provider.id }), 201);
    assert.equal(tournament.providerId, provider.id);
    // The tournaments role reads the tournament's own live revision, and a
    // profile edit made under the accounts role moves it for the owner's event.
    const feed = `/api/tournaments/revision?tournament=${tournament.id}`;
    const before = (await ok(organizer.get(feed))).revision;
    assert.match(before, new RegExp(`^t${tournament.id}:\\d+:\\d+$`));
    assert.equal((await ok(organizer.get(feed))).revision, before);
    await ok(organizer.patch('/api/me', { registerNickname: 'Service organizer two' }));
    assert.notEqual((await ok(organizer.get(feed))).revision, before);
  });
  for (const service of ['studio', 'knowthykt', 'tournaments', 'tierlists', 'gamelog']) {
    const env = environments(base, 'ci-services')[service];
    const db = new Client({ connectionString: env.DATABASE_URL });
    await db.connect();
    try {
      await assert.rejects(db.query('SELECT password_hash FROM accounts.users'), error => error.code === '42501');
      await assert.rejects(db.query('SELECT model FROM accounts.weapon_profiles'), error => error.code === '42501');
      if (service === 'tournaments') {
        await db.query('SELECT id, name, archetypes FROM studio.approved_kill_teams');
        // The Mini App and the bot keep the player's game log.
        await db.query('SELECT id FROM gamelog.manual_games');
        await assert.rejects(db.query('SELECT project FROM studio.studio_projects'), { code: '42501' });
      }
      if (service === 'gamelog') {
        // The log reads published games through its view and nothing else.
        await db.query('SELECT game_id FROM tournaments.game_log_games');
        await db.query('SELECT game_id, ranked FROM tournaments.game_log_with_rating');
        await db.query('SELECT id FROM gamelog.manual_games');
        for (const table of ['tournaments.games', 'tournaments.tournaments', 'studio.studio_projects', 'tierlists.tierlists']) {
          await assert.rejects(db.query('SELECT * FROM ' + table), { code: '42501' });
        }
        await assert.rejects(db.query('DELETE FROM tournaments.game_log_games'), error => ['42501', '55000'].includes(error.code));
      }
      if (service === 'tierlists') {
        for (const table of ['tournaments.games', 'studio.studio_projects', 'knowthykt.training_sessions']) {
          await assert.rejects(db.query('SELECT * FROM ' + table), error => error.code === '42501');
        }
      }
    }
    finally { await db.end(); }
  }
  await t.test('account deletion preserves challenge Elo for the tournaments role', async () => {
    const accounts = new Client({ connectionString: environments(base, 'ci-services').accounts.DATABASE_URL });
    const users = require('../../src/db/repositories/users');
    const games = require('../../src/db/repositories/games');
    const active = await users.insert(getPool(), { name: 'RemainingPlayer', passwordHash: 's:h', rating: 1000 });
    const former = await users.insert(getPool(), { name: 'RemovedPlayer', passwordHash: 's:h', rating: 1200 });
    const game = await games.insert(getPool(), { playerIds: [active.id, former.id] });
    await require('../../src/api/games').applyElo(getPool(), game, active, former,
      { winnerId: active.id, scores: { [active.id]: { total: 15 }, [former.id]: { total: 10 } } }, active.id);
    await accounts.connect();
    try {
      await accounts.query('BEGIN; SET LOCAL search_path=accounts,public');
      await require('../../src/api/admin').deleteUser({ client: accounts, user, params: { id: String(former.id) } });
      await accounts.query('COMMIT');
    } finally { await accounts.end(); }
    const replayed = await ok(admin.post(`/api/admin/games/${game.id}/recalculate-rating`));
    assert.equal(replayed.game.elo[active.id].delta, 24);
    assert.equal(replayed.game.elo[former.id].before, 1200);
    assert.equal(replayed.game.players[1].hasProfile, false);
    assert.doesNotMatch(JSON.stringify(replayed.game), /RemovedPlayer/);
  });
  const publicStats = await ok(createClient(origin).get('/api/statistics/kill-team?team=Kommandos'));
  assert.equal(publicStats.team, 'Kommandos');
  assert.equal(typeof publicStats.games, 'number');
  assert.ok(Array.isArray(publicStats.topPlayers));
  await stop('tournaments');
  await ok(admin.get('/api/me'), 503);
  // Optional public statistics can fail while the independent editor remains usable.
  await ok(admin.get('/api/statistics/kill-team?team=Kommandos'), 503);
  for (const route of ['/api/session', '/api/studio/drafts', '/api/faq', '/api/knowthykt/progress', '/api/tierlists', '/api/gamelog']) await ok(admin.get(route));
  // The opponent hint reads player names with the service's own restricted role.
  assert.ok(Array.isArray((await ok(admin.get('/api/gamelog/players?q=ad'))).players));
  await stop('accounts');
  // Session validation uses the restricted DB contract, not the accounts HTTP process.
  await ok(admin.get('/api/studio/drafts'));
  await ok(admin.get('/api/knowthykt/progress'));
  await ok(admin.get('/api/tierlists'));
  await ok(admin.get('/api/tierlists/catalog'));
  await ok(admin.get('/api/gamelog'));
});
