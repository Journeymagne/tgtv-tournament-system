// Older versions sometimes removed a proxy after the original player had
// already played. Restore only seats where both audit events and every saved
// game identify the same player. Keep the removal, seat ID and scores intact.
module.exports = {
  version: 239,
  name: "removed_proxy_players",
  async up(client) {
    return client.query(`
      WITH candidates AS (
        SELECT p.id, p.tournament_id, u.id AS player_id, e.before AS original
        FROM tournament_participants p
        JOIN tournaments t ON t.id = p.tournament_id
        JOIN LATERAL (
          SELECT id, before, after, created_at FROM tournament_audit_events
          WHERE tournament_id = t.id AND entity_type = 'participant' AND entity_id = p.id
            AND event_type = 'participant_replace' ORDER BY id DESC LIMIT 1
        ) e ON e.after->>'isProxy' = 'true' AND e.after->>'displayName' = p.display_name
          AND e.before->>'id' = p.id::text AND e.before->>'isProxy' = 'false'
        JOIN users u ON u.id::text = e.before->>'userId'
        WHERE t.status = 'in_progress' AND t.format = 'swiss' AND t.participant_mode = 'individual'
          AND p.is_proxy AND p.status = 'removed' AND p.removed_at >= e.created_at
          AND e.before->>'displayName' <> '' AND e.before->>'displayNameKey' <> ''
          AND EXISTS (
            SELECT 1 FROM tournament_audit_events a WHERE a.tournament_id = t.id
              AND a.entity_type = 'participant' AND a.entity_id = p.id AND a.id > e.id
              AND a.event_type = 'participant_remove' AND a.after->>'status' = 'removed'
              AND a.after->>'isProxy' = 'true' AND a.after->>'displayName' = p.display_name
          )
          AND NOT EXISTS (
            SELECT 1 FROM tournament_participants other WHERE other.tournament_id = t.id
              AND other.id <> p.id AND (other.user_id = u.id OR other.proxy_seat_id = p.id
                OR other.display_name_key = e.before->>'displayNameKey')
          )
          AND (SELECT bool_and(m.status = 'completed' AND
              (m.participant_snapshots->p.id::text->>'userId') IS NOT DISTINCT FROM u.id::text)
            FROM tournament_matches m WHERE m.tournament_id = t.id
              AND p.id IN (m.participant_a_id, m.participant_b_id))
      ), confirmed AS (
        SELECT c.* FROM candidates c WHERE NOT EXISTS (
          SELECT 1 FROM candidates other WHERE other.tournament_id = c.tournament_id AND other.id <> c.id
            AND (other.player_id = c.player_id OR other.original->>'displayNameKey' = c.original->>'displayNameKey')
        )
      )
      UPDATE tournament_participants p SET
        user_id = c.player_id, is_proxy = false,
        display_name = c.original->>'displayName', display_name_key = c.original->>'displayNameKey',
        faction = c.original->>'faction', faction_rules = c.original->>'factionRules',
        factions = CASE WHEN jsonb_typeof(c.original->'factions') = 'array'
          THEN ARRAY(SELECT jsonb_array_elements_text(c.original->'factions'))
          WHEN c.original->>'faction' <> '' THEN ARRAY[c.original->>'faction'] ELSE '{}'::text[] END,
        source = COALESCE(c.original->>'source', p.source),
        paid = COALESCE((c.original->>'paid')::boolean, p.paid), updated_at = NOW()
      FROM confirmed c WHERE p.id = c.id AND p.is_proxy AND p.status = 'removed'
    `);
  }
};
