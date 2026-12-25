// The markup carries the Russian copy; English replaces it for readers who chose it.
const english = {
  documentTitle: 'Layout catalogue · KT Companion',
  eyebrow: 'Resources', tournaments: 'Tournaments', documentation: 'Documentation', title: 'Layout catalogue',
  intro: 'Tournament layouts from Approved Ops, WTC and Squad Games.', set: 'Set', allSets: 'All sets',
  rights: 'Images belong to their authors. Squad Games: CC BY 4.0; maps are rendered from the slides with their legends. The Gallowdark+ set uses extra rules: breach points, teleport pads and light terrain.',
  legends: 'Squad Games legends and rules',
  sources: 'Volkus 2024, Volkus 2026, Tomb World 2026, Armageddon 2026 and Hivesprawl images were supplied by a user. WTC Open 2025: local copy of Terrain Pack 1.6. Every other map links to a checked source. The catalogue covers tournament sets from these sources and leaves out narrative and co-op missions.'
};
const russian = { documentTitle: document.title };
for (const node of document.querySelectorAll('[data-text]')) russian[node.dataset.text] = node.textContent;
const labels = {
  ru: { count: 'Карт', source: 'Источник', page: 'стр.', local: 'Локальный каталог пользователя', reference: 'справка' },
  en: { count: 'Maps', source: 'Source', page: 'p.', local: 'User-supplied image', reference: 'reference' }
};
const locale = () => window.KTAppearance?.locale === 'en' ? 'en' : 'ru';
const select = document.querySelector('#set');
for (const set of TGTVMapCatalogData.sets) select.add(new Option(set, set));
const requested = new URLSearchParams(location.search).get('set');
if (TGTVMapCatalogData.sets.includes(requested)) select.value = requested;
function renderCatalog() {
  const text = labels[locale()];
  const maps = TGTVMapCatalogData.maps.filter(m => !select.value || m.set === select.value);
  document.querySelector('#count').textContent = `${text.count}: ${maps.length}`;
  document.querySelector('#maps').replaceChildren(...maps.map(map => {
    const figure = document.createElement('figure'), link = document.createElement('a'), img = document.createElement('img');
    link.href = map.imageUrl; link.target = '_blank'; link.rel = 'noopener';
    // Lazy loading must be set before the address, or the browser starts every download at once.
    img.loading = 'lazy'; img.width = map.width; img.height = map.height; img.alt = `${map.set} · ${map.number}`; img.src = map.imageUrl;
    link.append(img); figure.append(link);
    const caption = document.createElement('figcaption'), title = document.createElement('strong');
    title.textContent = img.alt; caption.append(title);
    const url = map.source_page_url || map.source_url;
    if (url) { const source = document.createElement('a'); source.href = url; source.textContent = `${text.source}${map.source_page ? ` · ${text.page} ${map.source_page}` : ''}`; source.target = '_blank'; source.rel = 'noopener'; caption.append(source); }
    else caption.append(text.local);
    if (map.license) { const license = document.createElement('small'); license.textContent = `${map.author} · ${map.license}`; caption.append(license); }
    figure.append(caption); return figure;
  }));
}
function renderReferences() {
  document.querySelector('#references').replaceChildren(...[2, 3, 4, 5].map(page => {
    const a = document.createElement('a'), img = document.createElement('img');
    a.href = `/maps/Squad-Games%20Gallowdark%2B/Reference-${page}.png`;
    a.target = '_blank'; a.rel = 'noopener';
    img.loading = 'lazy'; img.alt = `Squad Games · ${labels[locale()].reference} ${page}`; img.src = a.href; a.append(img);
    return a;
  }));
}
function renderPage() {
  const copy = locale() === 'en' ? english : russian;
  document.title = copy.documentTitle;
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = copy[node.dataset.text];
  renderCatalog(); renderReferences();
}
select.addEventListener('change', () => {
  const url = new URL(location.href);
  if (select.value) url.searchParams.set('set', select.value); else url.searchParams.delete('set');
  history.replaceState(null, '', url);
  renderCatalog();
});
window.addEventListener('kt:locale', renderPage);
renderPage();
