const { seasons, currentSeason, LEGACY_APPROVED_OPS, isPreviousEdition } = require("../../public/game-data");
const { isDeepStrictEqual } = require("node:util");
const irlThundergrounds = new Set([
  "minore1", "d473valy", "yerevanquickdraw",
  "andreapol_open_2026", "kt24ru_geekmo_special_hobbiton", "vvm8xnfy", "msdoniqw"
]);
const technicalResults = new Set(["forfeit", "bye", "cancelled", "double_forfeit", "disputed", "technical_draw"]);
const playedResults = new Set(["played", "concession", "series", "winner_only"]);
const excludedFixtures = new Set([...technicalResults, "excluded", "placeholder", "technical", "invalid-pair", "invalid-table"]);

// Sheet gids from the EZL workbook. A second copy must not turn an online
// tournament into a second set of IRL games, even across separate imports.
const mirrors = new Map([
  [1392585344, "turbo4grand"], [1631397578, "foryourcritsonly"],
  [316997992, "hyperturbo"], [1194692858, "nowolfs"], [1588994285, "freshbloodscasinoroyale"]
]);
const mirroredSlugs = new Set(mirrors.values());

function eventIdentity(event) {
  const override = event.venueOverride;
  if (override != null && !["irl", "tts"].includes(override)) throw new Error("Invalid historical venue");
  if (event.source === "ezl" && Number.isSafeInteger(event.gid) && event.gid >= 0) {
    const slug = mirrors.get(event.gid);
    if (slug) return { key: "tg-" + slug, venueMode: "tts", mirror: true };
    // The organizer's TripleTake protocol is only available in the EZL workbook.
    if (event.gid === 144516649) return { key: "tg-tripletakeone", venueMode: override ?? "tts" };
    return { key: "ezl-" + event.gid, venueMode: override ?? "irl" };
  }
  if (event.source === "thundergrounds" && typeof event.slug === "string" && /^[a-z0-9_-]+$/i.test(event.slug)) {
    const slug = event.slug.toLowerCase();
    const venueMode = irlThundergrounds.has(slug) ? "irl" : mirroredSlugs.has(slug) ? "tts" : override ?? "tts";
    return { key: "tg-" + slug, venueMode };
  }
  throw new Error("Unknown historical source or missing source ID");
}

function timestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || Date.parse(value) < Date.parse(seasons[0].startsAt)) {
    throw new Error("Missing or invalid historical date: " + value);
  }
  return new Date(value).toISOString();
}

function heldReason(match, byTeamPoints) {
  if (match.excluded) return "excluded";
  if (technicalResults.has(match.resultType)) return match.resultType;
  if (match.resultType && !playedResults.has(match.resultType)) throw new Error("Unknown historical result type: " + match.resultType);
  if (!match.verified || !match.resultType) {
    if (match.checks?.includes("placeholder")) return "placeholder";
    if (match.a?.forfeit || match.b?.forfeit || match.checks?.includes("forfeit")) return "forfeit";
    if (match.technical || match.checks?.includes("technical")) return "technical";
    if (match.checks?.includes("invalid-table")) return "invalid-table";
  }
  if (!match.a || !match.b || match.isBye) return "bye";
  if (!match.key || !match.a.entryId || !match.b.entryId || match.a.entryId === match.b.entryId) return "invalid-pair";
  if (!["a", "b", "draw"].includes(match.reportedOutcome)) return "unresolved";
  if (match.resultType === "winner_only" || match.resultType === "concession") {
    return match.reportedOutcome === "draw" ? "unresolved" : null;
  }
  if (![match.a.score, match.b.score].every(score => Number.isSafeInteger(score) && score >= 0)) return "missing-score";
  if (!match.verified && !match.resultType) {
    const flag = match.checks?.find(check => !["number", "ezl_diff", "tiebreak", "series"].includes(check));
    if (flag) return flag;
    const outcome = match.a.score > match.b.score ? "a" : match.a.score < match.b.score ? "b" : "draw";
    if (!byTeamPoints && outcome !== match.reportedOutcome && !(outcome === "draw" && match.checks?.includes("tiebreak"))) return "result";
  }
  return null;
}

