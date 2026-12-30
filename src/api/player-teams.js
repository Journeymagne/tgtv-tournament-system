const { HttpError, ValidationError } = require("../http/io");
const kt24Start = require("../../public/game-data").seasons.find(s => s.id === "kt24-launch").startsAt;
const { requirePositiveIntId } = require("./params");
const usersRepo = require("../db/repositories/users");
const teamsRepo = require("../db/repositories/player-teams");
const rostersRepo = require("../db/repositories/team-rosters");
const roundsRepo = require("../db/repositories/tournament-rounds");
const { completedOrderBy } = require("../db/repositories/games");
const { rosterForViewer } = require("../domain/tournaments/privacy");
const { uniqueSlug } = require("../domain/tournaments/slug");
const {
  normalizeTeamName,
  teamNameKey,
  normalizeTeamDescription,
  normalizeTeamLogo
} = require("../domain/player-teams");

const { teamLogoView } = require("../domain/logos");

function teamView(team) {
  if (!team) return null;
  const { nameKey, ...view } = team;
  return teamLogoView(view);
}

async function requireTeam(client, id, forUpdate = false) {
  const teamId = requirePositiveIntId(id, 404, "Team not found");
  const team = await teamsRepo.findById(client, teamId, forUpdate);
  if (!team) throw new HttpError(404, "Team not found");
  return team;
}

async function requireMembership(client, team, user, { leader = false } = {}) {
  const membership = await teamsRepo.activeMembership(client, team.id, user.id);
  if (!membership && !user.isAdmin) throw new HttpError(403, "Active team membership required");
  if (leader && !user.isAdmin && membership?.role !== "leader") {
    throw new HttpError(403, "Team leader rights required");
  }
  return membership;
}

async function create({ client, user, body }) {
  const name = normalizeTeamName(body.name);
  const slug = await uniqueSlug(body.slug || name, (candidate) => teamsRepo.isSlugTaken(client, candidate));
  let team;
  try {
    team = await teamsRepo.insert(client, {
      slug,
      name,
      nameKey: teamNameKey(name),
      description: normalizeTeamDescription(body.description),
      logoData: normalizeTeamLogo(body.logoData),
      leaderUserId: user.id
    });
    const membership = await teamsRepo.addMembership(client, team.id, user, "leader");
    await teamsRepo.audit(client, {
      teamId: team.id,
      actorUserId: user.id,
      eventType: "team_create",
      entityType: "team",
      entityId: team.id,
      after: team,
      metadata: { membershipId: membership.id }
    });
  } catch (err) {
    if (err.code === "23505") throw new HttpError(409, "A team with this name already exists");
    throw err;
  }
  return { status: 201, body: { team: teamView(team) } };
}

async function list({ client, query }) {
  const teams = await teamsRepo.listPublic(client, query?.get("q") || "");
  return { teams: teams.map(teamView) };
}

async function administration({ client, query }) {
  const result=await teamsRepo.listPage(client,query,'admin');
  return {...result,teams:result.teams.map(teamView)};
}
async function leaderboard({ client, query }) {
  const result=await teamsRepo.listPage(client,query,'leaderboard');
  return {...result,teams:result.teams.map(teamView)};
}

