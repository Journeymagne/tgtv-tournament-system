const ELO_K = 32;
const UNREGISTERED_OPPONENT_RATING = 1000;

function calculateElo(ratingA, ratingB, scoreA) {
  const expectedA = 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
  const deltaA = Math.round(ELO_K * (scoreA - expectedA));
  // JSON stores both signs of zero as 0. Keep replay snapshots equal after a round trip.
  if (deltaA === 0) return { deltaA: 0, deltaB: 0 };
  return { deltaA, deltaB: -deltaA };
}

// A deleted account is no longer in the rating table. Its opponents are rated
// against the rating it had when the game was played, kept in the game's Elo.
function frozenRatingParticipant(participant, recordedElo) {
  if (participant.isProxy || participant.userId != null || !(Number(participant.resultKey) > 0)) return participant;
  const recorded = recordedElo?.[participant.resultKey];
  const value = recorded?.before;
  const before = typeof value === "string" && value.trim() ? Number(value) : value;
  if (!Number.isFinite(before) || recorded.fixed) return participant;
  return { ...participant, fixedRating: before };
}

// Result keys identify both registered players and guests; user IDs identify
// accounts whose ratings can actually change. Never discard the guest's slot.
function calculateParticipantElo(participants, ratings, result) {
  if (participants.length !== 2 || !participants.some((p) => p.userId)) return null;
  if (participants.some((p) => p.userId && !ratings.has(p.userId))) return null;
  const [a, b] = participants;
  const winner = result?.winnerId == null ? null : Number(result.winnerId);
  if (winner !== null && winner !== a.resultKey && winner !== b.resultKey) {
    throw new Error("Result winner does not match game participants");
  }
  if (participants.some((p) => p.isProxy) &&
      !participants.some((p) => !p.isProxy && p.userId && p.resultKey === winner)) return null;
  const fixed = (participant) => Number.isFinite(participant.fixedRating) ? participant.fixedRating : UNREGISTERED_OPPONENT_RATING;
  const beforeA = a.userId ? ratings.get(a.userId) : fixed(a);
  const beforeB = b.userId ? ratings.get(b.userId) : fixed(b);
  const scoreA = winner === a.resultKey ? 1 : winner === b.resultKey ? 0 : 0.5;
  const { deltaA, deltaB } = calculateElo(beforeA, beforeB, scoreA);
  // A correction can change the winner. Only the deleted player's opening
  // rating is frozen. Their updated result is displayed but never credited.
  const entry = (participant, before, delta) => participant.userId || Number.isFinite(participant.fixedRating)
    ? { before, after: before + delta, delta }
    : { before, after: before, delta: 0, fixed: true };
  return {
    k: ELO_K,
    [a.resultKey]: entry(a, beforeA, deltaA),
    [b.resultKey]: entry(b, beforeB, deltaB)
  };
}

module.exports = { ELO_K, UNREGISTERED_OPPONENT_RATING, calculateElo, calculateParticipantElo, frozenRatingParticipant };
