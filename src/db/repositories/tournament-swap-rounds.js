const { participantIdentity } = require("../../domain/tournaments/results");
const { registeredFactions } = require("../../domain/tournaments/factions");
const participants = require("./tournament-participants");

// Preserve prior pairings, including byes, without overwriting a replacement.
async function freezeEarlierPairings(client, participant, roundNumber) {
  await client.query(`UPDATE tournament_matches
    SET participant_snapshots = participant_snapshots || jsonb_build_object($2::int::text, $4::jsonb)
    WHERE tournament_id=$1 AND round_number < $3 AND $2 IN (participant_a_id,participant_b_id)
      AND NOT (participant_snapshots ? $2::int::text)`,
  [participant.tournamentId, participant.id, roundNumber, JSON.stringify(participantIdentity(participant))]);
}

// Called under the tournament lock. Several swaps may target the same round,
// so activation takes the last selection and undo restores the first baseline.
async function changeRoundFactions(client, tournamentId, roundNumber, undo = false) {
  const { rows } = await client.query(`SELECT DISTINCT ON (participant_id, member_id, user_id)
      participant_id, member_id, user_id, previous_factions, next_factions
    FROM tournament_swaps WHERE tournament_id=$1 AND effective_round=$2 AND superseded_at IS NULL
    ORDER BY participant_id, member_id, user_id, id ${undo ? "ASC" : "DESC"}`, [tournamentId, roundNumber]);
  for (const swap of rows) {
    const factions = undo ? swap.previous_factions : swap.next_factions;
    if (swap.participant_id) {
      const participant = await participants.lockById(client, swap.participant_id);
      if (!participant || participant.userId !== swap.user_id || participant.tournamentId !== tournamentId) continue;
      if (!undo) await freezeEarlierPairings(client, participant, roundNumber);
      await participants.update(client, participant.id, { faction: factions[0], factions });
    } else {
      const { rows: [member] } = await client.query(`SELECT factions, faction_snapshot AS faction
        FROM tournament_team_roster_members WHERE tournament_id=$1 AND id=$2 AND user_id=$3 AND ended_at IS NULL
        FOR UPDATE`, [tournamentId, swap.member_id, swap.user_id]);
      if (!member) continue;
      if (!undo) {
        // Legacy team games derive their primary faction and choices from the
        // live member. Freeze those values before changing this registration.
        await client.query(`UPDATE game_participants gp SET frozen_factions=$4::text[],
            faction_snapshot=COALESCE(NULLIF(gp.faction_snapshot,''), ($4::text[])[1], '')
          FROM tournament_team_match_games link JOIN tournament_team_matches tm ON tm.id=link.team_match_id
          WHERE tm.tournament_id=$1 AND tm.round_number < $2 AND gp.game_id=link.game_id
            AND gp.user_id=$5 AND gp.frozen_factions IS NULL
            AND ((gp.slot=1 AND link.roster_a_member_id=$3) OR (gp.slot=2 AND link.roster_b_member_id=$3))`,
        [tournamentId, roundNumber, swap.member_id, registeredFactions(member), swap.user_id]);
      }
      await client.query(`UPDATE tournament_team_roster_members SET faction_snapshot=$2, factions=$3, updated_at=NOW()
        WHERE id=$1`, [swap.member_id, factions[0], factions]);
    }
  }
}

// An organizer's later edit overrides queued changes and survives an undo
// of the current round. Earlier uses still count against the player's quota.
async function supersedeSelections(client, tournament, participantId, memberId) {
  if (tournament.status !== "in_progress") return;
  await client.query(`UPDATE tournament_swaps SET superseded_at=NOW()
    WHERE tournament_id=$1 AND superseded_at IS NULL AND (participant_id=$2 OR member_id=$3)
      AND effective_round >= (SELECT COALESCE(MAX(round_number),0) FROM tournament_rounds
        WHERE tournament_id=$1 AND status <> 'not_ready')`, [tournament.id, participantId, memberId]);
}

module.exports = { changeRoundFactions, supersedeSelections, freezeEarlierPairings };
