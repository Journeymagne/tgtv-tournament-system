const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const catalog = require('../../public/map-catalog');
const { parseKillzone } = require('../../src/domain/scoring');

test('every catalog image exists and matches its recorded digest', () => {
  assert.equal(catalog.maps.length, 91);
  assert.deepEqual(catalog.mapsFor('Hivesprawl').map(map => map.slot), [1, 2, 3, 4, 5, 6]);
  const keys = new Set();
  for (const map of catalog.maps) {
    const key = `${map.set}:${map.slot}`;
    assert.ok(!keys.has(key)); keys.add(key);
    const image = fs.readFileSync(path.join(__dirname, '../../public', decodeURIComponent(map.imageUrl)));
    assert.equal(crypto.createHash('sha256').update(image).digest('hex'), map.sha256);
    assert.equal(parseKillzone({ killzone: map.set, layout: map.slot }).layout, map.slot);
  }
});
test('editions and printed WTC numbering resolve without guessing legacy Volkus', () => {
  assert.notEqual(catalog.find({killzone:'Volkus 2024',layout:1}).imageUrl, catalog.find({killzone:'Volkus 2025',layout:1}).imageUrl);
  assert.equal(catalog.find({killzone:'Volkus',layout:1}), undefined);
  assert.equal(catalog.find({killzone:'WTC Open 2025',layout:6}).number, '6.2');
});
test('extended layouts are validated per set', () => {
  assert.equal(parseKillzone({killzone:'Squad-Games Gallowdark+',layout:13}).layout, 13);
  for (const killzone of ['Volkus 2025', 'Gallowdark', '']) {
    assert.throws(() => parseKillzone({killzone,layout:7}));
  }
  assert.throws(() => parseKillzone({killzone:'Squad-Games Gallowdark+',layout:14}));
  assert.throws(() => parseKillzone({killzone:'Squad-Games Gallowdark+',layout:1.1}));
});

test('Any pools resolve each edition and printed number to a stable saved slot', () => {
  for (const [pool, editions] of [
    ['Volkus Any', ['Volkus 2024', 'Volkus 2025', 'Volkus 2026']],
    ['Tomb World Any', ['Tomb World 2025', 'Tomb World 2026']]
  ]) {
    const expected = editions.flatMap(edition => catalog.mapsFor(edition));
    assert.equal(catalog.mapsFor(pool).length, expected.length);
    for (const [index, original] of expected.entries()) {
      const mission = parseKillzone({killzone: pool, layout: index + 1});
      const saved = catalog.find(mission);
      assert.equal(saved.imageUrl, original.imageUrl);
      assert.equal(saved.label, original.set + ' · ' + original.number);
    }
    assert.throws(() => parseKillzone({killzone: pool, layout: expected.length + 1}));
  }
  assert.equal(catalog.find({killzone: 'Tomb World', layout: 3}), catalog.find({killzone: 'Tomb World 2025', layout: 3}));
});
