const { PUBLISHED_STATUSES } = require("./tournaments");

// Only changes visible on a tournament page count. updated_at also tracks
// internal settings and private pairing drafts.
const PUBLIC_FIELDS = [
  "name", "description", "startsAt", "venueMode", "venueAddress", "rulesSummary",
  "rulesLink", "format", "registrationLimit", "waitlistEnabled", "gameSystem", "participantMode",
  "ratingPolicy", "customAllowed", "pairingType", "status", "logoData", "finalResults"
];

async function sitemap(client) {
  const { rows: tournaments } = await client.query(`
    SELECT t.slug, t.status, t.created_at AS "createdAt", t.published_at AS "publishedAt",
           t.started_at AS "startedAt", t.completed_at AS "completedAt", t.cancelled_at AS "cancelledAt",
           (SELECT max(e.created_at) FROM tournament_audit_events e
              WHERE e.tournament_id = t.id AND e.created_at >= coalesce(t.published_at, t.created_at)
                AND e.event_type IN ('update', 'registration_registration_open', 'registration_registration_closed')
                AND EXISTS (SELECT FROM unnest($2::text[]) AS f(key)
                             WHERE (e.before -> f.key) IS DISTINCT FROM (e.after -> f.key))
           ) AS "publicEditAt"
    FROM tournaments t WHERE t.status = ANY($1::text[]) ORDER BY t.id`, [PUBLISHED_STATUSES, PUBLIC_FIELDS]);
  // The public team directory includes archived profiles. Its UI search limit
  // is not a visibility rule. Never select logos, rosters or account details here.
  const { rows: teams } = await client.query("SELECT slug FROM player_teams ORDER BY id");
  const { rows: leagues } = await client.query("SELECT slug FROM leagues ORDER BY id");
  return { tournaments, teams, leagues };
}

async function leagueEvents(client, id) {
  const { rows } = await client.query(`
    SELECT t.slug, t.name FROM league_tournaments lt JOIN tournaments t ON t.id = lt.tournament_id
    WHERE lt.league_id = $1 AND t.status = ANY($2::text[])
    ORDER BY t.starts_at DESC NULLS LAST, t.id DESC`, [id, PUBLISHED_STATUSES]);
  return rows;
}

async function historyEventName(client, key) {
  const { rows } = await client.query("SELECT payload->>'name' AS name FROM history_events WHERE history_key = $1", [key]);
  return rows[0]?.name || "";
}

module.exports = { sitemap, leagueEvents, historyEventName };
