const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../../public/app.js'), 'utf8');
const admin = fs.readFileSync(path.join(__dirname, '../../public/admin.js'), 'utf8');
function sourceOf(source, name) {
  const value = source.match(new RegExp(`function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`))?.[0];
  assert.ok(value, name);
  return value;
}
test('completed events expose the separate tiebreaker form only with the server permission', () => {
  const render = new Function('state', 't', 'adminTournamentSetupForm', 'adminTournamentSetupPanel', 'adminLiveTiebreakersForm',
    `${sourceOf(admin, 'adminTournamentSettingsContent')}; return adminTournamentSettingsContent;`)(
    { tournamentSetupTab: 'tiebreakers' }, key => key, () => '', (_, __, html) => html, () => 'live-order-form');
  for (const status of ['in_progress', 'completed', 'cancelled']) {
    for (const allowed of [false, true]) {
      const html = render({ tournament: { status, viewer: { canChangeCompletedTiebreakers: allowed } } });
      assert.equal(html.includes('live-order-form'), status === 'in_progress' || (status === 'completed' && allowed));
    }
  }
});

test('reordering published tiebreakers requires confirmation, sends the reviewed revision and shows the refreshed table', async () => {
  const tournament = { id: 10, status: 'completed', updatedAt: 'initial', tiebreakerOrder: ['buchholz', 'total_vp'] };
  const state = { adminTournamentDetail: { tournament, standingsRevision: 'reviewed' } };
  const selects = tournament.tiebreakerOrder.map(value => ({ value }));
  const button = { textContent: 'Recalculate' }, status = { dataset: {} }, events = {}, calls = [];
  const form = { elements: { customIndividualTiebreakers: { checked: true } }, isConnected: true, dataset: {},
    querySelectorAll: () => selects, querySelector: selector => selector.startsWith('button') ? button : status };
  let accepted = false, rendered = 0;
  const wire = new Function('state','document','wireTournamentTiebreakerHelp','onLive','t','confirmAction','api','renderTournaments','setMessage','adminLabel',
    `${sourceOf(admin, 'wireAdminTournamentTiebreakers')}; return wireAdminTournamentTiebreakers;`)(
    state, { querySelector: () => form }, () => {}, (_, name, fn) => { events[name] = fn; }, key => key,
    async opts => { assert.equal(opts.danger, true); return accepted; },
    async (...args) => { calls.push(args); return { tournament, standingsRevision: 'new' }; },
    () => { rendered++; }, () => {}, ru => ru);
  wire();
  assert.ok(button.disabled);
  assert.ok(selects.every(select => !select.disabled));
  selects[0].value = 'total_vp';
  events.change({ target: selects[0] });
  assert.equal(selects[1].value, 'buchholz');
  await events.submit({ preventDefault() {} });
  assert.equal(calls.length, 0);
  assert.ok(!button.disabled);
  accepted = true;
  await events.submit({ preventDefault() {} });
  assert.deepEqual(calls, [['/api/admin/tournaments/10/standings/recalculate', { method: 'POST', body: {
    tiebreakerOrder: ['total_vp', 'buchholz'], expectedUpdatedAt: 'initial', replacePublished: true, standingsRevision: 'reviewed'
  } }]]);
  assert.equal(state.adminTournamentDetail.standingsRevision, 'new');
  assert.equal(state.tournamentInfoTab, 'standings');
  assert.equal(rendered, 1);
});

