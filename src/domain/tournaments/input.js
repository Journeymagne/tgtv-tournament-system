const { isDeepStrictEqual } = require("node:util");
const { ValidationError } = require("../../http/io");
const { seasons, currentSeason, DEFAULT_APPROVED_OPS } = require("../../../public/game-data");
const { defaultIndividualTiebreakers } = require("../../../public/tournament-results");
const { normalizeApprovedOpsId } = require("../scoring");
const { normalizeTeamLogo } = require("../player-teams");
const { normalizeRegistrationFields } = require("./registration-fields");
const { normalizeFactionCount } = require("./factions");
const { normalizeDeadline } = require("./round-deadline");
const {
  normalizeName,
  profileText,
  requiredProfileText,
  markdownText,
  requireInteger
} = require("../validation");
const {
  TOURNAMENT_FORMATS,
  PARTICIPANT_MODES,
  TEAM_PAIRING_TYPES,
  RATING_POLICIES,
  CHALLENGE_CREDIT_POLICIES,
  VENUE_MODES,
  SINGLE_ELIMINATION_SIZES,
  STANDINGS_TIEBREAKERS,
  TEAM_STANDINGS_TIEBREAKERS,
  DOUBLES_STANDINGS_TIEBREAKERS
} = require("./constants");

const NAME_MAX = 120;
const DESCRIPTION_MAX = 60000;
const RULES_MAX = DESCRIPTION_MAX;
const GAME_SYSTEM_MAX = 80;
const SEASON_ID_MAX = 80;
const VENUE_ADDRESS_MAX = 500;
const FACTION_RULES_MAX = 1000;
const RULES_LINK_MAX = 2_800_000;
const GAME_SYSTEMS = ["Warhammer 40k Kill Team"];

function optionalTournamentText(value, label, maxLength) {
  return profileText(value, label, maxLength);
}

function requiredTournamentText(value, label, maxLength) {
  return requiredProfileText(value, label, maxLength);
}

// Description and rules are authored as markdown, so their line breaks must survive.
function optionalTournamentMarkdown(value, label, maxLength) {
  return markdownText(value, label, maxLength);
}

function normalizeFormat(value) {
  const format = String(value || TOURNAMENT_FORMATS.SINGLE_ELIMINATION);
  if (!Object.values(TOURNAMENT_FORMATS).includes(format)) {
    throw new ValidationError("Choose single elimination or Swiss");
  }
  return format;
}

function normalizeSwissRoundCount(value, format) {
  if (format !== TOURNAMENT_FORMATS.SWISS) return null;
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new ValidationError("Swiss round count must be 1 or greater");
  }
  return count;
}

function normalizeSingleEliminationSize(value, format) {
  if (format !== TOURNAMENT_FORMATS.SINGLE_ELIMINATION) return null;
  const size = requireInteger(value || 8, {
    min: 8,
    max: 64,
    message: "Single elimination bracket size must be 8, 16, 32, or 64"
  });
  if (!SINGLE_ELIMINATION_SIZES.includes(size)) {
    throw new ValidationError("Single elimination bracket size must be 8, 16, 32, or 64");
  }
  return size;
}

function normalizePolicy(value, allowed, fallback, label) {
  const policy = String(value || fallback);
  if (!allowed.includes(policy)) throw new ValidationError(`Choose a valid ${label}`);
  return policy;
}

function normalizeTiebreakerOrder(value) {
  const input = Array.isArray(value) ? value : [];
  if (input.length > 4) throw new ValidationError("Choose up to four standings tiebreakers");
  const seen = new Set();
  const result = [];
  for (const item of input) {
    const key = String(item || "");
    if (!STANDINGS_TIEBREAKERS.includes(key)) {
      throw new ValidationError("Choose valid standings tiebreakers");
    }
    if (seen.has(key)) throw new ValidationError("Standings tiebreakers must be unique");
    seen.add(key);
    result.push(key);
  }
  return result;
}

