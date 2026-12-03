"use strict";

const RoomSelection = (() => {
  const epsilon = 1e-9;

  function inFrame(objects, start, end, wallPoints, sizeOf) {
    const x = (start.x + end.x) / 2, y = (start.y + end.y) / 2;
    const rx = Math.abs(end.x - start.x) / 2, ry = Math.abs(end.y - start.y) / 2;
    return objects.filter(o => {
      const sockets = wallPoints(o);
      if (sockets.length < 2) return false;
      if (end.x >= start.x) {
        return sockets.every(p => Math.abs(p.x - x) <= rx + epsilon && Math.abs(p.y - y) <= ry + epsilon);
      }
      const [w, h] = sizeOf(o);
      const angle = o.angle * Math.PI / 180;
      const c = Math.cos(angle), s = Math.sin(angle);
      const dx = o.x - x, dy = o.y - y;
      // Rectangles intersect when their projections overlap on all four edge normals.
      return Math.abs(dx) <= rx + Math.abs(c) * w / 2 + Math.abs(s) * h / 2 + epsilon
        && Math.abs(dy) <= ry + Math.abs(s) * w / 2 + Math.abs(c) * h / 2 + epsilon
        && Math.abs(dx * c + dy * s) <= w / 2 + rx * Math.abs(c) + ry * Math.abs(s) + epsilon
        && Math.abs(dy * c - dx * s) <= h / 2 + rx * Math.abs(s) + ry * Math.abs(c) + epsilon;
    });
  }

  function pivot(objects) {
    if (!objects.length) return null;
    let x = 0, y = 0;
    for (const o of objects) {
      x += o.x;
      y += o.y;
    }
    return {x:x / objects.length, y:y / objects.length};
  }

  function movementLimits(objects, board, boxOf) {
    let minX = -Infinity, maxX = Infinity, minY = -Infinity, maxY = Infinity;
    for (const o of objects) {
      const {left, right, top, bottom} = boxOf(o);
      minX = Math.max(minX, -left);
      maxX = Math.min(maxX, board.width - right);
      minY = Math.max(minY, -top);
      maxY = Math.min(maxY, board.height - bottom);
    }
    return {minX, maxX, minY, maxY};
  }

  function transform(objects, degrees, dx, dy, board, boxOf, center = pivot(objects)) {
    if (!objects.length) return [];
    const radians = degrees * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
    const rotated = degrees === 0 ? objects : objects.map(o => {
      const x = o.x - center.x, y = o.y - center.y;
      return {
        ...o, x:center.x + x * c - y * s, y:center.y + x * s + y * c,
        angle:((o.angle + degrees) % 360 + 360) % 360,
      };
    });
    const {minX, maxX, minY, maxY} = movementLimits(rotated, board, boxOf);
    if (minX > maxX + epsilon || minY > maxY + epsilon) return null;
    dx = Math.max(minX, Math.min(dx, maxX));
    dy = Math.max(minY, Math.min(dy, maxY));
    return rotated.map(o => ({x:o.x + dx, y:o.y + dy, angle:o.angle}));
  }

  function snapOffset(moving, others, wallPoints, radius, board, boxOf, nearest) {
    if (!moving.length) return null;
    const selected = new Set(moving);
    const ids = new Set(moving.map(o => o.id).filter(id => id != null));
    const targets = others.filter(o => !selected.has(o) && !ids.has(o.id));
    if (!targets.length) return null;
    const {minX, maxX, minY, maxY} = movementLimits(moving, board, boxOf);
    let best = null, limit = radius;
    for (const o of moving) {
      const join = nearest(o, targets, wallPoints, limit, (x, y) => {
        const dx = x - o.x, dy = y - o.y;
        return dx >= minX - epsilon && dx <= maxX + epsilon
          && dy >= minY - epsilon && dy <= maxY + epsilon;
      });
      if (!join) continue;
      const dx = join.x - o.x, dy = join.y - o.y, distance = Math.hypot(dx, dy);
      if (best && distance >= limit - epsilon) continue;
      best = {dx, dy, target:join.target};
      limit = distance;
    }
    return best;
  }

  return {inFrame, pivot, transform, snapOffset};
})();
if (typeof module !== "undefined") module.exports = RoomSelection;