test('all team formats share checkbox and priority controls, with WTC Doubles fixed', () => {
  const render = new Function('t', 'adminLabel', 'teamTiebreakerColumns', 'doublesTiebreakerDefaults', 'teamTiebreakerDefaults',
    `${sourceOf(app, 'teamTournamentTiebreakerFields')}; return teamTournamentTiebreakerFields;`)(key => key, ru => ru,
      { individual_wins: ['individualWins', 'wins'], strength_of_schedule: ['strengthOfSchedule', 'sos'], total_vp: ['totalVp', 'vp'], vp_diff: ['vpDiff', 'diff'], total_primary: ['totalPrimary', 'primary'] },
      ['strength_of_schedule', 'total_vp'], ['individual_wins', 'vp_diff', 'total_vp']);
  for (const [pairingType, count] of [['shield_sword', 4], ['sword_shield_classic', 4], ['doubles', 3], ['wtc_doubles', 3]]) {
    const html = render({ pairingType, id: 1 });
    assert.match(html, /data-standings-tiebreakers/);
    assert.match(html, /name="customTeamTiebreakers"/);
    assert.equal((html.match(/<select /g) || []).length, count);
    assert.equal(html.includes('value="total_primary"'), pairingType !== 'wtc_doubles');
    assert.ok(!html.includes('value="total_primary" selected'));
    if (pairingType === 'wtc_doubles') {
      assert.match(html, /checked disabled/);
      assert.equal((html.match(/disabled aria-readonly="true"/g) || []).length, 3);
      assert.match(html, />VP \+ Tac Op</);
    }
  }
});
test('individual creation form preselects the default priorities and respects existing settings', () => {
  const render = new Function('TGTVTournamentResults', 't', 'tournamentTiebreakerHeading', 'tournamentTiebreakerSelects',
    `${sourceOf(app, 'tournamentIndividualTiebreakerFields')}; return tournamentIndividualTiebreakerFields;`)(
    require('../../public/tournament-results'), key => key, () => '', order => JSON.stringify(order));
  const form = render({});
  assert.match(form, /name="customIndividualTiebreakers" checked/);
  assert.ok(form.includes('["head_to_head","strength_of_schedule","total_vp","vp_diff"]'));
  assert.ok(render({ id: 1, tiebreakerOrder: ['total_primary'] }).includes('["total_primary"]'));
  for (const tournament of [{ id: 2 }, { id: 3, tiebreakerOrder: [] }]) {
    assert.doesNotMatch(render(tournament), /checked/);
    assert.ok(render(tournament).includes('[]'));
  }
});

test('custom-order checkbox hides and disables fields consistently without unlocking fixed formats', () => {
  const sync = new Function(`${sourceOf(app, 'syncTournamentTiebreakerFields')}; return syncTournamentTiebreakerFields;`)();
  const checkbox = { checked: false }, list = {}, selects = [{}, {}];
  const block = { dataset: {}, closest: () => null, querySelector: selector => selector.startsWith('input') ? checkbox : list,
    querySelectorAll: () => selects };
  const form = { querySelectorAll: () => [block] };
  sync(form);
  assert.equal(list.hidden, true); assert.ok(selects.every(select => select.disabled));
  checkbox.checked = true; sync(form);
  assert.equal(list.hidden, false); assert.ok(selects.every(select => !select.disabled));
  block.dataset.tiebreakerFixed = '1'; sync(form);
  assert.equal(checkbox.disabled, true); assert.ok(selects.every(select => select.disabled));
});
test('disabling individual custom order submits an empty order even though its fields are disabled', () => {
  const collect = new Function('setFormValue', `${sourceOf(admin, 'adminTournamentBodyFromForm')}; return adminTournamentBodyFromForm;`)(() => {});
  const body = collect({ dataset: {}, elements: { participantMode: { value: 'individual', disabled: true },
    customIndividualTiebreakers: { checked: false, disabled: false } }, querySelectorAll: () => [] });
  assert.deepEqual(body.tiebreakerOrder, []);
});

test('a running Swiss tournament submits its round count although the format select is locked', () => {
  const collect = new Function('setFormValue', `${sourceOf(admin, 'adminTournamentBodyFromForm')}; return adminTournamentBodyFromForm;`)(() => {});
  const body = (format, disabled) => collect({ dataset: {}, elements: { participantMode: { value: 'individual', disabled: true },
    format: { value: format, disabled: true }, swissRoundCount: { value: '5', disabled } }, querySelectorAll: () => [] });
  assert.equal(body('swiss', false).swissRoundCount, 5);
  assert.equal(Object.hasOwn(body('swiss', true), 'swissRoundCount'), false);
  assert.equal(Object.hasOwn(body('single_elimination', false), 'swissRoundCount'), false);
});
