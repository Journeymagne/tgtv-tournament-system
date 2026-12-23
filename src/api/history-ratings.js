const { acquireRatingWriteLock } = require("../db/rating-write-lock");
const tournaments = require("../db/repositories/tournaments");
const participants = require("../db/repositories/tournament-participants");
const rounds = require("../db/repositories/tournament-rounds");
const matches = require("../db/repositories/tournament-matches");
const games = require("../db/repositories/games");
const rosters = require("../db/repositories/team-rosters");
const teamMatches = require("../db/repositories/team-matches");
const { participantIdentity, participantResultKey, tournamentResultSnapshot } = require("../domain/tournaments/results");
const { prepareHistory, canShareHistoricalClub } = require("../domain/history-ratings");
const { isPreviousEdition } = require("../../public/game-data");
const { recalculateCompletedGameRatings } = require("./rating-replay");
const { recalculateTeamRatings } = require("./team-tournaments");

async function addEntries(client, tournamentId, event) {
  const entries = new Map(), profiles = new Map(), names = new Set();
  const results = [], links = [];
  for (const entry of event.entries) {
    const id = event.teams ? entry.teamId : entry.userId;
    if (!entry.id || !entry.name?.trim() || entries.has(entry.id) ||
        (id != null && (!Number.isSafeInteger(id) || id <= 0 ||
          (profiles.has(id) && (!event.teams || !canShareHistoricalClub(profiles.get(id),entry)))))) {
      throw new Error("Invalid or duplicate entrant in " + event.key);
    }
    if (id) profiles.set(id,entry);
    // Homonymous EZL rows identify different seats. Keep the published names.
    let nameKey = entry.name.trim().toLowerCase();
    if (names.has(nameKey)) nameKey += "#" + entry.id;
    names.add(nameKey);
    const seed = entries.size + 1;
    if (event.teams) {
      if (!entry.teamId) throw new Error("Resolve the historical team before rating " + event.key);
      const members = entry.members || [];
      const activeSlots = event.teamSize === 4 ? 4 : 3;
      const roster = await rosters.insert(client, {
        tournamentId, teamId: entry.teamId, name: entry.name, nameKey, seed,
        teamNameSnapshot: entry.name, status: "finished"
      }, members.slice(0, activeSlots).map((m, i) => ({ userId: m.userId || null, slot: i + 1, isProxy: m.isProxy,
        displayNameSnapshot: m.name, factionSnapshot: m.faction || "" })));
      // Keep extra players beyond the historical active slots as
      // historical members so their actual boards still point at their seats.
      for (const m of members.slice(activeSlots)) {
        const { rows: [extra] } = await client.query(`INSERT INTO tournament_team_roster_members
          (tournament_id,roster_id,user_id,slot,display_name_snapshot,faction_snapshot,is_proxy,joined_at,ended_at)
          VALUES ($1,$2,$3,1,$4,$5,$6,$7,$7) RETURNING *`,
        [tournamentId, roster.id, m.userId ?? null, m.name, m.faction || "", !!m.isProxy, event.start]);
        roster.members.push(rosters.mapRosterMember(extra));
      }
      roster.byEntry = new Map(members.map((m, i) => [m.id, roster.members[i]]));
      if (roster.byEntry.size !== members.length) throw new Error("Duplicate historical roster member");
      entries.set(entry.id, roster);
      links.push({ entry_id: entry.id, roster_id: roster.id });
      for (const [entry_id, member] of roster.byEntry) links.push({ entry_id, member_id: member.id });
      if (entry.rank) {
        await rosters.update(client, roster.id, { finalPlace: entry.rank });
        results.push({ rosterId: roster.id, rank: entry.rank, teamTournamentPoints: entry.points });
      }
    } else {
      const seat = await participants.insert(client, {
        tournamentId, userId: entry.userId, displayName: entry.name, displayNameKey: nameKey,
        faction: entry.faction || "", seed, status: "finished", source: "admin_bulk"
      });
      entries.set(entry.id, entry.isProxy ? await participants.update(client, seat.id, { isProxy: true }) : seat);
      links.push({ entry_id: entry.id, participant_id: seat.id });
      if (entry.rank) results.push({ participantId: seat.id, rank: entry.rank, matchPoints: entry.points });
    }
  }
  await client.query(`INSERT INTO history_entries(tournament_id,entry_id,participant_id,roster_id,member_id)
    SELECT $1,entry_id,participant_id,roster_id,member_id FROM jsonb_to_recordset($2::jsonb)
    AS link(entry_id text,participant_id integer,roster_id integer,member_id integer)`, [tournamentId, JSON.stringify(links)]);
  return { entries, finalResults: results.sort((a, b) => a.rank - b.rank) };
}

