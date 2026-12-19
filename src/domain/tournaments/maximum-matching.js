// Edmonds' blossom algorithm on the subgraph induced by vertices. Edges join
// players who have not met. Opponents can come from anywhere in the standings,
// so odd cycles have to be handled even when the field has an even size.
function maximumMatchingSize(edges, vertices) {
  const mate = new Int32Array(edges.length).fill(-1);
  let size = 0;
  // Most Swiss fields are dense. Seed the matching with disjoint fresh pairs.
  for (const a of vertices) {
    if (mate[a] !== -1) continue;
    for (const b of vertices) {
      if (mate[b] !== -1 || !edges[a][b]) continue;
      mate[a] = b;
      mate[b] = a;
      size++;
      break;
    }
  }
  if (size === Math.floor(vertices.length / 2)) return size;

  function augment(root) {
    const parent = new Int32Array(edges.length).fill(-1);
    const base = Int32Array.from({ length: edges.length }, (_, index) => index);
    const outer = new Set([root]);
    const queue = [root];

    function commonBase(a, b) {
      const ancestors = new Set();
      for (let v = base[a]; ; v = base[parent[mate[v]]]) {
        ancestors.add(v);
        if (v === root) break;
      }
      let v = base[b];
      while (!ancestors.has(v)) v = base[parent[mate[v]]];
      return v;
    }

    // Two outer vertices close an odd cycle. Contract both paths to their
    // common base and orient parent links so an augmenting path can exit it.
    function contract(a, b) {
      const stem = commonBase(a, b);
      const cycle = new Set();
      function trace(v, child) {
        while (base[v] !== stem) {
          cycle.add(base[v]);
          cycle.add(base[mate[v]]);
          parent[v] = child;
          child = mate[v];
          v = parent[child];
        }
      }
      trace(a, b);
      trace(b, a);
      for (const v of vertices) {
        if (!cycle.has(base[v])) continue;
        base[v] = stem;
        if (!outer.has(v)) {
          outer.add(v);
          queue.push(v);
        }
      }
    }

    for (let i = 0; i < queue.length; i++) {
      const a = queue[i];
      for (const b of vertices) {
        if (!edges[a][b] || base[a] === base[b] || mate[a] === b) continue;
        if (outer.has(b)) {
          contract(a, b);
        } else if (parent[b] === -1) {
          parent[b] = a;
          if (mate[b] === -1) {
            // Flip matched and unmatched edges back to the root.
            for (let v = b; v !== -1; ) {
              const p = parent[v];
              const previous = mate[p];
              mate[v] = p;
              mate[p] = v;
              v = previous;
            }
            return true;
          }
          outer.add(mate[b]);
          queue.push(mate[b]);
        }
      }
    }
    return false;
  }

  for (const root of vertices) {
    if (mate[root] === -1 && augment(root)) size++;
  }
  return size;
}

module.exports = { maximumMatchingSize };
