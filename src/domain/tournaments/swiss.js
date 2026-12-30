const { ValidationError } = require("../../http/io");
const { MATCH_STATUSES, ROUND_STATUSES, SWISS_ENTRY_LIMITS } = require("./constants");
const { seedParticipants } = require("./seeding");
const { buildStandings } = require("./standings");
const { maximumMatchingSize } = require("./maximum-matching");

function validateSwiss(participants, roundCount) {
  const { min, max } = SWISS_ENTRY_LIMITS;
  if (participants.length < min || participants.length > max) {
    throw new ValidationError(`Swiss requires ${min}-${max} active participants`);
  }
  if (!Number.isSafeInteger(roundCount) || roundCount < 1) {
    throw new ValidationError("Swiss round count must be 1 or greater");
  }
}

function oddMatch(roundNumber, participantId, proxyMatch) {
  return {
    key: `r${roundNumber}m1`,
    roundNumber,
    bracketPosition: 1,
    status: proxyMatch ? MATCH_STATUSES.ACTIVE : MATCH_STATUSES.COMPLETED,
    isBye: !proxyMatch,
    ...(proxyMatch ? { isProxyMatch: true } : {}),
    participantAId: participantId,
    // The one-round opponent gets a real seat only when the draw is saved.
    participantBId: null,
    winnerParticipantId: proxyMatch ? null : participantId,
    sourceA: null,
    sourceB: null
  };
}

function buildSwissRoundOne(participants, roundCount, pairingMode = "backet_random", proxyMatch = false) {
  validateSwiss(participants, roundCount);
  const seeded = seedParticipants(participants);
  const pairable = [...seeded];
  const matches = [];

  if (pairable.length % 2 === 1) {
    matches.push(oddMatch(1, pairable.pop().id, proxyMatch));
  }

  const half = pairable.length / 2;
  const top = pairable.slice(0, half);
  const bottom = pairable.slice(half);
  for (let index = 0; index < half; index += 1) {
    matches.push({
      key: `r1m${matches.length + 1}`,
      roundNumber: 1,
      bracketPosition: matches.length + 1,
      status: MATCH_STATUSES.ACTIVE,
      isBye: false,
      participantAId: (pairingMode === "by_tp" ? pairable[index * 2] : top[index]).id,
      participantBId: (pairingMode === "by_tp" ? pairable[index * 2 + 1] : bottom[index]).id,
      winnerParticipantId: null,
      sourceA: null,
      sourceB: null
    });
  }

  return {
    format: "swiss",
    swissRoundCount: roundCount,
    rounds: [{ roundNumber: 1, status: ROUND_STATUSES.ACTIVE, matches }]
  };
}

function playedPairKey(aId, bId) {
  return [aId, bId].sort((a, b) => a - b).join(":");
}

function playedPairs(matches) {
  const pairs = new Set();
  for (const match of matches) {
    if (match.isBye || match.doubleForfeit || !match.participantAId || !match.participantBId) continue;
    if (match.status !== MATCH_STATUSES.COMPLETED) continue;
    pairs.add(playedPairKey(match.participantAId, match.participantBId));
  }
  return pairs;
}

function eligibleForNextRound(participants) {
  return participants
    .filter((participant) => ["active", "pending_placement"].includes(participant.status))
    .sort((a, b) => (a.seed || 0) - (b.seed || 0) || a.id - b.id);
}

function randomIndex(length, random) {
  const value = Number(random());
  const normalized = Number.isFinite(value) ? Math.max(0, Math.min(value, 1 - Number.EPSILON)) : 0;
  return Math.floor(normalized * length);
}

function randomChoice(items, random) {
  return items[randomIndex(items.length, random)];
}

