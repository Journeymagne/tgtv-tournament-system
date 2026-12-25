module.exports = {
  version: 218,
  name: "game_log",
  async up(client) {
    await client.query(`
      CREATE SCHEMA IF NOT EXISTS gamelog;

      -- The kill team a player registered with, for finished tournaments. Old
      -- events often saved it in the registration only, not in each game. A
      -- registration with several teams does not say which one was played, and
      -- a substitute may have brought another team, so both are left out.
      CREATE VIEW tournaments.registered_game_teams AS
        SELECT player.game_id, player.slot, player.result_key, seat.factions[1] AS faction
        FROM tournaments.game_participants player
        JOIN tournaments.tournament_participants seat ON seat.id = player.tournament_participant_id
          AND player.result_key = COALESCE(seat.user_id, -seat.id)
        JOIN tournaments.tournaments event ON event.id = seat.tournament_id AND event.status = 'completed'
        WHERE NOT player.is_proxy AND cardinality(seat.factions) = 1 AND seat.factions[1] <> '';

      -- One row per account and completed game that is already public in the
      -- profile. The game log reads the live result, so corrections, replays
      -- and account links made by the tournament system need no second copy.
      CREATE VIEW tournaments.game_log_games AS
        SELECT own.user_id, g.id AS game_id, g.source_type, g.venue_mode, g.result,
               COALESCE(g.submitted_at, g.created_at) AS played_at,
               COALESCE(g.approved_ops_id, event.approved_ops_id) AS approved_ops_id,
               own.result_key AS own_key,
               COALESCE(NULLIF(own.faction_snapshot, ''), CASE own.slot
                 WHEN 1 THEN CASE WHEN ma.user_id = own.user_id THEN ma.faction_snapshot END
                 ELSE CASE WHEN mb.user_id = own.user_id THEN mb.faction_snapshot END END, '') AS own_faction,
               COALESCE(own_seat.faction, '') AS own_registered_team,
               opp.result_key AS opponent_key, opp.user_id AS opponent_user_id,
               CASE WHEN g.source_type = 'team_match_game' THEN opp.display_name_snapshot
                    ELSE COALESCE(account.name, opp.display_name_snapshot) END AS opponent_name,
               COALESCE(NULLIF(opp.faction_snapshot, ''), CASE WHEN NOT opp.is_proxy THEN CASE opp.slot
                 WHEN 1 THEN CASE WHEN ma.user_id = opp.user_id THEN ma.faction_snapshot END
                 ELSE CASE WHEN mb.user_id = opp.user_id THEN mb.faction_snapshot END END END, '') AS opponent_faction,
               COALESCE(opp_seat.faction, '') AS opponent_registered_team,
               event.id AS tournament_id, event.slug AS tournament_slug, event.name AS tournament_name,
               COALESCE(m.round_number, tm.round_number) AS round_number
        FROM tournaments.game_participants own
        JOIN tournaments.games g ON g.id = own.game_id
        LEFT JOIN tournaments.game_participants opp ON opp.game_id = g.id AND opp.slot <> own.slot
        LEFT JOIN tournaments.registered_game_teams own_seat ON own_seat.game_id = own.game_id AND own_seat.slot = own.slot
        LEFT JOIN tournaments.registered_game_teams opp_seat ON opp_seat.game_id = opp.game_id AND opp_seat.slot = opp.slot
        LEFT JOIN accounts.users account ON account.id = opp.user_id
        LEFT JOIN tournaments.tournament_matches m ON m.game_id = g.id AND g.source_type = 'tournament_match'
        LEFT JOIN tournaments.tournament_team_match_games link ON link.game_id = g.id AND g.source_type = 'team_match_game'
        LEFT JOIN tournaments.tournament_team_matches tm ON tm.id = link.team_match_id
        LEFT JOIN tournaments.tournament_team_roster_members ma ON ma.id = link.roster_a_member_id
        LEFT JOIN tournaments.tournament_team_roster_members mb ON mb.id = link.roster_b_member_id
        LEFT JOIN tournaments.tournaments event ON event.id = COALESCE(m.tournament_id, tm.tournament_id)
        WHERE own.user_id IS NOT NULL AND NOT own.is_proxy
          AND g.status = 'completed' AND g.result IS NOT NULL
          AND (g.source_type NOT IN ('tournament_match', 'team_match_game')
            OR event.status IN ('registration_open', 'registration_closed', 'in_progress', 'completed', 'cancelled'));

      CREATE TABLE gamelog.manual_games (
        id UUID PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES accounts.users(id) ON DELETE CASCADE,
        -- Date, venue and teams are optional: a player may not remember them.
        played_on DATE,
        venue_mode TEXT NOT NULL DEFAULT '' CHECK (venue_mode IN ('', 'tts', 'irl')),
        approved_ops_id TEXT NOT NULL,
        team TEXT NOT NULL DEFAULT '', opponent_team TEXT NOT NULL DEFAULT '',
        -- The typed name, or a Companion player. The name stays if that account is deleted.
        opponent_name TEXT NOT NULL CHECK (char_length(opponent_name) BETWEEN 1 AND 80),
        opponent_user_id INTEGER REFERENCES accounts.users(id) ON DELETE SET NULL CHECK (opponent_user_id <> user_id),
        killzone TEXT NOT NULL DEFAULT '', crit_op TEXT NOT NULL CHECK (crit_op <> ''), tac_op TEXT NOT NULL CHECK (tac_op <> ''),
        crit SMALLINT NOT NULL CHECK (crit BETWEEN 0 AND 6),
        tac SMALLINT NOT NULL CHECK (tac BETWEEN 0 AND 6),
        kill SMALLINT NOT NULL CHECK (kill BETWEEN 0 AND 6),
        primary_op TEXT NOT NULL CHECK (primary_op IN ('crit', 'tac', 'kill')),
        opponent_score SMALLINT NOT NULL CHECK (opponent_score BETWEEN 0 AND 21),
        note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
        revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX manual_games_user_played_idx ON gamelog.manual_games (user_id, played_on DESC);
      CREATE INDEX manual_games_opponent_idx ON gamelog.manual_games (opponent_user_id) WHERE opponent_user_id IS NOT NULL;

      -- What a player adds to a Companion game: a note, and the own kill team
      -- when neither the result nor the registration has one. game_id has no
      -- foreign key on purpose: the tournament system may clear its games
      -- without asking this service, and such a row is never shown.
      CREATE TABLE gamelog.game_notes (
        user_id INTEGER NOT NULL REFERENCES accounts.users(id) ON DELETE CASCADE,
        game_id INTEGER NOT NULL,
        note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
        team TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, game_id),
        CHECK (note <> '' OR team <> '')
      );
    `);
  }
};
