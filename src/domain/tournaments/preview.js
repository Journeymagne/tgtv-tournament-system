const { HttpError, ValidationError } = require("../../http/io");
const { TOURNAMENT_FORMATS } = require("./constants");
const { pendingFactionCount } = require("./factions");
const { validateSeedOrder } = require("./seeding");
const { buildSingleElimination } = require("./single-elimination");
const { buildSwissRoundOne } = require("./swiss");

function buildTournamentPreview(tournament, participants) {
  if (pendingFactionCount(tournament, participants)) {
    throw new HttpError(409, "Choose a faction for every TBD player before drawing the first round");
  }
  const active = validateSeedOrder(participants);
  if (tournament.format === TOURNAMENT_FORMATS.SINGLE_ELIMINATION) {
    return buildSingleElimination(active, tournament.singleEliminationSize);
  }
  if (tournament.format === TOURNAMENT_FORMATS.SWISS) {
    return buildSwissRoundOne(active, tournament.swissRoundCount, tournament.pairingMode, tournament.proxyMatch);
  }
  throw new ValidationError("Choose single elimination or Swiss");
}

module.exports = { buildTournamentPreview };