function noFactionStats(event, match) {
  return isPreviousEdition(match.playedAt || event.start) || event.factionStats === false || match.series || match.resultType === "winner_only" ||
    match.a?.score == null || match.b?.score == null;
}

function snapshot(entry, side, match, event) {
  const isProxy = Boolean(entry.isProxy || side.isProxy);
  const faction = noFactionStats(event, match) ? "" : side.faction || entry.faction || entry.factionSnapshot || "";
  return { ...entry, userId: isProxy ? null : entry.userId, isProxy, faction,
    displayName: entry.displayName || entry.displayNameSnapshot, factions: faction ? [faction] : [] };
}

function resultFor(pair, match) {
  const [a, b] = pair.map(participantResultKey);
  if (a === b) throw new Error("Historical self-match: " + match.key);
  const score = (entry, side) => ({ total: side.score ?? null, faction: entry.faction });
  return { winnerId: match.reportedOutcome === "draw" ? null : match.reportedOutcome === "a" ? a : b,
    scores: { [a]: score(pair[0], match.a), [b]: score(pair[1], match.b) },
    confirmedAt: match.playedAt, historicalKey: match.key, ...(match.series && { historicalSeries: true }) };
}

// Freeze the actual lineup for this game. The registered faction and current
// account association can differ from the ones reported for a given round.
async function addGame(client, event, sourceId, pair, match, slot = 0) {
  const game = await games.insert(client, {
    sourceType: slot ? "team_match_game" : "tournament_match", sourceId, sourceSlot: slot,
    venueMode: event.venueMode, approvedOpsId: event.approvedOpsId,
    playerIds: pair.map(p => p.userId).filter(Number.isInteger),
    participants: pair.map(p => ({ userId: p.userId, resultKey: participantResultKey(p), isProxy: p.isProxy,
      tournamentParticipantId: slot ? null : p.id, displayNameSnapshot: p.displayName, factionSnapshot: p.faction }))
  });
  const result = resultFor(pair, match);
  if (noFactionStats(event, match)) result.historicalNoStats = true;
  if (match.resultType) result.historicalResultType = match.resultType;
  await games.saveFinalResult(client, game.id, { result: slot ? result : tournamentResultSnapshot(result, pair), elo: null });
  await client.query("UPDATE games SET submitted_at=$2 WHERE id=$1", [game.id, match.playedAt]);
  return game.id;
}

async function addSolo(client, context, entries, match, event) {
  const pair = [match.a, match.b].map(side => snapshot(lookup(entries, side, match), side, match, event));
  const winner = match.reportedOutcome === "a" ? pair[0] : match.reportedOutcome === "b" ? pair[1] : null;
  const row = await matches.insert(client, {
    ...context, participantAId: pair[0].id, participantBId: pair[1].id,
    participantSnapshots: Object.fromEntries(pair.map(p => [p.id, participantIdentity(p)])),
    isBye: false, status: "active",
    matchPoints: Object.fromEntries(pair.map((p, i) => [p.id, [match.a, match.b][i].points ?? (winner ? (p === winner ? 3 : 0) : 1)]))
  });
  const gameId = await addGame(client, event, row.id, pair, match);
  await matches.update(client, row.id, { status: "completed", completedAt: match.playedAt,
    winnerParticipantId: winner?.id ?? null, gameId });
}

