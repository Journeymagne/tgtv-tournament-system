(function (root) {
  'use strict';
  const dateKey = date => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  const parseDate = value => new Date(`${value}T12:00:00`);
  function monthDays(month) {
    const first = parseDate(`${month}-01`), offset = (first.getDay()+6)%7;
    const count = Math.ceil((offset+new Date(first.getFullYear(),first.getMonth()+1,0).getDate())/7)*7;
    return Array.from({ length:count }, (_,i)=>dateKey(new Date(first.getFullYear(),first.getMonth(),1-offset+i)));
  }
  const normalizeText = value => String(value ?? '').trim().normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g,'е');
  function cityKey(value) {
    const key = normalizeText(value);
    return key === 'спб' ? 'санкт-петербург' : key;
  }
  function addressCity(event, cities) {
    if (event.venueMode !== 'irl' || !event.address) return '';
    // Match whole address components only. A street or club name is not a city prefix.
    const matches = new Set();
    for (const part of event.address.split(/[,;\n]/)) {
      const name = part.trim().replace(/^(?:г\.\s*|город\s+)/iu,'');
      const city = cities.get(cityKey(name));
      if (city) matches.add(city.name);
    }
    return matches.size === 1 ? matches.values().next().value : '';
  }
  function indexMonth(rows, catalog) {
    const cities = new Map();
    for (const city of catalog) {
      if (typeof city?.name === 'string' && city.name.trim()) cities.set(cityKey(city.name), city);
    }
    // Keep the editor's original city and address untouched.
    const events = rows.map(event => ({
      ...event, filterCity: event.city?.trim() || addressCity(event, cities)
    }));
    const names = events.map(event => event.filterCity).filter(Boolean);
    const entries = [...new Set(names.map(cityKey))].map(key => cities.get(key)).filter(Boolean);
    return { events, entries };
  }
  function filterEvents(events, filters) {
    const needle = normalizeText(filters.search), city = cityKey(filters.city);
    return events.filter(e=>(!city||cityKey(e.filterCity || e.city)===city)&&(!filters.type||
      (['individual','team'].includes(filters.type)?(e.participantMode||(e.tournamentType==='solo'?'individual':'team'))===filters.type:e.tournamentType===filters.type))&&
      (!needle||normalizeText([e.name,e.filterCity || e.city,e.venue,e.address].join(' ')).includes(needle)));
  }
  function cityItems(catalog = [], extra = []) {
    const items = new Map();
    for (const name of extra) if(typeof name==='string' && name.trim())items.set(cityKey(name),{value:name,label:name,search:name});
    for (const city of catalog) {
      if(!city||typeof city.name!=='string'||!city.name.trim())continue;
      const existing=items.get(cityKey(city.name));
      items.set(cityKey(city.name),{value:existing?.value||city.name,label:existing?.label||city.name,search:[city.name,city.search,city.name==='Санкт-Петербург'?'СПб':'',existing?.search].filter(Boolean).join(' ')});
    }
    return [...items.values()].sort((a,b)=>a.label.localeCompare(b.label,'ru'));
  }
  let cityCatalogPromise = null;
  function loadCityCatalog() {
    if(!cityCatalogPromise)cityCatalogPromise=fetch('/cities/cities.json?v=1', {signal:globalThis.AbortSignal?.timeout?.(4000)}).then(response=>{
      if(!response.ok)throw Error('City dictionary unavailable');
      return response.json();
    }).then(data=>{
      if (!Array.isArray(data)) throw Error('Invalid city dictionary');
      return data;
    }).catch(()=>{cityCatalogPromise=null;return [];});
    return cityCatalogPromise;
  }
  function cityField(name, value, catalog, extra = [], optional = false) {
    return ctx.comboField(tr('city'),name,'calendarCities',value,
      optional&&name==='calendarCityFilter'?tr('allCities'):ctx.t('tournaments.combo.defaultPlaceholder'),
      {items:cityItems(catalog,extra),valueMode:'label',optional});
  }
  function calendarActions(viewer = {}, eventViewer = {}) {
    return { create: viewer.canCreateEvents === true, createTournament: eventViewer.canCreateTournament === true,
      edit: eventViewer.canEdit === true, remove: eventViewer.canDelete === true };
  }
  let host, ctx, request = 0, loading = false, error = '';
  let viewer = {}, editor = null, openingEditor = false;
  let monthCatalog = [];
  let events = [], selectedId, selectedDate, month, scope, upcomingFrom;
  let filters = { search:'',city:'',type:'' }, filtersOpen = false;
  const active = () => host?.isConnected && ctx?.isCurrent();
  const tr = (key, params) => ctx.t(`calendar.${key}`,params);
  const esc = value => ctx.escapeHtml(String(value??''));
  const fmt = (value, options) => new Intl.DateTimeFormat(ctx.locale(),options).format(parseDate(value));
  const fee = event => event.entryFee==null ? tr('feePending') : Number(event.entryFee) === 0 ? tr('free') : new Intl.NumberFormat(ctx.locale(),{ style:'currency',currency:'RUB',minimumFractionDigits:0 }).format(event.entryFee);
  const capacity = event => event.participantLimit==null ? tr('capacityPending') : tr('players',{count:event.participantLimit});
  const title = event => event.name || ctx.t('tournaments.list.untitled');
  const removalLabel = event => event.tournamentCreated ? tr('removeFromCalendar') : ctx.t('common.delete');
  const place = event => [event.city,event.venue].filter(Boolean).join(' · ') || event.address || tr(event.venueMode==='tts'?'online':'locationPending');
  const eventMode = e => e?.participantMode || (e?.tournamentType && e.tournamentType!=='solo'?'team':'individual');
  const eventSize = e => e?.teamSize || (e?.tournamentType==='pairs'?2:3);
  const type = e => ctx.t('tournaments.participantMode.'+eventMode(e));
  const eventClass = event => `calendar-format-${eventMode(event)}${event.isParticipant?' calendar-my-event':''}`;
  const participationBadge = event => event.isParticipant ? `<span class="calendar-participation"><span aria-hidden="true">✓</span> ${tr('participating')}</span>` : '';
  const eventBadges = event => `<span class="calendar-event-badges"><span class="status calendar-format-label">${type(event)}</span>${participationBadge(event)}${event.tournament?.classifiedOnly ? window.KTEntityLinks.classifiedBadge(ctx.locale()) : ""}</span>`;
  function formatDetails(event) {
    return `<div><dt>${tr('rounds')}</dt><dd>${event.swissRoundCount??3}</dd></div>${eventMode(event)==='team'?`<div><dt>${tr('teamSize')}</dt><dd>${eventSize(event)}</dd></div>`:''}`;
  }
  function formatFields(event) {
    const mode=eventMode(event), size=eventSize(event);
    return `<div class="calendar-form-grid"><div class="field"><label for="calendar-edit-mode">${ctx.t('admin.tournament.field.participantMode')}</label><select id="calendar-edit-mode" name="participantMode">${['individual','team'].map(value=>`<option value="${value}" ${mode===value?'selected':''}>${ctx.t('tournaments.participantMode.'+value)}</option>`).join('')}</select></div><div class="field"><label for="calendar-edit-rounds">${tr('rounds')}</label><input id="calendar-edit-rounds" name="swissRoundCount" type="number" min="1" max="2147483647" step="1" required value="${event?.swissRoundCount??3}"></div></div><div class="field" data-calendar-team-size ${mode==='team'?'':'hidden'}><label for="calendar-edit-team-size">${tr('teamSize')}</label><select id="calendar-edit-team-size" name="teamSize" ${mode==='team'?'':'disabled'}>${[2,3].map(value=>`<option value="${value}" ${size===value?'selected':''}>${value}</option>`).join('')}</select></div>`;
  }
  function showUpcoming() {
    scope = 'upcoming';
    upcomingFrom = dateKey(new Date());
    selectedDate = upcomingFrom;
    month = selectedDate.slice(0,7);
    selectedId = null;
  }
  const dayChanged = () => scope==='upcoming' && upcomingFrom!==dateKey(new Date());
  function listEvents() {
    return events.filter(e=>scope==='upcoming' ? e.date>=upcomingFrom : e.date.slice(0,7)===month);
  }
  const small = () => matchMedia('(max-width: 760px)').matches;
  const selected = () => filterEvents(listEvents(),filters).find(e=>e.id===selectedId);

  function monthMarkup() {
    const list = filterEvents(events,filters), today = dateKey(new Date());
    return `<section class="card panel calendar-month"><div class="panel-header"><h3>${esc(fmt(`${month}-01`,{month:'long',year:'numeric'}))}</h3><div class="row-actions"><button type="button" class="small-button" data-calendar-month="-1" aria-label="${tr('previousMonth')}">‹</button><button type="button" class="small-button" data-calendar-month="1" aria-label="${tr('nextMonth')}">›</button></div></div><div class="calendar-weekdays" aria-hidden="true">${Array.from({length:7},(_,i)=>`<span>${esc(new Intl.DateTimeFormat(ctx.locale(),{weekday:'short'}).format(new Date(2026,10,2+i)))}</span>`).join('')}</div><div class="calendar-dates">${monthDays(month).map(date=>{
      const dayEvents = list.filter(e=>e.date===date), has = dayEvents.length>0, mine = dayEvents.some(e=>e.isParticipant);
      const modes = ['individual','team'].filter(mode=>dayEvents.some(e=>eventMode(e)===mode));
      return `<button type="button" class="calendar-date ${date.slice(0,7)!==month?'outside':''} ${has?'has-events':''} ${mine?'calendar-my-date':''} ${date===today?'today':''} ${date===selectedDate?'active':''}" data-calendar-date="${date}" aria-pressed="${date===selectedDate}" ${date===today?'aria-current="date"':''} aria-label="${esc(fmt(date,{day:'numeric',month:'long'}))}${has?' · '+tr('hasEvents'):''}${mine?' · '+tr('participating'):''}"><span>${parseDate(date).getDate()}</span>${mine?'<span class="calendar-date-check" aria-hidden="true">✓</span>':''}<span class="calendar-date-dots" aria-hidden="true">${modes.map(mode=>`<i class="calendar-dot calendar-format-${mode}"></i>`).join('')}</span></button>`;
    }).join('')}</div><div class="calendar-month-footer"><div class="calendar-legend">${['individual','team'].map(mode=>`<span class="calendar-format-${mode}"><i class="calendar-dot" aria-hidden="true"></i>${ctx.t('tournaments.participantMode.'+mode)}</span>`).join('')}${ctx.user?`<span class="calendar-legend-mine"><span aria-hidden="true">✓</span> ${tr('participating')}</span>`:''}</div><button type="button" class="ghost-button" data-calendar-today>${tr('today')}</button></div></section>`;
  }

  function organizerLink(event) {
    if (event.provider) return ctx.eventProviderLink(event.provider, { inline: true });
    const organizer = event.organizer;
    if (!organizer?.name || !Number.isSafeInteger(organizer.id) || organizer.id < 1) return '';
    return `<a class="text-link-button" href="/tournament#/players/${organizer.id}" data-app-link data-app-route>${esc(organizer.name)}</a>`;
  }

  function eventClock(event) {
    if (!event.time) return tr('timePending');
    const zone = event.timeZone === 'Europe/Moscow' ? (ctx.locale() === 'ru' ? 'МСК' : 'MSK') : event.timeZone;
    return [event.time, zone].filter(Boolean).join(' ');
  }

  function eventRow(event) {
    const organizer = organizerLink(event);
    return `<article class="row-card calendar-event-row ${eventClass(event)} ${event.id===selectedId?'active':''}">
      <span class="calendar-event-line">${eventBadges(event)}<span class="muted">${esc(eventClock(event))}</span></span>
      <button type="button" class="calendar-event-title" data-calendar-event="${event.id}" aria-pressed="${event.id===selectedId}">${esc(title(event))}</button>
      <div class="calendar-event-meta">
        <span class="calendar-event-location">${esc(place(event))}</span>
        ${organizer ? `<span class="calendar-organizer">${ctx.t('providers.role.organizer')} · ${organizer}</span>` : ''}
      </div>
      <span class="calendar-event-line calendar-event-footer"><span>${capacity(event)}</span><b>${esc(fee(event))}</b></span>
    </article>`;
  }

  function details(event, dialog = false) {
    if (!event) return `<section class="card panel calendar-details"><p class="empty">${tr('selectEvent')}</p></section>`;
    let action = '';
    const organizer = organizerLink(event);
    const actions = calendarActions(viewer, event.viewer);
    if (event.tournament) {
      const href = `/tournaments/${encodeURIComponent(event.tournament.slug)}`;
      action = `<a href="${href}" class="primary-button">${tr('openTournament')}</a>`;
    } else if (event.tournamentCreated) action = `<p class="muted">${tr('tournamentPending')}</p>`;
    else if (actions.createTournament) action = `<a class="primary-button" target="_blank" rel="noopener" href="/tournament?calendarEvent=${event.id}#/administration/tournaments/admin/create">${tr('createTournament')} ↗</a>`;
    return `<article class="${dialog?'calendar-dialog-details':'card panel calendar-details'} ${eventClass(event)}">${poster(event)}<div class="panel-header"><div><p class="profile-label">${tr('event')}</p><h3 ${dialog?'id="calendar-event-dialog-title"':''}>${esc(title(event))}</h3></div>${dialog?`<button class="dialog-close-button" type="button" data-calendar-close aria-label="${ctx.t('common.close')}">&times;</button>`:''}</div>${eventBadges(event)}<dl class="calendar-event-fields"><div><dt>${tr('date')}</dt><dd>${esc(fmt(event.date,{day:'numeric',month:'long',year:'numeric'}))}${event.time?' · '+esc(eventClock(event)):''}${event.venueMode==='tts' && event.time && event.startsAt
      ? `<span class="muted">${esc(window.KTUI.tournamentDate(event))}</span>` : ''}</dd></div><div><dt>${tr('city')}</dt><dd>${esc(event.filterCity||event.city||tr('notSpecified'))}</dd></div><div><dt>${tr('venue')}</dt><dd>${esc(event.venue||(!event.address?tr(event.venueMode==='tts'?'online':'locationPending'):''))}${event.address?`<span class="muted">${esc(event.address)}</span>`:''}</dd></div><div><dt>${tr('tournamentType')}</dt><dd>${type(event)}</dd></div>${formatDetails(event)}<div><dt>${tr('participantLimit')}</dt><dd>${capacity(event)}</dd></div><div><dt>${tr('entryFee')}</dt><dd>${esc(fee(event))}</dd></div>
      ${organizer ? `<div><dt>${ctx.t('providers.role.organizer')}</dt><dd class="calendar-organizer">${organizer}</dd></div>` : ''}
    </dl><div class="row-actions calendar-detail-actions">${action}</div>${actions.edit?`<div class="row-actions calendar-admin-actions">
      <button class="small-button" data-calendar-edit="${event.id}" type="button">${ctx.t('common.edit')}</button>
      ${actions.remove?`<button class="danger-button" data-calendar-delete="${event.id}" type="button">${removalLabel(event)}</button>`:''}
    </div>`:''}</article>`;
  }

  function poster(event) {
    const ownPoster = /^\/api\/tournament-logos\/\d+$/.test(event.posterUrl || '') ? event.posterUrl : '';
    const fallback = ctx.providerLogoUrl(event.provider);
    const src = ownPoster || fallback;
    if (!src) return '';
    return `<a class="calendar-poster" href="${esc(src)}" target="_blank" rel="noopener" aria-label="${tr('openPoster')}"><img src="${esc(src)}" data-calendar-poster="${ownPoster ? esc(fallback) : ''}" alt="${esc(tr('posterAlt',{name:event.name}))}" decoding="async"></a>`;
  }

  function render() {
    if (!active()) return;
    // Keep keyboard focus through both the loading and loaded renders.
    const focused = document.activeElement;
    const control = focused && host.contains(focused) && ['month','date','today','scope','filters','event']
      .map(key => 'data-calendar-' + key).find(attr => focused.hasAttribute(attr));
    const available = listEvents();
    const cities = new Set(available.map(e=>cityKey(e.filterCity)));
    const catalog = monthCatalog.filter(city=>cities.has(cityKey(city.name)));
    const list = filterEvents(available,filters);
    const visible = small() && scope==='day' ? list.filter(e=>e.date===selectedDate) : list;
    const byDate = new Map();
    for (const event of visible) {
      if (!byDate.has(event.date)) byDate.set(event.date,[]);
      byDate.get(event.date).push(event);
    }
    const heading = tr(scope==='upcoming'?'upcomingEvents':'events');
    const tabs = ['upcoming','day','month'].map(value=>{
      const active = value===scope;
      return `<button type="button" class="tab ${active?'active':''}" data-calendar-scope="${value}" aria-pressed="${active}">${tr(value)}${active?`<span>${visible.length}</span>`:''}</button>`;
    }).join('');
    const currentYear = String(new Date().getFullYear());
    const groups = [...byDate].map(([date,rows])=>{
      const label = fmt(date,{weekday:'long',day:'numeric',month:'long',year:date.startsWith(currentYear)?undefined:'numeric'});
      return `<section class="calendar-date-group" id="calendar-day-${date}"><h4>${esc(label)}</h4>${rows.map(eventRow).join('')}</section>`;
    }).join('');
    host.innerHTML = `<section class="card panel calendar-header"><div class="panel-header"><div><h2>${tr('title')}</h2><p class="muted">${tr('intro')}</p></div><button type="button" class="small-button" data-calendar-subscribe>${tr('subscribe')}</button>${calendarActions(viewer).create?`<button class="primary-button" type="button" data-calendar-add>${tr('add')}</button>`:''}</div><p class="message error" role="alert" data-calendar-main-error hidden></p><div class="calendar-search-row"><div class="field"><label for="calendar-search">${tr('search')}</label><input id="calendar-search" type="search" maxlength="120" value="${esc(filters.search)}" placeholder="${tr('searchPlaceholder')}"></div><button class="small-button calendar-filter-toggle" type="button" data-calendar-filters aria-expanded="${filtersOpen}" aria-controls="calendar-filter-fields">${tr('filters')}${filters.city||filters.type?' ·':''}</button></div><div id="calendar-filter-fields" class="calendar-filter-fields ${filtersOpen?'is-open':''}">${cityField('calendarCityFilter',filters.city,catalog,available.map(e=>e.filterCity),true)}<div class="field"><label for="calendar-type">${tr('tournamentType')}</label><select id="calendar-type"><option value="">${tr('allTypes')}</option>${['individual','team'].map(value=>`<option value="${value}" ${filters.type===value?'selected':''}>${ctx.t('tournaments.participantMode.'+value)}</option>`).join('')}</select></div></div></section>
      <div class="event-calendar-layout"><div class="calendar-month-column">${monthMarkup()}<p class="field-help calendar-desktop-hint">${tr('monthHint')}</p></div>
      <section class="calendar-event-list" aria-label="${tr('events')}"><div class="calendar-list-header"><h3>${heading} <span class="muted">${visible.length}</span></h3>
        <div class="tabs calendar-scope">${tabs}</div></div>
        ${loading?`<div class="card panel" role="status">${ctx.t('common.loading')}</div>`:error?`<div class="card panel"><p role="alert">${esc(error)}</p><button class="small-button" type="button" data-calendar-retry>${tr('retry')}</button></div>`:
          groups||`<section class="card panel calendar-empty"><h3>${tr(small()&&scope==='day'?'emptyDay':'emptyMonth')}</h3><p class="muted">${tr('emptyHint')}</p>${small()&&scope==='day'?`<button type="button" class="small-button" data-calendar-scope="month">${tr('viewMonth')}</button>`:''}</section>`}</section>
      <aside class="calendar-detail-column">${details(visible.find(e=>e.id===selectedId))}</aside></div><p class="field-help calendar-time-hint">${tr('localTime')}</p>`;
    wire(host);
    if (control) host.querySelector(`[${control}="${focused.getAttribute(control)}"]`)?.focus({preventScroll:true});
  }

  async function load() {
    if (dayChanged()) showUpcoming();
    const token = ++request, target = host, requestedMonth = month;
    const query = scope==='upcoming' ? `month=${upcomingFrom.slice(0,7)}&upcoming=1` : `month=${month}`;
    loading = true; error = ''; events = []; monthCatalog = []; render();
    try {
      const [data, catalog] = await Promise.all([
        ctx.api(`/api/calendar-events?${query}`), loadCityCatalog()
      ]);
      if (token!==request || target!==host || requestedMonth!==month || !active()) return;
      const indexed = indexMonth(data.events, catalog);
      events = indexed.events; monthCatalog = indexed.entries;
      viewer = data.viewer || {};
      const list = filterEvents(listEvents(),filters);
      if (!list.some(e=>e.id===selectedId)) {
        selectedId = (scope==='upcoming' ? list[0] : list.find(e=>e.date===selectedDate))?.id || null;
      }
      await checkEditorPermission();
    } catch (e) { if(token===request && target===host && active()) error=e.message; }
    finally { if(token===request && target===host && active()){loading=false;render();} }
  }

  function closeDialogs() {
    document.querySelectorAll('[data-calendar-dialog]').forEach(d=>{d.close();d.remove();});
  }
  function openDetails(event) {
    closeDialogs();
    const dialog=document.createElement('dialog');
    dialog.className='tiebreaker-help-dialog calendar-event-dialog';dialog.dataset.calendarDialog='';
    dialog.setAttribute('aria-labelledby','calendar-event-dialog-title');
    dialog.innerHTML=`<div class="tiebreaker-help-content">${details(event,true)}</div>`;
    document.body.appendChild(dialog);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    wire(dialog);dialog.showModal();
  }

  async function openSubscription() {
    closeDialogs();
    const dialog = document.createElement('dialog');
    dialog.className = 'tiebreaker-help-dialog calendar-event-dialog';
    dialog.dataset.calendarDialog = '';
    dialog.setAttribute('aria-labelledby', 'calendar-subscription-title');
    dialog.innerHTML = `<div class="tiebreaker-help-content">
      <div class="panel-header"><h3 id="calendar-subscription-title">${tr('subscribe')}</h3>
        <button type="button" class="small-button" data-close>${ctx.t('common.close')}</button></div>
      <div data-content role="status">${ctx.t('common.loading')}</div></div>`;
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    document.body.appendChild(dialog);
    dialog.showModal();
    const content = dialog.querySelector('[data-content]');
    try {
      const {cities, organizers} = await ctx.api('/api/calendar-events/subscriptions');
      if (!dialog.open) return;
      const group = (name, title, options) => !options.length ? '' : `<fieldset>
        <legend>${tr(title)}</legend><div class="subscription-options">${options.map(item => `<label class="checkbox-line">
          <input type="checkbox" name="${name}" value="${esc(item.id)}" ${name==='city' && cityKey(item.id)===cityKey(filters.city)?'checked':''}>
          <span>${esc(item.name)}</span></label>`).join('')}</div></fieldset>`;
      content.removeAttribute('role');
      content.innerHTML = `<form class="calendar-subscription">
        <p class="muted">${tr('subscriptionHint')}</p>
        ${group('city','cities',cities.map(name=>({name,id:name})))}
        ${group('organizer','organizers',organizers)}
        <div class="field"><label for="subscription-url">iCalendar</label><input id="subscription-url" readonly></div>
        <div class="actions"><button type="button" class="primary-button" data-copy>${tr('copyLink')}</button>
        <a class="ghost-button" data-apple>${tr('apple')}</a></div>
        <p class="field-help">${tr('google')}</p></form>`;
      const form = content.querySelector('form'), input = form.querySelector('#subscription-url'), copy = form.querySelector('[data-copy]');
      const refresh = () => {
        const url = new URL('/api/calendar-events/subscription.ics', location.origin);
        url.search = new URLSearchParams(new FormData(form));
        input.value = url.href;
        form.querySelector('[data-apple]').href = url.href.replace(/^https?:/, 'webcal:');
        copy.textContent = tr('copyLink');
      };
      form.onchange = refresh;
      input.onclick = () => input.select();
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(input.value); copy.textContent = tr('linkCopied'); }
        catch { input.focus(); input.select(); }
      };
      refresh();
    } catch (error) { content.textContent = error.message; }
  }

  function applyFilters() {
    if (scope==='day' && (filters.search.trim() || filters.city || filters.type)) scope='month';
    render();
  }

  function wire(root) {
    root.querySelector('[data-calendar-subscribe]')?.addEventListener('click',openSubscription);
    root.querySelectorAll('[data-calendar-poster]').forEach(image => {
      image.onerror = () => {
        const fallback = image.dataset.calendarPoster;
        if (fallback) {
          image.dataset.calendarPoster = '';
          image.src = fallback;
          image.closest('a').href = fallback;
        } else image.closest('a').remove();
      };
    });
    ctx.wireComboFields(root);
    root.querySelectorAll('[data-combo-options="calendarCities"] [data-combo-input]').forEach(input=>input.maxLength=80);
    const cityFilter=root.querySelector('[name="calendarCityFilter"]');
    if(cityFilter)cityFilter.addEventListener('change',()=>{filters.city=cityFilter.value.trim();applyFilters();});
    root.querySelectorAll('[data-calendar-month]').forEach(b=>b.onclick=()=>{
      const d=parseDate(month+'-01');d.setMonth(d.getMonth()+Number(b.dataset.calendarMonth));
      if(d.getFullYear()<2000||d.getFullYear()>2099)return;
      scope='month';month=dateKey(d).slice(0,7);selectedDate=dateKey(d);selectedId=null;load();
    });
    root.querySelectorAll('[data-calendar-today]').forEach(b=>b.onclick=()=>{
      showUpcoming();load();
    });
    root.querySelectorAll('[data-calendar-date]').forEach(b=>b.onclick=()=>{
      const date=b.dataset.calendarDate;scope='day';selectedDate=date;selectedId=filterEvents(events,filters).find(e=>e.date===date)?.id||null;
      if(month!==date.slice(0,7)){month=date.slice(0,7);load();return;}
      render();
      if(!small())host.querySelector(`#calendar-day-${date}`)?.scrollIntoView({block:'nearest'});
    });
    root.querySelectorAll('[data-calendar-event]').forEach(b=>b.onclick=()=>{
      selectedId=Number(b.dataset.calendarEvent);const event=selected();selectedDate=event.date;month=event.date.slice(0,7);render();if(matchMedia('(max-width: 1350px)').matches)openDetails(event);
    });
    root.querySelectorAll('[data-calendar-scope]').forEach(b=>b.onclick=()=>{
      if (b.dataset.calendarScope==='upcoming') { showUpcoming(); load(); return; }
      scope=b.dataset.calendarScope;render();
    });
    root.querySelector('[data-calendar-filters]')?.addEventListener('click',()=>{filtersOpen=!filtersOpen;render();});
    root.querySelector('[data-calendar-retry]')?.addEventListener('click',load);
    const input=root.querySelector('#calendar-search');
    if(input)input.oninput=e=>{const pos=e.target.selectionStart;filters.search=e.target.value;applyFilters();const field=host.querySelector('#calendar-search');field.focus();field.setSelectionRange(pos,pos);};
    ['city','type'].forEach(name=>{const input=root.querySelector('#calendar-'+name);if(input)input.onchange=e=>{filters[name]=e.target.value;applyFilters();};});
    root.querySelectorAll('[data-calendar-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
    root.querySelector('[data-calendar-add]')?.addEventListener('click',event=>editEvent(null,'',event.currentTarget));
    root.querySelectorAll('[data-calendar-edit]').forEach(b=>{const event=events.find(e=>e.id===Number(b.dataset.calendarEdit));b.onclick=()=>{if(event)editEvent(event,'',b);};});
    root.querySelectorAll('[data-calendar-delete]').forEach(b=>{
      const event=events.find(e=>e.id===Number(b.dataset.calendarDelete));
      b.onclick=async()=>{
      if(!event)return;
      const confirmLabel = removalLabel(event);
      const accepted = event.tournamentCreated
        ? await ctx.confirmAction({title:confirmLabel, message:tr('confirmHideTournament',{name:event.name}), confirmLabel})
        : await ctx.confirmDelete(tr('confirmDelete',{name:event.name}),confirmLabel);
      if(!accepted)return;
      b.disabled=true;
      try{await ctx.api(`/api/admin/calendar-events/${event.id}`,{method:'DELETE'});closeDialogs();selectedId=null;await load();}
      catch(e){if([401,403,404].includes(e.status)){closeDialogs();await load();showCalendarError(ctx.t('providers.permissionLost'));return;}let message=root.querySelector('[data-calendar-action-error]');if(!message){message=document.createElement('p');message.dataset.calendarActionError='';message.setAttribute('role','alert');b.parentElement.after(message);}message.textContent=e.message;b.disabled=false;}
    };});
  }

  function showCalendarError(message) {
    const target = host?.querySelector('[data-calendar-main-error]');
    if (target) { target.hidden = false; target.textContent = message; }
  }

  async function checkEditorPermission() {
    const current = editor;
    if (!current || current.locked) return;
    if (current.event) {
      if ((scope==='upcoming' || current.event.date?.slice(0, 7) === month) &&
          !calendarActions(viewer, events.find(event => event.id === current.event.id)?.viewer).edit) current.lock();
      return;
    }
    if (!calendarActions(viewer).create) { current.lock(); return; }
    try {
      await ctx.refreshIdentity();
      const picker = await ctx.eventProviderOptions(current.preferred);
      if (editor !== current) return;
      const select = current.form.elements.providerId;
      if (!picker.options.some(option => option.value === select.value)) current.lock();
      else for (const option of Array.from(select.options)) {
        if (!picker.options.some(item => item.value === option.value)) option.remove();
      }
    } catch (error) {
      if (editor === current && [401,403,404].includes(error.status)) current.lock();
    }
  }

  async function editEvent(event, preferred = '', opener = null) {
    if (openingEditor) return;
    const target = host;
    openingEditor = true;
    let catalog, picker;
    try {
      [catalog, picker] = await Promise.all([loadCityCatalog(), event ? null : ctx.eventProviderOptions(preferred)]);
      if (!active() || target !== host) return;
      if (!event && !picker.options.length) { showCalendarError(ctx.t('providers.permissionLost')); return; }
    } catch (error) {
      if (active() && target === host) showCalendarError(error.message);
      return;
    } finally {
      openingEditor = false;
    }
    closeDialogs();const dialog=document.createElement('dialog');
    dialog.className='tiebreaker-help-dialog administration-dialog calendar-edit-dialog';dialog.dataset.calendarDialog='';dialog.setAttribute('aria-labelledby','calendar-edit-title');
    const field=(name,label,attrs,value)=>`<div class="field"><label for="calendar-edit-${name}">${tr(label)}</label><input id="calendar-edit-${name}" name="${name}" ${attrs} value="${esc(value)}"></div>`;
    dialog.innerHTML=`<form class="tiebreaker-help-content"><div class="panel-header"><h3 id="calendar-edit-title">${event?ctx.t('common.edit'):tr('add')}</h3><button type="button" class="dialog-close-button" data-calendar-close aria-label="${ctx.t('common.close')}">&times;</button></div>${event ? ctx.eventProviderLink(event.provider) : ctx.providerEventField(picker, 'calendar-edit-provider', 'providers.event.personalCalendar')}${field('name','name',`${event?.autoCreated?'':'required'} maxlength="120"`,event?.name||'')}<div class="calendar-form-grid">${field('date','date','type="date" min="2000-01-01" max="2099-12-31" required',event?.date||selectedDate)}${field('time','time','type="time"',event?.time||'')}</div>${cityField('city',event?.city||'',catalog,[...events.map(item=>item.city),event?.city].filter(Boolean),!!event?.autoCreated)}${field('venue','venue',`${event?.autoCreated?'':'required'} maxlength="160"`,event?.venue||'')}${field('address','address',`maxlength="${event?.autoCreated?500:300}"`,event?.address||'')}${formatFields(event)}<div class="calendar-form-grid">${field('participantLimit','participantLimit',`type="number" min="2" max="10000" step="1" placeholder="${esc(tr('capacityPending'))}" aria-describedby="calendar-pending-hint"`,event?.participantLimit??'')}${field('entryFee','feeRubles',`type="number" min="0" max="1000000" step="0.01" placeholder="${esc(tr('feePending'))}" aria-describedby="calendar-pending-hint"`,event?.entryFee??'')}</div><p class="field-help" id="calendar-pending-hint">${tr('pendingHint')}</p><p class="field-help">${tr('capacityHint')}</p>${event?.tournamentCreated?`<p class="field-help">${tr('editLinkedHint')}</p>`:''}<p data-calendar-form-error role="alert"></p><div class="row-actions"><button type="button" class="small-button" data-calendar-close>${ctx.t('common.cancel')}</button><button type="submit" class="primary-button">${ctx.t('common.save')}</button></div></form>`;
    document.body.appendChild(dialog);
    const form=dialog.querySelector('form');
    const submit=form.querySelector('[type=submit]');
    const current={event,preferred,form,locked:false,lock(){
      this.locked=true;
      submit.disabled=true;
      form.querySelector('[data-calendar-form-error]').textContent=ctx.t('providers.permissionLost');
    }};
    editor=current;
    dialog.addEventListener('close',()=>{
      if(editor===current)editor=null;
      dialog.remove();
      if(active()&&host===target)(opener?.isConnected?opener:host.querySelector('[data-calendar-add], #calendar-search'))?.focus();
    },{once:true});
    wire(dialog);
    const capacity=form.elements.participantLimit;
    const updateCapacity=()=>{
      const team=form.elements.participantMode.value==='team', size=Number(form.elements.teamSize.value);
      form.querySelector('[data-calendar-team-size]').hidden=!team;
      form.elements.teamSize.disabled=!team;
      capacity.min=String(team?size:event?.autoCreated?1:2);capacity.max=String(event?.autoCreated?2147483647*(team?size:1):10000);
    };
    form.elements.participantMode.addEventListener('change',updateCapacity);
    form.elements.teamSize.addEventListener('change',updateCapacity);updateCapacity();
    form.onsubmit=async e=>{
      e.preventDefault();
      if(submit.disabled)return;
      submit.disabled=true;
      const body=Object.fromEntries(new FormData(form));
      if(event)body.expectedUpdatedAt=event.updatedAt;
      else {
        if(body.providerId)body.providerId=Number(body.providerId);
        else delete body.providerId;
        body.calendarTimeZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
      }
      try{
        const data=await ctx.api('/api/admin/calendar-events'+(event?'/'+event.id:''),{method:event?'PATCH':'POST',body});
        scope='day';selectedId=data.event.id;selectedDate=data.event.date;month=selectedDate.slice(0,7);filters={search:'',city:'',type:''};dialog.close();await load();
      }catch(e){
        if([401,403,404].includes(e.status)){current.lock();await load();return;}
        form.querySelector('[data-calendar-form-error]').textContent=e.message;
        submit.disabled=current.locked;
      }
    };
    dialog.showModal();
  }

  async function mount(container, options) {
    host=container;ctx=options;closeDialogs();
    const query=new URLSearchParams(location.search);
    const requestedId=Number(query.get('calendarEvent'));
    const requestedMonth=query.get('calendarMonth');
    const preselect=Number.isSafeInteger(requestedId)&&requestedId>0;
    showUpcoming();
    if(preselect){
      scope='month';
      if(/^(?:20\d\d)-(?:0[1-9]|1[0-2])$/.test(requestedMonth||''))month=requestedMonth;
      selectedId=requestedId;
      filters={search:'',city:'',type:''};
    }
    await load();
    if(!active()||host!==container)return;
    if(preselect&&selected()?.id===requestedId){
      const event=selected();selectedDate=event.date;render();
      if(matchMedia('(max-width: 1350px)').matches)openDetails(event);
    }
    const preferred=query.get('provider');
    if(preferred){
      ctx.clearPreferredProvider();
      if(calendarActions(viewer).create)await editEvent(null,preferred);
      else showCalendarError(ctx.t('providers.permissionLost'));
    }
  }
  function unmount() {
    if (!host) return;
    host = null;
    closeDialogs();
  }

  if(typeof window!=='undefined') {
    const onResize=()=>{if(active())render();};
    matchMedia('(max-width: 760px)').addEventListener('change',onResize);
    window.addEventListener('hashchange',()=>{if(!active())closeDialogs();});
    window.addEventListener('focus',()=>{if(active())load();});
    window.setInterval(()=>{if(active()&&!document.hidden&&(editor||dayChanged()))void load();},15000);
  }
  const api={mount,unmount,monthDays,filterEvents,cityItems,calendarActions};
  if(typeof module!=='undefined')module.exports={...api,cityKey,indexMonth};
  else root.TGTV_CALENDAR=api;
})(typeof window==='undefined'?globalThis:window);
