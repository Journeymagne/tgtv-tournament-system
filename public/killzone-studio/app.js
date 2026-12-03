"use strict";

const $ = (id) => document.getElementById(id);
const canvas = $("map");
const STORE = "killzone-studio.map.v1";
let draftKey = STORE;
let originalLayout;
const fallbackBoard = { id: "standard", name: "Стандартное поле", width: 30, height: 22 };
const unit = (n) => Number(Number(n).toFixed(2));
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const uid = () =>
  globalThis.crypto?.randomUUID?.() ??
  String(Date.now()) + "-" + Math.random().toString(36).slice(2);
const positive = (n) => Number.isFinite(+n) && +n > 0;
const finite = (n) => typeof n === "number" && Number.isFinite(n);
const images = new Map(),
  pieces = new Map(),
  templateSockets = new Map(),
  variants = new Map(),
  history = [],
  future = [];
let boards = [fallbackBoard],
  state,
  selected = null,
  roomIds = new Set(),
  marquee,
  distancePanel,
  cursorRuler,
  catalogId,
  catalogCode,
  drag,
  libraryCarry,
  placementPreview,
  snapContact,
  pendingFrame;
let catalogErrors = [];
let columnSplits = {};
const icons = {
  layers: "M3 7l9-4 9 4-9 4z M3 12l9 4 9-4 M3 17l9 4 9-4",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  search: "M15.5 15.5l5 5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0",
  plus: "M12 4v16M4 12h16",
  pencil: "m4 16-1 5 5-1L20 8l-4-4z M14 6l4 4",
  book: "M12 6c-3-2-7-2-10-1v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14",
  board: "M3 5h18v14H3z M8 5v14 M3 10h18",
  cursor: "m4 3 6 18 3-7 7-3z",
  rotate: "M20 5v6h-6 M20 11a8 8 0 1 0-2 7",
  copy: "M8 8h12v13H8z M16 8V3H3v13h5",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 9v8m4-8v8",
};
for (const span of document.querySelectorAll("[data-icon]")) {
  span.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="' +
    icons[span.dataset.icon] +
    '"/></svg>';
}

