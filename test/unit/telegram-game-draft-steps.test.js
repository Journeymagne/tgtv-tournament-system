const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const scoring = require('../../src/domain/scoring');
const filename = path.resolve(__dirname, '../../src/telegram/game-draft-steps.js');
// Keep RED at named behavior assertions, rather than a module-loader failure.
const engine = fs.existsSync(filename) ? require(filename) : {};

function game(changes = {}) {
  return { id: 19, status: 'open', sourceType: 'challenge', playerIds: [11, 22],
    players: [{ id: 11, userId: 11, name: 'Alpha', factions: ['Kasrkin'] },
      { id: 22, userId: 22, name: 'Bravo', factions: ['Legionaries'] }],
    resultPermissions: { canSubmit: true, canReview: false }, ...changes };
}
function start(context = game(), mode = 'submit') {
  assert.equal(typeof engine.createState, 'function', 'step engine creates explicit unanswered fields');
  return { context, state: engine.createState(context, mode) };
}
function view(flow) { return engine.view(flow.context, flow.state); }
function event(flow, input) { flow.state = engine.transition(flow.context, flow.state, input); return view(flow); }
function choose(flow, value) {
  const current = view(flow);
  const index = current.choices.findIndex(choice => choice.value === value);
  assert.notEqual(index, -1, `choice ${JSON.stringify(value)} offered for ${current.step?.field}`);
  return event(flow, { type: 'choose', index });
}
function scores(flow, a = [6, 5, 4, 'crit'], b = [2, 1, 3, 'kill']) {
  for (const value of [...a, ...b]) choose(flow, value);
  return view(flow);
}

test('button result steps never turn unset scores into zero and require both primary selections', () => {
  const flow = start();
  assert.equal(view(flow).screen, 'choice');
  assert.equal(view(flow).step.field, 'crit');
  assert.equal(view(flow).step.playerId, 11);
  assert.deepEqual(view(flow).choices.map(choice => choice.value), [0, 1, 2, 3, 4, 5, 6]);
  assert.throws(() => engine.resultBody(flow.context, flow.state), /incomplete|answer|required/i);
  scores(flow);
  assert.equal(view(flow).screen, 'summary');
  const body = engine.resultBody(flow.context, flow.state);
  assert.deepEqual(scoring.calculateSubmittedResult(body, 11, 22).scores[11],
    scoring.calculateApprovedOps({ crit: 6, kill: 4, tac: 5, primary: 'crit', faction: 'Kasrkin' }));
});

test('a tournament draft carries the registered Studio faction through score preview and submission', () => {
  const faction = 'studio:c76ff612-9ca5-483b-867c-6822513abf3f:Studio player team';
  const context = game({ sourceType: 'tournament_match', tournament: { customAllowed: true } });
  context.players[0].factions = [faction];
  const flow = start(context);
  const result = scores(flow).summary.result;
  assert.equal(result.scores[11].faction, faction);
  assert.equal(engine.resultBody(context, flow.state).scores[11].faction, faction);
});

test('Back and field editing retain answers while invalid choice indices do not change state', () => {
  const flow = start();
  choose(flow, 4);
  event(flow, { type: 'back' });
  assert.equal(view(flow).step.field, 'crit');
  assert.equal(view(flow).step.value, 4);
  const original = structuredClone(flow.state);
  for (const index of [-1, 7, 1.5, '1', NaN]) {
    assert.throws(() => engine.transition(flow.context, flow.state, { type: 'choose', index }));
    assert.deepEqual(flow.state, original);
  }
  choose(flow, 4);
  for (const value of [5, 4, 'crit', 2, 1, 3, 'kill']) choose(flow, value);
  // A previously sent summary used edit:1 for the first player's Kill Op.
  event(flow, { type: 'edit', index: 1 });
  assert.equal(view(flow).step.field, 'kill');
  assert.equal(view(flow).step.value, 4);
  choose(flow, 6);
  assert.equal(view(flow).screen, 'summary');
  assert.equal(engine.resultBody(flow.context, flow.state).scores[11].kill, 6);
  event(flow, { type: 'cancel' });
  assert.equal(view(flow).screen, 'cancelled');
});