function normalizeTeamTiebreakerOrder(order, pairingType) {
  if (pairingType === 'wtc_doubles') {
    if (order !== null) throw new ValidationError('WTC Doubles uses fixed tiebreakers: individual wins, mean SOS, total VP, Tac Op');
    return null;
  }
  const doubles = pairingType === TEAM_PAIRING_TYPES.DOUBLES;
  const allowed = doubles ? DOUBLES_STANDINGS_TIEBREAKERS : TEAM_STANDINGS_TIEBREAKERS;
  if (order !== null && (!Array.isArray(order) || new Set(order).size !== order.length ||
      order.some(key => !allowed.includes(key)))) {
    throw new ValidationError(doubles ? "Choose unique Doubles tiebreakers: SOS, total VP, total Primary"
      : "Choose unique team tiebreakers: individual wins, VP difference, total VP, total Primary");
  }
  return order;
}

function normalizeStartsAt(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ValidationError("Start date must be valid");
  return date.toISOString();
}

function normalizeGameSystem(value) {
  const gameSystem = optionalTournamentText(value, "Game system", GAME_SYSTEM_MAX) || GAME_SYSTEMS[0];
  if (!GAME_SYSTEMS.includes(gameSystem)) {
    throw new ValidationError("Choose a valid game system");
  }
  return gameSystem;
}

function normalizeParticipantMode(value) {
  const mode = String(value || PARTICIPANT_MODES.INDIVIDUAL);
  if (!Object.values(PARTICIPANT_MODES).includes(mode)) {
    throw new ValidationError("Choose individual or team participants");
  }
  return mode;
}

function normalizeTeamPairingType(value, participantMode) {
  if (participantMode !== PARTICIPANT_MODES.TEAM) return null;
  const pairingType = String(value || TEAM_PAIRING_TYPES.SHIELD_SWORD);
  if (!Object.values(TEAM_PAIRING_TYPES).includes(pairingType)) {
    throw new ValidationError("Choose WTC, SWORD SHIELD CLASSIC, Doubles or WTC Doubles");
  }
  return pairingType;
}

function normalizeSeasonId(value) {
  const seasonId = optionalTournamentText(value, "Season", SEASON_ID_MAX) || currentSeason().id;
  if (!seasons.some(season => season.id === seasonId)) {
    throw new ValidationError("Choose a valid season");
  }
  return seasonId;
}

function normalizeRulesLink(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (text.length > RULES_LINK_MAX) {
    throw new ValidationError("Tournament rules link or PDF is too large");
  }
  if (/^https?:\/\/\S+$/i.test(text)) return text;
  if (/^data:application\/pdf;base64,[a-z0-9+/=]+$/i.test(text)) return text;
  throw new ValidationError("Tournament rules link must be an http(s) URL or a PDF file");
}

