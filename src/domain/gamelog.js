const { HttpError } = require("../http/io");
const { approvedOpsPacks, opsForGame, ratingSeasons, currentRatingSeason, venueModeOptions, DEFAULT_APPROVED_OPS } = require("../../public/game-data");
const { editionName } = require("../../public/map-catalog");
const customTeams = require("../../public/custom-kill-teams");
const { KILLZONES, requireKillTeam } = require("./kill-teams");
const { factionKey, scoreTeam } = require("./kill-team-statistics");
const { calculateApprovedOps } = require("./scoring");
const { playerStatistics, playerRows, group, operations, tacOpIdentity } = require("./player-statistics");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NOTE = 2000;
const OPS = ["crit", "tac", "kill"];
const VENUES = venueModeOptions.map(option => option.key);
const SOURCES = { tournament: ["tournament_match", "team_match_game"], challenge: ["challenge"], table: ["table_game"], manual: ["manual"] };
// A best operation needs three games. The average is pulled towards the
// player's overall average with the weight of five games, so three lucky games
// do not beat twenty steady ones.
const BEST_MIN_GAMES = 3;
const PRIOR_GAMES = 5;

const bad = message => { throw new HttpError(400, message); };
const object = value => value && typeof value === "object" && !Array.isArray(value);
const validId = value => typeof value === "string" && UUID.test(value);
const rounded = value => Math.round(value * 10) / 10;

// Old tournaments may have the team in the registration only.
const companionTeam = (row, key, faction, registered) => ({ faction: faction || registered || "",
  teamFromRegistration: Boolean(registered && !faction && !scoreTeam(row.result.scores?.[key] || {})) });

// The player may name the own team only where the tournament system has none.
// The entry stays in the private log and never reaches the public profile.
function ownTeam(row) {
  const team = companionTeam(row, row.own_key, row.own_faction, row.own_registered_team);
  const editable = !team.faction && !scoreTeam(row.result.scores?.[row.own_key] || {});
  return { editable, team: editable && row.entered_team ? { ...team, faction: row.entered_team } : team };
}

// Both sources become the game view that the profile statistics already read.
function companionGame(row) {
  const own = ownTeam(row);
  return {
    teamEditable: own.editable, ranked: row.ranked,
    id: "c" + row.game_id, gameId: row.game_id, sourceType: row.source_type, venueMode: row.venue_mode,
    status: "completed", submittedAt: row.played_at.toISOString(), approvedOpsId: row.approved_ops_id,
    result: row.result, note: row.note || "",
    tournament: row.tournament_id ? { id: row.tournament_id, slug: row.tournament_slug, name: row.tournament_name,
      round: row.round_number } : null,
    players: [
      { id: row.own_key, userId: row.user_id, ...own.team },
      ...(row.opponent_key == null ? [] : [{ id: row.opponent_key, userId: row.opponent_user_id,
        hasProfile: Boolean(row.opponent_user_id), name: row.opponent_name || "",
        ...companionTeam(row, row.opponent_key, row.opponent_faction, row.opponent_registered_team) }])
    ]
  };
}

function manualGame(row) {
  const own = calculateApprovedOps({ crit: row.crit, tac: row.tac, kill: row.kill, primary: row.primary_op,
    faction: row.team, tacOp: row.tac_op });
  const difference = own.total - row.opponent_score;
  return {
    id: "m" + row.id, manualId: row.id, sourceType: "manual", venueMode: row.venue_mode, status: "completed",
    // Noon in Yerevan keeps the chosen day in every season comparison. A game
    // without a date is listed by the moment it was added.
    submittedAt: (row.played_on ? new Date(row.played_on + "T12:00:00+04:00") : row.created_at).toISOString(),
    playedOn: row.played_on, undated: !row.played_on,
    approvedOpsId: row.approved_ops_id, note: row.note, revision: row.revision, tournament: null,
    result: {
      winnerId: difference > 0 ? 1 : difference < 0 ? 2 : null,
      scores: { 1: own, 2: { total: row.opponent_score, faction: row.opponent_team } },
      killzone: { killzone: row.killzone, critOp: row.crit_op, layout: null }
    },
    players: [
      { id: 1, userId: row.user_id, faction: row.team },
      { id: 2, userId: row.opponent_user_id, hasProfile: Boolean(row.opponent_user_id), name: row.opponent_name, faction: row.opponent_team }
    ]
  };
}