async function profileData(client, team, user, query = new URLSearchParams()) {
  const memberships = await teamsRepo.listMemberships(client, team.id);
  const rosters = await rostersRepo.listByTeam(client, team.id);
  const firstRounds = await roundsRepo.listFirstByTournamentIds(client, [...new Set(rosters.map((roster) => roster.tournamentId))]);
  const firstRoundByTournamentId = new Map(firstRounds.map((round) => [round.tournamentId, round]));
  const { rows: tournamentRows } = await client.query(
    `SELECT t.id, t.slug, t.name, t.format, t.venue_mode, t.status, t.starts_at, t.faction_count, t.custom_allowed, t.classified_only,
       t.faction_reveal_mode, t.factions_revealed,
       t.history_key, entry->>'identityId' AS history_identity, entry->>'rank' AS history_rank
     FROM tournaments t
     LEFT JOIN history_events h ON h.tournament_id=t.id
     LEFT JOIN LATERAL jsonb_array_elements(h.payload->'entries') entry ON entry->>'teamId'=$2::text
     WHERE t.id = ANY($1::int[])`,
    [rosters.map((roster) => roster.tournamentId),team.id]
  );
  const tournamentById = new Map(tournamentRows.map((row) => [row.id, {
    id: row.id,
    slug: row.slug,
    name: row.name,
    format: row.format,
    ...(row.history_key && { historyKey: row.history_key, historyIdentity: row.history_identity, historyRank: row.history_rank }),
    venueMode: row.venue_mode,
    factionCount: row.faction_count || 1,
    factionRevealMode: row.faction_reveal_mode,
    factionsRevealed: row.factions_revealed,
    customAllowed: row.custom_allowed === true,
    classifiedOnly: row.classified_only === true,
    status: row.status,
    startsAt: row.starts_at instanceof Date ? row.starts_at.toISOString() : row.starts_at
  }]));
  const { rows: statsRows } = await client.query(
    `SELECT
       COUNT(DISTINCT r.tournament_id)::int AS tournaments,
       COUNT(DISTINCT r.id)::int AS rosters,
       COUNT(tm.id) FILTER (WHERE tm.phase = 'completed' AND ra.team_id <> rb.team_id)::int AS team_matches,
       COUNT(tm.id) FILTER (WHERE tm.phase = 'completed' AND ra.team_id <> rb.team_id AND
         ((ra.team_id = $1 AND tm.team_tournament_points_a > tm.team_tournament_points_b) OR
          (rb.team_id = $1 AND tm.team_tournament_points_b > tm.team_tournament_points_a)))::int AS wins,
       COUNT(tm.id) FILTER (WHERE tm.phase = 'completed' AND ra.team_id <> rb.team_id AND
         tm.team_tournament_points_a = tm.team_tournament_points_b)::int AS draws,
       COALESCE(SUM(CASE WHEN ra.team_id = $1 THEN tm.team_tournament_points_a WHEN rb.team_id = $1 THEN tm.team_tournament_points_b ELSE 0 END), 0)::int AS tournament_points,
       COALESCE(SUM(CASE WHEN ra.team_id = $1 THEN tm.team_game_points_a WHEN rb.team_id = $1 THEN tm.team_game_points_b ELSE 0 END), 0)::int AS game_points
     FROM tournament_team_rosters r
     JOIN tournaments t ON t.id = r.tournament_id
     LEFT JOIN tournament_team_matches tm ON tm.roster_a_id = r.id OR tm.roster_b_id = r.id
     LEFT JOIN tournament_team_rosters ra ON ra.id = tm.roster_a_id
     LEFT JOIN tournament_team_rosters rb ON rb.id = tm.roster_b_id
     WHERE r.team_id = $1 AND COALESCE(tm.completed_at, t.starts_at, t.created_at) >= $2::timestamptz
       AND (tm.team_game_points_a IS DISTINCT FROM 0 OR tm.team_game_points_b IS DISTINCT FROM 0)`,
    [team.id, kt24Start]
  );
  const { rows: gameRows } = await client.query(
    `SELECT g.id, g.status, g.result, g.elo, g.venue_mode, g.submitted_at,
            tm.round_number, l.mission, l.table_id, l.game_points_a, l.game_points_b,
            ra.id AS roster_a_id, ra.name AS roster_a_name, ra.team_id AS team_a_id,
            rb.id AS roster_b_id, rb.name AS roster_b_name, rb.team_id AS team_b_id,
            t.id AS tournament_id, t.slug AS tournament_slug, t.name AS tournament_name
     FROM tournament_team_match_games l
     JOIN games g ON g.id = l.game_id
     JOIN tournament_team_matches tm ON tm.id = l.team_match_id
     JOIN tournament_team_rosters ra ON ra.id = tm.roster_a_id
     JOIN tournament_team_rosters rb ON rb.id = tm.roster_b_id
     JOIN tournaments t ON t.id = tm.tournament_id
     WHERE ra.team_id = $1 OR rb.team_id = $1
     ORDER BY ${completedOrderBy(query.get('historySort'), query.get('historyDirection'))} LIMIT 50`,
    [team.id]
  );
  const viewerMembership = user ? memberships.find((item) => !item.endedAt && item.userId === user.id) : null;
  const canManageDeletion = Boolean(user?.isAdmin || viewerMembership?.role === "leader");
  const deleteBlockedReason = canManageDeletion ? await teamsRepo.deletionBlockReason(client, team.id) : null;
  return {
    team: { ...teamView(team), viewer: {
      isMember: Boolean(viewerMembership),
      isLeader: viewerMembership?.role === "leader",
      canAdmin: Boolean(user?.isAdmin),
      canDelete: canManageDeletion && !deleteBlockedReason,
      deleteBlockedReason
    } },
    currentMembers: memberships.filter((item) => !item.endedAt),
    formerMembers: memberships.filter((item) => item.endedAt),
    rosters: rosters.map((roster) => ({
      ...rosterForViewer(roster, user, {
        tournament: tournamentById.get(roster.tournamentId),
        rounds: firstRoundByTournamentId.has(roster.tournamentId) ? [firstRoundByTournamentId.get(roster.tournamentId)] : [],
        teamLeader: viewerMembership?.role === "leader"
      }),
      tournament: tournamentById.get(roster.tournamentId) || null
    })),
    recentGames: gameRows.map((row) => ({
      id: row.id,
      status: row.status,
      result: row.result,
      elo: row.elo,
      venueMode: row.venue_mode,
      submittedAt: row.submitted_at instanceof Date ? row.submitted_at.toISOString() : row.submitted_at,
      roundNumber: row.round_number,
      mission: row.mission,
      tableId: row.table_id,
      gamePointsA: row.game_points_a,
      gamePointsB: row.game_points_b,
      tournament: { id: row.tournament_id, slug: row.tournament_slug, name: row.tournament_name },
      rosterA: { id: row.roster_a_id, name: row.roster_a_name, teamId: row.team_a_id },
      rosterB: { id: row.roster_b_id, name: row.roster_b_name, teamId: row.team_b_id }
    })),
    stats: statsRows[0] || {}
  };
}

