const { eventIdentity } = require("./history-ratings");
const { KILL_TEAMS, canonicalKillTeam } = require("./kill-teams");

const integer = value => /^\d+$/.test(String(value ?? "").trim()) ? Number(value) : null;
const clean = value => String(value ?? "").trim();

const factionKey = s => clean(s).toLowerCase().replace(/[^a-zа-яё0-9]/gu,"");
const aliases = new Map(KILL_TEAMS.map(name=>[factionKey(name),name]));
for(const [name,spellings] of Object.entries({
  "Death Korps":["Death Korps of Krieg","Death Korps of Kreig"],
  "Veteran Guardsmen":["Veteran Guardsmen","Veteran Guardsman","VeteranGuarsmen","VGuardsman"],
  "Intercession Squad":["Intercession Squad","Intercessor squad","Intersessionsquad"],
  "Strike Force Justian":["Strike Force Justian"],
  "Hand of the Archon":["HoTA","Hand"], "Navy Breachers":["Imperial Navy Breachers","Imperial Navy Breacher"],
  "Fellgor Ravagers":["Fellgore Ravagers","Felgore Ravagers","Fellgor Ravager"],
  "Phobos Strike Team":["Phobos","Phobos Srike Team"], "Kommandos":["Kommando","OrkKommandos","Ork Kommando"],
  "Wrecka Krew":["Wrecka Crew","Wreka Krew","Wreka crew"], "Mandrakes":["Mandrake"],
  "Ratlings":["Ratling"],"Pathfinders":["Pathfinder"],"Novitiates":["Novitiate"],
  "Sanctifiers":["Sancifiers","Sanctifires"],"Celestian Insidiants":["Celestial insidiants"],
  "Corsair Voidscarred":["Corsair","Corsairs"],"Hearthkyn Salvagers":["Heartkyn salvagers","Hearthkyn Salvager"],
  "Elucidian Starstriders":["ElucidianStarstrider","Elucidan Starstriders"],
  "Farstalker Kinband":["Farslalker Kinband"],"Tempestus Aquilons":["Tempestus Aquilon"],
  "Hierotek Circle":["Hierotec circle","Heirotek circle"], "Blades of Khaine":["BladesofKhane"],
  "Inquisitorial Agents":["InquisitorialAgent"],"Brood Brothers":["Brood Brathers"],
  "Vespid Stingwings":["Wespid Stingwings"], "Void-Dancer Troupe":["Void Dancers Troupe"],
  "Wolf Scouts":["Wolf scout"],"Hernkyn Yaegirs":["Hernkyn Yegirs"]
})) for(const spelling of spellings) aliases.set(factionKey(spelling),name);
function historicalFaction(value) {
  const raw=clean(value);
  if(!raw || /^(?:-|random|unknown|хз|пока хз|n\/a)$/i.test(raw)) return "";
  if(/^angels of death\s*\(/i.test(raw)) return "Angels of Death";
  return canonicalKillTeam(raw) || aliases.get(factionKey(raw)) || raw;
}

function fromChallonge(event, links = {}) {
  const rank = new Map((event.standings || []).filter(s => s.stage !== "group")
    .map(s => [s.entryId, integer(s.rank)]));
  const entries = event.entries.map(entry => {
    const info = { id: entry.id, name: entry.name, rank: rank.get(entry.id),
      placeholder: !!entry.possiblePlaceholder, identityId: event.teams ? links.teamIdentities?.[entry.id] : links.identities?.[entry.id] };
    if (!event.teams) return { ...info, userId: links.players?.[entry.id],
      faction: historicalFaction(entry.registeredFaction || entry.bracketSuffix),
      originalFaction: entry.registeredFaction || entry.bracketSuffix || "" };
    const members = entry.lineup || (entry.members || []).map(id => ({ id, nick: id.replace(/^ch:/, "") }));
    return { ...info, teamId: links.teams?.[entry.id], members: members.map(m =>
      ({ id: m.id, name: m.nick, userId: links.players?.[m.id], faction: historicalFaction(m.f), originalFaction:m.f,
        identityId: links.identities?.[m.id] })) };
  });
  const teamSize = event.teamSize || ({ thunderteams: 3, tgtt2: 3 })[event.slug];
  return { source: "thundergrounds", slug: event.slug, start: event.start, name: event.name,
    url: event.url, format: event.format, teams: event.teams, teamSize, entries,
    period: event.period, stageLabels: event.stageLabels, links: event.links,
    standings: event.standings, byes: event.byeLabels || [],
    matches: event.matches.map(match => {
      if (!match.checks?.includes("ezl_winner")) return match;
      // For the five overlapping events the published Challonge outcome wins.
      return { ...match, checks: match.checks.filter(check => check !== "ezl_winner") };
    }) };
}

function sheetDate(row) {
  const match = row.join(" ").match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})\b/);
  if (!match) return null;
  const [, day, month, year] = match;
  return year.padStart(4, "20") + "-" + month.padStart(2, "0") + "-" + day.padStart(2, "0") + "T00:00:00+03:00";
}

