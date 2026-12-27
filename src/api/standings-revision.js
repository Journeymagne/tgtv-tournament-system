const { createHash } = require("node:crypto");
const { HttpError } = require("../http/io");

// Include the people receiving the awards even when a substitution leaves
// the score and the participant or roster ID unchanged.
function standingsRevision(tournament, standings) {
  const table = standings.map(({ participant, roster, ...metrics }) => {
    const identity = participant
      ? [participant.id, participant.userId, participant.displayName, participant.isProxy, participant.status === "removed"]
      : [roster.id, roster.teamId, roster.name, roster.members.filter(member => !member.endedAt)
        .map(member => [member.slot, member.id, member.userId, member.isProxy]).sort((a, b) => a[0] - b[0])];
    return [identity, metrics];
  });
  return createHash("sha256").update(JSON.stringify([
    tournament.id, tournament.tiebreakerOrder, tournament.teamTiebreakerOrder,
    tournament.finalResults, table
  ])).digest("hex");
}

function assertStandingsRevision(tournament, standings, expected) {
  if (expected !== standingsRevision(tournament, standings)) {
    throw new HttpError(409, "The standings changed. Review the current table before publishing");
  }
}

module.exports = { standingsRevision, assertStandingsRevision };
