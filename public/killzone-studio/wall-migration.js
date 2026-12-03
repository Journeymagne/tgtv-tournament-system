"use strict";

// Atlas drafts before wall assemblies use stable atlas-<source instance index> IDs.
// Collapse a complete rigid group while keeping individually edited pieces accessible.
async function migrateAtlasWalls(draft, layoutId, template) {
  const walls = template?.objects.filter(o => o.wallSymbol) || [];
  if (!walls.length || !draft?.objects?.some(o => o.kind === "terrain" && !o.wallSymbol && o.id.startsWith("atlas-"))) {
    return draft;
  }
  const byId = new Map(draft.objects.map(o => [o.id, o]));
  const candidates = walls.filter(o => !byId.has(o.id));
  if (!candidates.length) return draft;

  let groups;
  try {
    const response = await fetch("layouts/wall-migration/" + encodeURIComponent(layoutId) + ".json");
    if (!response.ok) return draft;
    groups = await response.json();
  } catch {
    return draft;
  }

  const replacements = new Map();
  const consumed = new Set();
  const turn = degrees => ((degrees % 360) + 360) % 360;
  const differing = (a, b) => Math.abs(a - b) > 0.025;
  for (const wall of candidates) {
    const members = groups[wall.id];
    if (!members?.length) continue;
    const savedMembers = members.map(o => byId.get(o.id));
    if (members.some((source, i) => {
      const saved = savedMembers[i];
      return !saved || saved.kind !== source.kind || saved.piece !== source.piece ||
        saved.w !== source.w || saved.h !== source.h || saved.code !== source.code ||
        Object.keys(saved).some(key => !(key in source));
    })) continue;

    const anchor = members[0], moved = savedMembers[0];
    const rotation = turn(moved.angle - anchor.angle);
    const rad = rotation * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
    const place = point => ({
      x: moved.x + (point.x - anchor.x) * c - (point.y - anchor.y) * s,
      y: moved.y + (point.x - anchor.x) * s + (point.y - anchor.y) * c,
    });
    const rigid = members.every((source, i) => {
      const target = savedMembers[i], at = place(source);
      const error = turn(target.angle - source.angle - rotation + 180) - 180;
      return !differing(at.x, target.x) && !differing(at.y, target.y) && Math.abs(error) < 0.02;
    });
    if (!rigid) continue;
    replacements.set(anchor.id, { ...wall, ...place(wall), angle: turn(wall.angle + rotation) });
    for (const source of members) consumed.add(source.id);
  }
  if (!consumed.size) return draft;
  return {
    ...draft,
    objects: draft.objects.flatMap(o => {
      if (replacements.has(o.id)) return [replacements.get(o.id)];
      return consumed.has(o.id) ? [] : [o];
    }),
  };
}