function fixture(key, round, sides) {
  if (sides.length !== 2) return { key, round, sides, a: sides[0], checks: ["invalid-table"] };
  const [a, b] = sides;
  const points = a.points !== null && b.points !== null;
  const one = points ? a.points : a.score, two = points ? b.points : b.score;
  const reportedOutcome = one === two ? "draw" : one > two ? "a" : "b";
  const checks = a.score === b.score && one !== two ? ["tiebreak"] : [];
  return { key, round, a, b, reportedOutcome, checks };
}

// C5 is the top-left corner of the exported grid. Seats are identified by
// the source row, never by a nickname that could recur in another tournament.
function fromEzl(sheet, links = {}) {
  const { gid, name, rows } = sheet;
  const header = rows[2];
  const player = header.indexOf("Player"), team = header.indexOf("Team");
  const teams = team >= 0, hasBoards = teams && player >= 0;
  const nameCol = teams ? team : player;
  if (nameCol < 0) throw new Error("Unknown EZL format: " + gid);
  const entries = [], byName = new Map(), seats = [];
  for (const [i, row] of rows.slice(3).entries()) {
    const label = clean(row[nameCol]);
    if (!label || (player >= 0 && !clean(row[player]))) continue;
    const id = "ezl:" + gid + ":" + (i + 8);
    const member = { id, name: clean(row[player]), userId: links.players?.[id], identityId: links.identities?.[id],
      originalFaction: header[player + 1] === "Faction" ? clean(row[player + 1]) : "" };
    member.faction=historicalFaction(member.originalFaction);
    let entry = hasBoards && byName.get(label);
    if (!entry) {
      entry = teams ? { id, name: label, members: [], teamId: links.teams?.[id] } : member;
      entry.rank = integer(row[0]) || entries.length + 1;
      entry.points = integer(row[header.findIndex(h => /^TP\s*\(Total\)/i.test(h))]);
      byName.set(label, entry);
      entries.push(entry);
    }
    if (hasBoards) entry.members.push(member);
    seats.push({ row, entry, member });
  }
  const matches = [];
  const tableCols = header.flatMap((v, i) => v === (player < 0 ? "Paring" : "Table") ? [i] : []);
  for (const [idx, col] of tableCols.entries()) {
    const end = tableCols[idx + 1] || header.length;
    const fields = header.slice(col, end);
    const get = (row, field) => fields.includes(field) ? row[col + fields.indexOf(field)] : null;
    const tables = new Map(), pairings = new Map();
    for (const { row, entry, member } of seats) {
      const table = integer(row[col]);
      if (table === null) continue;
      if (!tables.has(table)) tables.set(table, []);
      tables.get(table).push({ entryId: hasBoards ? member.id : entry.id, teamId: entry.id,
        score: integer(get(row, "VP")), points: integer(get(row, hasBoards ? "МТО" : "TP")),
        teamPoints: integer(get(row, "БТО")), faction: historicalFaction(get(row, "Kill Team")) || member.faction });
    }
    const round = idx + 1;
    for (const [table, sides] of tables) {
      const board = fixture(gid + "/" + round + "/" + table, round, sides);
      // A zero can mean players who dropped out, even when one side has points.
      if (table === 0) {
        matches.push({ ...board, no: 0, reportedOutcome: null, checks: ["invalid-table"] });
        continue;
      }
      if (!hasBoards || sides.length !== 2) { matches.push(board); continue; }
      const pair = sides.map(v => v.teamId).sort().join("/");
      if (!pairings.has(pair)) {
        const teams = sides.map(v => ({ entryId: v.teamId, score: v.teamPoints, points: v.teamPoints }));
        pairings.set(pair, { ...fixture(gid + "/" + round + "/" + pair, round, teams), boards: [] });
      }
      const match = pairings.get(pair);
      if (match.a.entryId !== board.a.teamId) throw new Error("Inconsistent team order: " + pair);
      if (board.a.teamPoints !== match.a.score || board.b.teamPoints !== match.b.score) {
        match.checks.push("inconsistent-team-score");
      }
      match.boards.push(board);
    }
    matches.push(...pairings.values());
  }
  const start = sheet.start || sheetDate(rows[0]);
  return { source: "ezl", name, gid, entries, teams, teamSize: sheet.teamSize || (hasBoards ? 3 : undefined),
    format: teams ? "Team" : "Swiss", matches, start,
    needsDate: !start || (gid === 144516649 && !sheet.start),
    url: "https://docs.google.com/spreadsheets/d/1MospKdgo5fhJ3zr23RJPZahhtslJfybmrnVzvvLnBzY/edit#gid=" + gid };
}