function shuffled(items, random) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = randomIndex(index + 1, random);
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function chooseByeRow(rows, random, preferredId, byTP, pairHistory) {
  const fewestByes = Math.min(...rows.map((row) => Number(row.byes || 0)));
  const leastByeRows = rows.filter((row) => Number(row.byes || 0) === fewestByes);
  const lowestScore = Math.min(...leastByeRows.map((row) => Number(row.matchPoints || 0)));
  const candidates = leastByeRows.filter((row) => Number(row.matchPoints || 0) === lowestScore);
  if (preferredId != null) {
    const preferred = candidates.find(row => row.participant.id === Number(preferredId));
    if (!preferred) throw new ValidationError("The preview bye is no longer eligible; generate pairings again");
    return preferred;
  }
  return byTP ? chooseByTPBye(rows, candidates.reverse(), pairHistory) : randomChoice(candidates, random);
}

function repeatPenalty(rowA, rowB, pairHistory) {
  return pairHistory.has(playedPairKey(rowA.participant.id, rowB.participant.id)) ? 1 : 0;
}

function scoreGap(rowA, rowB) {
  return Math.abs(Number(rowA.matchPoints || 0) - Number(rowB.matchPoints || 0));
}

function pairingScoreGap(pairs) {
  return pairs.reduce((total, [rowA, rowB]) => total + scoreGap(rowA, rowB), 0);
}

function constrainedRow(remaining, pairHistory, random) {
  let fewestFreshOpponents = Infinity;
  let candidates = [];
  for (const row of remaining) {
    const freshOpponentCount = remaining.filter(
      (other) => other !== row && repeatPenalty(row, other, pairHistory) === 0
    ).length;
    if (freshOpponentCount < fewestFreshOpponents) {
      fewestFreshOpponents = freshOpponentCount;
      candidates = [row];
    } else if (freshOpponentCount === fewestFreshOpponents) {
      candidates.push(row);
    }
  }
  return randomChoice(candidates, random);
}

function greedyPairing(rows, pairHistory, random) {
  const remaining = [...rows];
  const pairs = [];
  let repeats = 0;

  while (remaining.length) {
    const rowA = constrainedRow(remaining, pairHistory, random);
    remaining.splice(remaining.indexOf(rowA), 1);
    const opponents = shuffled(remaining, random);
    const lowestPenalty = Math.min(...opponents.map((rowB) => repeatPenalty(rowA, rowB, pairHistory)));
    const candidates = opponents.filter((opponent) => repeatPenalty(rowA, opponent, pairHistory) === lowestPenalty);
    const smallestGap = Math.min(...candidates.map((opponent) => scoreGap(rowA, opponent)));
    const rowB = randomChoice(
      candidates.filter((opponent) => scoreGap(rowA, opponent) === smallestGap),
      random
    );
    remaining.splice(remaining.indexOf(rowB), 1);
    pairs.push([rowA, rowB]);
    repeats += lowestPenalty;
  }

  return { pairs, repeats };
}

function minimumRepeatPairing(rows, pairHistory, random) {
  if (!rows.length) return { pairs: [], repeats: 0 };

  const attempts = Math.min(256, Math.max(24, rows.length * 4));
  let best = null;
  let bestScoreGap = Infinity;
  let equallyGood = [];
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const candidate = greedyPairing(rows, pairHistory, random);
    const candidateScoreGap = pairingScoreGap(candidate.pairs);
    if (!best || candidate.repeats < best.repeats ||
        (candidate.repeats === best.repeats && candidateScoreGap < bestScoreGap)) {
      best = candidate;
      bestScoreGap = candidateScoreGap;
      equallyGood = [candidate];
    } else if (candidate.repeats === best.repeats && candidateScoreGap === bestScoreGap) {
      equallyGood.push(candidate);
    }
    if (best.repeats === 0 && equallyGood.length >= 8) break;
  }

  best = randomChoice(equallyGood, random);
  if (best.repeats === 0) return best;

  const searchLimit = rows.length <= 18 ? 200000 : 50000;
  let visited = 0;
  function search(remaining, pairs, repeats) {
    if (visited >= searchLimit || repeats >= best.repeats) return;
    visited += 1;
    if (!remaining.length) {
      best = { pairs: [...pairs], repeats };
      return;
    }

    const rowA = constrainedRow(remaining, pairHistory, random);
    const rest = remaining.filter((row) => row !== rowA);
    const opponents = shuffled(rest, random).sort(
      (left, right) => repeatPenalty(rowA, left, pairHistory) - repeatPenalty(rowA, right, pairHistory) ||
        scoreGap(rowA, left) - scoreGap(rowA, right)
    );
    for (const rowB of opponents) {
      const nextRepeats = repeats + repeatPenalty(rowA, rowB, pairHistory);
      if (nextRepeats >= best.repeats) continue;
      search(
        rest.filter((row) => row !== rowB),
        [...pairs, [rowA, rowB]],
        nextRepeats
      );
      if (best.repeats === 0 || visited >= searchLimit) return;
    }
  }

  search(rows, [], 0);
  return best;
}

