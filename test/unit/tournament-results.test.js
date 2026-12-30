const test = require('node:test');
const assert = require('node:assert/strict');
const results = require('../../public/tournament-results');
const { canFinishTournament, canDeleteTournament, tournamentPermissions } = require('../../src/domain/access');
const ready = (team = true) => ({
  tournament: { id: 7, name: 'Cup', participantMode: team ? 'team' : 'individual', status: 'in_progress', format: 'swiss', swissRoundCount: 2 },
  rounds: [1, 2].map(n => ({ id: n, roundNumber: n, status: 'completed', matches: [{ id: n, roundId: n, phase: 'completed', status: 'completed' }] }))
});
test('all configured rounds and confirmed matches are needed before explicit completion', () => {
  for (const team of [true, false]) {
    const data = ready(team);
    assert.equal(results.isReady(data), true);
    for (const status of ['draft', 'registration_closed', 'completed', 'cancelled']) {
      assert.equal(results.isReady({ ...data, tournament: { ...data.tournament, status } }), false);
    }
    const missing = ready(team); missing.rounds.pop(); assert.equal(results.isReady(missing), false);
    const empty = ready(team); empty.rounds[1].matches = []; assert.equal(results.isReady(empty), false);
    const pending = ready(team); Object.assign(pending.rounds[1].matches[0], { phase: 'in_progress', status: 'pending_confirmation' });
    assert.equal(results.isReady(pending), false);
    const draft = ready(team); draft.tournament.roundDraft = { roundNumber: 2 }; assert.equal(results.isReady(draft), false);
    const gap = ready(team); gap.rounds[1].roundNumber = 3; assert.equal(results.isReady(gap), false);
  }
});
test('compact team and flat server payloads follow the same readiness rules', () => {
  const data = ready(); const matches = data.rounds.flatMap(r => r.matches);
  const rounds = data.rounds.map(({ matches, ...round }) => round);
  assert.equal(results.isReady({ ...data, rounds, teamMatches: matches }), true);
  assert.equal(results.isReady({ ...data, rounds, matches }), true);
  assert.equal(results.isReady({ ...data, rounds, teamMatches: [] }), false);
});
test('only the owner and platform administrators can finish; a delegated judge cannot', () => {
  const cup = { id: 7, ownerUserId: 11 };
  assert.equal(canFinishTournament({ id: 11 }, cup), true);
  assert.equal(canFinishTournament({ id: 12, isAdmin: true }, cup), true);
  assert.equal(canFinishTournament({ id: 12, managedTournamentIds: [7] }, cup), false);
  assert.equal(canFinishTournament({ id: 12 }, cup), false);
  assert.equal(canFinishTournament(null, cup), false);
});
test('organizers delete unfinished tournaments; only the super admin deletes a completed one', () => {
  for (const status of ['draft', 'registration_open', 'in_progress']) {
    const cup = { id: 7, ownerUserId: 11, status };
    assert.equal(canDeleteTournament({ id: 11 }, cup), true);
    assert.equal(canDeleteTournament({ id: 13, organizedTournamentIds: [7], managedTournamentIds: [7] }, cup), true);
    assert.equal(canDeleteTournament({ id: 12, isAdmin: true }, cup), true);
    assert.equal(canDeleteTournament({ id: 12, managedTournamentIds: [7] }, cup), false);
    assert.equal(canDeleteTournament(null, cup), false);
  }
  const completed = { id: 7, ownerUserId: 11, status: 'completed' };
  assert.equal(canDeleteTournament({ id: 11 }, completed), false);
  assert.equal(canDeleteTournament({ id: 12, isAdmin: true }, completed), false);
  assert.equal(canDeleteTournament({ id: 1, isAdmin: true, isSuperAdmin: true }, completed), true);
  assert.equal(tournamentPermissions({ id: 12, managedTournamentIds: [7] }, { id: 7, ownerUserId: 11, status: 'draft' }).canDelete, false);
  assert.equal(tournamentPermissions({ id: 11 }, { id: 7, ownerUserId: 11, status: 'draft' }).canDelete, true);
});
test('organizers manage payments only for their own tournaments and never for archive entries', () => {
  const permissions = (user, tournament) => {
    const { canViewPayments, canManagePayments } = tournamentPermissions(user, tournament);
    return [canViewPayments, canManagePayments];
  };
  const organizer = { id: 11, managedTournamentIds: [7, 8], organizedTournamentIds: [7] };
  assert.deepEqual(permissions(organizer, { id: 9, ownerUserId: 11 }), [true, true]);
  assert.deepEqual(permissions(organizer, { id: 7, providerId: 1 }), [true, true]);
  assert.deepEqual(permissions(organizer, { id: 7, providerId: 1, historyKey: "archive" }), [false, false]);
  assert.deepEqual(permissions(organizer, { id: 8, providerId: 2, ownerUserId: 11 }), [false, false]);
  assert.deepEqual(permissions({ id: 12, isAdmin: true }, { id: 8, providerId: 2 }), [true, true]);
});

