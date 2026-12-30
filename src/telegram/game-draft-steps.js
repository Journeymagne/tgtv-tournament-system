// Pure button workflow. Values come from the website's dictionaries and scoring.
const { ValidationError } = require('../http/io');
const { calculateApprovedOps, calculateSubmittedResult } = require('../domain/scoring');
const { needsApl } = require('../../public/match-rules');
const { scoringFactions } = require('../domain/tournaments/factions');
const { classifiedTeams, isClassified } = require('../../public/entity-links');
const { KILL_TEAMS } = require('../domain/kill-teams');
const { opsForGame, killzoneOptions } = require('../../public/game-data');
const { validLayout, layoutChoices } = require('../../public/map-catalog');
const digits = Array.from({ length: 10 }, (_, index) => index);
const scoreFields = ['crit', 'tac', 'kill', 'primary'];
// Telegram keyboards already sent to players address edit fields by position.
const scoreEditOrder = ['crit', 'kill', 'tac', 'primary'];
const copy = value => structuredClone(value);
const playerId = player => player.resultKey ?? player.id;
function factions(game, player) {
  const registered = player.factions?.length ? player.factions : player.faction ? [player.faction] : [];
  return game.tournament?.classifiedOnly ? registered.filter(isClassified) : registered;
}
const lockedMission = game => Boolean(game.teamTournamentGame?.missionLocked);
const assignedMission = game => game.teamTournamentGame?.mission || game.tournamentMatch?.mission || null;