function text(value, label, max, { multiline = false } = {}) {
  if (value == null) return "";
  if (typeof value !== "string") bad(`Некорректное поле: ${label}.`);
  const result = multiline ? value.replace(/\r\n?/g, "\n").trim() : value.trim().replace(/\s+/g, " ");
  if (result.length > max) bad(`Слишком длинное поле «${label}»: не больше ${max} символов.`);
  return result;
}

function note(body) {
  if (!object(body) || Object.keys(body).some(key => !["note", "team"].includes(key))) bad("Некорректная заметка.");
  return { note: text(body.note, "Заметка", MAX_NOTE, { multiline: true }),
    // Without the field the saved team stays, an empty value clears it.
    ...(body.team === undefined ? {} : { team: body.team === "" ? "" : requireKillTeam(body.team) }) };
}

function playedDay(value, now) {
  const time = typeof value === "string" && DAY.test(value) ? Date.parse(value + "T00:00:00Z") : NaN;
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) bad("Укажите дату игры.");
  // One day of slack covers players whose local date is ahead of the server.
  if (time > now + 864e5) bad("Дата игры не может быть в будущем.");
  if (value < "2018-01-01") bad("Дата игры слишком ранняя.");
  return value;
}

function choice(value, options, message, required = false) {
  const result = text(value, "Выбор", 80);
  if ((result || required) && !options.includes(result)) bad(message);
  return result;
}

const MANUAL_FIELDS = ["playedOn", "venueMode", "approvedOpsId", "team", "opponentTeam", "opponentName", "opponentUserId", "killzone",
  "critOp", "tacOp", "crit", "tac", "kill", "primary", "opponentScore", "note"];

function manualPayload(body, { update = false, now = Date.now() } = {}) {
  const allowed = update ? [...MANUAL_FIELDS, "revision"] : MANUAL_FIELDS;
  if (!object(body) || Object.keys(body).some(key => !allowed.includes(key))) bad("Некорректные поля игры.");
  const venueMode = body.venueMode || "";
  if (venueMode && !VENUES.includes(venueMode)) bad("Выберите, где прошла игра: TTS или вживую.");
  const packId = body.approvedOpsId || DEFAULT_APPROVED_OPS;
  const pack = Object.hasOwn(approvedOpsPacks, packId) ? approvedOpsPacks[packId] : null;
  if (!pack) bad("Выберите набор Approved Ops.");
  const points = (value, max) => Number.isInteger(value) && value >= 0 && value <= max ? value
    : bad(max === 6 ? "Очки операции: целое число от 0 до 6." : "Счёт соперника: целое число от 0 до 21.");
  const opponentName = text(body.opponentName, "Соперник", 80);
  if (!opponentName) bad("Укажите имя соперника.");
  const opponentUserId = body.opponentUserId ?? null;
  if (opponentUserId !== null && !(Number.isInteger(opponentUserId) && opponentUserId > 0 && opponentUserId <= 2147483647)) bad("Некорректный игрок.");
  const team = value => value ? requireKillTeam(value) : "";
  if (!OPS.includes(body.primary)) bad("Выберите Primary.");
  return {
    playedOn: body.playedOn ? playedDay(body.playedOn, now) : null, venueMode, approvedOpsId: pack.id,
    team: team(body.team), opponentTeam: team(body.opponentTeam), opponentName, opponentUserId,
    killzone: choice(body.killzone, KILLZONES, "Выберите карту из списка."),
    critOp: choice(body.critOp, pack.critOpOptions, "Выберите Crit Op из этого набора.", true),
    tacOp: choice(body.tacOp, pack.tacOpOptions, "Выберите Tac Op из этого набора.", true),
    crit: points(body.crit, 6), tac: points(body.tac, 6), kill: points(body.kill, 6), primary: body.primary,
    opponentScore: points(body.opponentScore, 21), note: text(body.note, "Заметка", MAX_NOTE, { multiline: true }),
    ...(update ? { revision: revision(body.revision) } : {})
  };
}