function scoreBrackets(rows) {
  const byScore = new Map();
  for (const row of rows) {
    const score = Number(row.matchPoints || 0);
    if (!byScore.has(score)) byScore.set(score, []);
    byScore.get(score).push(row);
  }
  return [...byScore.entries()]
    .sort(([left], [right]) => right - left)
    .map(([score, bracketRows]) => ({ score, rows: bracketRows }));
}

function pairScoreBrackets(rows, pairHistory, random) {
  const brackets = scoreBrackets(rows);
  const pairs = [];

  for (let index = 0; index < brackets.length; index += 1) {
    const currentRows = brackets[index].rows.splice(0);
    if (!currentRows.length) continue;

    if (currentRows.length % 2 === 0) {
      pairs.push(...minimumRepeatPairing(currentRows, pairHistory, random).pairs);
      continue;
    }

    const lowerBracket = brackets.slice(index + 1).find((bracket) => bracket.rows.length);
    if (!lowerBracket) {
      throw new ValidationError("Swiss score brackets could not produce complete pairings");
    }

    let fewestRepeats = Infinity;
    let bestOptions = [];
    for (const floater of shuffled(lowerBracket.rows, random)) {
      const option = {
        floater,
        pairing: minimumRepeatPairing([...currentRows, floater], pairHistory, random)
      };
      if (option.pairing.repeats < fewestRepeats) {
        fewestRepeats = option.pairing.repeats;
        bestOptions = [option];
      } else if (option.pairing.repeats === fewestRepeats) {
        bestOptions.push(option);
      }
      if (fewestRepeats === 0) break;
    }
    const selected = randomChoice(bestOptions, random);
    lowerBracket.rows.splice(lowerBracket.rows.indexOf(selected.floater), 1);
    pairs.push(...selected.pairing.pairs);
  }

  return pairs;
}

function freshEdges(rows, pairHistory) {
  const ids = rows.map(row => (row.participant || row.roster).id);
  return ids.map(a => ids.map(b => a !== b && !pairHistory.has(playedPairKey(a, b))));
}

// Candidates are ordered from the bottom of the standings, after applying
// bye and score eligibility. Remove the first one that preserves the optimum.
function chooseByTPBye(rows, candidates, pairHistory) {
  if (candidates.length === 1) return candidates[0];
  const edges = freshEdges(rows, pairHistory);
  const vertices = rows.map((_, index) => index);
  const best = maximumMatchingSize(edges, vertices);
  for (const candidate of candidates) {
    const rest = vertices.filter(index => rows[index] !== candidate);
    if (maximumMatchingSize(edges, rest) === best) return candidate;
  }
  // Removing one vertex costs at most one edge, so all candidates tie here.
  return candidates[0];
}