function board() {
  return boards.find((b) => b.id === state.boardId) || boards[0];
}
function current() {
  return state.objects.find((o) => o.id === selected);
}
function selectOne(id) {
  roomIds.clear();
  selected = id || null;
}
function selectWalls(objects) {
  selectOne(objects[0]?.id);
  if (objects.length > 1) roomIds = new Set(objects.map(o => o.id));
}
function selection() {
  return roomIds.size ? state.objects.filter(o => roomIds.has(o.id)) : [current()].filter(Boolean);
}
function boardLabel(b) {
  return b.name || b.id;
}
function pieceName(p) {
  const name = p?.nameRu || p?.name || "";
  const prefix = p?.officialCode ? p.officialCode + " · " : "";
  return prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name;
}
function libraryPiece(p) {
  if (p.zone === "Gallowdark" && ["Wall Column", "Wall", "Closed Hatchway", "Open Hatchway"].includes(p.name)) return false;
  return !(p.zone === "Tomb World" && p.id.startsWith("kt_") && /wall|pillar|door/i.test(p.name));
}
function boardSymbol(p, object) {
  return object?.wallSymbol || p?.registeredSymbol || (p?.officialSymbolRegistered && p.officialSymbol) || p?.symbol;
}
function footprintAsset(o) {
  const p = variantPiece(o.piece, o.code);
  const mask = o.wallSymbol ? o.wallFootprint : p?.wallDefault?.wallFootprint;
  return imageAsset(mask || boardSymbol(p, o));
}
function variantPiece(id, code) {
  const options = variants.get(id);
  return options?.find((v) => v.officialCode === code) || options?.[0] || pieces.get(id);
}
function titleOf(o) {
  if (o.kind === "terrain") {
    if (o.nameRu) return o.nameRu;
    const p = variantPiece(o.piece, o.code);
    return [o.code || p?.officialCode, pieceName(p) || o.piece].filter(Boolean).join(" · ");
  }
  if (o.kind === "objective") return "Маркер цели " + o.number;
  return "Зона высадки " + (o.kind === "zoneA" ? "A" : "B");
}
function sizeOf(o) {
  if (o.kind === "terrain") {
    const p = pieces.get(o.piece);
    return [o.w || p?.wallDefault?.w || Number(p?.width) || 2,
            o.h || p?.wallDefault?.h || Number(p?.height) || 2];
  }
  if (o.kind === "objective") return [40 / 25.4, 40 / 25.4];
  return [o.w, o.h];
}
const shapeExtents = new WeakMap();
function boxOf(o) {
  const [w,h] = sizeOf(o);
  if (o.kind === "terrain") {
    const asset = footprintAsset(o);
    if (asset?.ready) {
      let variants = shapeExtents.get(asset);
      if (!variants) shapeExtents.set(asset, variants = new Map());
      const key = [w,h,o.angle].join("/");
      if (!variants.has(key)) {
        const [l,r,t,b] = TerrainGuides.measureImage(asset.image, board(), {...o,x:0,y:0}, [w,h]);
        if (variants.size >= 128) variants.clear();
        variants.set(key, b ? [l.x,r.x,t.y,b.y] : null);
      }
      const v = variants.get(key);
      if (v) return {left:o.x+v[0], right:o.x+v[1], top:o.y+v[2], bottom:o.y+v[3]};
    }
  }
  const a = o.kind === "objective" ? 0 : o.angle * Math.PI / 180;
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const dx = (w*c+h*s)/2, dy = (w*s+h*c)/2;
  return {left:o.x-dx, right:o.x+dx, top:o.y-dy, bottom:o.y+dy};
}
function constrain(o, exact = false) {
  const coordinate = exact === true ? Number : unit;
  const b = board(), box = boxOf(o);
  const loX = o.x-box.left, hiX = b.width+o.x-box.right;
  const loY = o.y-box.top, hiY = b.height+o.y-box.bottom;
  o.x = coordinate(loX<=hiX ? clamp(o.x,loX,hiX) : (loX+hiX)/2);
  o.y = coordinate(loY<=hiY ? clamp(o.y,loY,hiY) : (loY+hiY)/2);
}
function wallSockets(o) {
  const def = pieces.get(o.piece)?.wallDefault;
  // Older drafts and their duplicates retain the original sprite and transform.
  return o.wallSockets || templateSockets.get(o.piece + "/" + o.wallSymbol) ||
    ((!o.wallSymbol || o.wallSymbol === def?.wallSymbol) && def?.wallSockets);
}
function wallPoints(o) {
  if (o.kind !== "terrain") return [];
  const sockets = wallSockets(o);
  return sockets ? WallSnap.points(o, sizeOf(o), sockets) : [];
}
function placeDragged(o, point, touch = false) {
  Object.assign(o, {x:point.x, y:point.y});
  constrain(o);
  snapContact = null;
  if (!$("snapWalls").checked || o.kind !== "terrain") return;
  const px = ZoneResize.pixelSize(canvas, bounds(board()));
  const radius = Math.min(touch ? .8 : .55, px * (touch ? 18 : 11));
  const join = WallSnap.nearest(o, state.objects, wallPoints, radius, (x, y) => {
    const candidate = {...o, x, y};
    constrain(candidate, true);
    return Math.hypot(candidate.x-x, candidate.y-y) < 1e-7;
  });
  if (join) {
    o.x = join.x;
    o.y = join.y;
    snapContact = join.target;
  }
}
function fresh() {
  return {
    version: 1,
    title: "Новая карта",
    boardId: boards[0].id,
    grid: true,
    texture: false,
    objects: [],
  };
}
function starter() {
  state = fresh();
  const volkusBoard = boards.find((b) => /volkus/i.test(b.id + " " + b.name));
  if (volkusBoard) state.boardId = volkusBoard.id;
  const b = board();
  const candidates = [...pieces.values()].filter(
    (p) => p.width >= 1 && p.height >= 1 && p.width < b.width * 0.42 && p.height < b.height * 0.45,
  );
  if (!candidates.length) return;
  state.title = "Пример расстановки";
  const first = candidates.find((p) => p.zone === "Volkus")?.zone || candidates[0].zone;
  const set = candidates.filter((p) => p.zone === first);
  const large = set.filter((p) => p.width * p.height >= 7 && p.width * p.height <= 52);
  const picks = large.length ? large : set;
  function put(o, x, y, angle = 0) {
    Object.assign(o, { id: uid(), x: b.width * x, y: b.height * y, angle });
    constrain(o);
    state.objects.push(o);
  }
  put({ kind: "zoneA", w: b.width * 0.155, h: b.height }, 0.0775, 0.5);
  put({ kind: "zoneB", w: b.width * 0.155, h: b.height }, 0.9225, 0.5);
  const recipe = [
    [/stronghold.*0?1/i, 0.28, 0.25, 0],
    [/large ruin.*0?1/i, 0.73, 0.25, 90],
    [/large ruin.*0?2/i, 0.27, 0.75, 270],
    [/stronghold.*0?2/i, 0.72, 0.75, 180],
    [/small ruin.*0?1/i, 0.52, 0.27, 90],
    [/small ruin.*0?2/i, 0.48, 0.74, 270],
  ];
  for (const [i, [pattern, x, y, a]] of recipe.entries()) {
    const p = set.find((piece) => pattern.test(piece.name)) || picks[i % picks.length];
    put({ kind: "terrain", piece: p.id }, x, y, a);
  }
  for (const [i, x, y] of [
    [1, 0.25, 0.5],
    [2, 0.5, 0.5],
    [3, 0.75, 0.5],
  ])
    put({ kind: "objective", number: i }, x, y);
}
function validState(value) {
  if (value?.version !== 1 || !Array.isArray(value.objects) || typeof value.title !== "string")
    return false;
  const ids = new Set();
  return value.objects.every((o) => {
    if (!o || typeof o.id !== "string" || ids.has(o.id) || ![o.x, o.y, o.angle].every(finite))
      return false;
    ids.add(o.id);
    if (o.kind === "terrain") return typeof o.piece === "string";
    if (o.kind === "objective") return positive(o.number);
    return ["zoneA", "zoneB"].includes(o.kind) && positive(o.w) && positive(o.h);
  });
}
function message(text) {
  $("notice").textContent = text;
  $("notice").hidden = !text;
}
function saved() {
  MapLibraryEditor.changed();
}
function record(previous) {
  if (previous === JSON.stringify(state)) return;
  history.push(previous);
  if (history.length > 100) history.shift();
  future.length = 0;
  saved();
}
function edit(fn) {
  const old = JSON.stringify(state);
  fn();
  record(old);
  update();
}
function travel(from, to) {
  if (!from.length) return;
  to.push(JSON.stringify(state));
  state = JSON.parse(from.pop());
  if (!roomIds.size || selection().length !== roomIds.size) selectOne(null);
  saved();
  update();
}
function imageAsset(url) {
  if (!url) return null;
  if (images.has(url)) return images.get(url);
  const img = new Image();
  const entry = { image: img, ready: false };
  entry.done = new Promise((resolve) => {
    img.onload = () => {
      entry.ready = true;
      scheduleDraw();
      resolve(true);
    };
    img.onerror = () => {
      resolve(false);
      scheduleDraw();
    };
  });
  images.set(url, entry);
  img.src = url;
  return entry;
}
function scheduleDraw() {
  if (!pendingFrame)
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      if (state) drawScreen();
    });
}
function bounds(b) {
  const margin = 0.96;
  return {
    x: margin,
    y: margin,
    w: Number(b.width) + margin * 2,
    h: Number(b.height) + margin * 2,
  };
}
function strokeLine(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}
function textAt(ctx, text, x, y, size, color, align = "left", bold = false) {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.font = (bold ? "700 " : "") + size + "px Consolas, monospace";
  ctx.fillText(text, x, y);
}
function drawZone(ctx, o, w, h) {
  const isA = o.kind === "zoneA",
    ink = isA ? "#426c68" : "#975437";
  ctx.save();
  ctx.beginPath();
  ctx.rect(-w / 2, -h / 2, w, h);
  ctx.clip();
  ctx.fillStyle = isA ? "rgba(88,137,129,.25)" : "rgba(187,106,67,.22)";
  ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.strokeStyle = isA ? "rgba(66,108,104,.35)" : "rgba(151,84,55,.34)";
  ctx.lineWidth = 0.026;
  ctx.beginPath();
  for (let x = -w / 2 - h; x < w / 2; x += 0.38) {
    ctx.moveTo(x, -h / 2);
    ctx.lineTo(x + h, h / 2);
  }
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.06;
  ctx.setLineDash([0.28, 0.13]);
  ctx.strokeRect(-w / 2, -h / 2, w, h);
  ctx.setLineDash([]);
  const badge = Math.min(0.9, w * 0.75, h * 0.75);
  ctx.fillStyle = ink;
  ctx.fillRect(-badge / 2, -badge / 2, badge, badge);
  textAt(ctx, isA ? "A" : "B", 0, 0.02, badge * 0.68, "#f7f0db", "center", true);
}
// The printed objective's domed skull leaves a solid forehead for its number.
const skull = new Path2D(
  "M50 8 C31 8 18 20 18 36 C18 45 20 50 24 55 L22 63 " +
  "Q22 70 31 70 L34 71 L35 81 L40 82 L41 74 L44 75 L44 85 " +
  "L49 86 L50 76 L52 76 L53 86 L58 85 L58 75 L61 74 L62 82 " +
  "L67 80 L68 71 L72 70 Q80 69 79 62 L77 55 Q83 47 83 36 C83 19 69 8 50 8 Z " +
  "M26 48 Q34 46 44 54 Q42 63 35 63 Q26 63 26 53 Z " +
  "M75 48 Q67 46 57 54 Q59 63 66 63 Q75 63 75 53 Z " +
  "M50 58 L44 69 L50 67 L56 69 Z"
);
function drawObjective(ctx, diameter, number) {
  ctx.save();
  ctx.scale(diameter / 100, diameter / 100);
  ctx.translate(-50, -50);
  ctx.fillStyle = "#fffaf0";
  ctx.beginPath();
  ctx.arc(50, 50, 49, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#1d211e";
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(50, 50, 44, 0, Math.PI * 2);
  ctx.fillStyle = "#252925";
  ctx.fill();
  ctx.fillStyle = "#ff7a1a";
  ctx.fill(skull, "evenodd");
  ctx.fillStyle = "#151815";
  ctx.font = "900 35px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(number), 50, 32, 48);
  ctx.restore();
}
const sample = $("objectiveSample").getContext("2d");
sample.translate(48, 48);
drawObjective(sample, 96, 1);

function drawObject(ctx, o, showSelected) {
  const [w, h] = sizeOf(o);
  ctx.save();
  ctx.translate(o.x, o.y);
  ctx.rotate((o.angle * Math.PI) / 180);
  if (o.kind === "terrain") {
    const p = variantPiece(o.piece, o.code),
      asset = imageAsset(boardSymbol(p, o));
    if (asset?.ready) ctx.drawImage(asset.image, -w / 2, -h / 2, w, h);
    else {
      ctx.fillStyle = "#b2a58a";
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.strokeStyle = "#534d42";
      ctx.lineWidth = 0.05;
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      textAt(ctx, "?", 0, 0, 0.48, "#393b31", "center", true);
    }
  } else if (o.kind === "objective") {
    ctx.rotate((-o.angle * Math.PI) / 180);
    drawObjective(ctx, w, o.number);
  } else drawZone(ctx, o, w, h);
  if (showSelected && (o.id === selected || roomIds.has(o.id)) && !o.kind.startsWith("zone")) {
    ctx.strokeStyle = "#eb5b22";
    ctx.lineWidth = 0.09;
    ctx.setLineDash([0.23, 0.12]);
    ctx.strokeRect(-w / 2 - 0.1, -h / 2 - 0.1, w + 0.2, h + 0.2);
    ctx.setLineDash([]);
    ctx.fillStyle = "#fa723c";
    for (const x of [-w / 2 - 0.1, w / 2 + 0.1])
      for (const y of [-h / 2 - 0.1, h / 2 + 0.1]) ctx.fillRect(x - 0.09, y - 0.09, 0.18, 0.18);
  }
  ctx.restore();
  const piece = o.kind === "terrain" && variantPiece(o.piece, o.code);
  const code = piece && !o.codeInferred && !piece.labelEmbedded && (o.code ?? piece.officialCode);
  if (code) {
    ctx.save();
    const joints = /^(?:gd|wtc_gd|tw|sg)_a[1-4]$/.test(o.piece) && wallPoints(o);
    if (joints?.length === 3) {
      ctx.translate((joints[0].x+joints[1].x)/2, (joints[0].y+joints[1].y)/2);
    } else ctx.translate(o.x, o.y);
    const label = String(code),
      size = 0.47;
    ctx.font = "bold " + size + "px Consolas, monospace";
    const bw = Math.max(0.6, ctx.measureText(label).width + 0.23),
      bh = 0.63;
    ctx.fillStyle = "#fbf7e9";
    ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
    ctx.strokeStyle = "#383c33";
    ctx.lineWidth = 0.055;
    ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
    textAt(ctx, label, 0, 0.035, size, "#292f27", "center", true);
    ctx.restore();
  }
}
function ordered(objects = state.objects) {
  return [
    ...objects.filter((o) => o.kind.startsWith("zone")),
    ...objects.filter((o) => o.kind === "terrain"),
    ...objects.filter((o) => o.kind === "objective"),
  ];
}
function renderBoard(ctx, b, showSelected, layout = state) {
  const w = +b.width,
    h = +b.height,
    frame = bounds(b);
  ctx.fillStyle = "#d7d0bc";
  ctx.fillRect(0, 0, frame.w, frame.h);
  ctx.save();
  ctx.translate(frame.x, frame.y);
  ctx.fillStyle = "#e9e3d3";
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  const texture = layout.texture && imageAsset(b.image);
  if (texture?.ready) {
    ctx.globalAlpha = 0.68;
    ctx.drawImage(texture.image, 0, 0, w, h);
    ctx.globalAlpha = 1;
  }
  if (layout.grid) {
    for (let i = 1; i < w; i++) {
      ctx.strokeStyle = i % 5 ? "#ccc6b5" : "#b8b29f";
      ctx.lineWidth = i % 5 ? 0.02 : 0.037;
      strokeLine(ctx, i, 0, i, h);
    }
    for (let i = 1; i < h; i++) {
      ctx.strokeStyle = i % 5 ? "#ccc6b5" : "#b8b29f";
      ctx.lineWidth = i % 5 ? 0.02 : 0.037;
      strokeLine(ctx, 0, i, w, i);
    }
  }
  for (const o of ordered(layout.objects)) drawObject(ctx, o, showSelected && !placementPreview);
  if (showSelected) {
    const o = placementPreview || current();
    if (placementPreview) {
      ctx.save();
      ctx.globalAlpha = 0.75;
      drawObject(ctx, placementPreview, false);
      ctx.restore();
    }
    if (roomIds.size && !placementPreview) {
      const measured = selection().map(member => {
        const a = footprintAsset(member);
        return a?.ready && TerrainGuides.measureImage(a.image,b,member,sizeOf(member));
      }).filter(g => g?.length === 4);
      if (measured.length) TerrainGuides.drawGuides(ctx, b, [0,1,2,3].map(i => {
        const sides = measured.map(g => g[i]);
        const nearest = sides.reduce((a,g) => g.distance < a.distance ? g : a);
        const anchors = sides.filter(g => Math.abs(g.distance-nearest.distance)<.0001).flatMap(g => g.anchors);
        return {...nearest, anchors};
      }));
      if (snapContact && drag?.members) {
        const px = ZoneResize.pixelSize(canvas,frame);
        ctx.beginPath();
        ctx.arc(snapContact.x,snapContact.y,6*px,0,Math.PI*2);
        ctx.fillStyle = "#167159";
        ctx.fill();
        ctx.lineWidth = 1.6*px;
        ctx.strokeStyle = "white";
        ctx.stroke();
      }
    } else if (o?.kind === "objective") {
      const {left, right, top, bottom} = boxOf(o);
      const guide = (side, x, y, endX, endY, distance) => {
        const anchor = {x, y, endX, endY};
        return {side, ...anchor, distance, anchors:[anchor]};
      };
      TerrainGuides.drawGuides(ctx, b, [
        guide("left", left, o.y, 0, o.y, left),
        guide("right", right, o.y, w, o.y, w-right),
        guide("top", o.x, top, o.x, 0, top),
        guide("bottom", o.x, bottom, o.x, h, h-bottom),
      ]);
    } else if (o?.kind === "terrain") {
      const asset = footprintAsset(o);
      if (asset?.ready) TerrainGuides.draw(ctx, b, o, sizeOf(o), asset.image);
      if ($("snapWalls").checked && (drag || placementPreview)) {
        const px = ZoneResize.pixelSize(canvas, frame);
        for (const p of wallPoints(o)) {
          const joined = snapContact && Math.hypot(p.x-snapContact.x,p.y-snapContact.y) < .0001;
          ctx.beginPath();
          ctx.arc(p.x, p.y, px*(joined ? 6 : 3), 0, Math.PI*2);
          ctx.fillStyle = joined ? "#167159" : "#204f55";
          ctx.fill();
          ctx.lineWidth = px*1.6;
          ctx.strokeStyle = "white";
          ctx.stroke();
        }
      }
    }
    if (marquee) {
      const {start,end} = marquee;
      ctx.save();
      const px = ZoneResize.pixelSize(canvas,frame);
      ctx.lineWidth = 1.6*px;
      ctx.strokeStyle = "#145663";
      ctx.fillStyle = "rgba(29,108,124,.16)";
      ctx.fillRect(start.x,start.y,end.x-start.x,end.y-start.y);
      ctx.setLineDash([5*px,3*px]);
      ctx.strokeRect(start.x,start.y,end.x-start.x,end.y-start.y);
      ctx.restore();
    }
    cursorRuler?.draw(ctx);
  }
  ctx.restore();
  ctx.lineWidth = 0.07;
  ctx.strokeStyle = "#52594c";
  ctx.strokeRect(0, 0, w, h);
  ctx.lineWidth = 0.04;
  for (let i = 0; i <= w; i++) {
    const l = i % 5 ? 0.13 : 0.27;
    strokeLine(ctx, i, 0, i, -l);
    strokeLine(ctx, i, h, i, h + l);
    if (i % 5 === 0) textAt(ctx, String(i), i, -0.52, 0.34, "#505747", "center", true);
  }
  for (let i = 0; i <= h; i++) {
    const l = i % 5 ? 0.13 : 0.27;
    strokeLine(ctx, 0, i, -l, i);
    strokeLine(ctx, w, i, w + l, i);
    if (i % 5 === 0) textAt(ctx, String(i), -0.5, i, 0.34, "#505747", "center", true);
  }
  if (showSelected && !placementPreview) ZoneResize.draw(ctx, current(), frame, canvas, drag?.resize);
  ctx.restore();
}
function drawScreen() {
  const b = board(),
    f = bounds(b),
    width = 1536,
    height = Math.round((width * f.h) / f.w);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(width / f.w, 0, 0, height / f.h, 0, 0);
  renderBoard(ctx, b, true);
  refreshDistances();
}
function refreshDistances() {
  distancePanel?.update(placementPreview ? [{...placementPreview,id:"placement-preview"}] : selection(),
    board(), boxOf, state.objects, titleOf);
}
function pointerPoint(e) {
  const f = bounds(board()),
    box = canvas.getBoundingClientRect(),
    scale = Math.min(box.width / f.w, box.height / f.h);
  return {
    x: (e.clientX - box.left - (box.width - f.w * scale) / 2) / scale - f.x,
    y: (e.clientY - box.top - (box.height - f.h * scale) / 2) / scale - f.y,
  };
}
function hit(point) {
  return ordered()
    .reverse()
    .find((o) => {
      const a = (-o.angle * Math.PI) / 180,
        dx = point.x - o.x,
        dy = point.y - o.y,
        [w, h] = sizeOf(o);
      return (
        Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= w / 2 + 0.04 &&
        Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= h / 2 + 0.04
      );
    });
}
function setImg(img, url) {
  if (url) {
    img.src = url;
    img.hidden = false;
  } else {
    img.removeAttribute("src");
    img.hidden = true;
  }
}
function makeImg(url, alt) {
  const img = document.createElement("img");
  img.alt = alt;
  img.loading = "lazy";
  setImg(img, url);
  return img;
}
function element(tag, cls, txt) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (txt != null) node.textContent = txt;
  return node;
}
function dims(w, h) {
  return unit(w) + " × " + unit(h) + "″";
}
function choosePiece(id, code, instance) {
  const p = variantPiece(id, code || (id === catalogId ? catalogCode : undefined));
  catalogId = p?.id;
  catalogCode = p?.officialCode;
  for (const item of $("pieces").children)
    if (item.dataset.id) item.setAttribute("aria-pressed", String(item.dataset.id === catalogId));
  $("comparison").hidden = !p;
  if (!p) return;
  const options = variants.get(id);
  $("variantRow").hidden = !options;
  $("variant").replaceChildren();
  if (options) {
    for (const v of options) $("variant").add(new Option(v.officialCode, v.officialCode));
    $("variant").value = catalogCode;
  }
  $("pieceName").textContent = (p.officialCode ? p.officialCode + " · " : "") + pieceName(p);
  $("pieceMeta").textContent = p.zone + " · " + dims(p.width, p.height);
  const details = [
    p.name !== pieceName(p) ? p.name : null,
    (p.sets || []).join(", "),
    ...(p.notes || []),
  ]
    .filter(Boolean)
    .join(" · ");
  $("pieceInfo").hidden = !details;
  $("pieceNotes").textContent = details;
  setImg($("pairSymbol"), instance?.wallSymbol || p.officialSymbol || p.symbol);
  setImg($("pairPreview"), p.preview);
  const gdLong = /^(?:wtc_)?gd_a[1-4]$/.test(p.id);
  const columns = gdLong ? p.members.filter(m => pieces.get(m.id)?.name === "Wall Column").length : 0;
  $("ttsCaption").textContent = gdLong
    ? "Сборка TTS · " + (columns === 3 ? "центральная и две торцевые колонны" : "одна центральная колонна")
    : "Миниатюра TTS";
  $("symbolCaption").textContent = instance?.wallSymbol ? "Выбранный элемент на поле" : p.officialSymbol
    ? p.referenceCaption || "Обозначение в атласе"
    : "Проекция сверху";
}
function showList() {
  const filter = $("filter").value,
    query = $("search").value.trim().toLocaleLowerCase(),
    list = $("pieces");
  const shown = [...pieces.values()].filter(libraryPiece)
    .sort((a, b) => Number(b.zone === "Volkus") - Number(a.zone === "Volkus"))
    .filter((p) => {
      const sets = p.sets || [];
      const match =
        !filter || filter === "zone/" + p.zone || sets.some((set) => filter === "set/" + set);
      return (
        match &&
        [p.officialCode, p.name, pieceName(p), p.zone, ...sets, ...(p.aliases || [])]
          .join(" ")
          .toLocaleLowerCase()
          .includes(query)
      );
    });
  list.replaceChildren();
  list.scrollTop = 0;
  for (const p of shown) {
    const item = element("button", "piece"),
      thumb = element("span", "piece-thumb"),
      info = element("span", "piece-text");
    item.dataset.id = p.id;
    item.draggable = true;
    item.addEventListener("dragstart", (e) => {
      choosePiece(p.id);
      libraryCarry = { kind: "terrain", piece: p.id, code: catalogCode, angle: 0, ...p.wallDefault };
      e.dataTransfer.setData("application/x-killzone-piece", p.id);
      e.dataTransfer.effectAllowed = "copy";
    });
    item.addEventListener("dragend", () => {
      libraryCarry = placementPreview = null;
      scheduleDraw();
    });
    thumb.append(makeImg(p.officialSymbol || p.symbol, ""));
    info.append(
      element("strong", "", (p.officialCode ? p.officialCode + " · " : "") + pieceName(p)),
      element("small", "", p.zone),
    );
    item.append(thumb, info);
    item.addEventListener("click", () => choosePiece(p.id));
    list.append(item);
  }
  if (!shown.length)
    list.append(
      element("p", "empty", pieces.size ? "Элементы не найдены" : "Каталог террейна недоступен"),
    );
  choosePiece(shown.find((p) => p.id === catalogId)?.id || shown[0]?.id);
}
function revealPiece(id, code, instance) {
  if (!pieces.has(id)) return;
  const list = $("pieces");
  const rowForId = () => [...list.children].find((item) => item.dataset.id === id);
  if (!rowForId()) {
    $("filter").value = "";
    $("search").value = "";
    showList();
  }
  choosePiece(id, code, instance);
  const row = rowForId();
  if (row) {
    const top = row.offsetTop - list.firstElementChild.offsetTop;
    if (top < list.scrollTop || top + row.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = top;
  }
}
function inspector() {
  const o = current();
  const split = columnOptions(o);
  $("columnTools").hidden = !split;
  if (split) {
    const angle = o.angle * Math.PI / 180;
    for (const button of $("columnTools").children) {
      const side = button.dataset.column;
      button.hidden = !split[side];
      const sign = side === "right" ? 1 : -1;
      const x = sign*Math.cos(angle), y = sign*Math.sin(angle);
      const adjective = Math.abs(x) >= Math.abs(y) ? (x > 0 ? "правую" : "левую") : (y > 0 ? "нижнюю" : "верхнюю");
      button.textContent = "Отделить " + adjective + " колонну";
    }
  }
  const picker = $("objectPick");
  let groupOption = picker.querySelector("[data-room]");
  if (roomIds.size) {
    if (!groupOption) {
      groupOption = new Option("", "room-selection");
      groupOption.dataset.room = "";
      picker.add(groupOption);
    }
    groupOption.text = "Выбрано стен · " + roomIds.size;
    picker.value = groupOption.value;
  } else {
    groupOption?.remove();
    picker.value = o?.id ?? "";
  }
  $("objectTools").hidden = !o;
  $("zoneTools").hidden = !o?.kind?.startsWith("zone");
  if (!o) return;
  const center = roomIds.size ? RoomSelection.pivot(selection()) : o;
  $("posX").value = unit(center.x);
  $("posY").value = unit(center.y);
  $("angle").value = unit(o.angle);
  if (o.kind.startsWith("zone")) {
    $("zoneW").value = unit(o.w);
    $("zoneH").value = unit(o.h);
  }
}
function update() {
  const b = board();
  $("mapTitle").value = state.title;
  $("mapTitle").style.width = Math.max(8, Math.min(35, state.title.length + 1)) + "ch";
  $("board").value = b.id;
  $("boardSize").textContent = dims(b.width, b.height);
  $("grid").checked = state.grid;
  $("textureLabel").hidden = !b.image;
  $("texture").checked = state.texture;
  $("objectCount").textContent = "Объектов: " + state.objects.length;
  $("undo").disabled = !history.length;
  $("redo").disabled = !future.length;
  const picker = $("objectPick");
  picker.replaceChildren(new Option(state.objects.length ? "Выберите объект" : "Поле пустое", ""));
  for (const [i, o] of state.objects.entries()) {
    picker.add(new Option((i + 1) + " · " + titleOf(o), o.id));
  }
  picker.disabled = !state.objects.length;
  if (originalLayout) $("resetLayout").disabled = JSON.stringify(state) === originalLayout;
  inspector();
  refreshDistances();
  scheduleDraw();
}
function addObject(kind, piece, point) {
  edit(() => {
    const b = board(),
      offset = (state.objects.filter((o) => o.kind === kind).length % 4) * 0.4;
    const o = { id: uid(), kind, x: b.width / 2 + offset, y: b.height / 2 + offset, angle: 0 };
    if (kind === "terrain") {
      o.piece = piece;
      Object.assign(o, pieces.get(piece)?.wallDefault);
      if (variants.has(piece)) o.code = catalogCode;
      if (point) {
        o.x = point.x;
        o.y = point.y;
      }
    }
    if (kind === "objective")
      o.number =
        Math.max(0, ...state.objects.filter((ob) => ob.kind === kind).map((ob) => ob.number)) + 1;
    if (kind.startsWith("zone")) {
      o.w = unit(b.width / 5);
      o.h = +b.height;
      o.x = kind === "zoneA" ? o.w / 2 : b.width - o.w / 2;
      o.y = b.height / 2;
    }
    if (kind === "terrain" && point) placeDragged(o, point);
    else constrain(o);
    state.objects.push(o);
    selectOne(o.id);
  });
  if (matchMedia("(max-width:760px)").matches) $("mapTitle").scrollIntoView({ block: "start" });
}
function modify(fn) {
  const o = current();
  if (o)
    edit(() => {
      fn(o);
      constrain(o);
    });
}
function remove() {
  if (current())
    edit(() => {
      state.objects = state.objects.filter((o) => o.id !== selected && !roomIds.has(o.id));
      selectOne(null);
    });
}
function registeredColumns(o) {
  const kit = o.piece.slice(0,o.piece.lastIndexOf("_"));
  return columnSplits[kit]?.[boardSymbol(pieces.get(o.piece),o)];
}
function columnOptions(o) {
  if (!o || roomIds.size || o.kind !== "terrain") return null;
  const entry = registeredColumns(o);
  return entry?.left || entry?.right ? entry : null;
}
function placeWallPart(o, options, part, sockets) {
  const [width,height] = sizeOf(o);
  const sx = width/options.w, sy = height/options.h;
  const radians = o.angle * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
  const {dx,dy,...sprite} = part;
  const placed = {...sprite, w:part.w*sx, h:part.h*sy,
    x:o.x+dx*sx*c-dy*sy*s, y:o.y+dx*sx*s+dy*sy*c};
  if (sockets?.length) {
    placed.wallSockets = sockets.map(([u,v]) => [(u*width-dx*sx)/placed.w, (v*height-dy*sy)/placed.h]);
  }
  return placed;
}
function restoreMiddlePillars(objects) {
  for (const o of objects) {
    if (!/^(?:gd|wtc_gd|tw|sg)_a[1-4]$/.test(o.piece)) continue;
    const options = registeredColumns(o);
    if (!options?.center) continue;
    const corrected = placeWallPart(o, options, options.center, wallSockets(o));
    delete o.wallFootprint;
    Object.assign(o,corrected);
  }
}
function detachColumn(side) {
  const o = current(), options = columnOptions(o), split = options?.[side];
  if (!split || drag || marquee) return;
  const sockets = wallSockets(o);
  const body = placeWallPart(o, options, split.wall, sockets);
  const end = sockets?.length ? [side === "left" ? sockets[0] : sockets.at(-1)] : undefined;
  const column = {...placeWallPart(o, options, split.column, end), kind:"terrain", id:uid(), angle:o.angle, code:""};
  edit(() => {
    delete o.wallFootprint;
    Object.assign(o,body);
    state.objects.push(column);
    selectOne(column.id);
  });
  revealPiece(column.piece, column.code, column);
  canvas.focus({preventScroll:true});
  message("Колонна отделена и выбрана. Перетащите её или нажмите Delete.");
}
function applyPoses(objects, poses) {
  objects.forEach((o,i) => Object.assign(o, poses[i]));
}
function moveByDistance(dx,dy) {
  const objects = selection();
  if (!objects.length || drag || marquee || placementPreview) return false;
  const poses = RoomSelection.transform(objects,0,dx,dy,board(),boxOf);
  if (!poses || Math.hypot(poses[0].x-objects[0].x-dx, poses[0].y-objects[0].y-dy) > 1e-7) return false;
  edit(() => applyPoses(objects,poses));
  return true;
}
function moveRoom(point) {
  const objects = selection();
  const poses = RoomSelection.transform(drag.members,0,point.x-drag.start.x,point.y-drag.start.y,board(),boxOf);
  if (!poses) return;
  applyPoses(objects, poses);
  snapContact = null;
  if ($("snapWalls").checked) {
    const px = ZoneResize.pixelSize(canvas,bounds(board()));
    const radius = Math.min(drag.touch ? .8 : .55, px*(drag.touch ? 18 : 11));
    const join = RoomSelection.snapOffset(objects,state.objects,wallPoints,radius,board(),boxOf,WallSnap.nearest);
    if (join) {
      for (const o of objects) { o.x += join.dx; o.y += join.dy; }
      snapContact = join.target;
    }
  }
  drag.last = point;
}
function rotate(delta) {
  if (roomIds.size) {
    const objects = selection();
    const poses = RoomSelection.transform(objects,delta,0,0,board(),boxOf);
    if (!poses) { message("После поворота стены выходят за границы поля."); return; }
    if (drag?.members) {
      applyPoses(objects,poses);
      drag.members = objects.map(o => ({...o}));
      drag.start = drag.last || drag.start;
      snapContact = null;
      inspector();
      scheduleDraw();
    } else edit(() => applyPoses(objects,poses));
    return;
  }
  const turn = (o) => { o.angle = unit((o.angle + delta + 360) % 360); };
  if (drag && current()?.kind === "terrain") {
    // Rotation and translation while the pointer is held are one undoable gesture.
    turn(current());
    if (drag.position) placeDragged(current(), drag.position, drag.touch);
    else constrain(current());
    inspector();
    scheduleDraw();
  } else {
    modify(turn);
  }
}
function duplicate() {
  const src = current();
  if (!src) return;
  if (roomIds.size) {
    const copies = selection().map(o => ({...o, id:uid()}));
    const poses = RoomSelection.transform(copies,0,.5,.5,board(),boxOf);
    if (poses) edit(() => {
      applyPoses(copies, poses);
      state.objects.push(...copies);
      selectWalls(copies);
    });
    return;
  }
  edit(() => {
    const o = { ...src, id: uid(), x: src.x + 0.5, y: src.y + 0.5 };
    if (o.kind === "objective")
      o.number =
        Math.max(...state.objects.filter((v) => v.kind === "objective").map((v) => v.number)) + 1;
    constrain(o);
    state.objects.push(o);
    selectOne(o.id);
  });
}
async function exportMap() {
  const button = $("export");
  button.disabled = true;
  message("");
  try {
    const b = board(),
      f = bounds(b),
      layout = JSON.parse(JSON.stringify(state));
    const terrain = layout.objects.filter((o) => o.kind === "terrain").map((o) => {
      const p = variantPiece(o.piece, o.code);
      if (o.code === "") return undefined;
      return p && o.code && o.code !== p.officialCode ? {...p, officialCode:o.code} : p;
    });
    const assets = layout.objects.filter(o => o.kind === "terrain")
      .map(o => imageAsset(boardSymbol(variantPiece(o.piece, o.code), o)));
    const entries = new Map(terrain.filter((p) => p?.officialCode).map(p => [p.id + "/" + p.officialCode, p]));
    const legend = [...entries.values()].sort((a, b) =>
      String(a.officialCode).localeCompare(String(b.officialCode)),
    );
    if (layout.texture && b.image) assets.push(imageAsset(b.image));
    if ((await Promise.all(assets.map((a) => a?.done))).some((ready) => !ready))
      throw new Error("Не удалось загрузить изображения для PNG");
    const out = document.createElement("canvas");
    out.width = 2200;
    const pad = 70,
      scale = (out.width - 2 * pad) / f.w,
      top = 180,
      footer = 92 + Math.ceil(legend.length / 2) * 48;
    out.height = Math.round(top + f.h * scale + footer);
    const ctx = out.getContext("2d");
    ctx.fillStyle = "#f0eadc";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.fillStyle = "#27342d";
    ctx.fillRect(0, 0, out.width, top - 22);
    ctx.fillStyle = "#f27c45";
    ctx.fillRect(0, top - 29, out.width, 7);
    textAt(ctx, "KILLZONE STUDIO   /   KILL TEAM", pad, 41, 24, "#f3ae84", "left", true);
    ctx.font = 'bold 54px "Segoe UI", sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fcf6e8";
    ctx.fillText(layout.title || "Карта", pad, 100, out.width - 2 * pad);
    ctx.save();
    ctx.translate(pad, top);
    ctx.scale(scale, scale);
    renderBoard(ctx, b, false, layout);
    ctx.restore();
    const y = out.height - footer + 45;
    textAt(
      ctx,
      boardLabel(b) + "  ·  " + dims(b.width, b.height),
      pad,
      y,
      24,
      "#394739",
      "left",
      true,
    );
    textAt(ctx, "1 деление = 1″", out.width - pad, y, 22, "#4b5749", "right");
    for (const [i, p] of legend.entries()) {
      const x = pad + (i % 2) * (out.width / 2 - pad),
        row = y + 50 + Math.floor(i / 2) * 48;
      ctx.font = "bold 21px Consolas, monospace";
      const badgeWidth = Math.max(65, ctx.measureText(String(p.officialCode)).width + 22);
      ctx.fillStyle = "#384339";
      ctx.fillRect(x, row - 16, badgeWidth, 32);
      textAt(ctx, String(p.officialCode), x + badgeWidth / 2, row, 21, "#f5f0e0", "center", true);
      ctx.font = '24px "Segoe UI", sans-serif';
      ctx.fillStyle = "#344036";
      ctx.textAlign = "left";
      ctx.fillText(pieceName(p), x + badgeWidth + 13, row, out.width / 2 - pad - badgeWidth - 28);
    }
    const blob = await new Promise((resolve) => out.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Браузер не сформировал PNG");
    const url = URL.createObjectURL(blob),
      link = document.createElement("a");
    link.href = url;
    link.download =
      (layout.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").trim() || "Карта") + ".png";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    message("PNG готов к скачиванию.");
  } catch (e) {
    message(e.message);
  } finally {
    button.disabled = false;
  }
}
function events() {
  for (const button of $("columnTools").children)
    button.onclick = () => detachColumn(button.dataset.column);
  distancePanel = DistancePanel.create($("distancePanel"), moveByDistance);
  cursorRuler = CursorRuler.create({canvas, pointOf:pointerPoint, board, scheduleDraw,
    onDistance: value => distancePanel.setRuler(value)});
  const frameButton = $("frameWalls");
  function setFrameTool(active) {
    frameButton.setAttribute("aria-pressed",String(active));
    $("frameHint").hidden = !active;
  }
  frameButton.onclick = () => {
    setFrameTool(frameButton.getAttribute("aria-pressed") !== "true");
    canvas.focus({preventScroll:true});
  };
  $("objectPick").onchange = (e) => {
    if (e.target.value === "room-selection") return;
    selectOne(e.target.value);
    const o = current();
    if (o?.kind === "terrain") revealPiece(o.piece, o.code, o);
    inspector();
    scheduleDraw();
  };
  $("resetLayout").onclick = () => {
    if (originalLayout) edit(() => {
      state = JSON.parse(originalLayout);
      selectOne(null);
    });
  };
  for (const t of document.querySelectorAll("[data-tab]"))
    t.onclick = () => {
      const terrain = t.dataset.tab === "terrain";
      $("terrainTab").hidden = !terrain;
      $("marksTab").hidden = terrain;
      for (const tab of document.querySelectorAll("[data-tab]"))
        tab.setAttribute("aria-pressed", String(tab === t));
    };
  $("filter").onchange = showList;
  $("search").oninput = showList;
  $("variant").onchange = (e) => {
    const code = e.target.value;
    choosePiece(catalogId, code);
    if (current()?.piece === catalogId) modify((o) => (o.code = code));
  };
  $("addPiece").onclick = () => {
    if (catalogId) addObject("terrain", catalogId);
  };
  for (const m of document.querySelectorAll("[data-mark]"))
    m.onclick = () => addObject(m.dataset.mark);
  $("board").onchange = (e) =>
    edit(() => {
      state.boardId = e.target.value;
      state.texture = Boolean(board().image);
      state.objects.forEach(constrain);
    });
  $("grid").onchange = (e) => edit(() => (state.grid = e.target.checked));
  $("texture").onchange = (e) => edit(() => (state.texture = e.target.checked));
  let titleBefore;
  $("mapTitle").onfocus = () => {
    titleBefore = JSON.stringify(state);
  };
  $("mapTitle").oninput = (e) => {
    state.title = e.target.value;
    saved();
  };
  $("mapTitle").onchange = (e) => {
    const old = titleBefore || JSON.stringify(state);
    state.title = e.target.value.trim() || "Новая карта";
    record(old);
    titleBefore = null;
    update();
  };
  $("mapTitle").onkeydown = (e) => {
    if (e.key === "Enter") e.target.blur();
  };
  $("remove").onclick = remove;
  $("turnLeft").onclick = () => rotate(-45);
  $("turn").onclick = () => rotate(45);
  $("duplicate").onclick = duplicate;
  for (const [id, key] of [
    ["posX", "x"],
    ["posY", "y"],
    ["angle", "angle"],
    ["zoneW", "w"],
    ["zoneH", "h"],
  ]) {
    $(id).onchange = (e) => {
      let value = e.target.valueAsNumber;
      if (!finite(value)) {
        inspector();
        return;
      }
      if (key === "angle") value = ((value % 360) + 360) % 360;
      if (key === "w" || key === "h")
        value = clamp(value, 0.25, Math.max(board().width, board().height));
      if (roomIds.size) {
        if (key === "angle") rotate(value-current().angle);
        else if (key === "x" || key === "y") {
          const p = RoomSelection.pivot(selection());
          moveByDistance(key === "x" ? value-p.x : 0, key === "y" ? value-p.y : 0);
        }
        inspector();
        return;
      }
      modify((o) => (o[key] = value));
    };
  }
  $("undo").onclick = () => travel(history, future);
  $("redo").onclick = () => travel(future, history);
  $("newMap").onclick = () => $("newDialog").showModal();
  for (const btn of document.querySelectorAll("[data-close]"))
    btn.onclick = () => $(btn.dataset.close).close();
  $("confirmNew").onclick = () => {
    if (MapLibraryEditor.remote) {
      location.assign("./?" + new URLSearchParams({draft:uid()}));
      return;
    }
    edit(() => {
      const b = board();
      state = fresh();
      state.boardId = b.id;
      selectOne(null);
    });
    $("newDialog").close();
  };
  $("export").onclick = exportMap;
  canvas.ondragover = (e) => {
    if (e.dataTransfer.types.includes("application/x-killzone-piece")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (libraryCarry) {
        placementPreview = {...libraryCarry, ...pointerPoint(e)};
        placeDragged(placementPreview, pointerPoint(e));
        scheduleDraw();
      }
    }
  };
  canvas.ondragleave = () => { placementPreview = null; scheduleDraw(); };
  canvas.ondrop = (e) => {
    const id = e.dataTransfer.getData("application/x-killzone-piece");
    if (!pieces.has(id)) return;
    e.preventDefault();
    placementPreview = libraryCarry = null;
    addObject("terrain", id, pointerPoint(e));
  };
  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || drag || marquee || cursorRuler.active()) return;
    const point = pointerPoint(e), pixel = ZoneResize.pixelSize(canvas, bounds(board()));
    const touch = e.pointerType === "touch";
    const selectedHandle = ZoneResize.hit(current(), point, pixel, touch);
    const o = selectedHandle ? current() : hit(point);
    const handle = selectedHandle || ZoneResize.hit(o, point, pixel, touch);
    canvas.focus({ preventScroll: true });
    if (e.shiftKey || frameButton.getAttribute("aria-pressed") === "true" || !o) {
      marquee = {id:e.pointerId, start:point, end:point, previous:selection()};
      selectOne(null);
      frameButton.setAttribute("aria-pressed","false");
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = "crosshair";
      inspector();
      scheduleDraw();
      return;
    }
    if (!roomIds.has(o.id)) selectOne(o.id);
    if (o?.kind === "terrain") {
      document.querySelector('[data-tab="terrain"]').click();
      revealPiece(o.piece, o.code, o);
    }
    inspector();
    scheduleDraw();
    if (o) {
      snapContact = null;
      drag = { id: e.pointerId, dx: point.x - o.x, dy: point.y - o.y, touch, old: JSON.stringify(state),
        resize: handle && ZoneResize.begin(o, handle, point, board()) };
      if (roomIds.size) {
        drag.members = selection().map(member => ({...member}));
        drag.start = point;
      }
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = handle?.cursor || "grabbing";
    }
  };
  function frameTo(point) {
    marquee.end = point;
    const {start} = marquee;
    const threshold = 3 * ZoneResize.pixelSize(canvas,bounds(board()));
    if (Math.hypot(point.x-start.x, point.y-start.y) >= threshold)
      selectWalls(RoomSelection.inFrame(state.objects,start,point,wallPoints,sizeOf));
    else selectOne(null);
  }
  canvas.onpointermove = (e) => {
    const p = pointerPoint(e);
    if (marquee) {
      if (e.pointerId === marquee.id) { frameTo(p); inspector(); scheduleDraw(); }
      return;
    }
    if (!drag) {
      const underPointer = hit(p), px = ZoneResize.pixelSize(canvas, bounds(board()));
      const handle = ZoneResize.hit(current(), p, px, false) || ZoneResize.hit(underPointer, p, px, false);
      canvas.style.cursor = frameButton.getAttribute("aria-pressed") === "true" || e.shiftKey || cursorRuler.active()
        ? "crosshair" : handle?.cursor || (underPointer ? "grab" : "crosshair");
      return;
    }
    if (e.pointerId !== drag.id) return;
    const o = current();
    if (!o) return;
    if (drag.members) moveRoom(p);
    else if (drag.resize) ZoneResize.resize(o, drag.resize, p);
    else {
      drag.position = {x:p.x - drag.dx, y:p.y - drag.dy};
      placeDragged(o, drag.position, drag.touch);
    }
    inspector();
    scheduleDraw();
  };
  function endDrag(e) {
    if (marquee && marquee.id === e.pointerId) {
      if (e.type === "pointerup") frameTo(pointerPoint(e));
      else selectWalls(marquee.previous);
      marquee = null;
      setFrameTool(false);
      canvas.style.cursor = "grab";
      inspector(); scheduleDraw();
      return;
    }
    if (!drag || drag.id !== e.pointerId) return;
    const old = drag.old;
    if (drag.members) {
      if (e.type === "pointercancel") state = JSON.parse(old);
      else if (e.type === "pointerup" && drag.last) moveRoom(pointerPoint(e));
    } else if (drag.resize && current()) {
      if (e.type === "pointerup") ZoneResize.resize(current(), drag.resize, pointerPoint(e));
      else if (e.type === "pointercancel") Object.assign(current(), drag.resize.original);
    } else if (drag.position && current() && e.type === "pointerup") {
      const p = pointerPoint(e);
      placeDragged(current(), {x:p.x-drag.dx, y:p.y-drag.dy}, drag.touch);
    }
    snapContact = null;
    drag = null;
    record(old);
    canvas.style.cursor = "grab";
    update();
  }
  canvas.onpointerup = endDrag;
  canvas.onpointercancel = endDrag;
  canvas.onlostpointercapture = endDrag;
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open]") ||
        e.target.closest("input,textarea,[contenteditable=true],select:not(#objectPick)")) return;
    const k = e.key.toLowerCase();
    if (k === "escape" && !drag) {
      if (marquee) {
        selectWalls(marquee.previous);
        const id = marquee.id;
        marquee = null;
        if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      } else selectOne(null);
      setFrameTool(false);
      inspector(); scheduleDraw();
      return;
    }
    if (marquee || cursorRuler.active()) return;
    const noModifier = !(e.ctrlKey || e.metaKey || e.altKey);
    const counterclockwise = e.code === "KeyQ" || (!e.code && ["q", "й"].includes(k));
    const clockwise = e.code === "KeyE" || (!e.code && ["e", "у"].includes(k));
    if ((counterclockwise || clockwise) && noModifier && current() && (!drag || current().kind === "terrain")) {
      e.preventDefault();
      if (!e.repeat) rotate(counterclockwise ? -45 : 45);
      return;
    }
    if (drag || e.target.closest("select")) return;
    if ((e.ctrlKey || e.metaKey) && k === "z") {
      e.preventDefault();
      e.shiftKey ? travel(future, history) : travel(history, future);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || !current()) return;
    if (k === "delete" || k === "backspace") {
      e.preventDefault();
      remove();
    } else if (k === "r" || k === "к") rotate(45);
    else if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      const delta = e.shiftKey ? 1 : 0.1;
      if (roomIds.size) {
        const objects = selection();
        const dx = k === "arrowleft" ? -delta : k === "arrowright" ? delta : 0;
        const dy = k === "arrowup" ? -delta : k === "arrowdown" ? delta : 0;
        const poses = RoomSelection.transform(objects,0,dx,dy,board(),boxOf);
        if (poses) edit(() => applyPoses(objects,poses));
        return;
      }
      modify((o) => {
        if (k === "arrowleft") o.x -= delta;
        if (k === "arrowright") o.x += delta;
        if (k === "arrowup") o.y -= delta;
        if (k === "arrowdown") o.y += delta;
      });
    }
  });
}
async function json(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url + " · HTTP " + res.status);
  return res.json();
}
async function loadLayout(id, reference) {
  const group = reference?.zones?.find((zone) => zone.maps.some((m) => m.id === id));
  if (!group) throw new Error("Раскладка не найдена в атласе.");
  const card = group.maps.find((m) => m.id === id);
  const source = await json("layouts/" + encodeURIComponent(card.id) + ".json");
  for (const o of source.objects) {
    if (o.wallSockets) templateSockets.set(o.piece + "/" + o.wallSymbol, o.wallSockets);
  }
  restoreMiddlePillars(source.objects);
  const layout = {
    ...fresh(),
    boardId: source.boardId,
    texture: source.boardId === "bheta-a" || source.boardId === "bheta-b",
    title: group.name + " · Карта " + card.number,
    objects: source.objects.map((o, index) => ({ ...o, id: o.id || "atlas-" + index })),
  };
  if (!validState(layout) || !boards.some((b) => b.id === layout.boardId) ||
      layout.objects.some((o) => o.kind === "terrain" && !pieces.has(o.piece))) {
    throw new Error("Не удалось загрузить все элементы раскладки.");
  }
  originalLayout = JSON.stringify(layout);
  draftKey = STORE + "." + card.id;
  $("sourceLayout").href = "atlas.html?" + new URLSearchParams({zone: group.name, map: card.number, editing: card.id});
  document.querySelector('.studio-nav a[href="atlas.html"]').href = $("sourceLayout").href;
  $("layoutSource").hidden = false;
  $("sourceLayout").textContent = group.name + " · Карта " + card.number + " в атласе";
  return layout;
}
async function init() {
  const [terrain, ref, columns] = await Promise.allSettled([
    json("terrain/catalog.json"),
    json("reference/index.json"),
    json("terrain/wall-columns.json"),
  ]);
  if (columns.status === "fulfilled") columnSplits = columns.value;
  else catalogErrors.push("Не удалось загрузить варианты торцевых колонн.");
  if (terrain.status === "fulfilled") {
    for (const p of terrain.value.pieces || [])
      if (p.id && positive(p.width) && positive(p.height)) pieces.set(p.id, p);
  } else catalogErrors.push("Не удалось открыть каталог террейна.");
  if (ref.status === "fulfilled") {
    const byId = new Map();
    for (const key of ref.value.keys || [])
      for (const id of key.assetIds || []) {
        if (!byId.has(id)) byId.set(id, []);
        byId.get(id).push(key);
      }
    for (const [id, references] of byId) {
      const p = pieces.get(id);
      if (!p) continue;
      const preferred = [...references].sort(
        (a, b) => Number(b.zone === p.zone) - Number(a.zone === p.zone),
      );
      const keys = preferred.filter(
        (k, i) => preferred.findIndex((other) => other.code === k.code) === i,
      );
      if (keys.length > 1) {
        const options = keys.map((k) => ({
          ...p,
          officialCode: k.code,
          officialSymbol: k.symbol,
          registeredSymbol:
            k.registeredSymbol || (p.officialSymbol === k.symbol ? p.registeredSymbol : undefined),
          officialSymbolRegistered: !!k.officialSymbolRegistered,
          referenceCaption: "Схема · " + k.zone,
        }));
        variants.set(id, options);
        p.officialCode = options.map((v) => v.officialCode).join(" / ");
        p.officialSymbol ||= options[0].officialSymbol;
        continue;
      }
      const key = keys[0];
      p.officialCode ||= key.code;
      p.officialSymbol ||= key.symbol;
      if (p.officialSymbol === key.symbol)
        p.referenceCaption = key.sourceType?.startsWith("Фотография")
          ? "Фото из легенды WTC"
          : "Схема · " + key.zone;
    }
    const valid = (ref.value.boards || []).filter(
      (b) => b.id && positive(b.width) && positive(b.height),
    );
    if (valid.length) boards = valid;
  } else catalogErrors.push("Справочник полей недоступен. Открыто стандартное поле.");
  for (const b of boards) $("board").add(new Option(boardLabel(b), b.id));
  const all = [...pieces.values()].filter(libraryPiece);
  for (const [label, prefix, values] of [
    ["Серии карт", "set/", all.flatMap((p) => p.sets || [])],
    ["Категории террейна", "zone/", all.map((p) => p.zone)],
  ]) {
    if (!values.length) continue;
    const group = document.createElement("optgroup");
    group.label = label;
    for (const value of [...new Set(values)].sort())
      group.append(new Option(value, prefix + value));
    $("filter").append(group);
  }
  $("total").textContent = all.length;
  const params = new URLSearchParams(location.search);
  const layoutId = params.has("map") ? null : params.get("layout");
  // An atlas entry has its own working copy. The free editor keeps its original draft key.
  const template = layoutId ? await loadLayout(layoutId, ref.value) : null;
  const stored = await MapLibraryEditor.open(draftKey);
  if (validState(stored)) state = template ? await migrateAtlasWalls(stored, layoutId, template) : structuredClone(stored);
  else if (template) state = template;
  else if (params.has("draft")) state = fresh();
  else starter();
  if (!MapLibraryEditor.remote) restoreMiddlePillars(state.objects);
  const linkedPiece = params.get("piece");
  const linkedWall = template && !pieces.has(linkedPiece) && state.objects.find(o =>
    o.kind === "terrain" && o.id === params.get("object"));
  if (linkedWall) selectOne(linkedWall.id);
  const firstTerrain = linkedWall || (template && state.objects.find(o => o.kind === "terrain"));
  if (pieces.has(linkedPiece)) catalogId = linkedPiece;
  else if (firstTerrain) catalogId = firstTerrain.piece;
  events();
  showList();
  update();
  drawScreen();
  new ResizeObserver(scheduleDraw).observe(canvas);
  if (linkedPiece === catalogId) {
    revealPiece(linkedPiece, new URLSearchParams(location.search).get("code"));
    if (matchMedia("(max-width:760px)").matches)
      $("comparison").scrollIntoView({ block: "center" });
  } else if (firstTerrain) revealPiece(firstTerrain.piece, firstTerrain.code, linkedWall);
  if (catalogErrors.length) message(catalogErrors.join(" "));
  $("newMap").disabled = false;
  $("export").disabled = false;
  MapLibraryEditor.start();
  if (!catalogErrors.length || MapLibraryEditor.remote) saved();
  else $("saveState").textContent = "Локальный черновик";
}
init().catch((e) => {
  message("Ошибка загрузки редактора: " + e.message);
  $("saveState").textContent = "Редактор не загружен";
});