function revision(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : bad("Укажите текущую версию игры.");
}

function filters(query) {
  const read = (name, options, message) => {
    const value = query.get(name) || "";
    if (value && !options.includes(value)) bad(message);
    return value;
  };
  return {
    venue: read("venue", VENUES, "Неизвестная площадка."),
    source: read("source", Object.keys(SOURCES), "Неизвестный источник."),
    rating: read("rating", ["ranked", "unranked"], "Неизвестный фильтр рейтинга."),
    season: read("season", ratingSeasons.map(season => season.id), "Неизвестный сезон."),
    team: String(query.get("team") || "").slice(0, 200)
  };
}

const seasonOf = game => game.undated ? "" : currentRatingSeason(game.submittedAt).id;
const sourceOf = game => Object.keys(SOURCES).find(key => SOURCES[key].includes(game.sourceType)) || "challenge";
const teamName = team => customTeams.parse(team)?.name || team;

// Statistics leave some games out of the team counts, but the log still shows
// which team was played in them.
function shownTeam(game, player, row) {
  return row.team || game.result.scores?.[player.id]?.faction || player.faction || "";
}

function entry(row, userId, { profile = false }) {
  const { game, opponent, score, opponentScore } = row;
  const own = game.players.find(player => player !== opponent && player.userId === userId);
  const technical = Boolean(game.result.technical);
  const side = value => {
    const detail = technical ? null : operations(value);
    return { total: Number.isFinite(value.total) ? value.total : null, ...(detail && {
      ...detail, primaryOp: value.primary || "", tacOp: String(value.tacOp || "").trim() }) };
  };
  const team = shownTeam(game, own, row);
  const opponentTeam = opponent ? row.opponentTeam || shownTeam(game, opponent, { team: "" }) : "";
  return {
    id: game.id, source: sourceOf(game), teamGame: game.sourceType === "team_match_game", rating: game.ranked ? "ranked" : "unranked",
    playedAt: game.undated ? null : game.submittedAt, venue: game.venueMode, approvedOpsId: opsForGame(game).id, season: seasonOf(game),
    outcome: row.outcome, technical, teamKey: factionKey(team), team: teamName(team),
    opponentTeamKey: factionKey(opponentTeam), opponentTeam: teamName(opponentTeam),
    teamFromRegistration: Boolean(own.teamFromRegistration), opponentTeamFromRegistration: Boolean(opponent?.teamFromRegistration),
    opponent: { name: opponent?.name || "", userId: opponent?.hasProfile === false ? null : opponent?.userId || null },
    own: side(score), other: side(opponentScore),
    killzone: editionName(game.result.killzone?.killzone || ""), layout: game.result.killzone?.layout || null,
    critOp: game.result.killzone?.critOp || "", tournament: game.tournament,
    ...(game.gameId && { gameId: game.gameId }),
    ...(!profile && { note: game.note, ...(game.manualId
      ? { manualId: game.manualId, revision: game.revision, playedOn: game.playedOn }
      : { teamEditable: game.teamEditable }) })
  };
}

const critOpIdentity = ({ game }) => {
  const name = String(game.result.killzone?.critOp || "").trim();
  return name ? { key: name, name } : null;
};
const primaryIdentity = ({ score }) => OPS.includes(score.primary) ? { key: score.primary, name: score.primary } : null;
const scoredBy = (rows, pick) => rows.map(row => ({ ...row, points: pick(row) }));

function operationTables(rows) {
  const detailed = rows.filter(row => row.counted && operations(row.score));
  return {
    critOps: group(scoredBy(detailed, row => row.score.crit), critOpIdentity),
    tacOps: group(scoredBy(detailed, row => row.score.tac), tacOpIdentity),
    primaries: group(scoredBy(detailed, row => operations(row.score).primary), primaryIdentity)
  };
}