async function get({ client, user, params, query }) {
  const team = await teamsRepo.findBySlug(client, params.slug);
  if (!team) throw new HttpError(404, "Team not found");
  return profileData(client, team, user, query);
}

async function dashboard({ client, user, query }) {
  const myTeams = await teamsRepo.listForUser(client, user.id);
  const invitations = await teamsRepo.listInvitationsForUser(client, user.id);
  const publicTeams = query?.get("membershipOnly") === "1" ? [] : await teamsRepo.listPublic(client, query?.get("q") || "");
  return {
    myTeams: myTeams.map(teamView),
    incomingInvitations: invitations.filter((item) => item.inviteeUserId === user.id),
    outgoingInvitations: invitations.filter((item) => item.invitedByUserId === user.id),
    teams: publicTeams.map(teamView)
  };
}

async function update({ client, user, params, body }) {
  const team = await requireTeam(client, params.id, true);
  await requireMembership(client, team, user, { leader: true });
  if (team.archivedAt && !user.isAdmin) throw new HttpError(409, "Archived teams can be edited only by an administrator");
  const patch = {};
  if (Object.prototype.hasOwnProperty.call(body, "name")) {
    patch.name = normalizeTeamName(body.name);
    patch.nameKey = teamNameKey(patch.name);
  }
  if (Object.prototype.hasOwnProperty.call(body, "description")) patch.description = normalizeTeamDescription(body.description);
  if (Object.prototype.hasOwnProperty.call(body, "logoData")) patch.logoData = normalizeTeamLogo(body.logoData);
  try {
    if (require('../resources/audit').unchanged(team, patch)) return { team: teamView(team) };
    const updated = await teamsRepo.update(client, team.id, patch);
    await teamsRepo.audit(client, { teamId: team.id, actorUserId: user.id, eventType: "team_update", entityType: "team", entityId: team.id, before: team, after: updated });
    return { team: teamView(updated) };
  } catch (err) {
    if (err.code === "23505") throw new HttpError(409, "A team with this name already exists");
    throw err;
  }
}

