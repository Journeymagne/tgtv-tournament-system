"use strict";

const ZoneResize = (() => {
  const isZone = (zone) => zone?.kind === "zoneA" || zone?.kind === "zoneB";
  const epsilon = 1e-8;
  const inches = new Intl.NumberFormat("ru-RU", {maximumFractionDigits: 2});

  function pixelSize(canvas, frame) {
    const rect = canvas.getBoundingClientRect();
    return 1 / Math.max(1, Math.min(rect.width / frame.w, rect.height / frame.h));
  }

  function axes(zone) {
    const angle = zone.angle * Math.PI / 180;
    return { c: Math.cos(angle), s: Math.sin(angle) };
  }

  function hit(zone, point, pixel, touch) {
    if (!isZone(zone)) return null;
    const { c, s } = axes(zone);
    const dx = point.x - zone.x, dy = point.y - zone.y;
    const x = c * dx + s * dy, y = -s * dx + c * dy;
    const tolerance = pixel * (touch ? 21 : 8);
    const fromEnd = (value, size) => Math.abs(value) - size / 2;
    const ex = fromEnd(x, zone.w), ey = fromEnd(y, zone.h);
    if (ex > tolerance || ey > tolerance) return null;
    // Keep a central area available for moving even the narrowest zones.
    const hx = ex >= -Math.min(tolerance, zone.w / 4) ? Math.sign(x) : 0;
    const hy = ey >= -Math.min(tolerance, zone.h / 4) ? Math.sign(y) : 0;
    if (!hx && !hy) return null;
    const direction = Math.atan2(s * hx + c * hy, c * hx - s * hy);
    const cursor = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];
    return { hx, hy, cursor: cursor[(Math.round(direction / (Math.PI / 4)) + 4) % 4] };
  }

  function begin(zone, handle, point, board) {
    const { hx, hy } = handle, { c, s } = axes(zone);
    // Older drafts can extend outside the board after rotation or numeric edits.
    const spanX = Math.abs(c) * zone.w + Math.abs(s) * zone.h;
    const spanY = Math.abs(s) * zone.w + Math.abs(c) * zone.h;
    const fit = Math.min(1, board.width / spanX, board.height / spanY);
    const w = zone.w * fit, h = zone.h * fit;
    const x = Math.max(spanX * fit / 2, Math.min(board.width - spanX * fit / 2, zone.x));
    const y = Math.max(spanY * fit / 2, Math.min(board.height - spanY * fit / 2, zone.y));
    const anchorX = x - (c * hx * w - s * hy * h) / 2;
    const anchorY = y - (s * hx * w + c * hy * h) / 2;
    // For each board side, a*w + b*h is the furthest corner's distance from the anchor.
    const limits = [];
    for (const [u, v, room] of [[c, -s, board.width - anchorX], [-c, s, anchorX],
      [s, c, board.height - anchorY], [-s, -c, anchorY]]) {
      limits.push([(Math.abs(u) + u * hx) / 2, (Math.abs(v) + v * hy) / 2, room]);
    }
    limits.push([-1, 0, hx ? -Math.min(0.25, w) : -w], [0, -1, hy ? -Math.min(0.25, h) : -h]);
    if (!hx) limits.push([1, 0, w]);
    if (!hy) limits.push([0, 1, h]);
    return { ...handle, c, s, w, h, anchorX, anchorY, limits, point,
      original: { x: zone.x, y: zone.y, w: zone.w, h: zone.h } };
  }

  function nearestSize(w, h, start) {
    const { limits } = start;
    const allowed = (x, y) => limits.every(([a, b, k]) => a * x + b * y <= k + epsilon);
    if (allowed(w, h)) return [w, h];
    let best = [start.w, start.h], distance = Infinity;
    function consider(x, y) {
      const d = (x - w) ** 2 + (y - h) ** 2;
      if (d < distance && allowed(x, y)) {
        distance = d;
        best = [x, y];
      }
    }
    // The nearest point of this convex region lies on a side or at a vertex.
    for (const [i, [a, b, k]] of limits.entries()) {
      const length2 = a * a + b * b;
      if (length2 < epsilon ** 2) continue;
      const over = (a * w + b * h - k) / length2;
      consider(w - over * a, h - over * b);
      for (let j = 0; j < i; j++) {
        const [u, v, z] = limits[j], det = a * v - b * u;
        if (Math.abs(det) > epsilon) consider((k * v - b * z) / det, (a * z - k * u) / det);
      }
    }
    return best;
  }

  function resize(zone, start, point) {
    const { c, s, hx, hy } = start;
    const dx = point.x - start.point.x, dy = point.y - start.point.y;
    const dw = hx * (c * dx + s * dy), dh = hy * (-s * dx + c * dy);
    if (Math.abs(dw) + Math.abs(dh) < epsilon) {
      Object.assign(zone, start.original);
      return;
    }
    const [w, h] = nearestSize(start.w + dw, start.h + dh, start);
    Object.assign(zone, { w, h, x: start.anchorX + (c * hx * w - s * hy * h) / 2,
      y: start.anchorY + (s * hx * w + c * hy * h) / 2 });
  }

  function draw(ctx, zone, frame, canvas, active) {
    if (!isZone(zone)) return;
    const px = pixelSize(canvas, frame), { c, s } = axes(zone);
    const spot = (hx, hy) => ({ x: zone.x + (c * hx * zone.w - s * hy * zone.h) / 2,
      y: zone.y + (s * hx * zone.w + c * hy * zone.h) / 2 });
    ctx.save();
    ctx.translate(zone.x, zone.y);
    ctx.rotate(zone.angle * Math.PI / 180);
    ctx.strokeStyle = "#b74717";
    ctx.lineWidth = px * 1.7;
    ctx.strokeRect(-zone.w / 2, -zone.h / 2, zone.w, zone.h);
    for (const hx of [-1, 0, 1]) for (const hy of [-1, 0, 1]) {
      if (!hx && !hy) continue;
      const x = hx * zone.w / 2, y = hy * zone.h / 2, radius = 3.7 * px;
      ctx.fillStyle = active?.hx === hx && active.hy === hy ? "#b74717" : "#fff9eb";
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      ctx.strokeRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    ctx.restore();

    function dimension(hx, hy, value) {
      const edge = spot(hx, hy), nx = c * hx - s * hy, ny = s * hx + c * hy;
      let angle = Math.atan2(hx ? c : s, hx ? -s : c);
      if (angle > Math.PI / 2 || angle <= -Math.PI / 2) angle += Math.PI;
      ctx.save();
      ctx.font = `bold ${11 * px}px Consolas, monospace`;
      const label = inches.format(value) + "″";
      const w = ctx.measureText(label).width + 8 * px, h = 16 * px;
      const rx = (Math.abs(Math.cos(angle)) * w + Math.abs(Math.sin(angle)) * h) / 2;
      const ry = (Math.abs(Math.sin(angle)) * w + Math.abs(Math.cos(angle)) * h) / 2;
      const pad = 2 * px;
      const fits = (x, y) => x >= rx - frame.x + pad && x <= frame.w - frame.x - rx - pad &&
        y >= ry - frame.y + pad && y <= frame.h - frame.y - ry - pad;
      const offset = 15 * px, outside = fits(edge.x + nx * offset, edge.y + ny * offset);
      const offsetSide = outside ? offset : -offset;
      const x = Math.max(rx - frame.x + pad, Math.min(frame.w - frame.x - rx - pad, edge.x + nx * offsetSide));
      const y = Math.max(ry - frame.y + pad, Math.min(frame.h - frame.y - ry - pad, edge.y + ny * offsetSide));
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.fillStyle = "#354137";
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#fff9eb";
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }
    dimension(0, active?.hy || -1, +zone.w);
    dimension(active?.hx || 1, 0, +zone.h);
  }

  return { isZone, pixelSize, hit, begin, resize, draw };
})();
