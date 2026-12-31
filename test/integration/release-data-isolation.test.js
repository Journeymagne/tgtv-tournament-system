const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { SCHEMAS, SEARCH_PATH } = require("../../src/db/schemas");
const { TEST_DATABASE_URL } = require("../helpers/db");
const { migrate, MIGRATIONS } = require("../../src/db/migrate");
const catalog = require("../../src/db/seeds/legacy-achievements.json");

test("upgrade from 2.3.2 imports the achievement catalog without demo data or awards", async () => {
  const target = new URL(TEST_DATABASE_URL);
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname) && /test/.test(target.pathname));
  const pool = new Pool(require("../helpers/schema").poolOptions);
  try {
    await require("../helpers/schema").resetSchemas(pool);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
      for (const migration of MIGRATIONS.filter((item) => item.version <= 21)) {
        await migration.up(client);
        await client.query("INSERT INTO schema_migrations (version,name) VALUES ($1,$2)", [migration.version, migration.name]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    const { rows: [user] } = await pool.query(`INSERT INTO users (name,name_key,password_hash,rating,rating_tts,rating_irl,rating_combined,is_admin)
      VALUES ('Existing owner','existing owner','unchanged-hash',1234,1234,1150,1384,true) RETURNING *`);
    const { rows: [team] } = await pool.query(`INSERT INTO player_teams (name,name_key,slug,leader_user_id)
      VALUES ('Existing team','existing team','existing-team',$1) RETURNING *`, [user.id]);
    const { rows: [tournament] } = await pool.query(`INSERT INTO tournaments (owner_user_id,slug,status,format,swiss_round_count)
      VALUES ($1,'existing-tournament','draft','swiss',3) RETURNING *`, [user.id]);
    const { rows: [game] } = await pool.query(`INSERT INTO games (player_ids,status)
      VALUES ($1,'completed') RETURNING *`, [[user.id]]);
    await pool.query(`INSERT INTO tournament_participants
      (tournament_id,user_id,display_name,display_name_key,faction,status,source)
      VALUES ($1,$2,'Existing owner','existing owner','Kommandos','joined','self_join'),
             ($1,NULL,'Empty proxy','empty proxy',NULL,'joined','admin_manual')`, [tournament.id,user.id]);
    const before = { users: [user], player_teams: [team], tournaments: [tournament], games: [game] };

    assert.deepEqual(await migrate(pool), MIGRATIONS.filter((item) => item.version > 21).map((item) => item.version));
    Object.assign(tournament, { registration_fields: [], registration_limit: null, captain_pairing_enabled: true, team_tiebreaker_order: null, faction_count: 1, venue_address: "", pairing_mode: "backet_random", provider_id: null,
      approved_ops_id: "approved-ops-2025", tac_op_choice: true, custom_allowed: false, classified_only: false, require_result_confirmation: false,
      require_match_tiebreakers: false, faction_reveal_mode: "first_round", factions_revealed: false, faction_deadline: null, tbd_at_start: false,
      registration_deadline: null, waitlist_enabled: false, lock_factions: false, proxy_match: false, fifth_turn: false,
      swap_limit: 0, swap_required_losses: 1, history_key: null, team_rating_policy: null, check_in_enabled: null });
    // Migration 185 takes the comparison snapshot before the new season starts.
    assert.deepEqual((await pool.query("SELECT user_id,tts,irl,combined FROM history_before")).rows,
      [{user_id:user.id,tts:1234,irl:1150,combined:1384}]);
    const updated=(await pool.query("SELECT updated_at FROM users WHERE id=$1",[user.id])).rows[0];
    assert.ok(updated.updated_at >= user.created_at);
    Object.assign(user, {rating:1000,rating_combined:1000,rating_irl:1000,rating_tts:1000,updated_at:updated.updated_at});
    Object.assign(user, {can_create_tournaments:false, suspended_until:null, suspension_reason:"", is_faq_moderator:false, bcp_email:null});
    // Migration 206 initializes the new independent club rating; no matches exist in this fixture.
    Object.assign(team, { rating_combined: 1000 });
    Object.assign(game, { source_slot: 0, approved_ops_id: "approved-ops-2025", challenge_rating_policy: null, result_change: null });
    for (const [table, expected] of Object.entries(before)) {
      assert.deepEqual((await pool.query(`SELECT * FROM ${table} ORDER BY id`)).rows, expected, `${table} must be preserved without demo rows`);
    }
    assert.deepEqual((await pool.query(`SELECT
      (SELECT count(*)::int FROM tournaments.tournament_providers) AS providers,
      (SELECT count(*)::int FROM tournaments.tournament_provider_memberships) AS memberships,
      (SELECT count(*)::int FROM tournaments.tournament_provider_invitations) AS invitations`)).rows,
    [{providers:0,memberships:0,invitations:0}]);
    assert.deepEqual((await pool.query("SELECT faction,factions,registration_answers,checked_in FROM tournament_participants ORDER BY id")).rows,
      [{ faction: "Kommandos", factions: ["Kommandos"], registration_answers: [], checked_in: false },
        { faction: null, factions: [], registration_answers: [], checked_in: false }]);
    const { rows } = await pool.query(`SELECT legacy_id AS id,name,description,emoji FROM achievements ORDER BY legacy_id`);
    assert.deepEqual(rows, catalog);
    const { rows: [counts] } = await pool.query(`SELECT
      (SELECT COUNT(*) FROM achievements WHERE category='title')::int AS titles,
      (SELECT COUNT(*) FROM achievement_awards)::int AS awards,
      (SELECT COUNT(*) FROM achievement_award_members)::int AS award_members,
      (SELECT COUNT(*) FROM tournament_table_images)::int AS table_images`);
    assert.deepEqual(counts, { titles: 17, awards: 0, award_members: 0, table_images: 0 });
    assert.deepEqual(await migrate(pool), []);
    assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM achievements")).rows[0].count, 39);
  } finally {
    await pool.end();
  }
});
