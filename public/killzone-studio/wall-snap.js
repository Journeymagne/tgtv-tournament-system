"use strict";

const WallSnap = (() => {
  function points(object, [w, h], sockets) {
    const angle = object.angle * Math.PI / 180;
    const c = Math.cos(angle), s = Math.sin(angle);
    return sockets.map(([u, v], i) => ({
      x: object.x + u*w*c - v*h*s,
      y: object.y + u*w*s + v*h*c,
      // The direction occupied by the wall at an end. A column has two arms.
      arm: sockets.length === 1 ? 0 : i === 0 ? 1 : i === sockets.length-1 ? -1 : 0,
    }));
  }

  function nearest(moving, others, getPoints, radius, fits) {
    const source = getPoints(moving);
    if (!source.length) return null;
    let best = null, distance = radius;
    for (const other of others) {
      if (other === moving) continue;
      const targets = getPoints(other);
      const alignment = Math.cos((moving.angle-other.angle)*Math.PI/180);
      for (const target of targets) {
        for (const anchor of source) {
          const dx = target.x-anchor.x, dy = target.y-anchor.y;
          const d = Math.hypot(dx, dy);
          if (d > distance || (best && d >= distance-1e-8)) continue;
          // Collinear joins can only extend a wall, not stack both sections.
          if (source.length > 1 && targets.length > 1 &&
              Math.abs(alignment) > .99999 && alignment*target.arm*anchor.arm >= 0) continue;
          const x = moving.x+dx, y = moving.y+dy;
          if (!fits(x, y)) continue;
          best = {x, y, target};
          distance = d;
        }
      }
    }
    return best;
  }
  return {points, nearest};
})();
if (typeof module !== "undefined") module.exports = WallSnap;