function normalizeTournamentPatch(body = {}, current = {}) {
  const patch = {};
  if (Object.hasOwn(body, "registrationFields")) {
    const fields = normalizeRegistrationFields(body.registrationFields);
    // PostgreSQL JSONB can reorder object keys. Saving the same definitions
    // should preserve the revision used by another organizer's open editor.
    if (!isDeepStrictEqual(fields, current.registrationFields)) patch.registrationFields = fields;
  }
  if (Object.hasOwn(body, "customAllowed")) {
    if (typeof body.customAllowed !== "boolean") throw new ValidationError("Custom teams must be enabled or disabled");
    patch.customAllowed = body.customAllowed;
  }
  if (Object.hasOwn(body, "classifiedOnly")) {
    if (typeof body.classifiedOnly !== "boolean") throw new ValidationError("Classified only must be enabled or disabled");
    patch.classifiedOnly = body.classifiedOnly;
  }
  if ((patch.classifiedOnly ?? current.classifiedOnly) && (patch.customAllowed ?? current.customAllowed)) {
    throw new ValidationError("Classified tournaments cannot allow custom teams");
  }
  if (Object.hasOwn(body, "factionCount")) patch.factionCount = normalizeFactionCount(body.factionCount);
  if (Object.hasOwn(body, "factionRevealMode")) {
    if (!["first_round", "registration_closed", "manual"].includes(body.factionRevealMode)) {
      throw new ValidationError("Choose when to reveal factions");
    }
    patch.factionRevealMode = body.factionRevealMode;
    if (patch.factionRevealMode !== "manual") patch.factionsRevealed = false;
  }
  if (Object.hasOwn(body, "factionsRevealed")) {
    if (typeof body.factionsRevealed !== "boolean" ||
        (body.factionsRevealed && (patch.factionRevealMode ?? current.factionRevealMode) !== "manual")) {
      throw new ValidationError("Manual reveal requires manual faction visibility");
    }
    patch.factionsRevealed = body.factionsRevealed;
  }
  if (Object.hasOwn(body, "requireMatchTiebreakers")) {
    if (typeof body.requireMatchTiebreakers !== "boolean") throw new ValidationError("Match tiebreakers must be enabled or disabled");
    patch.requireMatchTiebreakers = body.requireMatchTiebreakers;
  }
  for (const option of ["lockFactions", "proxyMatch", "fifthTurn", "tbdAtStart"]) {
    if (!Object.hasOwn(body, option)) continue;
    if (typeof body[option] !== "boolean") throw new ValidationError("Tournament options must be enabled or disabled");
    patch[option] = body[option];
  }
  if ((patch.fifthTurn ?? current.fifthTurn) && !(patch.requireMatchTiebreakers ?? current.requireMatchTiebreakers)) {
    throw new ValidationError("The fifth turn requires match tiebreakers");
  }
  if (Object.hasOwn(body, "swapLimit")) {
    if (!Number.isInteger(body.swapLimit) || body.swapLimit < 0 || body.swapLimit > 5) {
      throw new ValidationError("Swap limit must be an integer between 0 and 5");
    }
    patch.swapLimit = body.swapLimit;
  }
  if (Object.hasOwn(body, "swapRequiredLosses")) {
    if (![0, 1, 2].includes(body.swapRequiredLosses)) throw new ValidationError("Choose a valid Swap condition");
    patch.swapRequiredLosses = body.swapRequiredLosses;
  }
  if (Object.hasOwn(body, "requireResultConfirmation")) {
    if (typeof body.requireResultConfirmation !== "boolean") throw new ValidationError("Result confirmation must be enabled or disabled");
    patch.requireResultConfirmation = body.requireResultConfirmation;
  }
  if (Object.hasOwn(body, "tacOpChoice")) {
    if (typeof body.tacOpChoice !== "boolean") throw new ValidationError("Tac Op choice must be enabled or disabled");
    patch.tacOpChoice = body.tacOpChoice;
  }
  if (Object.hasOwn(body, "captainPairingEnabled")) {
    if (typeof body.captainPairingEnabled !== "boolean") throw new ValidationError("Captain pairing must be enabled or disabled");
    patch.captainPairingEnabled = body.captainPairingEnabled;
  }
  if (Object.prototype.hasOwnProperty.call(body, "participantMode")) {
    patch.participantMode = normalizeParticipantMode(body.participantMode);
  }
  if (Object.prototype.hasOwnProperty.call(body, "tournamentRules")) {
    const tournamentRules = optionalTournamentMarkdown(body.tournamentRules, "Tournament rules", RULES_MAX);
    patch.description = tournamentRules;
    patch.rulesSummary = tournamentRules;
  }
  if (Object.prototype.hasOwnProperty.call(body, "name")) {
    patch.name = optionalTournamentText(body.name, "Tournament name", NAME_MAX);
  }
  if (Object.prototype.hasOwnProperty.call(body, "description")) {
    patch.description = optionalTournamentMarkdown(body.description, "Description", DESCRIPTION_MAX);
  }
  if (Object.prototype.hasOwnProperty.call(body, "gameSystem")) {
    patch.gameSystem = normalizeGameSystem(body.gameSystem);
  }
  if (Object.prototype.hasOwnProperty.call(body, "startsAt")) {
    patch.startsAt = normalizeStartsAt(body.startsAt);
  }
  if (Object.prototype.hasOwnProperty.call(body, "registrationLimit")) {
    const value = body.registrationLimit;
    if (value === null || value === "") patch.registrationLimit = null;
    else {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 2147483647) {
        throw new ValidationError("Registration limit must be a positive whole number");
      }
      patch.registrationLimit = value;
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, "rulesSummary")) {
    patch.rulesSummary = optionalTournamentMarkdown(body.rulesSummary, "Rules summary", RULES_MAX);
  }
  if (Object.prototype.hasOwnProperty.call(body, "format")) {
    patch.format = normalizeFormat(body.format);
  }

  const participantMode = patch.participantMode || current.participantMode || PARTICIPANT_MODES.INDIVIDUAL;
  if (Object.hasOwn(body, "registrationDeadline")) {
    const deadline = normalizeDeadline(body.registrationDeadline, "Registration");
    if (deadline && deadline !== current.registrationDeadline && Date.parse(deadline) <= Date.now()) {
      throw new ValidationError("Registration deadline must be in the future");
    }
    patch.registrationDeadline = deadline;
  }
  if (Object.hasOwn(body, "registrationDeadline") || Object.hasOwn(patch, "startsAt")) {
    const deadline = Object.hasOwn(patch, "registrationDeadline") ? patch.registrationDeadline : current.registrationDeadline;
    const start = Object.hasOwn(patch, "startsAt") ? patch.startsAt : current.startsAt;
    if (deadline && start && Date.parse(deadline) > Date.parse(start)) {
      throw new ValidationError("Registration deadline cannot be after the tournament start");
    }
  }
  if (patch.tbdAtStart) {
    patch.factionDeadline = null;
  } else if (Object.hasOwn(body, "factionDeadline")) {
    patch.tbdAtStart = false;
    patch.factionDeadline = normalizeDeadline(body.factionDeadline, "Faction");
    if (patch.factionDeadline && patch.factionDeadline !== current.factionDeadline && Date.parse(patch.factionDeadline) <= Date.now()) {
      throw new ValidationError("Choose a future faction deadline");
    }
  }
  if (participantMode === PARTICIPANT_MODES.TEAM) {
    if (patch.factionDeadline || patch.tbdAtStart) throw new ValidationError("TBD is available only for individual tournaments");
    if (current.tbdAtStart) patch.tbdAtStart = false;
    if (current.factionDeadline) patch.factionDeadline = null;
  }
  const selectedFormat = patch.format || current.format || body.format || TOURNAMENT_FORMATS.SINGLE_ELIMINATION;
  if (participantMode === PARTICIPANT_MODES.TEAM && selectedFormat !== TOURNAMENT_FORMATS.SWISS) {
    throw new ValidationError("Team tournaments support Swiss only");
  }
  if (
    Object.prototype.hasOwnProperty.call(body, "pairingType") ||
    Object.prototype.hasOwnProperty.call(body, "teamSize") ||
    Object.prototype.hasOwnProperty.call(body, "participantMode")
  ) {
    patch.pairingType = normalizeTeamPairingType(body.pairingType ?? current.pairingType, participantMode);
    patch.teamSize = participantMode === PARTICIPANT_MODES.TEAM ? (["doubles", "wtc_doubles"].includes(patch.pairingType) ? 2 : 3) : null;
    if (Object.hasOwn(body, "teamSize") && Number(body.teamSize) !== patch.teamSize) {
      throw new ValidationError("Roster size must match the selected team format");
    }
  }

  const format = selectedFormat;
  if (Object.prototype.hasOwnProperty.call(body, "swissRoundCount")) {
    patch.swissRoundCount = normalizeSwissRoundCount(body.swissRoundCount, normalizeFormat(format));
  } else if (patch.format && patch.format !== TOURNAMENT_FORMATS.SWISS) {
    patch.swissRoundCount = null;
  }
  if (Object.prototype.hasOwnProperty.call(body, "singleEliminationSize")) {
    patch.singleEliminationSize = normalizeSingleEliminationSize(
      body.singleEliminationSize,
      normalizeFormat(format)
    );
  } else if (patch.format === TOURNAMENT_FORMATS.SINGLE_ELIMINATION) {
    patch.singleEliminationSize = normalizeSingleEliminationSize(8, patch.format);
  } else if (patch.format && patch.format !== TOURNAMENT_FORMATS.SINGLE_ELIMINATION) {
    patch.singleEliminationSize = null;
  }

  if (Object.hasOwn(body, "pairingMode")) {
    if (!["backet_random", "by_tp"].includes(body.pairingMode)) throw new ValidationError("Choose Backet Random or By TP");
    patch.pairingMode = body.pairingMode;
  }
  if (Object.prototype.hasOwnProperty.call(body, "tiebreakerOrder")) {
    patch.tiebreakerOrder = normalizeTiebreakerOrder(body.tiebreakerOrder);
  }
  if (Object.prototype.hasOwnProperty.call(body, "rulesLink")) {
    patch.rulesLink = normalizeRulesLink(body.rulesLink);
  }
  if (Object.prototype.hasOwnProperty.call(body, "logoData")) {
    patch.logoData = normalizeTeamLogo(body.logoData, "Tournament logo");
  }
  if (Object.prototype.hasOwnProperty.call(body, "ratingPolicy")) {
    patch.ratingPolicy = normalizePolicy(body.ratingPolicy, RATING_POLICIES, "ranked", "rating policy");
  }
  if (Object.prototype.hasOwnProperty.call(body, "challengeCreditPolicy")) {
    patch.challengeCreditPolicy = normalizePolicy(
      body.challengeCreditPolicy,
      CHALLENGE_CREDIT_POLICIES,
      "count",
      "challenge credit policy"
    );
  }
  if (Object.hasOwn(body, "approvedOpsId")) patch.approvedOpsId = normalizeApprovedOpsId(body.approvedOpsId);
  if (Object.prototype.hasOwnProperty.call(body, "seasonId")) {
    patch.seasonId = normalizeSeasonId(body.seasonId);
  }
  if (Object.prototype.hasOwnProperty.call(body, "venueMode")) {
    patch.venueMode = normalizePolicy(body.venueMode, VENUE_MODES, "tts", "venue");
  }
  if (Object.hasOwn(body, "checkInEnabled")) {
    if (typeof body.checkInEnabled !== "boolean") throw new ValidationError("Check-in must be enabled or disabled");
    patch.checkInEnabled = body.checkInEnabled;
  } else if (patch.venueMode && patch.venueMode !== current.venueMode) {
    patch.checkInEnabled = patch.venueMode === "irl";
  }
  if (Object.hasOwn(body, "venueAddress")) {
    patch.venueAddress = optionalTournamentText(body.venueAddress, "Venue address", VENUE_ADDRESS_MAX);
  }
  if ((patch.venueMode || current.venueMode || "tts") !== "irl" &&
      (Object.hasOwn(patch, "venueMode") || Object.hasOwn(patch, "venueAddress"))) {
    patch.venueAddress = "";
  }
  const pairingType = Object.hasOwn(patch, "pairingType") ? patch.pairingType : current.pairingType;
  const doubles = pairingType === TEAM_PAIRING_TYPES.DOUBLES;
  const wtcDoubles = pairingType === TEAM_PAIRING_TYPES.WTC_DOUBLES;
  if (Object.hasOwn(body, "teamTiebreakerOrder")) {
    patch.teamTiebreakerOrder = normalizeTeamTiebreakerOrder(body.teamTiebreakerOrder, pairingType);
  } else if (pairingType !== current.pairingType) {
    patch.teamTiebreakerOrder = null;
  }
  if (doubles) {
    if ((patch.venueMode || current.venueMode || "irl") !== "irl") throw new ValidationError("Doubles is available only for IRL");
    if (body.captainPairingEnabled === true) throw new ValidationError("Doubles uses manual captain pairings");
    patch.captainPairingEnabled = false;
    if (!Object.hasOwn(body, "swissRoundCount") && !current.swissRoundCount) patch.swissRoundCount = 4;
  }
  if (wtcDoubles) {
    if ((patch.factionCount ?? current.factionCount ?? 1) !== 1) throw new ValidationError('WTC Doubles requires one faction per player');
    patch.factionCount = 1;
    const guided = (patch.venueMode || current.venueMode || 'tts') === 'tts';
    if (Object.hasOwn(body,'captainPairingEnabled') && body.captainPairingEnabled !== guided)
      throw new ValidationError('WTC Doubles uses guided pairing in TTS and manual pairing in IRL');
    patch.captainPairingEnabled = guided;
    if (!Object.hasOwn(body,'swissRoundCount') && !current.swissRoundCount) patch.swissRoundCount = 4;
  }
  const limit = Object.hasOwn(patch, "registrationLimit") ? patch.registrationLimit : current.registrationLimit;
  if (Object.hasOwn(body, "waitlistEnabled")) {
    if (typeof body.waitlistEnabled !== "boolean") throw new ValidationError("Invalid waitlist setting");
    if (body.waitlistEnabled && !limit) throw new ValidationError("A waitlist requires a registration limit");
    patch.waitlistEnabled = body.waitlistEnabled;
  } else if (!limit && current.waitlistEnabled) {
    patch.waitlistEnabled = false;
  }
  if (participantMode === PARTICIPANT_MODES.TEAM || selectedFormat !== TOURNAMENT_FORMATS.SWISS) {
    if (patch.proxyMatch) throw new ValidationError("Proxy matches require an individual Swiss tournament");
    if (current.proxyMatch) patch.proxyMatch = false;
  }
  const capacity = patch.singleEliminationSize || current.singleEliminationSize || 8;
  if (selectedFormat === TOURNAMENT_FORMATS.SINGLE_ELIMINATION && limit > capacity &&
      (Object.hasOwn(patch, "registrationLimit") || patch.singleEliminationSize || selectedFormat !== current.format)) {
    throw new ValidationError(`Registration limit cannot exceed ${capacity}`);
  }
  return patch;
}