async function invite({ client, user, params, body }) {
  const team = await requireTeam(client, params.id, true);
  await requireMembership(client, team, user);
  if (team.archivedAt) throw new HttpError(409, "Archived teams cannot send invitations");
  const inviteeId = requirePositiveIntId(body.userId, 400, "Choose a player to invite");
  const invitee = await usersRepo.findById(client, inviteeId);
  if (!invitee) throw new HttpError(404, "Player not found");
  if (await teamsRepo.activeMembership(client, team.id, invitee.id)) {
    throw new HttpError(409, "This player is already a team member");
  }
  try {
    const invitation = await teamsRepo.insertInvitation(client, { teamId: team.id, inviteeUserId: invitee.id, invitedByUserId: user.id });
    await teamsRepo.audit(client, { teamId: team.id, actorUserId: user.id, eventType: "invitation_create", entityType: "invitation", entityId: invitation.id, after: invitation });
    return { status: 201, body: { invitation } };
  } catch (err) {
    if (err.code === "23505") throw new HttpError(409, "A pending invitation already exists");
    throw err;
  }
}

async function addMember({ client, user, params, body }) {
  const team = await requireTeam(client, params.id, true);
  if (team.archivedAt) throw new HttpError(409, "Restore the archived team before adding players");
  const playerId = requirePositiveIntId(body.userId, 400, "Choose a player to add");
  const player = await usersRepo.findById(client, playerId);
  if (!player) throw new HttpError(404, "Player not found");
  if (await teamsRepo.activeMembership(client, team.id, player.id)) {
    throw new HttpError(409, "This player is already a team member");
  }
  const membership = await teamsRepo.addMembership(client, team.id, player, "member");
  const invitations = await teamsRepo.revokePendingInvitations(client, team.id, player.id);
  await teamsRepo.audit(client, {
    teamId: team.id, actorUserId: user.id, eventType: "member_add",
    entityType: "membership", entityId: membership.id, after: membership,
    metadata: { revokedInvitationIds: invitations.map((invitation) => invitation.id) }
  });
  return { status: 201, body: { membership } };
}

async function requirePendingInvitation(client, id) {
  const found = await teamsRepo.invitationById(client, id);
  if (!found) throw new HttpError(404, "Invitation not found");
  // Membership and invitation changes must lock the team before its invitations.
  const team = await requireTeam(client, found.teamId, true);
  const invitation = await teamsRepo.invitationById(client, id, true);
  if (!invitation) throw new HttpError(404, "Invitation not found");
  if (invitation.status !== "pending") throw new HttpError(409, "This invitation is no longer pending");
  return { team, invitation };
}

async function respondInvitation({ client, user, params, action }) {
  const id = requirePositiveIntId(params.id, 404, "Invitation not found");
  const { team, invitation } = await requirePendingInvitation(client, id);
  if (team.archivedAt) throw new HttpError(409, "Archived team invitations cannot be accepted");
  if (action === "accept") {
    if (invitation.inviteeUserId !== user.id) throw new HttpError(403, "Only the invited player can accept");
    let membership;
    try {
      membership = await teamsRepo.addMembership(client, team.id, user, "member");
    } catch (err) {
      if (err.code === "23505") throw new HttpError(409, "You are already a member of this team");
      throw err;
    }
    await teamsRepo.updateInvitationStatus(client, invitation.id, "accepted");
    await teamsRepo.audit(client, { teamId: team.id, actorUserId: user.id, eventType: "invitation_accept", entityType: "membership", entityId: membership.id, metadata: { invitationId: invitation.id } });
    return { membership };
  }
  if (invitation.inviteeUserId !== user.id) throw new HttpError(403, "Only the invited player can decline");
  const updated = await teamsRepo.updateInvitationStatus(client, invitation.id, "declined");
  await teamsRepo.audit(client, { teamId: team.id, actorUserId: user.id, eventType: "invitation_decline", entityType: "invitation", entityId: invitation.id });
  return { invitation: updated };
}

