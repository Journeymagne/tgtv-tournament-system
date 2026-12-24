(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./maps/catalog.json') : root.TGTVMapCatalogData);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TGTVMapCatalog = api;
})(globalThis, function (data) {
  'use strict';
  // Unversioned Volkus is deliberately not resolved: its historical edition is unknown.
  const aliases = { 'Bheta-Decima': 'Bheta-Decima 2025', Octarius: 'Octarius 2025',
    'WTC ITD': 'WTC ITD 2026', 'WTC Open': 'WTC Open 2025', 'Non-specific': 'Non-Specific Killzone' };
  const retiredSets = ['Volkus', 'Squad-Games Gallowdark+', ...Object.keys(aliases)];
  // Only an existing assignment gets a hidden, selected option so saving the form preserves it.
  function savedSetOption(set) {
    return retiredSets.includes(set) ? '<option hidden selected value="' + set + '">' + set + '</option>' : '';
  }
  // Saved pool slots follow edition order and printed layout order. Append new editions at the end.
  const pools = {
    'Volkus Any': ['Volkus 2024', 'Volkus 2025', 'Volkus 2026'],
    'Tomb World Any': ['Tomb World 2025', 'Tomb World 2026']
  };
  function editionName(set) { return set === 'Tomb World' ? 'Tomb World 2025' : set; }
  // One name for every yearly edition of the same terrain. A game without a
  // particular set has no terrain to report.
  function terrainName(set) {
    const name = String(set || '').trim().replace(/ (?:20\d\d|Any)$/, '');
    return /^non-specific\b/i.test(name) ? '' : name;
  }
  function mapsFor(set) {
    if (Object.hasOwn(pools, set)) {
      return pools[set].flatMap(edition => mapsFor(edition)).map((map, index) => ({
        ...map, slot: index + 1, label: map.set + ' · ' + map.number
      }));
    }
    return data.maps.filter(map => map.set === (aliases[set] || editionName(set)));
  }
  function layoutChoices(set) {
    const maps = mapsFor(set);
    return maps.length ? maps : Array.from({ length: 6 }, (_, i) => ({ slot: i + 1, number: String(i + 1) }));
  }
  function find(table) { return mapsFor(table?.killzone).find(map => map.slot === Number(table?.deployment || table?.layout)); }
  function validLayout(set, value) {
    const number = Number(value), maps = mapsFor(set);
    return Number.isInteger(number) && (maps.length ? maps.some(map => map.slot === number) : number >= 1 && number <= 6);
  }
  return { ...data, retiredSets, savedSetOption, editionName, terrainName, mapsFor, layoutChoices, find, validLayout, isPool: set => Object.hasOwn(pools, set) };
});