function normalizeNewTournament(body = {}, ownerUserId, slug) {
  const patch = normalizeTournamentPatch({
    format: TOURNAMENT_FORMATS.SINGLE_ELIMINATION,
    gameSystem: "Warhammer 40k Kill Team",
    seasonId: currentSeason().id,
    venueMode: body.pairingType === "doubles" ? "irl" : "tts",
    singleEliminationSize: 8,
    ratingPolicy: "ranked",
    challengeCreditPolicy: "count",
    participantMode: PARTICIPANT_MODES.INDIVIDUAL,
    ...body
  });
  return {
    ownerUserId,
    slug,
    name: patch.name || "",
    description: patch.description || "",
    gameSystem: patch.gameSystem || "Warhammer 40k Kill Team",
    startsAt: patch.startsAt || null,
    registrationFields: patch.registrationFields || [],
    registrationLimit: patch.registrationLimit || null,
    waitlistEnabled: patch.waitlistEnabled === true,
    factionCount: patch.factionCount || 1,
    factionRevealMode: patch.factionRevealMode || "first_round",
    factionsRevealed: patch.factionsRevealed === true,
    factionDeadline: patch.factionDeadline || null,
    tbdAtStart: patch.tbdAtStart === true,
    registrationDeadline: patch.registrationDeadline || null,
    proxyMatch: patch.proxyMatch === true,
    lockFactions: patch.lockFactions === true,
    fifthTurn: patch.fifthTurn === true,
    tacOpChoice: patch.tacOpChoice === true,
    customAllowed: patch.customAllowed === true,
    classifiedOnly: patch.classifiedOnly === true,
    requireResultConfirmation: patch.requireResultConfirmation === true,
    checkInEnabled: patch.checkInEnabled ?? (patch.venueMode === "irl"),
    requireMatchTiebreakers: patch.requireMatchTiebreakers === true,
    swapLimit: patch.swapLimit ?? 0,
    swapRequiredLosses: patch.swapRequiredLosses ?? 1,
    rulesSummary: patch.rulesSummary || "",
    rulesLink: patch.rulesLink || "",
    logoData: patch.logoData || null,
    format: patch.format || TOURNAMENT_FORMATS.SINGLE_ELIMINATION,
    participantMode: patch.participantMode || PARTICIPANT_MODES.INDIVIDUAL,
    teamSize: patch.teamSize,
    pairingType: patch.participantMode === PARTICIPANT_MODES.TEAM
      ? patch.pairingType || TEAM_PAIRING_TYPES.SHIELD_SWORD
      : null,
    captainPairingEnabled: patch.captainPairingEnabled !== false,
    teamTiebreakerOrder: patch.teamTiebreakerOrder ?? null,
    swissRoundCount: patch.swissRoundCount || null,
    singleEliminationSize: patch.singleEliminationSize || null,
    pairingMode: patch.pairingMode || "backet_random",
    tiebreakerOrder: patch.tiebreakerOrder ?? (patch.participantMode === PARTICIPANT_MODES.TEAM ? [] : [...defaultIndividualTiebreakers]),
    ratingPolicy: patch.ratingPolicy || "ranked",
    challengeCreditPolicy: patch.challengeCreditPolicy || "count",
    approvedOpsId: patch.approvedOpsId || DEFAULT_APPROVED_OPS,
    seasonId: patch.seasonId || currentSeason().id,
    venueMode: patch.venueMode || "tts",
    venueAddress: patch.venueAddress || ""
  };
}

