const { logError } = require("../http/logger");

const MIGRATIONS = [
  require("./migrations/001_baseline"),
  require("./migrations/002_kill_team_names"),
  require("./migrations/003_tournaments"),
  require("./migrations/004_tournament_creation_settings"),
  require("./migrations/005_tournament_tiebreakers"),
  require("./migrations/006_tournament_game_backfill"),
  require("./migrations/007_tournament_venue_tables"),
  require("./migrations/010_canonical_tournament_games"),
  require("./migrations/011_tournament_round_draft"),
  require("./migrations/012_venue_ratings"),
  require("./migrations/013_player_teams"),
  require("./migrations/014_tournament_default_season"),
  require("./migrations/015_combined_rating"),
  require("./migrations/016_notification_inbox"),
  require("./migrations/017_team_pairing_rules"),
  require("./migrations/018_documentation"),
  require("./migrations/019_tournament_logo"),
  require("./migrations/020_team_roster_withdrawal"),
  require("./migrations/021_avatar_version"),
  require("./migrations/022_team_pairing_history"),
  require("./migrations/023_achievements"),
  require("./migrations/024_legacy_achievements"),
  require("./migrations/025_tournament_table_images"),
  require("./migrations/026_achievement_titles"),
  require("./migrations/027_achievement_text_edits"),
  require("./migrations/028_tournament_registration"),
  require("./migrations/029_notification_history"),
  require("./migrations/030_tournament_live"),
  require("./migrations/031_guest_rating_docs"),
  require("./migrations/032_studio_projects"),
  require("./migrations/033_studio_project_deletion"),
  require("./migrations/034_tournament_winner_identity"),
  require("./migrations/035_tournament_identity_guards"),
  require("./migrations/036_studio_tts_exports"),
  require("./migrations/037_access_roles"),
  require("./migrations/038_journey_platform_owner"),
  require("./migrations/039_studio_reviews"),
  require("./migrations/040_studio_review_versions"),
  require("./migrations/041_studio_comments"),
  require("./migrations/042_email_accounts"),
  require("./migrations/043_sword_shield_classic"),
  require("./migrations/044_solo_replacements"),
  require("./migrations/045_classic_three_points"),
  require("./migrations/046_team_roster_proxies"),
  require("./migrations/047_classic_player_points"),
  require("./migrations/048_community_faq"),
  require("./migrations/049_faq_info"),
  require("./migrations/050_faq_comment_edits"),
  require("./migrations/051_team_killzone_docs"),
  require("./migrations/052_doubles_irl"),
  require("./migrations/053_tournament_factions"),
  require("./migrations/054_user_bcp_email"),
  require("./migrations/055_tournament_venue_address"),
  require("./migrations/056_training_progress"),
  require("./migrations/057_telegram_bot"),
  require("./migrations/058_service_schemas"),
  require("./migrations/059_notification_events"),
  require("./migrations/060_account_session_contracts"),
  require("./migrations/061_training_service_contracts"),
  require("./migrations/062_training_moderation"),
  require("./migrations/063_studio_approval"),
  require("./migrations/064_training_retained_ranks"),
  require("./migrations/066_training_approved_ops_scope"),
  require("./migrations/067_resource_quotas"),
  require("./migrations/068_training_notification_once"),
  require("./migrations/069_map_catalog"),
  require("./migrations/070_tournament_round_cascade"),
  require("./migrations/071_documentation_handouts"),
  require("./migrations/072_training_team_courses"),
  require("./migrations/073_training_archon_questions"),
  require("./migrations/074_documentation_handouts_refresh"),
  require("./migrations/075_documentation_combined_octarius"),
  require("./migrations/076_documentation_octarius_a4"),
  require("./migrations/077_documentation_handouts_layout"),
  require("./migrations/078_tournament_index_cleanup"),
  require("./migrations/079_tournament_relations"),
  require("./migrations/080_canonical_match_results"),
  require("./migrations/081_documentation_changelog"),
  require("./migrations/082_training_first_correct_ranks"),
  require("./migrations/083_faq_october_errata"),
  require("./migrations/084_pairing_instructions"),
  require("./migrations/085_faq_community_v2"),
  require("./migrations/086_public_changelog_backfill"),
  require("./migrations/087_tierlists"),
  require("./migrations/088_tierlist_release_notes"),
  require("./migrations/089_tournament_pairing_mode"),
  require("./migrations/090_review_fixes_release_notes"),
  require("./migrations/091_knowthykt_release_notes"),
  require("./migrations/092_miniapp_account_link"),
  require("./migrations/093_statistics_release_notes"),
  require("./migrations/094_statistics_scope_release_notes"),
  require("./migrations/095_telegram_game_drafts"),
  require("./migrations/096_telegram_interactive_delivery"),
  require("./migrations/097_widescreen_release_notes"),
  require("./migrations/098_pairing_instruction_terms"),
  require("./migrations/099_conditional_table_width_release_notes"),
  require("./migrations/100_roster_team_logos_release_notes"),
  require("./migrations/101_tournament_breadcrumb_release_notes"),
  require("./migrations/102_q4_season"),
  require("./migrations/103_wilson_mastery_release_notes"),
  require("./migrations/104_faction_qualification_release_notes"),
  require("./migrations/105_studio_autosave_dice_rotation_release_notes"),
  require("./migrations/106_team_podium_players"),
  require("./migrations/107_team_podium_players_release_notes"),
  require("./migrations/108_admin_team_members_release_notes"),
  require("./migrations/109_calculator_effect_frequency_release_notes"),
  require("./migrations/110_calendar_events"),
  require("./migrations/111_wtc_doubles"),
  require("./migrations/112_calendar_format"),
  require("./migrations/113_calendar_tournament_sync"),
  require("./migrations/114_calendar_wtc_rollup_release_notes"),
  require("./migrations/115_wtc_doubles_documentation"),
  require("./migrations/116_calendar_organizer_creation_release_notes"),
  require("./migrations/117_tournament_providers"),
  require("./migrations/118_tournament_providers_release_notes"),
  require("./migrations/119_calendar_pending_conditions"),
  require("./migrations/120_calendar_pending_conditions_release_notes"),
  require("./migrations/121_provider_card_links_release_notes"),
  require("./migrations/122_provider_card_typography_release_notes"),
  require("./migrations/123_leagues"),
  require("./migrations/124_leagues_release_notes"),
  require("./migrations/125_tierlist_seasons"),
  require("./migrations/126_tierlist_season_label_release_notes"),
  require("./migrations/127_tierlist_drag_jpeg_release_notes"),
  require("./migrations/128_account_weapon_profiles"),
  require("./migrations/129_combat_profiles_release_notes"),
  require("./migrations/130_tournament_options_release_notes"),
  require("./migrations/131_tournament_organizer_release_notes"),
  require("./migrations/132_tournament_mobile_release_notes"),
  require("./migrations/133_tournament_match_details_release_notes"),
  require("./migrations/134_feedback_receipts"),
  require("./migrations/135_portal_help_release_notes"),
  require("./migrations/136_proxy_win_elo"),
  require("./migrations/137_portal_model_help"),
  require("./migrations/138_approved_ops_documentation"),
  require("./migrations/139_approved_ops_2026"),
  require("./migrations/140_pre_match_choices"),
  require("./migrations/141_approved_ops_release_notes"),
  require("./migrations/142_post_match_release_notes"),
  require("./migrations/143_challenge_card_release_notes"),
  require("./migrations/144_studio_killzone_maps"),
  require("./migrations/145_killzone_studio_release_notes"),
  require("./migrations/146_metrics_mastery_release_notes"),
  require("./migrations/147_map_pool_deployments"),
  require("./migrations/148_tournament_map_sets_release_notes"),
  require("./migrations/149_tournament_list_terrain_release_notes"),
  require("./migrations/150_tournament_prematch_release_notes"),
  require("./migrations/151_manual_score_tac_op_release_notes"),
  require("./migrations/152_tournament_pre_match_default"),
  require("./migrations/153_captain_matchups_release_notes"),
  require("./migrations/154_training_approved_ops_2026"),
  require("./migrations/155_knowthykt_ao2026_release_notes"),
  require("./migrations/156_tierlist_armageddon_release_notes"),
  require("./migrations/157_strike_force_variel_release_notes"),
  require("./migrations/158_tournament_registration_fields"),
  require("./migrations/159_registration_fields_release_notes"),
  require("./migrations/160_my_registration_release_notes"),
  require("./migrations/161_round_pairings_deadline_release_notes"),
  require("./migrations/162_tournament_round_editor_release_notes"),
  require("./migrations/163_round_revision_release_notes"),
  require("./migrations/164_custom_allowed"),
  require("./migrations/165_tournament_result_confirmation"),
  require("./migrations/166_tournament_format_release_notes"),
  require("./migrations/167_studio_contest_entries"),
  require("./migrations/168_studio_contest_release_notes"),
  require("./migrations/169_password_recovery_release_notes"),
  require("./migrations/170_hivesprawl_release_notes"),
  require("./migrations/171_sign_in_indexing_release_notes"),
  require("./migrations/172_tournament_swap_settings"),
  require("./migrations/173_tournament_swaps"),
  require("./migrations/174_tournament_swap_release_notes"),
  require("./migrations/175_public_pages_swiss_release_notes"),
  require("./migrations/176_training_blades_of_khaine"),
  require("./migrations/177_blades_of_khaine_release_notes"),
  require("./migrations/178_training_english_release_notes"),
  require("./migrations/179_clear_stale_roster_captains"),
  require("./migrations/180_preserve_challenge_ratings"),
  require("./migrations/181_tournament_integrity_release_notes"),
  require("./migrations/182_tournament_pairings_release_notes"),
  require("./migrations/183_portal_provider_release_notes"),
  require("./migrations/184_feedback_release_notes"),
  require("./migrations/185_technical_win_release_notes"),
  require("./migrations/186_changelog_entry_release_notes"),
  require("./migrations/187_turbo_unlimited_technical_wins"),
  require("./migrations/188_turbo_technical_wins_release_notes"),
  require("./migrations/189_player_form_technical_win_release_notes"),
  require("./migrations/190_pairing_undo_organizer_help"),
  require("./migrations/191_games_player_ids_gin"),
  require("./migrations/192_tournament_feed_changes"),
  require("./migrations/193_games_rating_replay_order"),
  require("./migrations/194_rating_history_fixed_point"),
  require("./migrations/195_notification_recipients_once"),
  require("./migrations/196_review_fixes_release_notes"),
  require("./migrations/197_historical_tournaments"),
  require("./migrations/198_seasonal_elo"),
  require("./migrations/199_history_directory"),
  require("./migrations/200_historical_tournaments_release_notes"),
  require("./migrations/201_round_count_release_notes"),
  require("./migrations/202_historical_four_player_teams"),
  require("./migrations/203_ao_2026_companion_season_start"),
  require("./migrations/204_ttgt3_elo_release_notes"),
  require("./migrations/205_shared_archive_club_release_notes"),
  require("./migrations/206_club_combined_elo"),
  require("./migrations/207_club_combined_elo_release_notes"),
  require("./migrations/208_archive_in_app_release_notes"),
  require("./migrations/209_profile_statistics_release_notes"),
  require("./migrations/210_result_letters_release_notes"),
  require("./migrations/211_phone_statistics_release_notes"),
  require("./migrations/212_profile_archive_release_notes"),
  require("./migrations/213_guest_leaderboard_release_notes"),
  require("./migrations/214_result_confirmation_help"),
  require("./migrations/215_queue_wakeups"),
  require("./migrations/216_account_deletion_check"),
  require("./migrations/217_services_menu_release_notes"),
  require("./migrations/218_game_log"),
  require("./migrations/219_game_log_release_notes"),
  require("./migrations/220_map_catalog_documentation"),
  require("./migrations/221_map_catalog_release_notes"),
  require("./migrations/222_calendar_city_release_notes"),
  require("./migrations/224_game_log_rating"),
  require("./migrations/225_profile_game_log_release_notes"),
  require("./migrations/226_home_release_notes"),
  require("./migrations/227_completed_tiebreakers_release_notes"),
  require("./migrations/228_home_service_groups_release_notes"),
  require("./migrations/229_studio_publications"),
  require("./migrations/230_studio_independent_playtests"),
  require("./migrations/231_studio_publications_release_notes"),
  require("./migrations/232_swiss_double_forfeit"),
  require("./migrations/233_swiss_return_release_notes"),
  require("./migrations/234_round_mission_release_notes"),
  require("./migrations/235_active_pairing_mission_release_notes"),
  require("./migrations/236_individual_proxy_seats"),
  require("./migrations/237_tournament_check_in"),
  require("./migrations/238_participant_management_release_notes"),
  require("./migrations/239_removed_proxy_players"),
  require("./migrations/240_challenge_options"),
  require("./migrations/241_tournament_faction_settings"),
  require("./migrations/242_history_identity_claims"),
  require("./migrations/243_feedback_screenshots"),
  require("./migrations/244_release_notes_1_10_58"),
  require("./migrations/245_table_games"),
  require("./migrations/246_release_notes_1_10_59"),
  require("./migrations/247_release_notes_1_10_60"),
  require("./migrations/248_release_notes_1_10_61"),
  require("./migrations/249_release_notes_1_10_62"),
  require("./migrations/250_tournament_registration_contact"),
  require("./migrations/251_release_notes_1_10_63"),
  require("./migrations/252_release_notes_1_10_64"),
  require("./migrations/253_release_notes_1_10_65"),
  require("./migrations/254_release_notes_1_10_66"),
  require("./migrations/255_release_notes_1_10_67"),
  require("./migrations/256_release_notes_1_10_68"),
  require("./migrations/257_release_notes_1_10_69"),
  require("./migrations/258_calendar_visibility"),
  require("./migrations/259_release_notes_1_10_70"),
  require("./migrations/260_release_notes_1_10_71"),
  require("./migrations/261_release_notes_1_10_72"),
  require("./migrations/262_release_notes_1_10_73"),
  require("./migrations/263_tournament_classified_only"),
  require("./migrations/264_release_notes_1_10_74"),
  require("./migrations/265_release_notes_1_10_75"),
  require("./migrations/266_release_notes_1_10_76"),
  require("./migrations/267_tournament_league_options"),
  require("./migrations/268_judge_double_forfeit"),
  require("./migrations/269_release_notes_1_10_77"),
  require("./migrations/270_release_notes_1_10_78"),
  require("./migrations/271_tournament_waitlist"),
  require("./migrations/272_release_notes_1_10_79"),
  require("./migrations/273_tbd_at_start"),
  require("./migrations/274_release_notes_1_10_80"),
  require("./migrations/275_release_notes_1_10_81")
].sort((a, b) => a.version - b.version);

