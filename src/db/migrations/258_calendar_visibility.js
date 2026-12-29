module.exports = {
  version: 258, name: 'calendar_visibility',
  async up(client) {
    await client.query(`ALTER TABLE tournaments.calendar_events
      ADD COLUMN is_listed BOOLEAN NOT NULL DEFAULT TRUE`);
    // Version 1.10.69 kept the fee and zone of removed listings in an undated row.
    await client.query(`UPDATE tournaments.calendar_events e
      SET is_listed=FALSE, event_date=(t.starts_at AT TIME ZONE e.time_zone)::date,
          start_time=(t.starts_at AT TIME ZONE e.time_zone)::time
      FROM tournaments.tournaments t
      WHERE t.id=e.tournament_id AND t.starts_at IS NOT NULL AND e.auto_created AND e.event_date IS NULL`);
  }
};
