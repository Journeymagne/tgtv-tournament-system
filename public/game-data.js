// Game reference data shared by the browser app and the Node test suite.
// These are values, not interface copy: they are rendered as <option> text
// *and* stored in the database, so translating them would break already
// recorded games. `public/i18n/glossary.js` reads this file to build the
// protected-term list.

const tacOpOptions = [
  "Plant Devices",
  "Steal Intelligence",
  "Track Enemy",
  "Flank",
  "Retrieval",
  "Scout Enemy Movement",
  "Plant Banner",
  "Martyrs",
  "Envoy",
  "Rout",
  "Sweep & Clear",
  "Dominate"
];

const critOpOptions = [
  "Secure",
  "Loot",
  "Transmission",
  "Orb",
  "Stake Claim",
  "Energy Cells",
  "Download",
  "Data",
  "Reboot"
];

const DEFAULT_APPROVED_OPS = "approved-ops-2026";
const LEGACY_APPROVED_OPS = "approved-ops-2025";

const approvedOpsPacks = {
  [LEGACY_APPROVED_OPS]: { id: LEGACY_APPROVED_OPS, name: "Approved Ops 2025", tacOpOptions, critOpOptions },
  [DEFAULT_APPROVED_OPS]: {
    id: DEFAULT_APPROVED_OPS,
    name: "Approved Ops 2026",
    critOpOptions: ["Secure", "Loot", "Transmission", "Align Data-Spirits", "Sacred Ground",
      "Key Extraction", "Signal Pulse", "Unlock Archeotech", "Sequence Code"],
    tacOpOptions: ["Scan Enemy Position", "Flare Signal", "Scout Ahead",
      "Trophies", "Blood Rites", "Targeted for Elimination", "Seekers", "Secure Perimeter",
      "Ritual", "Sabotage", "Place Devices", "Intercept Enemy Plans"]
  }
};

// Archived packs are valid for reading results only. They must never be offered
// in the form for a live challenge or accepted by its scoring validator.
const archivedOps = {
  "kt21": { id: "kt21", name: "Kill Team 2021", tacOpOptions: [], critOpOptions: [] },
  "approved-ops-2024": { id: "approved-ops-2024", name: "Approved Ops 2024", tacOpOptions: [], critOpOptions: [] }
};

function opsForGame(game) {
  const id = game?.approvedOpsId || game?.tournament?.approvedOpsId;
  if (Object.hasOwn(archivedOps, id)) return archivedOps[id];
  return Object.prototype.hasOwnProperty.call(approvedOpsPacks, id) ? approvedOpsPacks[id] : approvedOpsPacks[LEGACY_APPROVED_OPS];
}

const killzoneOptions = [
  "Volkus 2024",
  "Volkus 2025",
  "Volkus 2026",
  "Volkus Any",
  "Gallowdark",
  "Tomb World 2025",
  "Tomb World 2026",
  "Tomb World Any",
  "Armageddon 2026",
  "Hivesprawl",
  "Bheta-Decima 2025",
  "Non-Specific Killzone",
  "Octarius 2025",
  "WTC Open 2025",
  "WTC ITD 2026"
];

const gameSystemOptions = ["Warhammer 40k Kill Team"];

const AO_2026_SEASON_ID = "2026-q4-ao-2026";
const AO_2026_START = "2026-12-03T00:00:00+03:00";
const KT24_LAUNCH = "2024-10-05";
const KT24_START_MS = Date.parse(KT24_LAUNCH + "T00:00:00+04:00");

function isPreviousEdition(at) {
  return at != null && new Date(at).getTime() < KT24_START_MS;
}

function isTechnicalDraw(result) {
  const scores = Object.values(result?.scores || {});
  return scores.length === 2 && scores.every(score => score?.total === 0);
}

function countsForTeamStatistics(game) {
  const at = game.playedAt || game.submittedAt || game.result?.confirmedAt || game.createdAt;
  return !isPreviousEdition(at) && !isTechnicalDraw(game.result) &&
    !game.result?.historicalSeries && !game.result?.historicalNoStats;
}

// Personal Elo follows season start dates at midnight in Yerevan (AO 2026 follows its Companion release), regardless
// of the deck the players selected or the tournament's statistics period.
const ratingReleases = [
  ["kt21", "KT21 · Critical Ops", null],
  ["approved-ops-2023", "Approved Ops 2023", "2023-12-09"],
  ["approved-ops-2024", "Approved Ops 2024", KT24_LAUNCH],
  ["approved-ops-2025", "Approved Ops 2025", "2025-09-20"],
  ["approved-ops-2026", "Approved Ops 2026", AO_2026_START.slice(0, 10)]
];
const ratingSeasons = ratingReleases.map(([id, name, date], i) => ({
  id, name,
  startsAt: date && date + "T00:00:00+04:00",
  endsAt: ratingReleases[i + 1] ? ratingReleases[i + 1][2] + "T00:00:00+04:00" : null
}));

function currentRatingSeason(at = Date.now()) {
  const time = new Date(at).getTime();
  if (!Number.isFinite(time)) throw new RangeError("Invalid Elo date");
  return ratingSeasons.find(season => !season.endsAt || time < Date.parse(season.endsAt));
}

