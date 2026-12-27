// The old replacement wrote both identities to the audit log. Never infer
// ownership from a seed, a similar name or the proxy's past opponents.
async function recoverProxyOwners(client) {
  return client.query(`
    WITH candidates AS (
      SELECT p.*, e.before AS original, e.created_at AS removed_on, u.id AS original_user
      FROM tournament_participants p
      JOIN tournaments t ON t.id = p.tournament_id
      JOIN LATERAL (
        SELECT a.before, a.after, a.created_at FROM tournament_audit_events a
        WHERE a.tournament_id = p.tournament_id AND a.entity_id = p.id
          AND a.event_type = 'participant_replace' AND a.entity_type = 'participant'
        ORDER BY a.id DESC LIMIT 1
      ) e ON e.after->>'isProxy' = 'true' AND e.after->>'displayName' = p.display_name
        AND e.before->>'isProxy' = 'false' AND e.before->>'id' = p.id::text
      LEFT JOIN users u ON u.id = (e.before->>'userId')::int
      WHERE p.is_proxy AND p.status IN ('joined', 'active', 'pending_placement')
        AND t.status NOT IN ('completed', 'cancelled')
        AND (e.before->'userId' = 'null'::jsonb OR u.id IS NOT NULL)
        AND e.before->>'displayNameKey' <> '' AND e.before->>'displayName' <> ''
        AND NOT EXISTS (SELECT 1 FROM tournament_participants other
          WHERE other.tournament_id = p.tournament_id AND (other.proxy_seat_id = p.id OR
            ((other.status NOT IN ('withdrawn','removed') OR other.proxy_seat_id IS NOT NULL)
              AND (other.user_id = u.id OR other.display_name_key = e.before->>'displayNameKey'))))
    ), saved AS (
      INSERT INTO tournament_participants
        (tournament_id, proxy_seat_id, user_id, display_name, display_name_key, faction, factions,
         faction_rules, seed, status, source, paid, joined_at, placed_at, removed_at)
      SELECT tournament_id, id, original_user, original->>'displayName', original->>'displayNameKey',
        original->>'faction', ARRAY(SELECT jsonb_array_elements_text(original->'factions')),
        original->>'factionRules', seed, 'removed', source, COALESCE((original->>'paid')::boolean, false),
        joined_at, placed_at, removed_on
      FROM candidates c WHERE NOT EXISTS (SELECT 1 FROM candidates other
        WHERE other.tournament_id = c.tournament_id AND other.id <> c.id
          AND (other.original_user = c.original_user OR other.original->>'displayNameKey' = c.original->>'displayNameKey'))
      RETURNING proxy_seat_id
    )
    UPDATE tournament_participants SET paid = false, source = 'admin_manual'
    WHERE id IN (SELECT proxy_seat_id FROM saved)
  `);
}

module.exports = {
  version: 236,
  name: "individual_proxy_seats",
  recoverProxyOwners,
  async up(client) {
    await client.query(`
      ALTER TABLE tournament_participants
        ADD COLUMN proxy_seat_id INTEGER,
        ADD CONSTRAINT tournament_proxy_seat_owner CHECK (
          proxy_seat_id IS NULL OR (proxy_seat_id <> id AND status = 'removed' AND NOT is_proxy)
        ),
        ADD CONSTRAINT tournament_proxy_same_event FOREIGN KEY (proxy_seat_id, tournament_id)
          REFERENCES tournament_participants (id, tournament_id) ON DELETE CASCADE;
      CREATE UNIQUE INDEX tournament_proxy_one_owner ON tournament_participants(proxy_seat_id)
        WHERE proxy_seat_id IS NOT NULL;
    `);
    await recoverProxyOwners(client);
  }
};