// The Junior sheet stores one pair in the Player column. Only reuse a known
// identity when all other accepted occurrences of that nickname agree.
function juniorRosters(event, events) {
  const known = new Map();
  const nick = name => clean(name).replace(/ \([^()]*\)$/, "").trim().toLowerCase();
  for (const other of events) {
    if (other.gid === event.gid || eventIdentity(other).mirror) continue;
    const players = other.teams ? other.entries.flatMap(e => e.members || []) : other.entries;
    for (const p of players) {
      if (p.placeholder || p.isProxy || (!p.userId && !p.identityId)) continue;
      const key = nick(p.name), prior = known.get(key);
      if (!known.has(key)) known.set(key, p);
      else if (prior && (prior.userId !== p.userId || (!p.userId && prior.identityId !== p.identityId))) known.set(key, null);
    }
  }
  return event.entries.map(({ id, name, rank, points, originalFaction, faction }) => {
    const pair = name.split("/").map(clean);
    if (pair.length !== 2 || pair.some(p => !p)) throw new Error("Invalid Junior pair: " + id);
    const members = pair.map((player, i) => {
      const prior = known.get(nick(player));
      return { id: id + "/" + (i + 1), name: player, userId: prior?.userId, identityId: prior?.identityId };
    });
    return { id, name, rank, points, originalFaction, faction, members };
  });
}

// Decisions are keyed by the source fixture and both seats. Never transfer
// a ruling to another pairing if the organizer republishes a changed sheet.
const decisions = new Map([
  ["613383594/1/5", ["ezl:613383594:13", null, "bye", "a"]],
  ["613383594/2/5", ["ezl:613383594:14", null, "bye", "a"]],
  ["613383594/3/4", ["ezl:613383594:16", null, "bye", "a"]],
  ["726380715/3/0", ["ezl:726380715:9", "ezl:726380715:15", "forfeit", "a"]],
  ["nowolfs|main|-|Round 3|62", ["ch:_pinkie_pie_", "ch:gulastus", "forfeit", "a", [12, 0]]],
  ["rotateanotherday|final|-|-|6", ["ch:kancler45", "ch:pandaladin", "played", "b"]],
  ["gachie2|main|-|Round 4|55", ["ch:pandaladin", "ch:tot_", "excluded"]],
  ["gachie2|main|-|Round 5|86", ["ch:ijimbo", "ch:tot_", "excluded"]],
  ["gachie2|main|-|Round 6|99", ["ch:tot_", "ch:melnik_", "excluded"]],
  ["gachie2|main|-|Round 6|104", ["ch:pandaladin", "ch:ijimbo", "excluded"]],
  ["gachie4|final|-|-|41", ["ch:enragedoxygen", "ch:pandaladin", "excluded"]],
  ["fisting1|main|-|Round 4|58", ["ch:guyshiled", "ch:morozilla", "excluded"]]
]);