function best(list) {
  const games = list.reduce((sum, item) => sum + item.games, 0);
  const average = list.reduce((sum, item) => sum + item.avgPoints * item.games, 0) / games;
  const weight = item => (item.games * item.avgPoints + PRIOR_GAMES * average) / (item.games + PRIOR_GAMES);
  const found = list.filter(item => item.games >= BEST_MIN_GAMES)
    .sort((a, b) => weight(b) - weight(a) || b.games - a.games || a.name.localeCompare(b.name))[0];
  return found ? { name: found.name, games: found.games, avgPoints: found.avgPoints } : null;
}

function averages(rows) {
  const detailed = rows.filter(row => row.counted).map(row => operations(row.score)).filter(Boolean);
  const mean = key => detailed.length ? rounded(detailed.reduce((sum, row) => sum + row[key], 0) / detailed.length) : null;
  return { games: detailed.length, crit: mean("crit"), tac: mean("tac"), kill: mean("kill"), primary: mean("primary") };
}

function bestOperations(tables) {
  return { critOp: best(tables.critOps), tacOp: best(tables.tacOps), primary: best(tables.primaries) };
}

function statistics(games, userId) {
  const profile = playerStatistics(games, userId);
  const rows = playerRows(games, userId);
  const teams = profile.teams.map(team => {
    const key = factionKey(team.value || team.name);
    const own = rows.filter(row => row.counted && factionKey(row.team) === key);
    const tables = operationTables(own);
    const { matchups } = playerStatistics(own.map(row => row.game), userId);
    return { ...team, own: averages(own), best: bestOperations(tables), matchups };
  });
  const months = new Map();
  for (const { game } of rows) {
    if (game.undated) continue;
    // Months follow Yerevan time, like the rating seasons.
    const month = new Date(Date.parse(game.submittedAt) + 4 * 36e5).toISOString().slice(0, 7);
    months.set(month, (months.get(month) || 0) + 1);
  }
  const { games: total, wins, draws, losses, score, bestStreak, recent, rivals } = profile;
  const tables = operationTables(rows);
  return { games: total, wins, draws, losses, score, bestStreak, recent, rivals, teams, own: averages(rows),
    best: bestOperations(tables), ...tables, months: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, count]) => ({ month, games: count })) };
}

// Games arrive newest first. Filter choices describe the whole log, so a
// filter never removes the option that would undo it.
function gameLog(games, userId, selected, options = {}) {
  const rows = playerRows(games, userId);
  const all = rows.map(row => ({ row, entry: entry(row, userId, options) }));
  const visible = all.filter(({ entry: item }) =>
    (!selected.venue || item.venue === selected.venue) && (!selected.source || item.source === selected.source) &&
    (!selected.rating || item.rating === selected.rating) &&
    (!selected.season || item.season === selected.season) && (!selected.team || item.teamKey === selected.team));
  const counted = (key, label) => {
    const options = new Map();
    for (const { entry: item } of all) {
      if (!item[key]) continue;
      if (!options.has(item[key])) options.set(item[key], { id: item[key], name: label(item), games: 0 });
      options.get(item[key]).games += 1;
    }
    return [...options.values()].sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));
  };
  return {
    total: all.length,
    options: {
      teams: counted("teamKey", item => item.team),
      seasons: ratingSeasons.filter(season => all.some(({ entry: item }) => item.season === season.id))
        .map(({ id, name }) => ({ id, name })).reverse(),
      sources: counted("source", item => item.source)
    },
    games: visible.map(({ entry: item }) => item),
    statistics: statistics(visible.map(({ row }) => row.game), userId)
  };
}

function catalog() {
  const { KILL_TEAMS } = require("./kill-teams");
  const { killzoneOptions } = require("../../public/game-data");
  return { teams: [...KILL_TEAMS].sort((a, b) => a.localeCompare(b)), killzones: killzoneOptions,
    defaultPack: DEFAULT_APPROVED_OPS, packs: Object.values(approvedOpsPacks).reverse() };
}

module.exports = { companionGame, manualGame, manualPayload, note, revision, validId, filters, gameLog, catalog };
