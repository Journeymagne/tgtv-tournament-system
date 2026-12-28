const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../../public/companion-i18n'), 'utf8');

// A page reduced to what the translator touches: the body, the nodes a change
// reports, and a count of full-document passes.
function page(locale = 'en') {
  const events = {};
  let observer, walks = 0;
  const body = { dataset: { companionSection: 'studio' }, querySelectorAll: () => [] };
  const window = { KTAppearance: { locale }, addEventListener(type, handler) { events[type] = handler; } };
  const document = { title: '', head: { querySelectorAll: () => [] }, body, documentElement: { lang: locale },
    querySelector: () => null,
    createTreeWalker(root) {
      if (root === body) walks += 1;
      const nodes = [...(root.textNodes || [])];
      return { nextNode: () => nodes.shift() || null };
    } };
  vm.runInContext(source, vm.createContext({ window, document, NodeFilter: { SHOW_TEXT: 4 },
    MutationObserver: class { constructor(callback) { observer = callback; } observe(target, options) { this.options = options; } },
    queueMicrotask: fn => fn() }));
  const parent = { closest: () => null };
  const textNode = data => ({ nodeType: 3, data, isConnected: true, parentElement: parent });
  const element = (attributes, textNodes = []) => ({ nodeType: 1, isConnected: true, textNodes,
    matches: () => Object.keys(attributes).length > 0, closest: () => null, querySelectorAll: () => [],
    getAttribute: name => attributes[name] ?? null, setAttribute(name, value) { attributes[name] = value; }, attributes });
  return { window, events, body, textNode, element, walks: () => walks, change: records => observer(records) };
}

test('a DOM change translates the nodes it touched without walking the whole page', () => {
  const p = page();
  assert.equal(p.walks(), 1, 'the page is translated once on load');
  const added = p.textNode('Команд: 3');
  const inside = p.textNode('Оперативников: 7');
  const panel = p.element({ title: 'Страница 2' }, [inside]);
  p.change([{ type: 'childList', addedNodes: [added, panel], target: p.body }]);
  assert.equal(added.data, 'Teams: 3');
  assert.equal(inside.data, 'Operatives: 7');
  assert.equal(panel.attributes.title, 'Page 2');
  added.data = 'Команд: 4';
  p.change([{ type: 'characterData', target: added }]);
  assert.equal(added.data, 'Teams: 4');
  const field = p.element({ placeholder: 'Подпись 1' });
  p.change([{ type: 'attributes', attributeName: 'placeholder', target: field }]);
  assert.equal(field.attributes.placeholder, 'Caption 1');
  assert.equal(p.walks(), 1, 'none of these changes needed a full pass');
});

test('a language or section change and a new dictionary still translate the whole page', () => {
  const p = page();
  p.window.KTAppearance.locale = 'ru';
  p.events['kt:locale']();
  assert.equal(p.walks(), 2);
  p.window.KTUI.register('studio', { pairs: [['Привет', 'Hello']] });
  assert.equal(p.walks(), 3);
  p.body.dataset.companionSection = 'faq';
  p.change([{ type: 'childList', addedNodes: [p.textNode('Команд: 1')], target: p.body }]);
  assert.equal(p.walks(), 4);
});

test('nodes removed before the pass and a text restored to its source are handled like the full pass', () => {
  const p = page();
  const gone = p.textNode('Команд: 9'); gone.isConnected = false;
  const kept = p.textNode('Команд: 2');
  p.change([{ type: 'childList', addedNodes: [gone, kept], target: p.body }]);
  assert.equal(gone.data, 'Команд: 9');
  assert.equal(kept.data, 'Teams: 2');
  p.window.KTAppearance.locale = 'ru';
  p.body.textNodes = [kept];
  p.events['kt:locale']();
  assert.equal(kept.data, 'Команд: 2', 'the original text returns with the original language');
});

test('service names, page titles and the empty logo prompt round-trip between languages', () => {
  const ru = page('ru').window.KTUI, en = page('en').window.KTUI;
  for (const [source, translated] of [
    ['Единый аккаунт', 'Companion account'], ['Единый аккаунт · KT Companion', 'Companion account · KT Companion'],
    ['Почта и доступ', 'Email & access'], ['Генератор кубов', 'Dice Generator'], ['Тирлисты', 'Tier lists'],
    ['Генератор кубов для Tabletop Simulator — KT Companion', 'Dice Generator for Tabletop Simulator — KT Companion'],
    ['Логотип не выбран', 'No logo selected']
  ]) {
    assert.equal(en.text(source), translated);
    assert.equal(ru.text(translated), source);
  }
});

test('dates look the same on every page and drop the year only next to a time of this year', () => {
  const ru = page('ru').window.KTUI, en = page('en').window.KTUI;
  assert.equal(ru.date('2024-12-24T12:30:00'), '24 дек. 2024');
  assert.equal(ru.date('2024-12-24T12:30:00', { time: true }), '24 дек. 2024, 12:30');
  assert.equal(en.date('2024-12-24T12:30:00', { time: true }), '24 Dec 2024, 12:30');
  const now = new Date(); now.setHours(9, 5);
  assert.doesNotMatch(ru.date(now, { time: true }), new RegExp(String(now.getFullYear())));
  assert.match(ru.date(now, { time: true }), /, 09:05$/);
  for (const value of [null, undefined, '', 'nonsense']) assert.equal(ru.date(value), '');
});

test('tournament dates use the venue day across midnight and label online times', () => {
  const ru = page('ru').window.KTUI, en = page('en').window.KTUI;
  const cup = {startsAt:'2026-12-31T21:30:00Z', venueMode:'irl', calendarTimeZone:'Europe/Moscow'};
  assert.match(ru.tournamentDate(cup), /1 янв. 2027 · 00:30 МСК/);
  assert.equal(en.tournamentDate(cup, {poster:true}), '1 January · 00:30 MSK');
  assert.match(en.tournamentDate({...cup,venueMode:'tts'}), /your time/);
  assert.equal(ru.entryFee(0), 'Бесплатно');
  assert.match(en.entryFee(900.5), /RUB\s*900\.5/);
});

test('one page switch serves both shapes of page data', () => {
  const ru = page('ru').window.KTUI;
  assert.equal(ru.pager({ currentPage: 1, totalPages: 1 }), '');
  assert.equal(ru.pager(null), '');
  const first = ru.pager({ currentPage: 1, totalPages: 3 });
  assert.match(first, /data-page="0" disabled/);
  assert.match(first, /Страница 1 из 3/);
  assert.match(first, /data-page="2">Далее/);
  assert.match(page('en').window.KTUI.pager({ page: 3, totalPages: 3 }, { extra: 'data-provider-action="go"' }), /data-provider-action="go" data-page="4" disabled>Next/);
});
