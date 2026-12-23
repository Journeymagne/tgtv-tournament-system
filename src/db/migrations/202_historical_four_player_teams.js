// TTGT III used four historical boards. Ordinary registration and pairing
// remain 2/3 player formats. The extra slot is restricted to archive events.
module.exports = {
  version: 202,
  name: "historical_four_player_teams",
  async up(client) {
    await client.query(`
      ALTER TABLE tournaments.tournaments DROP CONSTRAINT tournaments_team_mode_check,
        ADD CONSTRAINT tournaments_team_mode_check CHECK (
          participant_mode <> 'team' OR (format='swiss' AND (
            (pairing_type='doubles' AND team_size=2 AND venue_mode='irl' AND captain_pairing_enabled=FALSE) OR
            (pairing_type='wtc_doubles' AND team_size=2 AND faction_count=1 AND team_tiebreaker_order IS NULL AND captain_pairing_enabled=(venue_mode='tts')) OR
            (pairing_type IN ('shield_sword','sword_shield_classic') AND team_size=3) OR
            (pairing_type='shield_sword' AND team_size=4 AND history_key IS NOT NULL)
          ))
        );
      ALTER TABLE tournaments.tournament_team_matches DROP CONSTRAINT team_match_size_check,
        ADD CONSTRAINT team_match_size_check CHECK (
          (pairing_type='doubles' AND team_size=2 AND captain_pairing_enabled=FALSE AND resolution IS NULL) OR
          (pairing_type='wtc_doubles' AND team_size=2 AND resolution IS NULL) OR
          (pairing_type IN ('shield_sword','sword_shield_classic') AND team_size=3) OR
          (pairing_type='shield_sword' AND team_size=4)
        );
      ALTER TABLE tournaments.tournament_team_roster_members DROP CONSTRAINT tournament_team_roster_members_slot_check,
        ADD CONSTRAINT tournament_team_roster_members_slot_check CHECK(slot BETWEEN 1 AND 4);
      ALTER TABLE tournaments.tournament_team_match_games DROP CONSTRAINT tournament_team_match_games_slot_check,
        ADD CONSTRAINT tournament_team_match_games_slot_check CHECK(slot BETWEEN 1 AND 4);
      ALTER TABLE tournaments.games DROP CONSTRAINT games_source_slot_check,
        ADD CONSTRAINT games_source_slot_check CHECK ((source_type='team_match_game' AND source_id IS NOT NULL AND source_slot BETWEEN 1 AND 4)
          OR (source_type<>'team_match_game' AND source_slot=0));
      CREATE FUNCTION tournaments.guard_historical_four() RETURNS trigger LANGUAGE plpgsql
      SET search_path=pg_catalog,tournaments,pg_temp AS $$
      DECLARE permitted boolean;
      BEGIN
        IF TG_TABLE_NAME='tournament_team_matches' THEN
          IF NEW.team_size<>4 THEN RETURN NEW; END IF;
          SELECT EXISTS(SELECT 1 FROM tournaments t WHERE t.id=NEW.tournament_id AND t.history_key IS NOT NULL AND t.team_size=4) INTO permitted;
        ELSIF TG_TABLE_NAME='tournament_team_roster_members' THEN
          IF NEW.slot<>4 THEN RETURN NEW; END IF;
          SELECT EXISTS(SELECT 1 FROM tournaments t WHERE t.id=NEW.tournament_id AND t.history_key IS NOT NULL AND t.team_size=4) INTO permitted;
        ELSE
          IF NEW.source_slot<>4 THEN RETURN NEW; END IF;
          SELECT EXISTS(SELECT 1 FROM tournament_team_matches m JOIN tournaments t ON t.id=m.tournament_id
            WHERE m.id=NEW.source_id AND m.team_size=4 AND t.history_key IS NOT NULL AND t.team_size=4) INTO permitted;
        END IF;
        IF NOT permitted THEN RAISE EXCEPTION 'Fourth board is reserved for historical four-player tournaments' USING ERRCODE='23514'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER historical_four_team_match BEFORE INSERT OR UPDATE OF team_size,tournament_id ON tournaments.tournament_team_matches
        FOR EACH ROW EXECUTE FUNCTION tournaments.guard_historical_four();
      CREATE TRIGGER historical_four_roster_member BEFORE INSERT OR UPDATE OF slot,tournament_id ON tournaments.tournament_team_roster_members
        FOR EACH ROW EXECUTE FUNCTION tournaments.guard_historical_four();
      CREATE TRIGGER historical_four_game BEFORE INSERT OR UPDATE OF source_slot,source_id,source_type ON tournaments.games
        FOR EACH ROW EXECUTE FUNCTION tournaments.guard_historical_four();
    `);
  }
};