"use strict";

const TerrainGuides = (() => {
  const footprints = new WeakMap();
  const digits = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
  const epsilon = 1e-9;

  // Each scanline contributes its two exposed ends. Coalescing adjacent ends
  // keeps a straight wall a single measurable segment, even on a large image.
  function silhouette(rgba, width, height) {
    let peak = 0;
    for (let i = 3; i < rgba.length && peak < 255; i += 4) peak = Math.max(peak, rgba[i]);
    if (!peak) return { segments: [] };
    const cutoff = Math.ceil(peak / 2);
    const rowsL = new Int32Array(height).fill(-1);
    const rowsR = new Int32Array(height).fill(-1);
    const colsT = new Int32Array(width).fill(-1);
    const colsB = new Int32Array(width).fill(-1);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (rgba[(y * width + x) * 4 + 3] < cutoff) continue;
        if (rowsL[y] === -1) rowsL[y] = x;
        if (colsT[x] === -1) colsT[x] = y;
        rowsR[y] = x + 1;
        colsB[x] = y + 1;
      }
    }
    const segments = [];
    function trace(positions, vertical) {
      for (let start = 0, end; start < positions.length; start = end) {
        const at = positions[start];
        end = start + 1;
        while (end < positions.length && positions[end] === at) end++;
        if (at < 0) continue;
        const [x1, y1, x2, y2] = vertical ? [at, start, at, end] : [start, at, end, at];
        segments.push([x1 / width - .5, y1 / height - .5, x2 / width - .5, y2 / height - .5]);
      }
    }
    trace(rowsL, true);
    trace(rowsR, true);
    trace(colsT, false);
    trace(colsB, false);
    return { segments, pixelWidth: 1 / width, pixelHeight: 1 / height };
  }

  function footprint(image) {
    if (footprints.has(image)) return footprints.get(image);
    const width = image.naturalWidth, height = image.naturalHeight;
    if (!width || !height) return { segments: [] };
    const buffer = document.createElement("canvas");
    buffer.width = width;
    buffer.height = height;
    const ctx = buffer.getContext("2d", { willReadFrequently: true });
    let contour = { segments: [] };
    try {
      ctx.drawImage(image, 0, 0);
      contour = silhouette(ctx.getImageData(0, 0, width, height).data, width, height);
    } catch (error) {
      if (error.name !== "SecurityError") throw error;
    }
    footprints.set(image, contour);
    return contour;
  }

  // u increases towards the board edge; v runs parallel to it.
  function support(best, u1, v1, u2, v2) {
    const u = Math.max(u1, u2);
    if (u < best.u - epsilon) return;
    if (u > best.u + epsilon) {
      best.u = u;
      best.spans.length = 0;
    }
    if (Math.abs(u1 - u2) < epsilon) {
      best.spans.push([Math.min(v1, v2), Math.max(v1, v2)]);
    } else {
      const tip = u1 > u2 ? v1 : v2;
      best.spans.push([tip, tip]);
    }
  }

  function contactPoints(spans, adjacency) {
    spans.sort((a, b) => a[0] - b[0]);
    const contacts = [];
    let end = -Infinity;
    for (const [start, stop] of spans) {
      const onMaterial = clamp(0, start, stop);
      if (start > end + adjacency) contacts.push(onMaterial);
      else if (Math.abs(onMaterial) < Math.abs(contacts[contacts.length - 1]) - epsilon)
        contacts[contacts.length - 1] = onMaterial;
      end = Math.max(end, stop);
    }
    return contacts;
  }

  function measure(contour, board, piece, [w, h]) {
    if (!contour.segments.length) return [];
    const radians = piece.angle * Math.PI / 180;
    const cos = Math.cos(radians), sin = Math.sin(radians);
    const [left, right, top, bottom] = Array.from({ length: 4 }, () => ({ u: -Infinity, spans: [] }));
    for (const [a, b, c, d] of contour.segments) {
      const x1 = a * w * cos - b * h * sin, y1 = a * w * sin + b * h * cos;
      const x2 = c * w * cos - d * h * sin, y2 = c * w * sin + d * h * cos;
      support(left, -x1, y1, -x2, y2);
      support(right, x1, y1, x2, y2);
      support(top, -y1, x1, -y2, x2);
      support(bottom, y1, x1, y2, x2);
    }
    // Consecutive pixel tips along a rasterized oblique edge belong to one face.
    // At cardinal rotations even a one-pixel gap separates two distinct arms.
    const adjacency = Math.abs(sin * cos) < epsilon ? epsilon
      : Math.hypot(w * contour.pixelWidth, h * contour.pixelHeight) + epsilon;
    function guide(side, best, normal, boundary, horizontal, sign) {
      const contacts = contactPoints(best.spans, adjacency);
      const anchors = contacts.map((v) => horizontal
        ? { x: normal, y: piece.y + v, endX: boundary, endY: piece.y + v }
        : { x: piece.x + v, y: normal, endX: piece.x + v, endY: boundary });
      const closest = contacts.reduce((k, v, i) => Math.abs(v) < Math.abs(contacts[k]) - epsilon ? i : k, 0);
      return { side, ...anchors[closest], distance: sign * (boundary - normal), anchors };
    }
    return [
      guide("left", left, piece.x - left.u, 0, true, -1),
      guide("right", right, piece.x + right.u, +board.width, true, 1),
      guide("top", top, piece.y - top.u, 0, false, -1),
      guide("bottom", bottom, piece.y + bottom.u, +board.height, false, 1),
    ];
  }

  function clamp(value, low, high) {
    return Math.max(low, Math.min(value, high));
  }

  function measureImage(image, board, piece, size) {
    return measure(footprint(image), board, piece, size);
  }

  function draw(ctx, board, piece, size, image) {
    const guides = measureImage(image, board, piece, size);
    drawGuides(ctx, board, guides);
  }

  function drawGuides(ctx, board, guides) {
    if (!guides.length) return;
    const canvas = ctx.canvas, rect = canvas.getBoundingClientRect();
    const displayScale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
    if (!displayScale) return;
    const px = 1 / (displayScale * ctx.getTransform().a);
    const font = Math.max(12 * px, .32);
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (const g of guides) {
      const horizontal = g.side === "left" || g.side === "right";
      const dx = horizontal ? 0 : 3 * px, dy = horizontal ? 3 * px : 0;
      for (const p of g.anchors) {
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.endX, p.endY);
        ctx.moveTo(p.endX - dx, p.endY - dy);
        ctx.lineTo(p.endX + dx, p.endY + dy);
      }
    }
    ctx.strokeStyle = "#fff8ec";
    ctx.lineWidth = 3.3 * px;
    ctx.stroke();
    ctx.strokeStyle = "#204f55";
    ctx.lineWidth = 1.5 * px;
    ctx.stroke();
    ctx.fillStyle = "#204f55";
    ctx.strokeStyle = "#fff8ec";
    ctx.lineWidth = 1.2 * px;
    const points = guides.flatMap((g) => g.anchors);
    for (const g of points) {
      ctx.beginPath();
      ctx.arc(g.x, g.y, 2.7 * px, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
    }
    ctx.font = "bold " + font + "px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const labels = [];
    for (const g of guides) {
      const value = digits.format(Math.abs(g.distance) < .005 ? 0 : g.distance) + "″";
      const w = ctx.measureText(value).width + 7 * px, h = font + 4 * px;
      const cx = (g.x + g.endX) / 2, cy = (g.y + g.endY) / 2;
      const dx = (w / 2 + 5 * px), dy = (h / 2 + 5 * px);
      const horizontal = g.side === "left" || g.side === "right";
      const offsets = horizontal ? [[0,-dy],[0,dy],[-dx,0],[dx,0]]
                                 : [[dx,0],[-dx,0],[0,dy],[0,-dy]];
      let best, least = Infinity;
      for (const [ox, oy] of offsets) {
        const x = clamp(cx + ox, w / 2 + px, board.width - w / 2 - px);
        const y = clamp(cy + oy, h / 2 + px, board.height - h / 2 - px);
        let overlap = 0;
        for (const other of labels) {
          overlap += Math.max(0, (w + other.w) / 2 + px - Math.abs(x - other.x)) *
                     Math.max(0, (h + other.h) / 2 + px - Math.abs(y - other.y));
        }
        for (const point of points) {
          if (Math.abs(x - point.x) < w / 2 + 3 * px && Math.abs(y - point.y) < h / 2 + 3 * px)
            overlap += w * h / 2;
        }
        if (overlap < least) { least = overlap; best = { x, y, w, h }; }
        if (overlap === 0) break;
      }
      labels.push(best);
      const { x, y } = best;
      ctx.fillStyle = "#20464b";
      ctx.fillRect(x - w / 2, y - h / 2, w, h);
      ctx.fillStyle = "#fff";
      ctx.fillText(value, x, y);
    }
    ctx.restore();
  }
  return { draw, drawGuides, measureImage, silhouette, measure };
})();