async function revokeInvitation({ client, user, params }) {
  const id = requirePositiveIntId(params.id, 404, "Invitation not found");
  const { team, invitation } = await requirePendingInvitation(client, id);
  const membership = await teamsRepo.activeMembership(client, team.id, user.id);
  if (!user.isAdmin && invitation.invitedByUserId !== user.id && membership?.role !== "leader") {
    throw new HttpError(403, "Only the sender, team leader, or administrator can revoke this invitation");
  }
  const updated = await teamsRepo.updateInvitationStatus(client, invitation.id, "revoked");
  await teamsRepo.audit(client, { teamId: team.id, actorUserId: user.id, eventType: "invitation_revoke", entityType: "invitation", entityId: invitation.id });
  return { invitation: updated };
}

async function chooseSuccessor(client, team, leavingMembership) {
  const members = (await teamsRepo.listMemberships(client, team.id))
    .filter((item) => !item.endedAt && item.id !== leavingMembership.id && item.userId);
  return members.sort((a, b) => String(a.joinedAt).localeCompare(String(b.joinedAt)) || a.id - b.id)[0] || null;
}

// Match roster writes and tournament start: organizations, tournaments, then team.
// A registration can finish while we wait, so recheck the affected events after
// locking the team instead of acquiring another tournament out of order.
async function lockDepartureTeam(client, teamId, userId) {
  const affected = () => client.query(
    `SELECT DISTINCT t.id, t.provider_id FROM tournaments t
     JOIN tournament_team_rosters r ON r.tournament_id = t.id
     WHERE r.team_id = $1 AND t.status IN ('draft','registration_open','registration_closed','in_progress')
       AND (r.captain_user_id = $2 OR EXISTS (
         SELECT 1 FROM tournament_team_roster_members rm
         WHERE rm.roster_id = r.id AND rm.user_id = $2 AND rm.ended_at IS NULL
       ))`, [teamId, userId]
  );
  const { rows } = await affected();
  const providers = rows.map(row => row.provider_id).filter(Boolean);
  if (providers.length) {
    await client.query("SELECT id FROM tournament_providers WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE", [providers]);
  }
  if (rows.length) {
    await client.query("SELECT id FROM tournaments WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE", [rows.map(row => row.id)]);
  }
  const team = await requireTeam(client, teamId, true);
  const current = await affected();
  if (current.rows.some(event => !rows.some(row => row.id === event.id && row.provider_id === event.provider_id))) {
    throw new HttpError(409, "Team tournament registrations changed. Reload and try again");
  }
  return team;
}

