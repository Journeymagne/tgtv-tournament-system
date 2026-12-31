const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { monthDays,filterEvents } = require('../../public/calendar');
test('calendar month grid uses Monday first and preserves local dates at year and leap boundaries',()=>{
  const november=monthDays('2026-11');
  assert.equal(november[0],'2026-10-26');
  assert.equal(november.at(-1),'2026-12-06');
  assert.equal(november.length,42);
  assert.ok(monthDays('2028-02').includes('2028-02-29'));
  assert.equal(monthDays('2027-01')[0],'2026-12-28');
});
test('calendar combines title/city/venue search with city and tournament type filters',()=>{
  const events=[{id:1,name:'Autumn cup',city:'Moscow',venue:'Club',tournamentType:'solo'},
    {id:2,name:'Pairs',city:'Moscow',venue:'Other',tournamentType:'pairs'}];
  assert.deepEqual(filterEvents(events,{search:' CLUB ',city:'Moscow',type:'solo'}).map(e=>e.id),[1]);
  assert.equal(filterEvents(events,{search:'',city:'Kazan',type:''}).length,0);
});
test('calendar uses the existing application shell and omits the game-system control',()=>{
  const app=fs.readFileSync(path.join(__dirname,'../../public/app.js'),'utf8');
  const calendar=fs.readFileSync(path.join(__dirname,'../../public/calendar.js'),'utf8');
  assert.match(app,/navButton\('calendar', t\('calendar.title'\)\)/);
  assert.match(app,/view: 'calendar'/);
  assert.doesNotMatch(calendar,/gameSystemOptions|name="(?:gameSystem|system)"|global-header|mobile-bottom-nav/);
  assert.match(calendar,/class="primary-button"/);
  assert.match(calendar,/calendarEvent=\$\{event.id\}/);
});

test('Teams filter includes pairs and teams of three; Players excludes both',()=>{
 const events=[{name:'Solo',city:'Moscow',venue:'Club',tournamentType:'solo',participantMode:'individual'},
  {name:'Pairs',city:'Moscow',venue:'Club',tournamentType:'pairs',participantMode:'team'},
  {name:'Teams',city:'Moscow',venue:'Club',tournamentType:'teams',participantMode:'team'}];
 assert.equal(filterEvents(events,{search:'',city:'',type:'team'}).length,2);
 assert.equal(filterEvents(events,{search:'',city:'',type:'individual'}).length,1);
});


test('calendar actions use server permissions for organizers, judges and administrators', async () => {
  const vm = require('node:vm');
  const source = fs.readFileSync(path.join(__dirname, '../../public/calendar.js'), 'utf8');
  const cases = [
    { user: null, canAdd: false, canEdit: false, canCreateTournament: false },
    { user: { id: 2, managedTournamentIds: [1] }, canAdd: false, canEdit: false, canCreateTournament: false },
    { user: { id: 2, organizedTournamentIds: [1] }, tournamentCreated: true, canAdd: false, canEdit: true, canDelete: true, canCreateTournament: false },
    { user: { id: 2, capabilities: { canCreateTournaments: true } }, canAdd: true, canEdit: false, canCreateTournament: false },
    { user: { id: 2, capabilities: { canCreateProviderEvents: true } }, canAdd: true, canEdit: true, canCreateTournament: true },
    { user: { id: 1, isAdmin: true }, canAdd: true, canEdit: true, canCreateTournament: true },
    { user: { id: 1, isAdmin: true }, canAdd: false, canEdit: false, canCreateTournament: false }
  ];
  for (const { user, tournamentCreated = false, canAdd, canEdit, canDelete = canEdit, canCreateTournament } of cases) {
    const sandbox = { module: { exports: {} }, URLSearchParams, fetch: async()=>({ok:false}), location: { search: '' }, matchMedia: () => ({ matches: false }), document: { querySelectorAll: () => [] } };
    vm.runInNewContext(source, sandbox);
    const remove = { dataset: { calendarDelete: '1' } };
    let confirmation;
    const container = { isConnected: true, innerHTML: '', querySelector: () => null,
      querySelectorAll: selector => canDelete && selector === '[data-calendar-delete]' ? [remove] : [] };
    const today = new Date(), date = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
    await sandbox.module.exports.mount(container, {
      user, isCurrent: () => true, t: key => key, escapeHtml: value => String(value), locale: () => 'en',
      comboField: () => '', wireComboFields: () => {}, eventProviderLink: () => '', providerLogoUrl: () => '',
      confirmAction: options => { confirmation = options; return false; },
      confirmDelete: (message, confirmLabel) => { confirmation = { message, confirmLabel, permanent: true }; return false; },
      api: async () => ({
        viewer: { canCreateEvents: canAdd },
        events: [{ id: 1, name: 'Announcement', date, city: 'Moscow', venue: 'Club', participantLimit: 32, entryFee: 1000,
          tournamentCreated, viewer: { canEdit, canDelete, canCreateTournament } }]
      })
    });
    assert.equal(container.innerHTML.includes('data-calendar-add'), canAdd, JSON.stringify(user));
    assert.equal(container.innerHTML.includes('data-calendar-edit='), canEdit);
    assert.equal(container.innerHTML.includes('data-calendar-delete='), canDelete);
    assert.equal(container.innerHTML.includes('calendarEvent=1'), canCreateTournament);
    if (canDelete) {
      const label = tournamentCreated ? 'calendar.removeFromCalendar' : 'common.delete';
      assert.ok(container.innerHTML.includes(`>${label}</button>`));
      await remove.onclick();
      assert.equal(confirmation.confirmLabel, label);
      assert.equal(confirmation.message, tournamentCreated ? 'calendar.confirmHideTournament' : 'calendar.confirmDelete');
      assert.equal(Boolean(confirmation.permanent), !tournamentCreated);
    }
  }
});

