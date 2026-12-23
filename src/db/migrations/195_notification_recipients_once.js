// Queue a tournament's members for notifications once per transaction.
//
// The trigger of migration 059 runs for every changed row of eleven tournament
// tables and queues every member of the row's tournament. A transaction that
// changes many rows of one tournament therefore rewrote the same queue rows
// again and again: generating a round for 500 players wrote the queue about
// 500 times per row, and updating 500 participants took 18 seconds, of which
// the table update itself took 13 milliseconds.
//
// The rewrites changed nothing. changed_at is NOW(), which stays the same for
// the whole transaction, so the second write of a row stored what the first
// one had stored. The trigger now leaves out the members whose queue row this
// transaction has already written.
//
// "Already written by this transaction" is read from the row's xmin. Such a
// row is locked by this transaction until it ends, so the notification worker
// cannot take it and remove it in the meantime. A row written by anyone else
// still goes through ON CONFLICT DO UPDATE, which waits for a worker that
// holds the row and queues the member again if the worker removed it; that is
// what keeps a change from being lost, and it is unchanged. A row written
// inside a savepoint carries the savepoint's own id, so it is written once
// more by the next change: slower, never wrong.
module.exports = {
  version: 195,
  name: "notification_recipients_once",
  async up(client) {
    await client.query(`
      CREATE OR REPLACE FUNCTION tournaments.queue_notification_recipients() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
        SET search_path = pg_catalog, tournaments, accounts, pg_temp AS $$
      DECLARE row_data JSONB := to_jsonb(NEW); event_tournament INTEGER; event_game INTEGER;
        own_transaction xid := pg_current_xact_id()::xid;
      BEGIN
        IF TG_TABLE_NAME='challenges' THEN
          INSERT INTO notification_recipients(user_id) SELECT NEW.to_user_id WHERE NEW.to_user_id IS NOT NULL
            ON CONFLICT(user_id) DO UPDATE SET changed_at=NOW();
        ELSIF TG_TABLE_NAME='player_team_invitations' THEN
          INSERT INTO notification_recipients(user_id) SELECT NEW.invitee_user_id WHERE NEW.invitee_user_id IS NOT NULL
            ON CONFLICT(user_id) DO UPDATE SET changed_at=NOW();
        ELSE
          event_game := CASE WHEN TG_TABLE_NAME='games' THEN NEW.id ELSE (row_data->>'game_id')::integer END;
          event_tournament := CASE WHEN TG_TABLE_NAME='tournaments' THEN NEW.id ELSE (row_data->>'tournament_id')::integer END;
          INSERT INTO notification_recipients(user_id)
            SELECT DISTINCT u.id FROM accounts.users u WHERE u.id IN (
              SELECT unnest(player_ids) FROM games WHERE id=event_game
              UNION SELECT user_id FROM game_participants WHERE game_id=event_game
              UNION SELECT user_id FROM tournament_participants WHERE tournament_id=event_tournament
              UNION SELECT m.user_id FROM tournament_team_roster_members m JOIN tournament_team_rosters r ON r.id=m.roster_id WHERE r.tournament_id=event_tournament
              UNION SELECT captain_user_id FROM tournament_team_rosters WHERE tournament_id=event_tournament
            ) AND NOT EXISTS (SELECT 1 FROM notification_recipients queued WHERE queued.user_id=u.id AND queued.xmin=own_transaction)
            ORDER BY u.id ON CONFLICT(user_id) DO UPDATE SET changed_at=NOW();
        END IF;
        RETURN NEW;
      END $$;
    `);
  }
};