test('only multiple registered factions add a required faction step, including proxy result keys', () => {
  const context = game({ playerIds: [-71, 22], players: [
    { id: -71, resultKey: -71, userId: null, isProxy: true, name: 'Guest', factions: ['Kasrkin', 'Legionaries'] },
    { id: 22, userId: 22, name: 'Bravo', factions: ['Legionaries'] }
  ] });
  const flow = start(context);
  for (const value of [6, 5, 4, 'crit']) choose(flow, value);
  assert.equal(view(flow).step.field, 'faction');
  assert.deepEqual(view(flow).choices.map(choice => choice.value), ['Kasrkin', 'Legionaries']);
  choose(flow, 'Kasrkin');
  for (const value of [2, 1, 3, 'kill']) choose(flow, value);
  assert.equal(engine.resultBody(context, flow.state).scores[-71].faction, 'Kasrkin');
});

test('ordinary ties explicitly allow a draw while elimination ties require APL and roll-off only after equal criteria', () => {
  const ordinary = start();
  scores(ordinary, [0, 0, 0, 'crit'], [0, 0, 0, 'crit']);
  assert.equal(view(ordinary).step.field, 'tie');
  choose(ordinary, false);
  assert.equal(view(ordinary).screen, 'summary');
  assert.equal(scoring.calculateSubmittedResult(engine.resultBody(ordinary.context, ordinary.state), 11, 22).winnerId, null);

  const knockout = start(game({ sourceType: 'tournament_match', tournament: { format: 'single_elimination', status: 'in_progress' } }));
  scores(knockout, [0, 0, 0, 'crit'], [0, 0, 0, 'crit']);
  assert.equal(view(knockout).step.field, 'aplTens');
  for (const value of [9, 9, 9, 9]) choose(knockout, value);
  assert.equal(view(knockout).step.field, 'rollOffWinnerId');
  choose(knockout, 22);
  const body = engine.resultBody(knockout.context, knockout.state);
  assert.equal(body.tiebreakers.apl[11], 99);
  assert.equal(body.tiebreakers.apl[22], 99);
  assert.equal(scoring.calculateSubmittedResult(body, 11, 22).tiebreakers.decidedBy, 'rollOff');
});

test('turn five is offered only after equal APL, with a roll-off only for a second draw', () => {
  const flow = start(game({ sourceType: 'team_match_game', tournament: { requireMatchTiebreakers: true, fifthTurn: true } }));
  scores(flow, [2, 2, 2, 'crit'], [2, 2, 2, 'crit']);
  for (const value of [0, 5, 0, 5]) choose(flow, value);
  assert.equal(view(flow).step.field, 'fifthTurnResult');
  assert.deepEqual(view(flow).choices.map(choice => choice.value), [11, 22, 'draw']);
  assert.throws(() => engine.resultBody(flow.context, flow.state), /incomplete/);
  assert.equal(choose(flow, 'draw').step.field, 'rollOffWinnerId');
  const roll = choose(flow, 22).summary.result;
  assert.equal(roll.tiebreakers.decidedBy, 'rollOff');
  const index = view(flow).editableFields.findIndex(field => field.field === 'fifthTurnResult');
  event(flow, { type: 'edit', index });
  const result = choose(flow, 11).summary.result;
  assert.equal(result.tiebreakers.decidedBy, 'fifthTurn');
  assert.equal(result.winnerId, 11);
  assert.equal(engine.resultBody(flow.context, flow.state).tiebreakers.rollOffWinnerId, null);
});

test('required Swiss tiebreakers skip the draw choice and apply only on equal VP, including team games', () => {
  for (const sourceType of ['tournament_match', 'team_match_game']) {
    const context = game({ sourceType, tournament: { format: 'swiss', requireMatchTiebreakers: true } });
    const tie = start(context);
    scores(tie, [1, 1, 1, 'crit'], [1, 1, 1, 'crit']);
    assert.equal(view(tie).step.field, 'aplTens');
    for (const value of [0, 2, 0, 4]) choose(tie, value);
    const body = engine.resultBody(context, tie.state);
    assert.equal(scoring.calculateSubmittedResult(body, 11, 22).winnerId, 22);
    const unequal = start(context);
    scores(unequal);
    assert.equal(view(unequal).screen, 'summary');
    assert.equal(scoring.calculateSubmittedResult(engine.resultBody(context, unequal.state), 11, 22).tiebreakers, null);
  }
});

test('unequal earlier tie criteria avoid requesting irrelevant APL or roll-off', () => {
  const flow = start(game({ sourceType: 'tournament_match', tournament: { format: 'single_elimination', status: 'in_progress' } }));
  scores(flow, [4, 0, 0, 'crit'], [2, 0, 3, 'crit']);
  assert.equal(view(flow).screen, 'summary');
  assert.equal(scoring.calculateSubmittedResult(engine.resultBody(flow.context, flow.state), 11, 22).tiebreakers.decidedBy, 'primary');
});