async function leaveMembership(client, team, membership, actor, reason) {
  if (await teamsRepo.hasLockedActiveRoster(client, team.id, membership.userId)) {
    throw new HttpError(409, "A player in an active tournament roster cannot leave or be removed");
  }
  const wasLeader = membership.role === "leader";
  const successor = wasLeader ? await chooseSuccessor(client, team, membership) : null;
  if (successor && !team.archivedAt) await require('../resources/enforce').activeTeams(client, successor.userId);
  const ended = await teamsRepo.endMembership(client, membership.id, reason, actor.id);
  const { rows: departed } = await client.query(
    `UPDATE tournament_team_roster_members rm
     SET ended_at = NOW(), changed_by_user_id = $3, updated_at = NOW()
     FROM tournament_team_rosters r, tournaments t
     WHERE rm.roster_id = r.id AND r.tournament_id = t.id
       AND r.team_id = $1 AND rm.user_id = $2 AND rm.ended_at IS NULL
       AND t.status IN ('draft','registration_open','registration_closed')
     RETURNING rm.roster_id`,
    [team.id, membership.userId, actor.id]
  );
  // Only rosters that lost a slot become incomplete, regardless of team size.
  await client.query(
    `UPDATE tournament_team_rosters r SET
       captain_user_id = CASE WHEN r.captain_user_id = $2 THEN NULL ELSE r.captain_user_id END,
       status = CASE WHEN r.status = 'registered' AND r.id = ANY($3::int[]) THEN 'incomplete' ELSE r.status END,
       updated_at = NOW()
     FROM tournaments t
     WHERE r.tournament_id = t.id AND r.team_id = $1
       AND (r.captain_user_id = $2 OR r.id = ANY($3::int[]))
       AND t.status IN ('draft','registration_open','registration_closed','in_progress')`,
    [team.id, membership.userId, departed.map(row => row.roster_id)]
  );
  if (wasLeader && successor) {
    await teamsRepo.setMembershipRole(client, successor.id, "leader");
    await teamsRepo.update(client, team.id, { leaderUserId: successor.userId });
  } else if (wasLeader) {
    await teamsRepo.update(client, team.id, { leaderUserId: null, archivedAt: new Date().toISOString() });
  }
  await teamsRepo.audit(client, {
    teamId: team.id,
    actorUserId: actor.id,
    eventType: reason === "left" ? "membership_leave" : "membership_remove",
    entityType: "membership",
    entityId: membership.id,
    before: membership,
    after: ended,
    metadata: { successorUserId: successor?.userId || null }
  });
  return ended;
}

async function leave({ client, user, params }) {
  const team = await lockDepartureTeam(client, requirePositiveIntId(params.id, 404, "Team not found"), user.id);
  const membership = await teamsRepo.activeMembership(client, team.id, user.id, true);
  if (!membership) throw new HttpError(409, "You are not a member of this team");
  return { membership: await leaveMembership(client, team, membership, user, "left") };
}

async function removeMember({ client, user, params }) {
  const teamId = requirePositiveIntId(params.id, 404, "Team not found");
  await requireMembership(client, await requireTeam(client, teamId), user, { leader: true });
  const membershipId = requirePositiveIntId(params.membershipId, 404, "Membership not found");
  const target = await teamsRepo.membershipById(client, membershipId);
  if (!target || target.teamId !== teamId || target.endedAt) throw new HttpError(404, "Membership not found");
  const team = await lockDepartureTeam(client, teamId, target.userId);
  await requireMembership(client, team, user, { leader: true });
  const membership = await teamsRepo.membershipById(client, membershipId, true);
  if (!membership || membership.teamId !== team.id || membership.endedAt) throw new HttpError(404, "Membership not found");
  if (membership.userId === user.id && !user.isAdmin) throw new ValidationError("Use the leave action to leave your own team");
  return { membership: await leaveMembership(client, team, membership, user, "removed") };
}

async function transferLeadership({ client, user, params, body }) {
  const team = await requireTeam(client, params.id, true);
  await requireMembership(client, team, user, { leader: true });
  const targetUserId = requirePositiveIntId(body.userId, 400, "Choose a current member");
  const target = await teamsRepo.activeMembership(client, team.id, targetUserId, true);
  if (!target) throw new ValidationError("Leadership can be transferred only to a current member");
  if (target.role === "leader") return { team: teamView(team) };
  if (!team.archivedAt) await require('../resources/enforce').activeTeams(client, target.userId);
  const oldLeader = await teamsRepo.activeMembership(client, team.id, team.leaderUserId, true);
  if (oldLeader) await teamsRepo.setMembershipRole(client, oldLeader.id, "member");
  await teamsRepo.setMembershipRole(client, target.id, "leader");
  const updated = await teamsRepo.update(client, team.id, { leaderUserId: target.userId });
  await teamsRepo.audit(client, { teamId: team.id, actorUserId: user.id, eventType: "leadership_transfer", entityType: "team", entityId: team.id, before: { leaderUserId: team.leaderUserId }, after: { leaderUserId: target.userId } });
  return { team: teamView(updated) };
}