const JOURNAL = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

// A session-level lock serializes app instances during rolling production
// deploys. Without it two freshly started processes can both observe the same
// migration as missing and race to apply it.
const MIGRATION_LOCK_ID = 844_710_026;

async function appliedVersions(client) {
  const { rows } = await client.query("SELECT version FROM schema_migrations");
  return new Set(rows.map((row) => row.version));
}

async function migrate(pool) {
  const guard = await pool.connect();
  try {
    await guard.query("SET statement_timeout=0; SET lock_timeout=0; SET idle_in_transaction_session_timeout=0");
    await guard.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    await guard.query(JOURNAL);
    const done = await appliedVersions(guard);
    const needsNormalization = MIGRATIONS.some(m => (m.version === 79 || m.version === 80) && !done.has(m.version));
    // Tests already reset a dedicated disposable database before migration.
    const disposableTest = process.env.NODE_TEST_CONTEXT && process.env.TEST_DATABASE_URL &&
      pool.options.connectionString === process.env.TEST_DATABASE_URL;
    if (needsNormalization && !disposableTest) {
      const { rows } = await guard.query("SELECT COALESCE(to_regclass('accounts.users'),to_regclass('public.users')) IS NOT NULL AS existing");
      if (rows[0].existing) {
        const backup = await require('./backup').backupDatabase(pool.options.connectionString, { ssl: pool.options.ssl });
        console.log(JSON.stringify({ level: 'info', msg: 'verified database backup', ...backup }));
      }
    }
    const applied = [];
    for (const migration of MIGRATIONS) {
      if (done.has(migration.version)) continue;
      try {
        await guard.query("BEGIN");
        await migration.up(guard);
        await guard.query(
          "INSERT INTO schema_migrations (version, name) VALUES ($1, $2)",
          [migration.version, migration.name]
        );
        await guard.query("COMMIT");
        applied.push(migration.version);
        console.log(
          JSON.stringify({
            level: "info",
            time: new Date().toISOString(),
            msg: "migration applied",
            version: migration.version,
            name: migration.name
          })
        );
      } catch (err) {
        await guard.query("ROLLBACK");
        logError(`migration ${migration.version} (${migration.name}) failed`, err);
        throw err;
      }
    }
    return applied;
  } finally {
    try {
      await guard.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]);
    } finally {
      await guard.query("RESET statement_timeout; RESET lock_timeout; RESET idle_in_transaction_session_timeout").catch(() => {});
      guard.release();
    }
  }
}

module.exports = { migrate, MIGRATIONS };