function lookup(entries, side, match) {
  const entry = entries.get(side.entryId);
  if (!entry) throw new Error("Unknown historical participant in " + match.key);
  return entry;
}

async function addTeam(client, context, entries, match, event) {
  const pair = [match.a, match.b].map(side => lookup(entries, side, match));
  const row = await teamMatches.insert(client, { ...context, rosterAId: pair[0].id, rosterBId: pair[1].id,
    pairingType: event.pairingType, captainPairingEnabled: event.captainPairingEnabled, teamSize: event.teamSize === 4 ? 4 : undefined });
  // A correction can supersede the source TP. Keep the original TP in the
  // protocol, but the native team replay reads the winner from these columns.
  const a = match.a.points, b = match.b.points;
  const known = Number.isInteger(a) && Number.isInteger(b) &&
    (a > b ? "a" : b > a ? "b" : "draw") === match.reportedOutcome;
  const points = known ? [a, b] : { a: [2, 0], b: [0, 2], draw: [1, 1] }[match.reportedOutcome];
  // An unresolved team result can still have documented personal games.
  await teamMatches.update(client, row.id, { phase: "completed", completedAt: match.playedAt,
    teamGamePointsA: match.a.score, teamGamePointsB: match.b.score,
    teamTournamentPointsA: match.heldReason ? null : points[0],
    teamTournamentPointsB: match.heldReason ? null : points[1] });
  for (const [i, board] of match.boards.entries()) {
    if (board.heldReason) continue;
    const sides = [board.a, board.b].map((side, j) => snapshot(lookup(pair[j].byEntry, side, board), side, board, event));
    const gameId = await addGame(client, event, row.id, sides, board, i + 1);
    const link = await teamMatches.insertGameLink(client, { teamMatchId: row.id, gameId, slot: i + 1,
      rosterAMemberId: sides[0].id, rosterBMemberId: sides[1].id });
    if (board.a.points != null || board.b.points != null) {
      await teamMatches.updateGamePoints(client, link.id, board.a.points, board.b.points);
    }
  }
}