async function archive({ client, user, params }) {
  const team = await requireTeam(client, params.id, true);
  await requireMembership(client, team, user, { leader: true });
  if (team.archivedAt) return { team: teamView(team) };
  if (await teamsRepo.hasUnfinishedRoster(client, team.id)) {
    throw new HttpError(409, "A team with a roster in an unfinished tournament cannot be archived");
  }
  const updated = await teamsRepo.update(client, team.id, { archivedAt: new Date().toISOString() });
  await teamsRepo.audit(client, { teamId: team.id, actorUserId: user.id, eventType: "team_archive", entityType: "team", entityId: team.id, before: team, after: updated });
  return { team: teamView(updated) };
}

async function restore({ client, user, params }) {
  const team = await requireTeam(client, params.id, true);
  if (!team.archivedAt) return { team: teamView(team) };
  await require('../resources/enforce').activeTeams(client, team.leaderUserId);
  const updated = await teamsRepo.update(client, team.id, { archivedAt: null });
  await teamsRepo.audit(client, { teamId: team.id, actorUserId: user.id, eventType: "team_restore", entityType: "team", entityId: team.id, before: team, after: updated });
  return { team: teamView(updated) };
}

async function remove({ client, user, params }) {
  const teamId = requirePositiveIntId(params.id, 404, "Team not found");
  // Tournament operations lock the tournament before its teams and rosters.
  // Use the same order so deletion cannot race with pairing or registration.
  const { rows: tournaments } = await client.query(
    `SELECT t.id FROM tournaments t
     WHERE EXISTS (SELECT 1 FROM tournament_team_rosters r WHERE r.tournament_id = t.id AND r.team_id = $1)
     ORDER BY t.id FOR UPDATE`,
    [teamId]
  );
  const team = await requireTeam(client, teamId, true);
  await requireMembership(client, team, user, { leader: true });
  const { rows: rosters } = await client.query(
    "SELECT id, tournament_id FROM tournament_team_rosters WHERE team_id = $1 ORDER BY id FOR UPDATE",
    [team.id]
  );
  if (rosters.some((roster) => !tournaments.some((tournament) => tournament.id === roster.tournament_id))) {
    throw new HttpError(409, "Team tournament registrations changed. Reload and try again");
  }
  const reason = await teamsRepo.deletionBlockReason(client, team.id);
  if (reason === "matches") throw new HttpError(409, "A team with played, scheduled, or active matches cannot be deleted");
  if (reason === "activeTournament") throw new HttpError(409, "A team with an active tournament roster cannot be deleted");
  await teamsRepo.remove(client, team.id);
  // Keep the deletion event without a team FK, which would cascade on deletion.
  await teamsRepo.audit(client, {
    actorUserId: user.id, eventType: "team_delete", entityType: "team", entityId: team.id,
    before: team, metadata: { rosterIds: rosters.map((roster) => roster.id) }
  });
  return { deletedTeamId: team.id };
}

async function members({ client, user, params }) {
  const team = await requireTeam(client, params.id);
  return { team: teamView(team), currentMembers: (await teamsRepo.listMemberships(client, team.id)).filter(member => !member.endedAt) };
}

module.exports = {
  members,
  create,
  list,
  administration,
  leaderboard,
  get,
  dashboard,
  update,
  invite,
  addMember,
  acceptInvitation: (ctx) => respondInvitation({ ...ctx, action: "accept" }),
  declineInvitation: (ctx) => respondInvitation({ ...ctx, action: "decline" }),
  revokeInvitation,
  leave,
  removeMember,
  transferLeadership,
  archive,
  restore,
  remove,
  profileData,
  teamView
};