test('only super admins can change completed tiebreakers, except in the archive and fixed WTC Doubles', () => {
  const tournament = { id: 7, ownerUserId: 11, status: 'completed' };
  const allowed = (user, patch) => tournamentPermissions(user, { ...tournament, ...patch }).canChangeCompletedTiebreakers;
  for (const user of [null, { id: 11 }, { id: 9, isAdmin: true }, { id: 4, managedTournamentIds: [7] }]) {
    assert.equal(allowed(user), false);
  }
  const root = { id: 2, isSuperAdmin: true };
  assert.equal(allowed(root), true);
  for (const patch of [{ historyKey: 'import' }, { pairingType: 'wtc_doubles' }, { status: 'cancelled' }]) {
    assert.equal(allowed(root, patch), false);
  }
});
function finalData(team = true) {
  const data = ready(team); data.tournament.status = 'completed';
  data.rosters = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: `Roster ${i + 1}`, members: [{ displayNameSnapshot: 'Player <one>' }] }));
  data.participants = data.rosters.map(r => ({ id: r.id, displayNameSnapshot: r.name }));
  data.tournament.finalResults = data.rosters.map((r, i) => ({ rank: i + 1, rosterId: 12 - i, participantId: 12 - i,
    teamTournamentPoints: 24 - i, teamGamePoints: 220 - i, matchPoints: 18 - i, totalVp: 100 - i, wins: 6, draws: 0, losses: 0 }));
  data.standings = [...data.tournament.finalResults].reverse();
  data.individualStandings = [{ rank: 1, name: '<Raven>', rosterNames: ['<Roster>'], gamesPlayed: 6, matchPoints: 18, totalGp: 108, gpDiff: 96 },
    { rank: 1, name: 'North', rosterNames: ['Roster 2'], gamesPlayed: 6, matchPoints: 18, totalGp: 108, gpDiff: 96 },
    { rank: 3, name: 'Third', gamesPlayed: 6, matchPoints: 15 }];
  return data;
}
test('published results identify and strike removed players without putting them back in the roster', () => {
  const data = finalData(false);
  data.removedParticipants = [{ ...data.participants.pop(), status: 'removed', displayName: 'Left <Cup>' }];
  const html = results.render(data, { t: key => key });
  assert.equal(results.buildModel(data).entries[0].name, 'Left <Cup>');
  assert.equal((html.match(/<s\b[^>]*>Left &lt;Cup&gt;<\/s>/g) || []).length, 2);
  assert.doesNotMatch(html, /<s\b[^>]*>Roster/);
});

test('podium links use the account or roster rather than a seat, preserving unlinked and proxy names', () => {
  const solo = finalData(false);
  Object.assign(solo.participants[11], { userId: 101, displayNameSnapshot: '<Ace>' });
  Object.assign(solo.participants[10], { userId: 102, isProxy: true });
  const singles = results.render(solo, { t: key => key });
  assert.equal((singles.match(/href="\/tournament#\/players\/101"/g) || []).length, 4);
  assert.match(singles, /href="\/tournament#\/players\/101"[^>]+>&lt;Ace&gt;<\/a>/);
  assert.doesNotMatch(singles, /players\/(12|11|102)"|\/rosters\/|<Ace>/);
  const teams = finalData(true);
  teams.rosters[11].members[0].userId = 103;
  teams.rosters[11].members.push({ userId: 104, displayNameSnapshot: 'Sub', isProxy: true });
  teams.individualStandings[0].userId = 105;
  const team = results.render(teams, { t: key => key });
  assert.match(team, /href="\/tournament#\/rosters\/12"[^>]+>Roster 12<\/a>/);
  assert.match(team, /href="\/tournament#\/players\/103"[^>]+>Player &lt;one&gt;<\/a> · Sub/);
  assert.match(team, /href="\/tournament#\/players\/105"[^>]+>&lt;Raven&gt;<\/a>/);
  assert.doesNotMatch(team, /players\/104"|players\/12"|<Raven>/);
});

test('results preserve published ranks, top ten, shared personal winners and source data', () => {
  for (const team of [true, false]) {
    const data = finalData(team), before = structuredClone(data), model = results.buildModel(data);
    assert.equal(model.entries.length, 10);
    assert.equal(model.entries[0].name, 'Roster 12');
    assert.equal(model.entries[0].tp, team ? 24 : 18);
    assert.equal(model.entries[0].gp, team ? 220 : 100);
    assert.equal(model.personalWinners.length, team ? 2 : 0);
    assert.deepEqual(data, before);
  }
});
test('results require publication and handle smaller events and absent personal games', () => {
  const data = finalData(); data.tournament.status = 'in_progress'; assert.equal(results.buildModel(data), null);
  data.tournament.status = 'completed'; data.tournament.finalResults = data.tournament.finalResults.slice(0, 1);
  data.individualStandings = [{ rank: 1, name: 'No games', gamesPlayed: 0, byes: 0 }];
  assert.equal(results.buildModel(data).entries.length, 1);
  assert.equal(results.buildModel(data).personalWinners.length, 0);
});
test('HTML escapes user names and exposes an accessible public PNG action', () => {
  const data = finalData(); data.tournament.name = '<img src=x onerror=alert(1)>';
  const html = results.render(data, { t: key => key });
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&lt;Raven&gt;/);
  assert.doesNotMatch(html, /<img src=x|<Raven>/);
  assert.match(html, /data-tournament-results-download/);
  assert.equal((html.match(/data-result-entry=/g) || []).length, 10);
  assert.equal((html.match(/data-table-viewport/g) || []).length, 2, 'each grid column must expose its own table viewport');
});

