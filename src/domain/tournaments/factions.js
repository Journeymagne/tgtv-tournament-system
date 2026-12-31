const { ValidationError } = require("../../http/io");
const { requireKillTeam, canonicalKillTeam } = require("../kill-teams");
const { isClassified } = require("../../../public/entity-links");
const customTeams = require("../../../public/custom-kill-teams");
const { calculateSubmittedResult, calculateTechnicalResult } = require("../scoring");
const { opsForGame } = require("../../../public/game-data");
const { participantResultKey, participantScore } = require("./results");

function isClassifiedKillTeam(value) {
  return isClassified(canonicalKillTeam(value));
}

function assertClassifiedTeam(tournament, faction) {
  if (tournament?.classifiedOnly && !isClassifiedKillTeam(faction)) {
    throw new ValidationError("Choose a Classified kill team for this tournament");
  }
}

function normalizeFactionCount(value) {
  const count = Number(value);
  if (!["number", "string"].includes(typeof value) || !Number.isInteger(count) || count < 1 || count > 3) {
    throw new ValidationError("Faction count must be 1, 2, or 3");
  }
  return count;
}

function registeredFactions(participant = {}) {
  if (participant.factions?.length) return participant.factions;
  const faction = participant.faction || participant.factionSnapshot;
  return faction ? [faction] : [];
}

function registrationExpired(tournament) {
  return Date.parse(tournament.registrationDeadline) <= Date.now();
}

function registrationFactionsLocked(tournament) {
  return tournament.lockFactions && (registrationExpired(tournament) || tournament.status === "registration_closed");
}

function tbdEnabled(tournament) {
  return tournament.participantMode !== "team" && Boolean(tournament.tbdAtStart || tournament.factionDeadline);
}

function factionDeadline(tournament) {
  return (tournament.tbdAtStart ? tournament.startsAt : tournament.factionDeadline) || null;
}

function canDeferFaction(tournament) {
  const deadline = factionDeadline(tournament);
  return tbdEnabled(tournament) && !tournament.startedAt && (!deadline || Date.parse(deadline) > Date.now());
}

function pendingFactionCount(tournament, participants) {
  if (!tbdEnabled(tournament)) return 0;
  return participants.filter(player => ["joined", "active"].includes(player.status) && !registeredFactions(player).length).length;
}

function normalizeFactions(body, tournament, { allowEmpty = false, approved = [], existing = [] } = {}) {
  const values = Object.hasOwn(body, "factions") ? body.factions : [body.faction || ""];
  if (!Array.isArray(values) || values.some(value => typeof value !== "string")) {
    throw new ValidationError("Choose valid factions");
  }
  const factions = values.filter(value => value.trim()).map(value => {
    assertClassifiedTeam(tournament, value);
    const custom = customTeams.parse(value);
    if (!custom) return requireKillTeam(value);
    if (tournament.customAllowed) {
      if (existing.includes(value)) return value;
      const publication = approved.find(team => team.id === custom.id);
      if (publication) return publication.value;
    }
    throw new ValidationError("Choose an approved custom team for this tournament");
  });
  if (!allowEmpty && !factions.length) throw new ValidationError("Choose at least one faction");
  if (factions.length > (tournament.factionCount || 1)) {
    throw new ValidationError("Too many factions for this tournament");
  }
  const identities = factions.map(value => customTeams.parse(value)?.id || value);
  if (new Set(identities).size !== factions.length) throw new ValidationError("Factions must be unique");
  return factions;
}

function scoringFactions(tournament, participants) {
  return tournament?.customAllowed ? participants.map(registeredFactions) : [];
}

function calculateTournamentResult(body, tournament, participants) {
  const [a, b] = participants.map(participantResultKey);
  // Scoring consults this flag only after both totals (including Primary Op) are equal.
  if (tournament.requireMatchTiebreakers) {
    body = { ...body, tiebreakers: { ...body.tiebreakers, enabled: true } };
  }
  const result = calculateSubmittedResult(body, a, b, opsForGame(tournament), scoringFactions(tournament, participants), tournament);
  if (tournament.requireMatchTiebreakers && result.tiebreakers) result.tiebreakers.required = true;
  return result;
}

function calculateTournamentTechnicalResult(body, participants) {
  const [a, b] = participants.map(participantResultKey);
  return calculateTechnicalResult(body.technicalWinnerId, a, b);
}

// Whether a result may name only a faction the player registered. The form
// offers what this allows, so the picker and the check cannot disagree.
function restrictsResultFactions(tournament, factions = []) {
  return tournament.lockFactions || tournament.swapLimit > 0 || tournament.factionCount > 1 || tournament.pairingType === "wtc_doubles" ||
    Boolean(tournament.customAllowed && factions.some(customTeams.parse));
}

// Only an unrestricted single-team result can correct a player's entry.
function playedSingleFaction(tournament, result, participant) {
  if (!tournament || tournament.historyKey || !result || result.technical || !participant || participant.factionHidden ||
      (participant.source !== "round_proxy" && restrictsResultFactions(tournament, registeredFactions(participant)))) return "";
  const faction = participantScore(result, participant).faction || "";
  return customTeams.parse(faction) ? "" : faction;
}

function gameFactionChoices(tournament, factions = [], snapshot) {
  if (restrictsResultFactions(tournament, factions)) return { factions };
  // An organizer may switch a live seat from a custom team back to an official one.
  if (tournament.customAllowed && customTeams.parse(snapshot)) return { faction: factions[0] || "" };
  return {};
}

function validateResultFactions(tournament, result, participants) {
  for (const participant of participants) {
    const factions = registeredFactions(participant);
    const faction = result.scores?.[participantResultKey(participant)]?.faction;
    if (participant.source === "round_proxy" && !result.technical && !faction) {
      throw new ValidationError("Choose the proxy opponent's faction");
    }
    if (faction) assertClassifiedTeam(tournament, faction);
    if (restrictsResultFactions(tournament, factions) && factions.length && !factions.includes(faction)) {
      throw new ValidationError("Choose a registered faction for each player");
    }
  }
}

module.exports = { tbdEnabled, factionDeadline, registrationExpired, registrationFactionsLocked, isClassifiedKillTeam, assertClassifiedTeam, normalizeFactionCount, registeredFactions, canDeferFaction, pendingFactionCount, normalizeFactions, playedSingleFaction, gameFactionChoices, scoringFactions, calculateTournamentResult, calculateTournamentTechnicalResult, validateResultFactions };