async function addEvent(client, event, existingId) {
  const scheduled = new Map();
  for (const m of event.matches) {
    // Playoff game numbers are not round numbers. Keep an unlabelled stage
    // together and retain the exact fixture labels in the private protocol.
    const round = JSON.stringify([m.stage, m.round]);
    if (!scheduled.has(round)) scheduled.set(round, []);
    scheduled.get(round).push(m);
  }
  const knockout = !event.teams && /^single[ _]elimination$/i.test(event.format);
  const details = {
    slug: "history-" + event.key, name: event.name, startsAt: event.start,
    providerId: event.providerId, challengeCreditPolicy: "none",
    ratingPolicy: event.ratingPolicy, venueMode: event.venueMode, seasonId: event.seasonId,
    approvedOpsId: event.approvedOpsId, format: knockout ? "single_elimination" : "swiss",
    swissRoundCount: knockout ? null : scheduled.size || null,
    singleEliminationSize: knockout && [8, 16, 32, 64].includes(event.entries.length) ? event.entries.length : null,
    participantMode: event.teams ? "team" : "individual", teamSize: event.teams ? Math.min(3, event.teamSize) : null,
    pairingType: event.pairingType, captainPairingEnabled: event.captainPairingEnabled,
    rulesSummary: event.format || "", rulesLink: event.url || ""
  };
  const { id } = existingId ? await tournaments.update(client, existingId, details) : await tournaments.insert(client, details);
  await client.query(`UPDATE tournaments SET history_key=$2,provider_id=$3,team_rating_policy=$4,team_size=CASE WHEN $5 THEN 4 ELSE team_size END WHERE id=$1`,
    [id, event.key, event.providerId ?? null, event.teamRatingPolicy, event.teams && event.teamSize === 4]);
  await client.query(`INSERT INTO history_events(history_key,tournament_id,payload) VALUES($1,$2,$3)
    ON CONFLICT(history_key) DO UPDATE SET payload=excluded.payload`, [event.key, id, event]);
  const { entries, finalResults } = await addEntries(client, id, event);
  let roundNumber = 0, completedAt = event.start;
  for (const fixtures of scheduled.values()) {
    const dates = fixtures.flatMap(m => [m.playedAt, ...m.boards.map(board => board.playedAt)]).sort();
    if (dates.at(-1) > completedAt) completedAt = dates.at(-1);
    const round = await rounds.insert(client, { tournamentId: id, roundNumber: ++roundNumber, status: "completed",
      startedAt: dates[0], completedAt: dates.at(-1), metadata: { history: fixtures.map(m =>
        ({ key: m.key, stage: m.stage, group: m.group, round: m.round, no: m.no })) } });
    let position = 0;
    const context = () => ({ tournamentId: id, roundId: round.id, roundNumber, bracketPosition: ++position });
    for (const match of fixtures) {
      if (event.archiveOnly) continue;
      if (event.teams) {
        // Doubles require two rosters. Byes stay in the archive, with TP included in final standings.
        if (!match.heldReason || match.boards.some(b => !b.heldReason)) await addTeam(client, context(), entries, match, event);
      } else if (match.heldReason === "bye") {
        const side = match.a || match.b;
        const winner = entries.get(side?.entryId);
        if (winner) await matches.insert(client, { ...context(), isBye: true, status: "completed",
          participantAId: winner.id, winnerParticipantId: winner.id, completedAt: match.playedAt,
          matchPoints: side.points == null ? null : { [winner.id]: side.points } });
      } else {
        // Never rate the aggregate in addition to its detailed games.
        for (const game of match.boards.length ? match.boards : [match]) {
          if (!game.heldReason) await addSolo(client, context(), entries, game, event);
        }
      }
    }
  }
  await tournaments.update(client, id, { status: "completed", startedAt: event.start,
    publishedAt: event.start, completedAt, finalResults: finalResults.length ? finalResults : null });
  return { id, key: event.key, venueMode: event.venueMode, seasonId: event.seasonId, matches: event.matches.length };
}

// Capture the exact synthetic team IDs from the old protocols before changing
// them. Locking their rows keeps new FK references from racing the cleanup.
async function archiveTeams(client, keys) {
  const { rows } = await client.query(`SELECT p.id FROM player_teams p
    WHERE p.archived_at=p.created_at AND p.slug=p.name_key AND p.leader_user_id IS NULL
      AND p.description='' AND p.logo_data IS NULL
      AND NOT EXISTS (SELECT 1 FROM history_team_before b WHERE b.team_id=p.id)
      AND EXISTS (
        SELECT 1 FROM (
          SELECT payload FROM history_events WHERE history_key=ANY($1::text[])
          UNION ALL SELECT payload FROM history_pending WHERE history_key=ANY($1::text[])
        ) h CROSS JOIN LATERAL jsonb_array_elements(h.payload->'entries') e
        WHERE h.payload->>'teams'='true' AND e->>'teamId'=p.id::text
          AND p.slug='archive-'||left(encode(sha256(convert_to(e->>'identityId','UTF8')),'hex'),24)
      )
    ORDER BY p.id FOR UPDATE`, [keys]);
  return rows.map(row => row.id);
}

async function removeUnusedTeams(client, ids) {
  if (!ids.length) return;
  await client.query(`DELETE FROM player_teams p WHERE p.id=ANY($1::int[])
    AND NOT EXISTS (SELECT 1 FROM tournament_team_rosters WHERE team_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM player_team_memberships WHERE team_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM player_team_invitations WHERE team_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM player_team_audit_events WHERE team_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM achievement_awards WHERE team_id=p.id)
    AND NOT EXISTS (
      SELECT 1 FROM (SELECT payload FROM history_events UNION ALL SELECT payload FROM history_pending) h
      CROSS JOIN LATERAL jsonb_array_elements(h.payload->'entries') e
      WHERE h.payload->>'teams'='true' AND e->>'teamId'=p.id::text
    )`, [ids]);
}