function prepareHistory(input) {
  const events = [], skipped = [], held = [];
  const existing = new Set(input.filter(item => item.existingTournamentId).map(item => eventIdentity(item).key));
  const seen = new Set();
  for (const event of input) {
    const { key, venueMode, mirror } = eventIdentity(event);
    if (mirror || existing.has(key)) {
      skipped.push({ key, reason: existing.has(key) ? "already-in-ktc" : "ezl-mirror" });
      continue;
    }
    if (!event.entries?.length || !Array.isArray(event.matches)) {
      skipped.push({ key, reason: "empty" });
      continue;
    }
    if (event.needsDate) {
      skipped.push({ key, reason: "unverified-date" });
      continue;
    }
    if (seen.has(key)) throw new Error("Duplicate historical event: " + key);
    seen.add(key);
    const start = timestamp(event.start);
    const season = event.seasonId ? seasons.find(item => item.id === event.seasonId) : currentSeason(start);
    if (!season) throw new Error("Unknown season for " + key);
    const matches = [], byKey = new Map(), boardKeys = new Set();
    function normalize(match, fallback, parentReason = null, teamFixture = false) {
      const a = match.a?.points, b = match.b?.points;
      const byTeamPoints = teamFixture && !match.verified && !match.technical &&
        (!match.resultType || match.resultType === "played") &&
        [a, b].every(value => Number.isSafeInteger(value) && value >= 0);
      if (match.a?.score === 0 && match.b?.score === 0) {
        match = { ...match, reportedOutcome: "draw", technical: true, resultType: "technical_draw" };
      } else if (byTeamPoints) {
        match = { ...match, reportedOutcome: a > b ? "a" : b > a ? "b" : "draw" };
      }
      const reason = event.archiveOnly ? (technicalResults.has(match.resultType) ? match.resultType : "excluded")
        : parentReason || (event.needsVenue ? "unverified-venue" : heldReason(match, byTeamPoints));
      if (reason) held.push({ event: key, key: match.key, reason });
      const series = match.resultType ? match.resultType === "series" : match.checks?.includes("series") || match.series;
      return { ...match, series: Boolean(series), playedAt: match.playedAt ? timestamp(match.playedAt) : fallback, heldReason: reason };
    }
    for (const match of event.matches) {
      if (boardKeys.has(match.key)) throw new Error("Duplicate historical board " + match.key);
      if (match.key && byKey.has(match.key)) {
        if (!isDeepStrictEqual(byKey.get(match.key), match)) {
          throw new Error("Historical result conflict: " + match.key);
        }
        held.push({ event: key, key: match.key, reason: "duplicate" });
        continue;
      }
      byKey.set(match.key, match);
      const fixture = normalize(match, start, null, event.teams);
      // Real board results remain usable when only the aggregate is disputed.
      const blockBoards = excludedFixtures.has(fixture.heldReason) ? fixture.heldReason : null;
      const boards = [];
      for (const board of match.boards || []) {
        if (boardKeys.has(board.key) || byKey.has(board.key)) throw new Error("Duplicate historical board " + board.key);
        boardKeys.add(board.key);
        const overflow = event.teams && boards.length >= (event.teamSize === 4 ? 4 : 3);
        boards.push(normalize(board, fixture.playedAt, blockBoards || (overflow ? "unsupported-board-slot" : null)));
      }
      matches.push({ ...fixture, series: fixture.series || (!event.teams && boards.length > 0), boards });
    }
    if (event.teams && (!Number.isSafeInteger(event.teamSize) || event.teamSize < 2)) throw new Error("Invalid historical team size: " + key);
    const pairingType = !event.teams ? null : event.teamSize === 2 ? "wtc_doubles" : "shield_sword";
    // Dates of individual fixtures still decide eligibility in a crossover event.
    const previousEdition = isPreviousEdition(start) && matches.every(m =>
      isPreviousEdition(m.playedAt) && m.boards.every(b => isPreviousEdition(b.playedAt)));
    const eligible = !previousEdition && !event.archiveOnly;
    const ratedIndividual = eligible && event.ratedIndividual !== false;
    const ratedTeam = eligible && event.ratedTeam !== false;
    events.push({ ...event, start, key, venueMode, pairingType, previousEdition,
      captainPairingEnabled: event.teamSize !== 2 || venueMode === "tts",
      ratedIndividual, ratedTeam, factionStats: eligible && event.factionStats !== false,
      ratingPolicy: event.needsVenue || !ratedIndividual ? "unranked" : "ranked", seasonId: season.id,
      teamRatingPolicy: !event.teams ? null : event.needsVenue || !ratedTeam ? "unranked" : "ranked",
      approvedOpsId: season.approvedOpsId || LEGACY_APPROVED_OPS, matches });
  }
  return { events: events.sort((a, b) => a.start.localeCompare(b.start) || a.key.localeCompare(b.key)), skipped, held };
}

// A reviewed club affiliation can legitimately cover several tournament lineups.
function canShareHistoricalClub(a, b) {
  return Boolean(a && b && a.id !== b.id &&
    a.bindingReviewed === true && b.bindingReviewed === true &&
    a.sharedClubReviewed === true && b.sharedClubReviewed === true &&
    Number.isSafeInteger(a.teamId) && a.teamId > 0 && a.teamId === b.teamId &&
    a.identityId && a.identityId === b.identityId);
}

module.exports = { eventIdentity, prepareHistory, canShareHistoricalClub };
