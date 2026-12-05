module.exports = {
  version: 147,
  name: 'map_pool_deployments',
  async up(client) {
    await client.query(`ALTER TABLE tournaments.tournament_tables
      DROP CONSTRAINT tournament_tables_deployment_check,
      ADD CONSTRAINT tournament_tables_deployment_check CHECK (
        deployment IS NULL OR deployment BETWEEN 1 AND CASE killzone
          WHEN 'Volkus Any' THEN 18
          WHEN 'Tomb World Any' THEN 12
          WHEN 'Squad-Games Gallowdark+' THEN 13
          ELSE 6 END
      )`);
  }
};