const december = [
  {id:1, city:'Тбилиси'},
  {id:2, city:'', address:'Москва, «Единорог»', tournamentType:'teams'},
  {id:3, city:'', address:'Москва, «Единорог»'},
  {id:4, city:'', address:'СПБ, Hobby Games'},
  {id:5, city:'', address:'Г. Нижний Новгород, Клуб БАЗА'},
  {id:6, city:'', address:'Клуб CrossWorlds, г. Красноармейск, мкр. Северный'}
].map(e=>({date:'2026-12-06',name:'Cup',venueMode:'irl',tournamentType:'solo',...e}));

async function mountCities(events, fetch = async () => ({
  ok:true, json:async () => require('../../public/cities/cities.json')
}), mobile = false, locationSearch = '?calendarMonth=2026-12&calendarEvent=999') {
  const source = fs.readFileSync(path.join(__dirname,'../../public/calendar.js'),'utf8');
  const sandbox = {
    module:{exports:{}}, URLSearchParams, fetch, AbortSignal,
    location:{search:locationSearch},
    Date:class extends Date {
      constructor(...args) { super(...(args.length ? args : [2026,11,31,0,15])); }
    },
    document:{querySelectorAll:()=>[]}, matchMedia:()=>({matches:mobile})
  };
  require('node:vm').runInNewContext(source,sandbox);
  const input = {addEventListener(type,fn){ this[type]=fn; }};
  const search = {focus(){},setSelectionRange(){}};
  const next = {dataset:{calendarMonth:'1'}};
  const today = {}, day = {dataset:{calendarDate:'2026-12-01'}};
  const host = {
    isConnected:true, querySelectorAll:selector=>({
      '[data-calendar-month]':[next], '[data-calendar-today]':[today], '[data-calendar-date]':[day]
    })[selector] || [],
    querySelector:selector=>selector==='[name="calendarCityFilter"]'?input:selector==='#calendar-search'?search:null
  };
  let items, selected;
  await sandbox.module.exports.mount(host, {
    isCurrent:()=>true, t:key=>key, escapeHtml:String, locale:()=>'ru',
    api:async url=>({events:typeof events==='function'?events(url):events}), wireComboFields:()=>{}, providerLogoUrl:()=>'',
    comboField(label,name,key,value,placeholder,options) {
      if(name==='calendarCityFilter') { items=Array.from(options.items); selected=value; }
      return '';
    }
  });
  return {
    get html() { return host.innerHTML; },
    async today() { today.onclick(); await new Promise(resolve=>setImmediate(resolve)); },
    async firstDay() { day.onclick(); await new Promise(resolve=>setImmediate(resolve)); },
    get items() { return items; },
    search(value) {
      search.oninput({target:{value,selectionStart:value.length}});
      return host.innerHTML;
    },
    get selected() { return selected; },
    async nextMonth() { next.onclick(); await new Promise(resolve=>setImmediate(resolve)); },
    select(value) {
      input.value=value;
      input.change();
      return Array.from(host.innerHTML.matchAll(/data-calendar-event="(\d+)"/g), m=>Number(m[1]));
    }
  };
}

test('December 31 opens on January 5 across screen sizes, with the past still accessible by date', async()=>{
  const past = {id:1,date:'2026-12-01',name:'Old cup',city:'Тбилиси'};
  const future = [{id:2,date:'2027-01-05',name:'New cup',city:'Москва'},
    {id:3,date:'2027-03-03',name:'Spring cup',city:'Ереван'}];
  for (const mobile of [false,true]) {
    const picker=await mountCities(url=>url.includes('upcoming=1')?[past,...future]:[past],undefined,mobile,'');
    assert.match(picker.html,/id="calendar-day-2027-01-05"/);
    assert.doesNotMatch(picker.html,/Old cup/);
    assert.deepEqual(picker.items.map(i=>i.label),['Ереван','Москва']);
    assert.deepEqual(picker.select(''),[2,3]);
    assert.deepEqual(picker.select('Ереван'),[3]);
    picker.select('');
    await picker.firstDay();
    assert.match(picker.html,/data-calendar-event="1"/);
    assert.doesNotMatch(picker.html,/data-calendar-event="2"/);
    await picker.today();
    assert.deepEqual(picker.select(''),[2,3]);
  }
});

