// Single source of truth for translation policy. Node-only: this file is never
// listed in index.html, and it requires from src/ so the term lists are read
// from where they already live instead of being copied by hand.
//
// Policy and rationale: docs/i18n-glossary.md
// Enforcement: test/unit/i18n.test.js

const { KILL_TEAMS, KILLZONES } = require("../../src/domain/kill-teams");
const { approvedOpsPacks, gameSystemOptions, seasons } = require("../game-data.js");

// Rules terminology a player checks against the rulebook. Plural forms are
// listed explicitly: the word-boundary check treats "Tac Ops" and "Tac Op" as
// different terms.
const RULES_TERMS = [
  "Approved Ops",
  "Crit Op",
  "Crit Ops",
  "Kill Op",
  "Kill Ops",
  "Tac Op",
  "Tac Ops",
  "Primary Op",
  "Primary Ops",
  "VP",
  "Dataslate",
  "APL",
  "Turning Point",
  "Turning Points",
  "Counteract",
  "Re-roll",
  "Re-rolls",
  "Strategic Ploys",
  "Firefight Ploys",
  "Equipment",
  "Wounds",
  "Expended",
  "Elo",
  "Strength of Schedule",
  "SoS",
  "SOS"
];

// Game states only. Ordinary UI order/ready/save wording remains Russian.
const CONTEXTUAL_RULES_TERMS = ["Order", "Ready"];

// Approved labels, not replacements for serialized names/options.
const TRANSLATED_LABELS = {
  "Killzone": "Киллзона", "Kill Team": "Киллтим", "Victory Points": "Победные очки",
  "Roll-off": "Бросок", "Layout": "Раскладка", "Deployment": "Расстановка",
  "Mission": "Миссия", "Faction": "Фракция", "Operative": "Оперативник",
  "Activation": "Активация", "Initiative": "Инициатива", "Weapon": "Оружие",
  "Weapon profile": "Профиль оружия", "Weapon rules": "Правила оружия",
  "Ability": "Способность", "Action": "Действие", "Shooting": "Стрельба",
  "Fighting": "Бой", "Melee": "Ближний бой", "Strike": "Удар", "Parry": "Парирование",
  "Normal damage": "Обычный урон", "Critical damage": "Критический урон",
  "Hit": "Попадание", "Save": "Сейв", "Cover": "Укрытие", "Terrain": "Террейн",
  "Visibility": "Видимость", "Token": "Жетон", "Marker": "Маркер"
};

// Product and feature names.
const PROPER_NAMES = [
  "Warhammer 40k Kill Team",
  "Tabletop Simulator",
  "TTS",
  "Combined MMR",
  // What the profile shows. The value behind it is the combined rating, but
  // players read it as their one rating number, so the label drops the word.
  "MMR",
  "WTC",
  "SWORD SHIELD CLASSIC",
  "Doubles",
  "All Kill Team Challenge",
  "Classified",
  "Non-Classified",
  "Wildcard",
  "Wildcards"
];

const PROTECTED = [
  ...new Set([
    ...RULES_TERMS,
    ...PROPER_NAMES,
    ...Object.values(approvedOpsPacks).flatMap(pack => [pack.name, ...pack.tacOpOptions, ...pack.critOpOptions]),
    ...KILLZONES,
    ...gameSystemOptions,
    ...seasons.map((season) => season.name),
    ...KILL_TEAMS
  ])
];

// Russian renderings that must never appear: each one is a protected term that
// somebody translated anyway.
const FORBIDDEN = [
  "килл тим",
  "килл-тим",
  "убойная команда",
  "очки победы",
  "крит оп",
  "критическая операция",
  "зона убийства"
];

// Keys whose Russian value is intentionally identical to the English one, with
// the reason. Anything not listed here and not made purely of protected terms
// fails check 7.
const SAME_IN_BOTH = {
  "tournaments.factions.classifiedLabel": "Tournament cards use the same Classified Only label in both languages.",
  "tournaments.standings.column.tp": "Tournament points use the same TP abbreviation as the results and exported standings.",
  "tournaments.standings.column.wdl": "W, D and L in both languages: «П» reads as both a win and a loss.",
  "profile.statistics.win": "W, D and L in both languages: «П» reads as both a win and a loss.",
  "profile.statistics.draw": "W, D and L in both languages: «П» reads as both a win and a loss.",
  "profile.statistics.loss": "W, D and L in both languages: «П» reads as both a win and a loss.",
  "teams.metric.record": "W, D and L in both languages: «П» reads as both a win and a loss.",
  "teams.tournament.individualGp": "Requested personal standings metric label: Total GP.",
  "teams.tournament.individualDiff": "Requested personal standings metric label: Diff GP.",
  "admin.tournament.action.rollbackLatestRound": "User-requested button label: Undo round.",
  "achievements.hallOfFame": "User explicitly requested the Hall Of Fame label in both locales.",
  "tiebreaker.strengthOfSchedule.label": "Strength of Schedule stays English by decision.",
  "op.crit": "Rules term.",
  "op.kill": "Rules term.",
  "op.tac": "Rules term.",
  "venue.tts": "Product name.",
  "nav.challenge": "Feature name.",
  "auth.brand.title": "Product name.",
  "nav.brand.name": "Product name, matches auth.brand.title.",
  "nav.brand.subtitle": "Product name, matches auth.brand.title.",
  "games.result.critOp": "Rules term.",
  "games.result.tiebreaker.tacCrit": "Rules term.",
  "games.result.withElo": "Rules term. (Elo, otherwise only placeholders and punctuation.)",
  "tournaments.mission.critOp": "Rules term.",
  "tournaments.review.tacOpVp": "Rules term.",
  "tournaments.score.primaryOp": "Rules term.",
  "stats.classification.classified": "Challenge classification, a feature name.",
  "stats.classification.nonClassified": "Challenge classification, a feature name.",
  "challenge.title": "Feature name.",
  "challenge.tab.classified": "Challenge classification, a feature name.",
  "challenge.wildcards.title": "Game term kept English, per the challenge.subtitle worked translation.",
  "challenge.card.wildcard": "Game term kept English, per the challenge.subtitle worked translation.",
  "admin.tournament.field.namePlaceholder": "Placeholder example tournament name, not localized text.",
  "admin.tournament.field.rulesLinkPlaceholder": "Placeholder format example, not localized text.",
  "admin.tournament.participants.tgtvUser": "Product/brand abbreviation, no other words to translate.",
  "challenge.tab.allKillTeam": "Feature name, not the unit label."
};

module.exports = { PROTECTED, RULES_TERMS, CONTEXTUAL_RULES_TERMS, TRANSLATED_LABELS, PROPER_NAMES, FORBIDDEN, SAME_IN_BOTH };