function validatePublishable(tournament) {
  requiredTournamentText(tournament.name, "Tournament name", NAME_MAX);
  requiredTournamentText(tournament.gameSystem, "Game system", GAME_SYSTEM_MAX);
  normalizeFormat(tournament.format);
  const participantMode = normalizeParticipantMode(tournament.participantMode);
  if (participantMode === PARTICIPANT_MODES.TEAM) {
    if (tournament.format !== TOURNAMENT_FORMATS.SWISS || Number(tournament.teamSize) !== (["doubles", "wtc_doubles"].includes(tournament.pairingType) ? 2 : 3)) {
      throw new ValidationError("Team tournaments require Swiss and the correct roster size");
    }
    if (tournament.pairingType === "doubles" && (tournament.venueMode !== "irl" || tournament.captainPairingEnabled !== false)) throw new ValidationError("Doubles requires IRL and manual captain pairings");
    if (tournament.pairingType === 'wtc_doubles' && (tournament.factionCount !== 1 || tournament.captainPairingEnabled !== (tournament.venueMode === 'tts')))
      throw new ValidationError('WTC Doubles requires one faction and venue-appropriate captain pairing');
    normalizeTeamPairingType(tournament.pairingType, participantMode);
  }
  if (tournament.format === TOURNAMENT_FORMATS.SWISS && !tournament.swissRoundCount) {
    throw new ValidationError("Swiss round count is required");
  }
  if (tournament.format === TOURNAMENT_FORMATS.SINGLE_ELIMINATION) {
    normalizeSingleEliminationSize(tournament.singleEliminationSize, tournament.format);
  }
  normalizeTiebreakerOrder(tournament.tiebreakerOrder);
  normalizeRulesLink(tournament.rulesLink);
  normalizeSeasonId(tournament.seasonId);
  normalizePolicy(tournament.venueMode, VENUE_MODES, "tts", "venue");
}

function normalizeParticipantName(value) {
  const name = normalizeName(value);
  if (name.length < 2 || name.length > 80) {
    throw new ValidationError("Participant name must be 2-80 characters");
  }
  return name;
}

function participantNameKey(value) {
  return normalizeName(value).toLowerCase();
}

function normalizeFactionRules(value) {
  return optionalTournamentText(value, "Faction rules", FACTION_RULES_MAX);
}

module.exports = {
  normalizeTournamentPatch,
  normalizeNewTournament,
  validatePublishable,
  normalizeParticipantName,
  participantNameKey,
  normalizeFactionRules,
  normalizeFormat,
  normalizeTiebreakerOrder,
  normalizeTeamTiebreakerOrder,
  normalizeSingleEliminationSize,
  normalizeRulesLink,
  normalizeSeasonId,
  normalizeParticipantMode,
  normalizeTeamPairingType
};