test('upcoming includes the local calendar day and continues past the end of the year', async()=>{
  const picker=await mountCities([
    {id:1,date:'2026-12-30',name:'Yesterday'}, {id:2,date:'2026-12-31',name:'Today'},
    {id:3,date:'2027-01-05',name:'January'}
  ],undefined,true,'');
  assert.deepEqual(picker.select(''),[2,3]);
  assert.match(picker.search('January'),/data-calendar-event="3"/);
  assert.doesNotMatch(picker.search('Yesterday'),/data-calendar-event=/);
});

test('a phone search lists matches for the whole month even when the selected day is empty', async()=>{
  const picker=await mountCities(url=>url.endsWith('2027-01')?[
    {id:7,date:'2027-01-04',name:'January Clash',city:'Москва'},
    {id:8,date:'2027-01-06',name:'Other event',city:'Ереван'}
  ]:[],undefined,true);
  await picker.nextMonth();
  const html=picker.search('January');
  assert.match(html,/data-calendar-scope="month" aria-pressed="true"/);
  assert.match(html,/data-calendar-event="7"/);
  assert.doesNotMatch(html,/data-calendar-event="8"/);
});

test('calendar city picker and event list agree for explicit cities and IRL addresses', async()=>{
  const picker=await mountCities(december);
  assert.deepEqual(picker.items.map(i=>i.label),
    ['Красноармейск','Москва','Нижний Новгород','Санкт-Петербург','Тбилиси']);
  assert.match(picker.items.find(i=>i.label==='Москва').search,/Moscow/);
  assert.deepEqual(picker.select('Москва'),[2,3]);
  assert.deepEqual(picker.select('Санкт-Петербург'),[4]);
  assert.deepEqual(picker.select('Тбилиси'),[1]);
  assert.deepEqual(picker.select(''),[1,2,3,4,5,6]);
  assert.equal(december[1].city,'');
});

test('calendar text search includes addresses and still combines with tournament type',()=>{
  const matches=filterEvents(december,{search:' МОСКВА ',city:'',type:'team'});
  assert.deepEqual(matches.map(e=>e.id),[2]);
});

test('explicit city wins, equivalent spellings match, and unrelated addresses stay unclassified',async()=>{
  const picker=await mountCities([
    {id:1,city:'Орёл',address:'Москва, клуб'},
    {id:2,city:' ОРЕЛ '},
    {id:3,city:'',address:'Московская улица, 7'},
    {id:4,city:'',address:'Клуб, Земляной Вал, 52'},
    {id:5,city:'',address:'Москва, клуб',venueMode:'tts'},
    {id:6,city:'',address:'Москва, г. Казань'}
  ].map(e=>({date:'2026-12-01',name:'Cup',venueMode:'irl',...e})));
  assert.equal(picker.items.length,1);
  assert.deepEqual(picker.select('орёл'),[1,2]);
  assert.deepEqual(picker.select('Москва'),[]);
  assert.equal(picker.select('').length,6);
});

test('unavailable dictionary keeps explicit cities, address search and the monthly list usable',async()=>{
  const picker=await mountCities(december,async()=>{throw Error('offline');});
  assert.deepEqual(picker.items.map(i=>i.label),['Тбилиси']);
  assert.deepEqual(picker.select('Тбилиси'),[1]);
  assert.equal(picker.select('').length,6);
  assert.equal(filterEvents(december,{search:'Единорог',city:'',type:''}).length,2);
});

test('month navigation refreshes options, preserves the active filter and reuses the dictionary',async()=>{
  let requests=0;
  const picker=await mountCities(url=>url.endsWith('2026-12')?december:[
    {id:7,date:'2027-01-02',name:'Cup',city:'Ереван'},
    {id:8,date:'2027-01-02',name:'Cup',venueMode:'irl',address:'Москва, клуб'}
  ],async()=>{
    requests++;
    return {ok:true,json:async()=>require('../../public/cities/cities.json')};
  });
  picker.select('Москва');
  await picker.nextMonth();
  assert.equal(requests,1);
  assert.equal(picker.selected,'Москва');
  assert.deepEqual(picker.items.map(i=>i.label),['Ереван','Москва']);
  assert.deepEqual(picker.select('Москва'),[8]);
  assert.deepEqual(picker.select(''),[7,8]);
});