test('review modes show the existing pending score and never offer score choices', () => {
  for (const mode of ['confirm', 'reject']) {
    const context = game({ status: 'pending_confirmation', pendingResult: { submittedBy: 22,
      result: { scores: { 11: { crit: 6, kill: 4, tac: 5, primary: 'crit' }, 22: { crit: 1, kill: 2, tac: 3, primary: 'kill' } } } } });
    const flow = start(context, mode);
    assert.equal(view(flow).screen, 'review');
    assert.deepEqual(view(flow).summary.result, context.pendingResult.result);
    assert.deepEqual(view(flow).choices, []);
    assert.deepEqual(view(flow).editableFields, []);
    assert.throws(() => engine.transition(context, flow.state, { type: 'choose', index: 0 }));
  }
});

test('a player without a registered team can only pick Classified teams in restricted tournaments', () => {
  const context = game({ sourceType: 'tournament_match', tournament: { classifiedOnly: true } });
  context.players[0].factions = [];
  context.players[1].factions = ['Ratlings'];
  const flow = start(context);
  scores(flow);
  event(flow, { type: 'extras' });
  const index = view(flow).editableFields.findIndex(field => field.field === 'faction');
  event(flow, { type: 'edit', index });
  const teams = view(flow).choices.map(choice => choice.value);
  assert.ok(teams.includes('Inquisitorial Agents'));
  assert.ok(!teams.includes('Kasrkin'));
  assert.ok(!teams.includes('Navy Breachers'));
  assert.ok(!teams.includes('Kommandos'));
});

test('the Classified picker skips rotated teams in an existing multi-team registration', () => {
  const context = game({ sourceType: 'tournament_match', tournament: { classifiedOnly: true } });
  context.players[0].factions = ['Kasrkin', 'Deathwatch', 'Ratlings'];
  context.players[1].factions = ['Navy Breachers', 'Scout Squad'];
  const flow = start(context);
  for (const value of [6, 5, 4, 'crit']) choose(flow, value);
  assert.deepEqual(view(flow).choices.map(choice => choice.value), ['Deathwatch', 'Ratlings']);
  assert.equal(flow.state.answers.scores[22].faction, 'Scout Squad');
});

test('Extras uses canonical Tac Op and map dictionaries, preserves unset values and filters valid layouts', () => {
  const flow = start(); scores(flow);
  event(flow, { type: 'extras' });
  assert.equal(view(flow).screen, 'extras');
  let index = view(flow).editableFields.findIndex(field => field.field === 'tacOp' && field.playerId === 11);
  event(flow, { type: 'edit', index });
  assert.deepEqual(view(flow).choices.map(choice => choice.value), ['', ...require('../../public/game-data').tacOpOptions]);
  choose(flow, 'Plant Devices');
  index = view(flow).editableFields.findIndex(field => field.field === 'killzone');
  event(flow, { type: 'edit', index }); choose(flow, 'Gallowdark');
  index = view(flow).editableFields.findIndex(field => field.field === 'layout');
  event(flow, { type: 'edit', index });
  assert.ok(view(flow).choices.filter(choice => choice.value !== null).every(choice => require('../../public/map-catalog').validLayout('Gallowdark', choice.value)));
  choose(flow, 1); event(flow, { type: 'back' });
  assert.equal(view(flow).screen, 'summary');
  const body = engine.resultBody(flow.context, flow.state);
  assert.equal(body.scores[11].tacOp, 'Plant Devices'); assert.equal(body.killzone.layout, 1);
  assert.equal(body.scores[22].tacOp, undefined, 'unset optional value remains unset');
});

test('locked team mission cannot be edited and team ties never enable individual tiebreakers', () => {
  const mission = { killzone: 'Gallowdark', critOp: 'Secure', layout: 1 };
  const flow = start(game({ sourceType: 'team_match_game', teamTournamentGame: { missionLocked: true, mission } }));
  scores(flow, [0, 0, 0, 'crit'], [0, 0, 0, 'crit']);
  assert.equal(view(flow).screen, 'summary');
  event(flow, { type: 'extras' });
  assert.ok(!view(flow).editableFields.some(field => ['killzone', 'critOp', 'layout'].includes(field.field)));
  const body = engine.resultBody(flow.context, flow.state);
  assert.deepEqual(body.killzone, mission); assert.equal(body.tiebreakers.enabled, false);
});