function descriptor(field, id = null, extra = false) {
  return { field, playerId: id, labelKey: `gameDraft.field.${field}`, extra };
}
function openField(game, { playerId, field }) {
  const choice = game.revealedChoices?.[playerId];
  return !choice || choice.passed || !['primary', 'tacOp', 'faction'].includes(field);
}
function baseFields(game, order = scoreFields) {
  return game.players.flatMap(player => [...order.map(field => descriptor(field, playerId(player))),
    ...(factions(game, player).length > 1 ? [descriptor('faction', playerId(player))] : [])]).filter(field => openField(game, field));
}
function extraFields(game) {
  return [...game.players.flatMap(player => [descriptor('tacOp', playerId(player), true),
    ...(!factions(game, player).length ? [descriptor('faction', playerId(player), true)] : [])]),
  ...(!lockedMission(game) ? ['killzone', 'critOp', 'layout'].map(field => descriptor(field, null, true)) : [])].filter(field => openField(game, field));
}
const key = field => `${field.playerId ?? ''}:${field.field}`;
function valueFor(state, field) {
  if (['aplTens', 'aplOnes'].includes(field.field)) return state.answers.aplDigits?.[field.playerId]?.[field.field === 'aplTens' ? 0 : 1];
  if (field.playerId !== null) return state.answers.scores[field.playerId]?.[field.field];
  if (['killzone', 'critOp', 'layout'].includes(field.field)) return state.answers.killzone?.[field.field];
  return state.answers[field.field];
}
function completeBase(game, state) {
  return baseFields(game).every(field => state.answered[key(field)]);
}
function tieFields(game, state) {
  if (!completeBase(game, state) || (game.sourceType === 'team_match_game' && !game.tournament?.requireMatchTiebreakers)) return [];
  const [a, b] = game.players.map(playerId);
  const allowed = scoringFactions(game.tournament, game.players);
  const sa = calculateApprovedOps(state.answers.scores[a], allowed[0]);
  const sb = calculateApprovedOps(state.answers.scores[b], allowed[1]);
  if (sa.total !== sb.total) return [];
  const forced = game.tournament?.requireMatchTiebreakers || game.tournament?.format === 'single_elimination';
  const fields = forced ? [] : [descriptor('tie')];
  if (!forced && !state.answers.tie) return fields;
  if (!needsApl(sa, sb)) return fields;
  const aplFields = [a, b].flatMap(id => [descriptor('aplTens', id), descriptor('aplOnes', id)]);
  fields.push(...aplFields);
  if (!aplFields.every(field => state.answered[key(field)])) return fields;
  const apl = Object.fromEntries([a, b].map(id => [id, state.answers.aplDigits[id][0] * 10 + state.answers.aplDigits[id][1]]));
  if (apl[a] !== apl[b]) return fields;
  if (game.tournament?.fifthTurn) {
    fields.push(descriptor('fifthTurnResult'));
    if (state.answers.fifthTurnResult !== 'draw') return fields;
  }
  fields.push(descriptor('rollOffWinnerId'));
  return fields;
}
function fields(game, state) { return [...baseFields(game, scoreEditOrder), ...tieFields(game, state), ...extraFields(game)]; }
function choicesFor(game, state, field) {
  const player = game.players.find(item => playerId(item) === field.playerId);
  let values;
  if (['crit', 'kill', 'tac'].includes(field.field)) values = [0, 1, 2, 3, 4, 5, 6];
  else if (field.field === 'primary') values = ['crit', 'kill', 'tac'];
  else if (field.field === 'faction') {
    const registered = factions(game, player);
    values = registered.length ? registered : ['', ...(game.tournament?.classifiedOnly ? classifiedTeams : KILL_TEAMS)];
  } else if (field.field === 'tacOp') values = ['', ...opsForGame(game).tacOpOptions];
  else if (field.field === 'killzone') values = ['', ...killzoneOptions];
  else if (field.field === 'critOp') values = ['', ...opsForGame(game).critOpOptions];
  else if (field.field === 'layout') return [
    { value: null, labelKey: 'gameDraft.unset' },
    ...layoutChoices(state.answers.killzone?.killzone).map(map => ({ value: map.slot, labelKey: null, label: map.label || map.number }))
  ];
  else if (field.field === 'tie') values = [false, true];
  else if (['aplTens', 'aplOnes'].includes(field.field)) values = digits;
  else if (field.field === 'fifthTurnResult') values = [...game.players.map(playerId), 'draw'];
  else if (field.field === 'rollOffWinnerId') values = game.players.map(playerId);
  else throw new ValidationError('Invalid draft field');
  return values.map(value => ({ value, labelKey: value === '' || value === null ? 'gameDraft.unset' :
    field.field === 'tie' ? `gameDraft.tie.${value ? 'resolve' : 'draw'}` :
    field.field === 'primary' ? `gameDraft.primary.${value}` : null }));
}
function settle(game, state) {
  const next = [...baseFields(game), ...tieFields(game, state)].find(field => !state.answered[key(field)]);
  state.screen = next ? 'choice' : 'summary';
  state.field = next || null;
}
function createState(game, mode = 'submit') {
  if (!['submit', 'confirm', 'reject'].includes(mode) || game.players?.length !== 2) throw new ValidationError('Invalid draft context');
  const pending = game.pendingResult?.result;
  const answers = { scores: {}, killzone: copy(lockedMission(game) ? assignedMission(game) || {} : pending?.killzone || assignedMission(game) || {}), aplDigits: {} };
  for (const player of game.players) {
    const id = playerId(player);
    const prior = pending?.scores?.[id] || {};
    answers.scores[id] = Object.fromEntries(['crit', 'kill', 'tac', 'primary', 'faction', 'tacOp'].filter(field => prior[field] !== undefined).map(field => [field, prior[field]]));
    const registered = factions(game, player);
    if (registered.length === 1) answers.scores[id].faction = registered[0];
    const choice = game.revealedChoices?.[id];
    if (choice && !choice.passed) {
      for (const field of ['primary', 'faction', 'tacOp']) answers.scores[id][field] = choice[field];
    }
  }
  const state = { mode, screen: mode === 'submit' ? 'choice' : 'review', field: null, answers, answered: {}, history: [] };
  if (mode === 'submit') settle(game, state);
  return state;
}
function resultBody(game, state) {
  if (state.mode !== 'submit' || !completeBase(game, state) ||
      tieFields(game, state).some(field => !state.answered[key(field)])) throw new ValidationError('Draft answers are incomplete');
  const [a, b] = game.players.map(playerId);
  const enabled = game.tournament?.requireMatchTiebreakers === true ||
    (game.sourceType !== 'team_match_game' && (state.answers.tie === true || game.tournament?.format === 'single_elimination'));
  const apl = Object.fromEntries([a, b].map(id => [id, (state.answers.aplDigits[id]?.[0] || 0) * 10 + (state.answers.aplDigits[id]?.[1] || 0)]));
  const body = { scores: copy(state.answers.scores), killzone: copy(lockedMission(game) ? assignedMission(game) || {} : state.answers.killzone),
    tiebreakers: { enabled, apl, ...(game.tournament?.fifthTurn && { fifthTurnResult: state.answers.fifthTurnResult }), rollOffWinnerId: state.answers.rollOffWinnerId || null } };
  // Shared validators also check optional map values and all result bounds.
  calculateSubmittedResult(body, a, b, opsForGame(game), scoringFactions(game.tournament, game.players), game.tournament);
  return body;
}
function view(game, state) {
  const editableFields = state.mode === 'submit' && !['saved', 'cancelled'].includes(state.screen)
    ? fields(game, state).map(field => ({ ...field, value: valueFor(state, field) ?? null })) : [];
  const prompts = baseFields(game);
  const stepOrder = scoreFields.includes(state.field?.field) ? prompts : editableFields;
  const step = state.screen === 'choice' && state.field ? { ...state.field, value: valueFor(state, state.field) ?? null,
    index: stepOrder.findIndex(field => key(field) === key(state.field)), total: prompts.length } : null;
  let result = state.mode === 'submit' ? null : game.pendingResult?.result || null;
  if (state.mode === 'submit' && completeBase(game, state) && !tieFields(game, state).some(field => !state.answered[key(field)])) {
    const [a, b] = game.players.map(playerId);
    result = calculateSubmittedResult(resultBody(game, state), a, b, opsForGame(game), scoringFactions(game.tournament, game.players), game.tournament);
  }
  return { screen: state.screen, step, choices: step ? choicesFor(game, state, step) : [], editableFields,
    summary: { result, confirmationRequired: game.confirmationRequired ?? true } };
}
function transition(game, original, event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) throw new ValidationError('Invalid draft event');
  const state = copy(original);
  if (['saved', 'cancelled'].includes(state.screen)) throw new ValidationError('Draft is closed');
  if (event.type === 'cancel') { state.screen = 'cancelled'; state.field = null; return state; }
  if (event.type === 'back') {
    if (state.screen === 'extras') { state.screen = 'summary'; state.field = null; return state; }
    if (state.screen === 'choice' && state.field?.extra) { state.screen = 'extras'; state.field = null; return state; }
    const navigation = state.history.pop();
    if (navigation) Object.assign(state, navigation);
    return state;
  }
  const remember = () => {
    state.history.push({ screen: state.screen, field: copy(state.field) });
    if (state.history.length > 64) state.history.shift();
  };
  if (event.type === 'extras' && state.mode === 'submit' && state.screen === 'summary') {
    remember(); state.screen = 'extras'; state.field = null; return state;
  }
  if (event.type === 'edit' && state.mode === 'submit' && ['summary', 'extras'].includes(state.screen)) {
    const editable = fields(game, state);
    if (!Number.isSafeInteger(event.index) || !editable[event.index]) throw new ValidationError('Invalid draft field index');
    remember(); state.screen = 'choice'; state.field = editable[event.index]; return state;
  }
  if (event.type !== 'choose' || state.mode !== 'submit' || state.screen !== 'choice' || !state.field) throw new ValidationError('Invalid draft action');
  const choices = choicesFor(game, state, state.field);
  if (!Number.isSafeInteger(event.index) || !choices[event.index]) throw new ValidationError('Invalid draft choice index');
  remember();
  const { field, playerId: id, extra } = state.field;
  const value = choices[event.index].value;
  if (scoreFields.includes(field) && value !== valueFor(state, state.field)) {
    for (const item of ['tie', 'fifthTurnResult', 'rollOffWinnerId']) { delete state.answers[item]; delete state.answered[key(descriptor(item))]; }
    state.answers.aplDigits = {};
    for (const player of game.players) for (const part of ['aplTens', 'aplOnes']) delete state.answered[key(descriptor(part, playerId(player)))];
  }
  if (['aplTens', 'aplOnes'].includes(field)) {
    state.answers.aplDigits[id] ||= [];
    state.answers.aplDigits[id][field === 'aplTens' ? 0 : 1] = value;
    for (const item of ['fifthTurnResult', 'rollOffWinnerId']) { delete state.answers[item]; delete state.answered[key(descriptor(item))]; }
  } else if (field === 'fifthTurnResult') {
    state.answers.fifthTurnResult = value;
    delete state.answers.rollOffWinnerId; delete state.answered[key(descriptor('rollOffWinnerId'))];
  } else if (id !== null) state.answers.scores[id][field] = value;
  else if (['killzone', 'critOp', 'layout'].includes(field)) {
    state.answers.killzone[field] = value;
    if (field === 'killzone' && state.answers.killzone.layout && !validLayout(value, state.answers.killzone.layout)) state.answers.killzone.layout = null;
  } else state.answers[field] = value;
  state.answered[key(state.field)] = true;
  if (extra) { state.screen = 'extras'; state.field = null; }
  else settle(game, state);
  return state;
}

module.exports = { createState, transition, view, resultBody, scoreFields };