// Effective local dates of balance releases, edition launch and the 2025
// mission pack. The official tournament rules may explicitly pin an older pack.
const historicalPeriods = [
  ["kt21-2023-q1", "KT21 · 2023 Q1", "2023-03-30", "kt21"],
  ["kt21-2023-q2", "KT21 · 2023 Q2", "2023-06-27", "kt21"],
  ["kt21-2023-q3", "KT21 · 2023 Q3", "2023-08-08", "kt21"],
  ["kt21-2023-q4", "KT21 · 2023 Q4", "2023-12-14", "kt21"],
  ["kt21-2024-q2", "KT21 · 2024 Q2", "2024-04-04", "kt21"],
  ["kt21-2024-q3", "KT21 · 2024 Q3", "2024-06-27", "kt21"],
  ["kt24-launch", "KT24 · Hivestorm", KT24_LAUNCH, "approved-ops-2024"],
  ["2024-q4-dataslate", "KT24 · 2024 Q4", "2024-11-20", "approved-ops-2024"],
  ["2025-q1-dataslate", "2025 Q1 Dataslate", "2025-01-29", "approved-ops-2024"],
  ["2025-q2-dataslate", "2025 Q2 Dataslate", "2025-04-30", "approved-ops-2024"],
  ["2025-q3-dataslate", "2025 Q3 Dataslate", "2025-07-23", "approved-ops-2024"],
  ["2025-q3-ao-2025", "2025 Q3 AO 2025", "2025-09-20", LEGACY_APPROVED_OPS],
  ["2025-q4-dataslate", "2025 Q4 Dataslate", "2025-10-29", LEGACY_APPROVED_OPS],
  ["2026-q1-dataslate", "2026 Q1 Dataslate", "2026-01-28", LEGACY_APPROVED_OPS]
];
const q2Start = "2026-04-29T00:00:00+04:00";
const seasons = [
  ...historicalPeriods.map(([id, name, date, approvedOpsId], index) => ({
    id, name, approvedOpsId, historical: true,
    startsAt: date + "T00:00:00+04:00",
    endsAt: historicalPeriods[index + 1] ? historicalPeriods[index + 1][2] + "T00:00:00+04:00" : q2Start
  })),
  {
    id: "2026-q2-dataslate",
    name: "2026 Q2 Dataslate",
    startsAt: q2Start,
    endsAt: "2026-09-26T00:00:00+04:00"
  },
  {
    id: "2026-q3-dataslate",
    name: "2026 Q3 Dataslate",
    startsAt: "2026-09-26T00:00:00+04:00",
    endsAt: "2026-11-09T00:00:00+04:00"
  },
  {
    id: "2026-q4-dataslate",
    name: "2026 Q4 Dataslate",
    startsAt: "2026-11-09T00:00:00+04:00",
    endsAt: null
  },
  {
    id: AO_2026_SEASON_ID,
    name: "Dataslate Q4 AO 2026",
    startsAt: AO_2026_START,
    endsAt: null,
    approvedOpsId: DEFAULT_APPROVED_OPS
  }
];

function currentSeason(at = Date.now(), available = seasons) {
  const time = new Date(at).getTime();
  const startsAt = season => season.startsAt ? Date.parse(season.startsAt) : Number.NEGATIVE_INFINITY;
  const ordered = [...available].sort((a, b) => startsAt(b) - startsAt(a));
  return ordered.find(season => time >= startsAt(season) && (!season.endsAt || time < Date.parse(season.endsAt))) ||
    ordered.find(season => time >= startsAt(season)) || ordered[ordered.length - 1];
}

// Q4 introduces result-date membership for all game sources. Earlier events
// retain their historical season assignment, including late submitted results.
function gameInSeason(game, season) {
  if (!season) return true;
  const timestamp = game.playedAt || game.submittedAt || game.result?.confirmedAt || game.createdAt || "";
  const time = timestamp ? Date.parse(timestamp) : NaN;
  const inAoSeason = time >= Date.parse(AO_2026_START) && opsForGame(game).id === DEFAULT_APPROVED_OPS;
  if (season.id === AO_2026_SEASON_ID) return inAoSeason && (!season.endsAt || time < Date.parse(season.endsAt));
  if (season.id === "2026-q4-dataslate" && inAoSeason) return false;
  const cutover = Date.parse("2026-11-09T00:00:00+04:00");
  if (!(time >= cutover) && ["tournament_match", "team_match_game"].includes(game.sourceType) && game.tournament?.seasonId) {
    return game.tournament.seasonId === season.id;
  }
  if (!Number.isFinite(time)) return true;
  return (!season.startsAt || time >= Date.parse(season.startsAt)) &&
    (!season.endsAt || time < Date.parse(season.endsAt));
}

const FACTION_RANKING_MIN_GAMES = 10;

// Lower endpoint of the two-sided 95% Wilson interval, on a 0–100 scale.
// Keep precision for ordering/qualification and round only when displaying.
function wilsonScore(wins, games) {
  if (!Number.isSafeInteger(games) || games <= 0 || !Number.isSafeInteger(wins) || wins < 0 || wins > games) return 0;
  const z = 1.96, z2 = z * z, p = wins / games;
  return Math.max(0, 100 * (p + z2 / (2 * games) -
    z * Math.sqrt(p * (1 - p) / games + z2 / (4 * games * games))) / (1 + z2 / games));
}

const venueModeOptions = [
  { key: "tts", labelKey: "venue.tts" },
  { key: "irl", labelKey: "venue.irl" }
];

if (typeof module !== "undefined") {
  module.exports = {
    DEFAULT_APPROVED_OPS,
    LEGACY_APPROVED_OPS,
    approvedOpsPacks,
    opsForGame,
    FACTION_RANKING_MIN_GAMES,
    tacOpOptions,
    critOpOptions,
    killzoneOptions,
    gameSystemOptions,
    ratingSeasons,
    currentRatingSeason,
    isPreviousEdition,
    isTechnicalDraw,
    countsForTeamStatistics,
    seasons,
    currentSeason,
    gameInSeason,
    wilsonScore,
    venueModeOptions
  };
} else {
  globalThis.KTGameData = { opsForGame, wilsonScore, FACTION_RANKING_MIN_GAMES };
}