function applyHistoryDecisions(events) {
  return events.map(source => {
    const { key } = eventIdentity(source);
    if (!["ezl-613383594", "ezl-953091542", "ezl-726380715", "tg-nowolfs", "tg-rotateanotherday",
      "tg-gachie2", "tg-gachie4", "tg-fisting1"].includes(key)) return source;
    const event = structuredClone(source);
    if (key === "ezl-613383594" && !event.teams) {
      event.entries = juniorRosters(event, events);
      Object.assign(event, { teams: true, teamSize: 2, format: "Team", ratedIndividual: false });
    }
    if (key === "ezl-953091542") event.archiveOnly = true;
    const solevoy = key === "tg-nowolfs" && event.entries.find(e => e.id === "ch:solevoy");
    for (const m of event.matches) {
      if (solevoy?.faction) for (const side of [m.a, m.b]) {
        if (side?.entryId === solevoy.id) side.faction = solevoy.faction;
      }
      if (m.reviewed || !decisions.has(m.key)) continue;
      const [a, b, resultType, reportedOutcome, scores] = decisions.get(m.key);
      if (m.a?.entryId !== a || (m.b?.entryId ?? null) !== b || (m.sides && m.sides.length !== 1)) {
        throw new Error("Changed participants for historical decision: " + m.key);
      }
      if (resultType === "excluded") {
        m.excluded = true;
        m.reviewed = true;
        continue;
      }
      if (scores) {
        m.sourceScores = [m.a.score, m.b.score];
        [m.a.score, m.b.score] = scores;
      }
      Object.assign(m, { reviewed: true, verified: resultType === "played", technical: resultType !== "played",
        resultType, reportedOutcome });
    }
    return event;
  });
}

function loadSources(data) {
  const events = [...(data.events || []),
    ...(data.challonge?.events || []).map(e => fromChallonge(e, data.links)),
    ...(data.ezl || []).map(s => fromEzl(s, data.links))];
  const mirrors = new Map();
  for (const event of events) {
    const {key, mirror} = eventIdentity(event);
    // Challonge references one-based rows in the C5 export. EZL seat IDs use sheet rows.
    if (mirror) mirrors.set(key, new Map(event.entries.map(e => [Number(e.id.split(":").at(-1)) - 4, e])));
  }
  const merged = events.map(event => {
    const { key } = eventIdentity(event);
    const override = data.overrides?.[key] || {};
    if (event.source === "thundergrounds" && mirrors.has(key)) {
      event.matches = event.matches.map(match => {
        if (!match.ezl?.rows) return match;
        const enriched = { ...match };
        for (const [i, side] of ["a","b"].entries()) {
          const faction = mirrors.get(key).get(Number(match.ezl.rows[i]))?.faction;
          if (faction && match[side]) enriched[side] = { ...match[side], faction };
        }
        return enriched;
      });
    }
    return { ...event, start: override.start ?? event.start, needsDate: event.needsDate && !override.start,
      venueOverride: override.venueMode ?? event.venueOverride, needsVenue: override.needsVenue ?? event.needsVenue,
      seasonId: override.seasonId ?? event.seasonId,
      providerId: data.providers?.[key] ?? event.providerId, teamSize: override.teamSize ?? event.teamSize,
      existingTournamentId: override.existingTournamentId ?? event.existingTournamentId };
  });
  return applyHistoryDecisions(merged);
}

module.exports = { fromChallonge, fromEzl, loadSources, applyHistoryDecisions, historicalFaction };