// A maximum matching leaves only previous opponents unmatched. Each remaining
// pair therefore costs exactly one rematch. Keep the first opponent in standings
// order that still permits the remaining field to reach the same optimum.
function pairByTP(rows, pairHistory) {
  if (rows.length % 2) throw new ValidationError("Choose a bye before pairing by TP");
  const edges = freshEdges(rows, pairHistory);
  let remaining = rows.map((_, index) => index);
  let needed = maximumMatchingSize(edges, remaining);
  const pairs = [];
  while (remaining.length) {
    const [first, ...others] = remaining;
    const opponent = others.find(candidate => {
      const target = needed - Number(edges[first][candidate]);
      if (target > (others.length - 1) / 2) return false;
      return target === 0 || maximumMatchingSize(edges, others.filter(index => index !== candidate)) === target;
    });
    if (opponent === undefined) throw new Error("Inconsistent maximum matching size");
    pairs.push([rows[first], rows[opponent]]);
    remaining = others.filter(index => index !== opponent);
    needed -= Number(edges[first][opponent]);
  }
  return pairs;
}

function buildSwissNextRound(tournament, participants, matches, roundNumber, random = Math.random, preferredByeId = null, pairingIds = null) {
  const eligible = eligibleForNextRound(participants);
  validateSwiss(eligible, tournament.swissRoundCount);
  if (!Number.isInteger(roundNumber) || roundNumber < 2 || roundNumber > tournament.swissRoundCount) {
    throw new ValidationError("Swiss round number is out of range");
  }

  const eligibleIds = new Set(eligible.map(participant => participant.id));
  const standings = buildStandings(participants, matches, tournament.tiebreakerOrder, { forPairing: true })
    .filter(row => eligibleIds.has(row.participant.id));
  // Restrict only the draw. All prior opponents still count towards standings and SoS.
  const rows = pairingIds ? standings.filter(row => pairingIds.has(row.participant.id)) : [...standings];
  if (pairingIds && rows.length !== pairingIds.size) throw new ValidationError("Pairing uses an unavailable tournament participant");
  const pairHistory = playedPairs(matches);
  const roundMatches = [];
  const byTP = tournament.pairingMode === "by_tp";

  if (rows.length % 2 === 1) {
    // Rotate the odd seat without counting a played proxy match as a bye in the standings.
    if (tournament.proxyMatch) {
      const proxies = new Set(participants.filter(p => p.source === "round_proxy").map(p => p.id));
      for (const row of rows) row.byes += row.opponents.filter(id => proxies.has(id)).length;
    }
    const byeRow = chooseByeRow(rows, random, preferredByeId, byTP, pairHistory);
    rows.splice(rows.indexOf(byeRow), 1);
    roundMatches.push(oddMatch(roundNumber, byeRow.participant.id, tournament.proxyMatch));
  }

  let pairs = byTP ? pairByTP(rows, pairHistory) : pairScoreBrackets(rows, pairHistory, random);
  const bracketRepeats = pairs.reduce((total, [rowA, rowB]) => total + repeatPenalty(rowA, rowB, pairHistory), 0);
  // A score bracket can contain only previous opponents, especially after draws.
  // Search the whole field before accepting a rematch; score proximity is secondary.
  // By TP already searched the whole field for the fewest rematches, without randomness.
  if (bracketRepeats > 0 && !byTP) {
    const alternative = minimumRepeatPairing(rows, pairHistory, random);
    if (alternative.repeats < bracketRepeats) {
      const standingsIndex = new Map(rows.map((row, index) => [row.participant.id, index]));
      pairs = alternative.pairs.sort((left, right) =>
        Math.min(...left.map((row) => standingsIndex.get(row.participant.id))) -
        Math.min(...right.map((row) => standingsIndex.get(row.participant.id)))
      );
    }
  }
  for (const [rowA, rowB] of pairs) {
    roundMatches.push({
      key: `r${roundNumber}m${roundMatches.length + 1}`,
      roundNumber,
      bracketPosition: roundMatches.length + 1,
      status: MATCH_STATUSES.ACTIVE,
      isBye: false,
      participantAId: rowA.participant.id,
      participantBId: rowB.participant.id,
      winnerParticipantId: null,
      sourceA: null,
      sourceB: null
    });
  }

  return { roundNumber, status: ROUND_STATUSES.ACTIVE, matches: roundMatches };
}

module.exports = { buildSwissRoundOne, buildSwissNextRound, playedPairKey, pairScoreBrackets, pairByTP, chooseByTPBye };