// Only history_events joined on both keys can authorize removal. Delete the
// links before their canonical games and seats, respecting the match guards.
async function clearEvents(client, keys, remove) {
  const { rows } = await client.query(`SELECT t.id, t.history_key AS key, t.participant_mode AS mode
    FROM tournaments t JOIN history_events h ON h.tournament_id=t.id AND h.history_key=t.history_key
    WHERE t.history_key=ANY($1::text[]) ORDER BY t.id FOR UPDATE OF t,h`, [keys]);
  if (!rows.length) return rows;
  const ids = [rows.map(row => row.id)];
  const { rows: links } = await client.query(`SELECT game_id FROM tournament_matches
    WHERE tournament_id=ANY($1::int[]) AND game_id IS NOT NULL
    UNION ALL SELECT game_id FROM tournament_team_match_games WHERE tournament_id=ANY($1::int[])`, ids);
  await client.query("DELETE FROM tournament_rounds WHERE tournament_id=ANY($1::int[])", ids);
  if (links.length) await client.query(`DELETE FROM games WHERE id=ANY($1::int[])
    AND source_type IN ('tournament_match','team_match_game')`, [links.map(row => row.game_id)]);
  if (remove) {
    await client.query("DELETE FROM tournaments WHERE id=ANY($1::int[])", ids);
  } else {
    await client.query("DELETE FROM tournament_participants WHERE tournament_id=ANY($1::int[])", ids);
    await client.query("DELETE FROM tournament_team_rosters WHERE tournament_id=ANY($1::int[])", ids);
  }
  return rows;
}

async function rollbackHistory(client, keys) {
  if (!Array.isArray(keys) || !keys.length) throw new Error("Historical keys required for rollback");
  await acquireRatingWriteLock(client);
  const teams = await archiveTeams(client, keys);
  const removed = await clearEvents(client, keys, true);
  const { rows: pending } = await client.query(`DELETE FROM history_pending
    WHERE history_key=ANY($1::text[]) RETURNING history_key AS key`, [keys]);
  await removeUnusedTeams(client, teams);
  if (removed.length) {
    await recalculateCompletedGameRatings(client);
    if (removed.some(row => row.mode === "team")) await recalculateTeamRatings(client);
  }
  return { removed, pending };
}

// All writes, including correction and replay, share the caller's transaction.
async function importHistory(client, input, { replace = false } = {}) {
  const { events, skipped, held } = prepareHistory(input);
  await acquireRatingWriteLock(client);
  const teams = replace ? await archiveTeams(client, events.map(event => event.key)) : [];
  const inserted = [];
  let replayTeams = false;
  for (const event of events) {
    const { rows } = await client.query(
      `SELECT history_key FROM tournaments WHERE history_key=$1 OR slug=$2
       OR (history_key IS NULL AND lower(name)=lower($3) AND starts_at::date=$4::timestamptz::date)`,
      [event.key, "history-" + event.key, event.name, event.start]);
    if (rows.length && (!replace || rows.some(row => row.history_key !== event.key))) {
      skipped.push({ key: event.key, reason: "already-in-ktc" });
      continue;
    }
    const [prior] = rows.length ? await clearEvents(client, [event.key], false) : [];
    if (rows.length && !prior) throw new Error("Missing historical protocol for " + event.key);
    inserted.push(await addEvent(client, event, prior?.id));
    if (prior?.mode === "team" || event.teams) replayTeams = true;
  }
  if (inserted.length) {
    await removeUnusedTeams(client, teams);
    await recalculateCompletedGameRatings(client);
    if (replayTeams) await recalculateTeamRatings(client);
  }
  return { inserted, skipped, held };
}

module.exports = { importHistory, rollbackHistory, noFactionStats, archiveTeams, removeUnusedTeams };
