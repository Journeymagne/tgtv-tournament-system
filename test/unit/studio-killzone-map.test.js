const test = require('node:test');
const assert = require('node:assert/strict');
const { validateDocument } = require('../../src/domain/studio-killzone-map');
const { zones } = require('../../public/killzone-studio/reference/index.json');

const empty = { version: 1, title: 'Моя карта', boardId: 'open', grid: true, texture: false, objects: [] };
test('the cloud document format preserves editor objects from every shipped atlas layout', () => {
  for (const zone of zones) {
    for (const card of zone.maps) {
      const { objects, boardId } = require('../../public/killzone-studio/layouts/' + card.id + '.json');
      const document = { ...empty, boardId, objects: objects.map((obj, index) => ({ ...obj, id: obj.id || 'atlas-' + index })) };
      assert.deepEqual(validateDocument(document), document, card.id);
    }
  }
});

test('only catalog assets and bounded map geometry survive cloud validation', () => {
  const terrain = { id: 'wall', kind: 'terrain', piece: 'tw_a1', x: 5, y: 6, angle: 0 };
  const doc = (...objects) => ({ ...empty, objects });
  assert.deepEqual(validateDocument({ ...doc({ ...terrain, customImage: 'unused' }), authorId: 5 }), doc(terrain));
  const bad = value => assert.throws(() => validateDocument(value), { status: 400 });
  for (const field of ['wallFootprint', 'wallSymbol']) {
    for (const path of ['https://example.invalid/tile.png', '../reference/image.png', 'registered/walls/nonexistent.webp']) {
      bad(doc({ ...terrain, [field]: path }));
    }
  }
  for (const extra of [{ x: Infinity }, { angle: NaN }, { w: 5000 }, { h: -1 }, { wallSockets: [[0, 5]] },
    { piece: 'missing' }, { kind: 'script' }, { kind: 'zoneA' }, { kind: 'objective', number: 0 }]) bad(doc({ ...terrain, ...extra }));
  bad({ ...empty, boardId: 'missing' });
  bad({ ...empty, title: '\udc00' });
  bad(doc(terrain, terrain));
  bad({ ...empty, objects: Array(513).fill(terrain) });
});

test('detached and corrected wall assemblies retain each shipped sprite, socket and footprint', () => {
  const kits = require('../../public/killzone-studio/terrain/wall-columns.json');
  for (const [kit, assemblies] of Object.entries(kits)) {
    for (const assembly of Object.values(assemblies)) {
      const parts = [assembly.center, assembly.left?.wall, assembly.left?.column, assembly.right?.wall, assembly.right?.column];
      for (const part of parts.filter(Boolean)) {
        const { dx, dy, ...sprite } = part;
        const item = { kind: 'terrain', id: 'assembly', piece: kit + '_a1', x: 10 + dx, y: 10 + dy, angle: 90, ...sprite };
        const document = { ...empty, objects: [item] };
        assert.deepEqual(validateDocument(document), document, sprite.wallSymbol);
      }
    }
  }
});