test('rosters inherit the current team logo, with snapshots only when the team is unavailable', () => {
  const data = finalData();
  const champion = data.rosters[11];
  champion.team = { name: 'Parent team', logoData: '/api/team-logos/7?v=abc123' };
  champion.teamLogoSnapshot = '/api/roster-logos/12?v=old';
  let row = results.buildModel(data).entries[0];
  assert.equal(row.logo, champion.team.logoData);
  assert.equal(row.initials, 'PA');
  assert.match(results.render(data, { t: key => key }), /<img src="\/api\/team-logos\/7\?v=abc123" alt=""/);
  champion.team.logoData = null;
  assert.equal(results.buildModel(data).entries[0].logo, null, 'removing the current logo must not revive the old snapshot');
  champion.team = null;
  assert.equal(results.buildModel(data).entries[0].logo, champion.teamLogoSnapshot);
  champion.teamLogoSnapshot = 'https://example.com/logo.png';
  assert.equal(results.buildModel(data).entries[0].logo, null, 'external images must not taint PNG exports');
  const solo = finalData(false);
  solo.participants[11].team = { logoData: '/api/team-logos/7?v=abc123' };
  assert.equal(results.buildModel(solo).entries[0].logo, null, 'individual results keep player initials');
});

test('podium records contain only numbers while table columns retain their heading', () => {
  const html = results.render(finalData(), { t: key => key });
  const footers = [...html.matchAll(/class="tournament-result-card-footer">([\s\S]*?)<\/div>/g)];
  assert.equal(footers.length, 3);
  assert.ok(footers.every(([, content]) => content.includes('6 / 0 / 0') && !content.includes('results.wdl')));
  assert.match(html, /<th scope="col">results.wdl<\/th>/);
});

test('shared podium shows everyone at their published place in HTML and PNG, even beyond the top ten', () => {
  for (const ranks of [[1, 1, 3, 3, 3, 6], [1, 2, 2, 4], [1, 2, 3, 3, 5], Array(12).fill(1)]) {
    const data = finalData(false);
    data.tournament.finalResults = ranks.map((rank, index) => ({ rank, participantId: index + 1 }));
    const t = key => key;
    const html = results.render(data, { t }).split('tournament-result-topten')[0];
    const model = results.buildModel(data);
    assert.equal(model.entries.length, Math.min(10, ranks.length));
    const texts = [];
    const ctx = { measureText: text => ({ width: String(text).length * 6 }),
      fillText: (text, x, y) => texts.push({ text, x, y }), fillRect() {}, beginPath() {}, roundRect() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, arc() {} };
    const canvas = results.createCanvas(model, { t, document: { createElement: () => ({ getContext: () => ctx }) } });
    const labels = ['', 'results.champions', 'results.silver', 'results.bronze'];
    const expected = ranks.filter(rank => rank <= 3).map(rank => labels[rank]);
    assert.deepEqual(html.match(/results\.(?:champions|silver|bronze)/g), expected);
    assert.deepEqual([...html.matchAll(/<h3>(Roster \d+)<\/h3>/g)].map(m => m[1]), expected.map((_, i) => 'Roster ' + (i + 1)));
    assert.deepEqual(texts.map(item => item.text).filter(text => /^RESULTS\.(?:CHAMPIONS|SILVER|BRONZE)$/.test(text)), expected.map(key => key.toUpperCase()));
    assert.ok(texts.every(({ x, y }) => x >= 0 && x < canvas.width && y >= 0 && y < canvas.height));
  }
});

