const { readdirSync } = require('node:fs');
const path = require('node:path');
const { HttpError } = require('../http/io');

let catalog;
function mapCatalog() {
  if (!catalog) {
    const root = path.join(__dirname, '../../public/killzone-studio');
    const boards = require(path.join(root, 'reference/index.json')).boards;
    const pieces = require(path.join(root, 'terrain/catalog.json')).pieces;
    const sprites = readdirSync(path.join(root, 'registered/walls'), { withFileTypes: true })
      .filter(entry => entry.isFile() && /^[a-f0-9]{16}\.webp$/.test(entry.name))
      .map(entry => 'registered/walls/' + entry.name);
    catalog = {
      boards: new Set(['standard', ...boards.map(board => board.id)]),
      pieces: new Set(pieces.map(piece => piece.id)),
      sprites: new Set(sprites)
    };
  }
  return catalog;
}

function invalid(field) {
  throw new HttpError(400, 'Некорректное поле карты: ' + field + '.');
}

function label(value, max, field) {
  if (typeof value !== 'string' || value.length > max || !value.isWellFormed() || /[\u0000-\u001f\u007f]/u.test(value)) invalid(field);
  return value.trim();
}

function number(value, min, max, field) {
  if (!Number.isFinite(value) || value < min || value > max) invalid(field);
  return value;
}

function flag(value, field) {
  if (typeof value !== 'boolean') invalid(field);
  return value;
}

function mapObject(input, known, ids) {
  if (!input || typeof input.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(input.id) || ids.has(input.id)) invalid('id');
  ids.add(input.id);
  const { id, kind } = input;
  const item = { id, kind, x: number(input.x, -128, 128, 'x'), y: number(input.y, -128, 128, 'y'),
    angle: number(input.angle, -3600, 3600, 'angle') };
  if (kind === 'objective') {
    if (!Number.isSafeInteger(input.number) || input.number < 1 || input.number > 1000000) invalid('number');
    return { ...item, number: input.number };
  }
  if (kind === 'zoneA' || kind === 'zoneB') {
    return { ...item, w: number(input.w, 0.001, 128, 'w'), h: number(input.h, 0.001, 128, 'h') };
  }
  if (kind !== 'terrain' || !known.pieces.has(input.piece)) invalid('piece');
  item.piece = input.piece;
  for (const key of ['w', 'h']) if (Object.hasOwn(input, key)) item[key] = number(input[key], 0.001, 128, key);
  if (Object.hasOwn(input, 'code')) item.code = label(input.code, 40, 'code');
  if (Object.hasOwn(input, 'codeInferred')) item.codeInferred = flag(input.codeInferred, 'codeInferred');
  if (Object.hasOwn(input, 'nameRu')) item.nameRu = label(input.nameRu, 160, 'nameRu');
  for (const key of ['wallSymbol', 'wallFootprint']) {
    if (!Object.hasOwn(input, key)) continue;
    if (!known.sprites.has(input[key])) invalid(key);
    item[key] = input[key];
  }
  if (Object.hasOwn(input, 'wallSockets')) {
    if (!Array.isArray(input.wallSockets) || input.wallSockets.length > 16) invalid('wallSockets');
    item.wallSockets = input.wallSockets.map(point => {
      if (!Array.isArray(point) || point.length !== 2) invalid('wallSockets');
      return point.map(value => number(value, -4, 4, 'wallSockets'));
    });
  }
  return item;
}

function validateDocument(input) {
  if (!input || input.version !== 1) invalid('version');
  const title = label(input.title, 70, 'title');
  if (!title) invalid('title');
  const known = mapCatalog();
  if (!known.boards.has(input.boardId)) invalid('boardId');
  if (!Array.isArray(input.objects) || input.objects.length > 512) invalid('objects');
  const ids = new Set();
  return { version: 1, title, boardId: input.boardId, grid: flag(input.grid, 'grid'),
    texture: flag(input.texture, 'texture'), objects: input.objects.map(item => mapObject(item, known, ids)) };
}

module.exports = { validateDocument };
