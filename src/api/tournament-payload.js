// Send each roster and match once; the browser restores references for renderers.
function tournamentPayload(data, query) {
  if (query?.get("compact") !== "1" || !data.teamMatches) return data;
  return {
    ...data,
    compactTeamTournament: true,
    teamMatches: data.teamMatches.map(({ rosterA, rosterB, ...match }) => {
      // Only sides with a historical Swap differ from the shared roster.
      if (match.games?.some(link => link.game?.players?.[0]?.frozenFactions)) match.rosterA = rosterA;
      if (match.games?.some(link => link.game?.players?.[1]?.frozenFactions)) match.rosterB = rosterB;
      return match;
    }),
    rounds: data.rounds.map(({ matches, ...round }) => round)
  };
}
module.exports = { tournamentPayload };