test('PNG podium logos keep their aspect ratio and omit the redundant WDL suffix', () => {
  const data = finalData(), images = [], texts = [];
  data.rosters[11].team = { logoData: '/api/team-logos/7?v=abc123' };
  const logo = { naturalWidth: 400, naturalHeight: 200 };
  const context = {
    measureText: value => ({ width: String(value).length * 7 }), fillText: value => texts.push(value),
    drawImage: (...args) => images.push(args), fillRect() {}, beginPath() {}, roundRect() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, arc() {}
  };
  results.createCanvas(results.buildModel(data), { t: key => key, logos: new Map([[data.rosters[11].team.logoData, logo]]), document: { createElement: () => ({ getContext: () => context }) } });
  assert.equal(images.length, 1);
  assert.equal(images[0][0], logo);
  assert.equal(images[0][3] / images[0][4], 2);
  assert.ok(texts.includes('6 / 0 / 0'));
  assert.ok(!texts.includes('6 / 0 / 0 results.wdl'));
});

test('PNG download loads a shared team logo once and tolerates a missing logo', async () => {
  const data = finalData(), loaded = [], drawn = [];
  for (const [i, id] of [11, 10, 9].entries()) data.rosters[id].team = { logoData: `/api/team-logos/${i < 2 ? 7 : 8}?v=abc123` };
  const context = { measureText: value => ({ width: String(value).length * 7 }), fillText() {}, drawImage: image => drawn.push(image), fillRect() {}, beginPath() {}, roundRect() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, arc() {} };
  const doc = { createElement(tag) {
    if (tag === 'img') return { naturalWidth: 100, naturalHeight: 100, set src(value) {
      loaded.push(value); queueMicrotask(() => value.includes('/7?') ? this.onload() : this.onerror());
    } };
    return { getContext: () => context, toBlob: callback => callback(null) };
  } };
  await assert.rejects(results.download(data, { t: key => key, document: doc }), /results.exportFailed/);
  assert.equal(loaded.length, 2);
  assert.equal(drawn.length, 2, 'the two rosters share the loaded team image; a missing logo uses initials');
});

test('canvas export renders published values and grows for long names instead of clipping', () => {
  const texts = [], dividers = [], context = {
    measureText: text => ({ width: String(text).length * 10 }),
    fillText: (...args) => texts.push(args), fillRect() {}, beginPath() {}, roundRect() {}, fill() {}, stroke() {}, moveTo() {}, lineTo: (x,y) => dividers.push(y), arc() {}
  };
  const canvas = { getContext: () => context };
  const data = finalData(); data.rosters[11].name = 'A very long champion roster name '.repeat(12);
  const model = results.buildModel(data);
  const before = structuredClone(model);
  const image = results.createCanvas(model, { t: key => key, document: { createElement: () => canvas } });
  assert.equal(image.width, 1200);
  assert.ok(image.height > 1120);
  assert.ok(texts.some(([text]) => text === '24 TP'));
  assert.ok(texts.some(([text]) => String(text).includes('108 Total GP')));
  assert.ok(texts.every(([, x, y]) => x >= 0 && x < image.width && y >= 0 && y < image.height));
  const memberY = texts.find(([text]) => text === 'Player <one>')[2];
  assert.ok(Math.min(...dividers.filter(y => y > memberY)) >= memberY + 20, 'champion member text must clear the footer divider');
  assert.deepEqual(model, before);
});

test('download rejects a failed PNG encoding rather than creating an empty download', async () => {
  const context = { measureText: text => ({ width: String(text).length * 7 }), fillText() {}, fillRect() {}, beginPath() {}, roundRect() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, arc() {} };
  const doc = { createElement: tag => { assert.equal(tag, 'canvas'); return { getContext: () => context, toBlob: callback => callback(null) }; } };
  await assert.rejects(results.download(finalData(), { t: key => key, document: doc }), /results.exportFailed/);
});

test('the results model uses TP without manufacturing team GP for Classic events', () => {
  const data = finalData(); data.tournament.pairingType = 'sword_shield_classic';
  assert.equal(results.buildModel(data).showGp, false);
  assert.doesNotMatch(results.render(data, { t: key => key }), /<th scope="col">GP<\/th>/);
});

test('individual podium and top ten use local avatars only', () => {
  const data = ready(false);
  data.participants = [1,2,3,4].map(id => ({ id, displayName:'Player '+id,
    user:{ avatarUrl: id===2 ? 'https://example.com/remote' : '/api/users/'+id+'/avatar?v=983aac' } }));
  Object.assign(data.tournament, { status:'completed', finalResults:data.participants.map(p => ({rank:p.id,participantId:p.id})) });
  const html = results.render(data, {t:key=>key});
  assert.equal(html.match(/\/api\/users\/1\/avatar/g).length, 2);
  assert.equal(html.match(/\/api\/users\/4\/avatar/g).length, 1);
  assert.doesNotMatch(html,/example\.com/);
  assert.equal(results.buildModel(data).entries[1].initials, 'P');
});
