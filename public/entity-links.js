(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./custom-kill-teams"));
  else root.KTEntityLinks = factory(root.KTCustomKillTeams);
})(globalThis, function (customTeams) {
  "use strict";

  const killTeamOptions = [
    "Celestian Insidiants",
    "Novitiates",
    "Battleclade",
    "Hunter Clade",
    "Elucidian Starstriders",
    "Exaction Squad",
    "Navy Breachers",
    "Inquisitorial Agents",
    "Sanctifiers",
    "Death Korps",
    "Kasrkin",
    "Ratlings",
    "Spectre Squad",
    "Tempestus Aquilons",
    "Angels of Death",
    "Deathwatch",
    "Dragon Masters",
    "Legion Of The Damned",
    "Phobos Strike Team",
    "Scout Squad",
    "Strike Force Variel",
    "Wolf Scouts",
    "Gellerpox Infected",
    "Legionaries",
    "Murderwing",
    "Nemesis Claw",
    "Blooded",
    "Chaos Cult",
    "Fellgor Ravagers",
    "Plague Marines",
    "Warpcoven",
    "Goremongers",
    "Corsair Voidscarred",
    "Blades of Khaine",
    "Hand of the Archon",
    "Mandrakes",
    "Void-Dancer Troupe",
    "Brood Brothers",
    "Wyrmblade",
    "Hearthkyn Salvagers",
    "Hernkyn Yaegirs",
    "Canoptek Circle",
    "Hierotek Circle",
    "Kommandos",
    "Nobz Mob",
    "Wrecka Krew",
    "Farstalker Kinband",
    "Pathfinders",
    "Vespid Stingwings",
    "XV26 Stealth Battlesuits",
    "Raveners"
  ];

  // Approved Ops 2026 Tournament Companion, pp. 3–4. Challenge tracks keep their original steps.
  // https://assets.warhammer-community.com/eng_09-12_kill_team_approved_ops_2026_key_downloads_tournament_companion-vhztk7wb6x-msxmxtfjb5.pdf#page=3
  const classifiedRotation = new Set([
    // Bheta-Decima
    "Chaos Cult", "Inquisitorial Agents", "Blades of Khaine", "Scout Squad",
    "Nemesis Claw", "Mandrakes", "Brood Brothers", "Hernkyn Yaegirs",
    // Volkus
    "Tempestus Aquilons", "Vespid Stingwings", "Plague Marines", "Angels of Death",
    "Ratlings", "Wrecka Krew", "Goremongers", "Sanctifiers", "Battleclade", "Raveners",
    // Tomb World
    "Deathwatch", "Canoptek Circle", "Wolf Scouts", "XV26 Stealth Battlesuits",
    "Celestian Insidiants", "Murderwing", "Spectre Squad", "Dragon Masters",
    // Armageddon
    "Nobz Mob", "Legion Of The Damned"
  ]);

  const isClassified = team => classifiedRotation.has(team);
  const classifiedTeams = killTeamOptions.filter(isClassified);

  function classifiedBadge(locale) {
    const ru = locale === "ru";
    const label = ru ? "Только Classified" : "Classified only";
    const help = ru ? "Какие команды можно взять?" : "Which kill teams can I use?";
    return `<button type="button" class="classified-badge" data-classified-help="${ru ? "ru" : "en"}"
      aria-label="${label}. ${help}" aria-haspopup="dialog" title="${help}" data-ui-skip><b aria-hidden="true">!</b>${label}</button>`;
  }

  function classifiedTeamList() {
    return `<ul class="classified-teams">${[...classifiedTeams].sort().map(team => `<li>${escapeHtml(team)}</li>`).join("")}</ul>`;
  }

  const killTeamAliases = new Map([
    ["angel of death", "Angels of Death"],
    ["angels of death", "Angels of Death"],
    ["brood brother", "Brood Brothers"],
    ["brood brothers", "Brood Brothers"],
    ["celestian insidiant", "Celestian Insidiants"],
    ["celestian insidiants", "Celestian Insidiants"],
    ["corsair voidscarred", "Corsair Voidscarred"],
    ["dragon master", "Dragon Masters"],
    ["dragon masters", "Dragon Masters"],
    ["elucidian starstrider", "Elucidian Starstriders"],
    ["elucidian starstriders", "Elucidian Starstriders"],
    ["farstalker kinband", "Farstalker Kinband"],
    ["fellgor ravager", "Fellgor Ravagers"],
    ["fellgor ravagers", "Fellgor Ravagers"],
    ["goremonger", "Goremongers"],
    ["goremongers", "Goremongers"],
    ["hearthkyn salvager", "Hearthkyn Salvagers"],
    ["hearthkyn salvagers", "Hearthkyn Salvagers"],
    ["hernkyn yaegir", "Hernkyn Yaegirs"],
    ["hernkyn yaegirs", "Hernkyn Yaegirs"],
    ["imperial navy breacher", "Navy Breachers"],
    ["imperial navy breachers", "Navy Breachers"],
    ["inquisitorial agent", "Inquisitorial Agents"],
    ["inquisitorial agents", "Inquisitorial Agents"],
    ["legionary", "Legionaries"],
    ["legionaries", "Legionaries"],
    ["navy breacher", "Navy Breachers"],
    ["navy breachers", "Navy Breachers"],
    ["novitiate", "Novitiates"],
    ["novitiates", "Novitiates"],
    ["kommando", "Kommandos"],
    ["kommandos", "Kommandos"],
    ["tempestus aquilons", "Tempestus Aquilons"],
    ["tempestus aquillons", "Tempestus Aquilons"],
    ["vespid stingwings", "Vespid Stingwings"],
    ["void dancer troupe", "Void-Dancer Troupe"],
    ["void dancer", "Void-Dancer Troupe"],
    ["void-dancer troupe", "Void-Dancer Troupe"],
    ["warp coven", "Warpcoven"],
    ["warpcoven", "Warpcoven"],
    ["stealth battlesuit", "XV26 Stealth Battlesuits"],
    ["stealth battlesuits", "XV26 Stealth Battlesuits"],
    ["stealth suit", "XV26 Stealth Battlesuits"],
    ["stealth suits", "XV26 Stealth Battlesuits"],
    ["xv 26 stealth battlesuit", "XV26 Stealth Battlesuits"],
    ["xv 26 stealth battlesuits", "XV26 Stealth Battlesuits"],
    ["xv 26 stealth suit", "XV26 Stealth Battlesuits"],
    ["xv 26 stealth suits", "XV26 Stealth Battlesuits"],
    ["xv26 stealth battlesuit", "XV26 Stealth Battlesuits"],
    ["xv26 stealth battlesuits", "XV26 Stealth Battlesuits"],
    ["xv26 stealth suit", "XV26 Stealth Battlesuits"],
    ["xv26 stealth suits", "XV26 Stealth Battlesuits"]
  ]);

  function statKey(value) {
    return String(value || "").trim().toLowerCase().replace(/[`']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  }

  const byName = new Map(killTeamOptions.map(team => [statKey(team), team]));

  function canonicalKillTeamName(value) {
    const raw = String(value || "").trim();
    const key = statKey(raw);
    return killTeamAliases.get(key) || byName.get(key) || raw;
  }

  function validKillTeamName(value) {
    const team = canonicalKillTeamName(value);
    return killTeamOptions.includes(team) ? team : "";
  }

  function statisticsHash(venue, team) {
    const base = venue === "tts" || venue === "irl" ? `#/stats/${venue}` : "#/stats";
    return team ? `${base}/team/${encodeURIComponent(team)}` : base;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll("\"", "&quot;")
      .replaceAll("'", "&#039;");
  }

  // A match participant ID, local result key or guest alias is never a profile ID.
  function playerId(player) {
    if (!/^[1-9]\d*$/.test(String(player?.userId))) return "";
    const id = Number(player.userId);
    return player.isProxy || player.hasProfile === false || !Number.isSafeInteger(id) ? "" : id;
  }

  function playerPath(player) {
    const id = playerId(player);
    return id ? "/tournament#/players/" + id : "";
  }

  function teamPath(value, venue) {
    const team = customTeams.parse(value) ? value : validKillTeamName(value);
    return team ? "/tournament" + statisticsHash(venue, team) : "";
  }

  function link(href, label, action = "data-app-route", newTab = false) {
    const text = escapeHtml(label);
    if (!href || !text.trim()) return text;
    if (newTab) return '<a class="entity-link" href="' + escapeHtml(href) + '" target="_blank" rel="noopener" data-ui-skip>' + text + '</a>';
    return '<a class="text-link-button entity-link" href="' + escapeHtml(href) + '" data-app-link data-ui-skip ' + action + '>' + text + '</a>';
  }

  function player(person, label, { newTab = false } = {}) {
    return link(playerPath(person), label ?? person?.name ?? person?.displayName, "data-app-route", newTab);
  }

  function team(value, label, venue) {
    const custom = customTeams.parse(value);
    const name = custom ? value : canonicalKillTeamName(value);
    const action = venue ? 'data-stat-team="' + escapeHtml(name) + '"' : undefined;
    return link(teamPath(name, venue), label ?? custom?.name ?? name, action);
  }

  return { killTeamOptions, classifiedTeams, isClassified, classifiedBadge, classifiedTeamList,
    killTeamAliases, statKey, canonicalKillTeamName, validKillTeamName,
    statisticsHash, playerId, playerPath, teamPath, player, team };
});
