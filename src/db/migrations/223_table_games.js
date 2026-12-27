module.exports = {
  version: 223,
  name: "table_games",
  async up(client) {
    await client.query(`
      -- A Companion account and the Steam profile it plays with in Tabletop Simulator.
      CREATE TABLE tournaments.steam_links (
        user_id INTEGER PRIMARY KEY REFERENCES accounts.users(id) ON DELETE CASCADE,
        steam_id TEXT NOT NULL UNIQUE CHECK (steam_id ~ '^7656119[0-9]{10}$'),
        steam_name TEXT NOT NULL DEFAULT '',
        linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE tournaments.steam_link_codes (
        user_id INTEGER PRIMARY KEY REFERENCES accounts.users(id) ON DELETE CASCADE,
        code_hash TEXT NOT NULL UNIQUE,
        expires_at TIMESTAMPTZ NOT NULL
      );

      -- A game both players agreed to at the table. It is saved at once when both
      -- Steam profiles are linked and waits as 'pending' for the missing link
      -- otherwise. The players can take a saved game back for a day.
      CREATE TABLE tournaments.table_games (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        key_hash TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
        revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
        rated BOOLEAN NOT NULL DEFAULT FALSE,
        tournament BOOLEAN NOT NULL DEFAULT FALSE,
        red_steam_id TEXT NOT NULL, blue_steam_id TEXT NOT NULL CHECK (blue_steam_id <> red_steam_id),
        red_name TEXT NOT NULL DEFAULT '', blue_name TEXT NOT NULL DEFAULT '',
        payload JSONB NOT NULL,
        red_user_id INTEGER REFERENCES accounts.users(id) ON DELETE SET NULL,
        blue_user_id INTEGER REFERENCES accounts.users(id) ON DELETE SET NULL,
        -- Filled when the game is saved. The keys name the sides inside the
        -- result and stay when an account is deleted.
        red_key INTEGER, blue_key INTEGER, result JSONB,
        game_id INTEGER REFERENCES tournaments.games(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        saved_at TIMESTAMPTZ,
        expires_at TIMESTAMPTZ NOT NULL,
        CHECK (status <> 'confirmed' OR (red_key IS NOT NULL AND blue_key IS NOT NULL AND result IS NOT NULL AND saved_at IS NOT NULL)),
        CHECK (NOT (rated AND tournament))
      );
      CREATE INDEX table_games_red_idx ON tournaments.table_games (red_steam_id) WHERE status = 'pending';
      CREATE INDEX table_games_blue_idx ON tournaments.table_games (blue_steam_id) WHERE status = 'pending';
      CREATE INDEX table_games_red_user_idx ON tournaments.table_games (red_user_id) WHERE status = 'confirmed';
      CREATE INDEX table_games_blue_user_idx ON tournaments.table_games (blue_user_id) WHERE status = 'confirmed';
    `);
    // Saved unrated games join the players' history. Rated and tournament ones are
    // there already as ordinary games. The negative id keeps notes of the two kinds apart.
    const { rows: [{ definition }] } = await client.query(
      "SELECT pg_get_viewdef('tournaments.game_log_games'::regclass) AS definition");
    await client.query(`CREATE OR REPLACE VIEW tournaments.game_log_games AS
      ${definition.trim().replace(/;$/, "")}
      UNION ALL
      SELECT side.user_id, -game.id, 'table_game'::TEXT, 'tts'::TEXT, game.result, game.sent_at,
             game.payload->>'approvedOpsId',
             side.own_key, ''::TEXT, ''::TEXT,
             side.opponent_key, side.opponent_user_id, COALESCE(account.name, side.opponent_name), ''::TEXT, ''::TEXT,
             NULL::INTEGER, NULL::TEXT, NULL::TEXT, NULL::INTEGER
      FROM tournaments.table_games game
      CROSS JOIN LATERAL (VALUES
        (game.red_user_id, game.red_key, game.blue_key, game.blue_user_id, game.blue_name),
        (game.blue_user_id, game.blue_key, game.red_key, game.red_user_id, game.red_name)
      ) AS side(user_id, own_key, opponent_key, opponent_user_id, opponent_name)
      LEFT JOIN accounts.users account ON account.id = side.opponent_user_id
      WHERE game.status = 'confirmed' AND NOT game.rated AND NOT game.tournament AND side.user_id IS NOT NULL`);
  }
};
