module.exports = {
  version: 144,
  name: 'studio_killzone_maps',
  async up(client) {
    await client.query(`
      CREATE TABLE studio.killzone_maps (
        id UUID PRIMARY KEY,
        owner_id INTEGER NOT NULL REFERENCES accounts.users(id) ON DELETE CASCADE,
        creation_id UUID,
        document JSONB CHECK (jsonb_typeof(document) = 'object'),
        title TEXT GENERATED ALWAYS AS (document->>'title') STORED,
        storage_bytes INTEGER GENERATED ALWAYS AS (octet_length(document::text)) STORED,
        published BOOLEAN NOT NULL DEFAULT FALSE,
        revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(owner_id,creation_id),
        CHECK (document IS NOT NULL OR NOT published)
      );
      CREATE INDEX killzone_maps_owner_idx ON studio.killzone_maps(owner_id, updated_at DESC, id) WHERE document IS NOT NULL;
      CREATE INDEX killzone_maps_published_idx ON studio.killzone_maps(updated_at DESC, id) WHERE published;

      CREATE FUNCTION studio.project_usage(target INTEGER)
        RETURNS TABLE(projects INTEGER, bytes BIGINT, tts_storage BIGINT, tts_bytes BIGINT)
        LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
        SELECT (teams.active + maps.count)::integer,
          (teams.bytes + maps.bytes + tts.storage)::bigint, tts.storage::bigint, tts.payload::bigint
        FROM (SELECT count(*) FILTER (WHERE deleted_at IS NULL) AS active,
                     COALESCE(sum(storage_bytes),0) AS bytes
              FROM studio.studio_projects WHERE owner_id=target) teams,
             (SELECT count(*) AS count, COALESCE(sum(storage_bytes),0) AS bytes
              FROM studio.killzone_maps WHERE owner_id=target AND document IS NOT NULL) maps,
             (SELECT COALESCE(sum(byte_size+octet_length(manifest::text)),0) AS storage,
                     COALESCE(sum(byte_size),0) AS payload
              FROM studio.studio_tts_exports WHERE owner_id=target) tts
      $$;
      REVOKE ALL ON FUNCTION studio.project_usage(INTEGER) FROM PUBLIC;
      CREATE OR REPLACE FUNCTION accounts.resource_usage(target INTEGER) RETURNS JSONB LANGUAGE sql SECURITY DEFINER
        SET search_path=pg_catalog,pg_temp AS $$ SELECT jsonb_build_object(
          'sessions',(SELECT count(*) FROM accounts.sessions WHERE user_id=target AND expires_at>NOW()),
          'studioProjects',usage.projects, 'studioStorageBytes',usage.bytes, 'ttsStorageBytes',usage.tts_bytes,
          'teamsActive',(SELECT count(*) FROM tournaments.player_teams WHERE leader_user_id=target AND archived_at IS NULL),
          'tournamentsActive',(SELECT count(*) FROM tournaments.tournaments WHERE owner_user_id=target AND status NOT IN ('completed','cancelled')),
          'challengeActive',(SELECT count(*) FROM tournaments.challenges WHERE from_user_id=target AND status='pending'),
          'feedbackOpen',(SELECT count(*) FROM accounts.feedback WHERE user_id=target AND status='open'))
          FROM studio.project_usage(target) usage $$;
      DO $$ BEGIN
        IF EXISTS (SELECT FROM pg_roles WHERE rolname='kt_studio') THEN
          GRANT SELECT,INSERT,UPDATE,DELETE ON studio.killzone_maps TO kt_studio;
          GRANT EXECUTE ON FUNCTION studio.project_usage(INTEGER) TO kt_studio;
        END IF;
      END $$;
    `);
  }
};
