const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {
  eventCreationOptions, profileActions, refreshAfterProviderError
} = require('../../public/tournament-providers');
const { calendarActions } = require('../../public/calendar');

const appSource = ['app', 'admin'].map(name => fs.readFileSync(require.resolve(`../../public/${name}`), 'utf8')).join('\n');
function appFunctions(names, expression, bindings = {}) {
  const source = names.map(name => {
    const match = appSource.match(new RegExp(`(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`));
    assert.ok(match, name);
    return match[0];
  }).join('\n');
  return vm.runInNewContext(`${source}\n${expression}`, { URL, URLSearchParams, ...bindings });
}

test('guest can open the organizations tab and read an organization profile', () => {
  const functions = ['hashSegments', 'tournamentSlugFromHash', 'appRouteFromHash', 'publicAppRoute', 'activeTournamentTab'];
  for (const [hash, slug] of [
    ['#/tournaments/organizations', ''],
    ['#/tournaments/organizations/independent-club', 'independent-club']
  ]) {
    const parsed = appFunctions(functions, `const tournamentSlugFromLocation = tournamentSlugFromHash;
      const route = appRouteFromHash(); ({
      tab: activeTournamentTab(route.tournamentsTab, false), slug: route.providerSlug, public: publicAppRoute(route)
    })`, {
      window: { location: { hash } },
      sharedChallengeTokenFromHash: () => ''
    });
    assert.equal(parsed.tab, 'organizations');
    assert.equal(parsed.slug, slug);
    assert.equal(parsed.public, true);
  }
});

test('leagues sit before organizations and open as public standings with a shareable track', () => {
  const hash = '#/tournaments/leagues/autumn?track=org';
  const parsed = appFunctions(['hashSegments', 'tournamentSlugFromHash', 'appRouteFromHash', 'publicAppRoute',
    'activeTournamentTab', 'leagueHash', 'leaguePageUrl', 'tournamentPublicTabs'], `
    const tournamentSlugFromLocation = tournamentSlugFromHash;
    const route = appRouteFromHash();
    ({slug: route.leagueSlug, track: route.leagueTrack, public: publicAppRoute(route),
      hash: leagueHash(route.leagueSlug, route.leagueTrack), tabs: tournamentPublicTabs(activeTournamentTab(route.tournamentsTab, false))})
  `, { window: {location: {hash}}, sharedChallengeTokenFromHash: () => '', t: key => key, adminLabel: ru => ru });
  assert.equal(parsed.slug, 'autumn');
  assert.equal(parsed.track, 'org');
  assert.equal(parsed.public, true);
  assert.equal(parsed.hash, hash);
  assert.match(parsed.tabs, /href="\/tournaments"[\s\S]*?href="\/leagues"[^>]+aria-current="page"[\s\S]*?tournaments\/organizations"/);
});

test('the archive is a tab of the tournament section with its own address', () => {
  const open = pathname => appFunctions(['hashSegments', 'pathSegments', 'tournamentSlugFromHash', 'appRouteFromHash', 'publicAppRoute',
    'activeTournamentTab', 'leaguePageUrl', 'tournamentPublicTabs'], `
    const tournamentSlugFromLocation = tournamentSlugFromHash;
    const route = appRouteFromHash();
    route && ({public: publicAppRoute(route), tab: activeTournamentTab(route.tournamentsTab, false),
      tabs: tournamentPublicTabs(activeTournamentTab(route.tournamentsTab, false))})
  `, { window: {location: {hash: '', pathname, search: '?event=cup'}}, sharedChallengeTokenFromHash: () => '', t: key => key, adminLabel: ru => ru });
  for (const pathname of ['/history', '/history/']) {
    const parsed = open(pathname);
    assert.equal(parsed.public, true);
    assert.equal(parsed.tab, 'archive');
    assert.match(parsed.tabs, /href="\/history\/" data-app-link data-app-route class="tab active" aria-current="page"/);
    assert.equal(parsed.tabs.match(/aria-current/g).length, 1);
  }
  assert.equal(open('/history/unknown'), null);
});

test('tournament backlinks support zero, one and multiple leagues', () => {
  const render = appFunctions(['leagueResultsActions', 'leaguePageUrl', 'leagueHash', 'escapeHtml'], 'leagueResultsActions', {adminLabel: ru => ru});
  assert.equal(render([]), '');
  const autumn = {slug: 'autumn', track: 'org', name: 'Autumn <Final>'};
  const action = render([autumn]);
  assert.match(action, /href="\/leagues\/autumn\?track=org">Итоги лиги/);
  const menu = render([autumn, {slug: 'regional', track: 'solo', name: 'Regional'}]);
  assert.match(menu, /<summary[^>]*>Итоги лиги<\/summary>/);
  assert.match(menu, /Autumn &lt;Final&gt;/);
  assert.match(menu, /leagues\/regional\?track=solo/);
});

test('a provider notification focuses its pending invitation on the public profile', () => {
  const parsed = appFunctions([
    'providerInvitationDestination', 'hashSegments', 'tournamentSlugFromHash', 'appRouteFromHash'
  ], `const tournamentSlugFromLocation = tournamentSlugFromHash;
      window.location.hash = new URL(providerInvitationDestination(item), 'https://example.com').hash;
      appRouteFromHash()`, {
    item: { sourceId: 19, provider: { slug: 'local-cup' } },
    window: { location: {} },
    sharedChallengeTokenFromHash: () => ''
  });
  assert.equal(parsed.providerSlug, 'local-cup');
  assert.equal(parsed.providerInvitationId, '19');
});

test('scoped creation offers only organizations where an organizer can create events', () => {
  const organizer = { capabilities: { canCreateProviderEvents: true, canCreateTournaments: false } };
  const providers = [
    { id: 3, name: 'Local cup', viewer: { canCreateEvents: true } },
    { id: 4, name: 'Judges club', viewer: { canCreateEvents: false } }
  ];
  assert.deepEqual(eventCreationOptions(organizer, providers).map(option => option.value), ['3']);
  assert.deepEqual(eventCreationOptions(organizer, providers, 4), []);
});

test('personal event creation uses the global grant while calendar event actions follow server permissions', () => {
  const globalOrganizer = { capabilities: { canCreateTournaments: true } };
  assert.deepEqual(eventCreationOptions(globalOrganizer, []).map(option => option.value), ['']);
  assert.equal(calendarActions({ canCreateEvents: true }, { canEdit: false, canCreateTournament: true }).createTournament, true);
  assert.equal(calendarActions({ canCreateEvents: false }, { canEdit: false }).edit, false);
});

test('a judge can leave but an administrator without membership can manage the organization', () => {
  assert.deepEqual(profileActions({ isMember: true }), ['leave']);
  assert.deepEqual(profileActions({
    canEdit: true, canCreateEvents: true, canManageMembers: true,
    canTransferOwnership: true, canArchive: true, isMember: false
  }), ['edit', 'createTournament', 'createCalendar', 'invite', 'transfer', 'archive']);
});

test('an open form loses its write controls after a forbidden response', async () => {
  const submit = { disabled: false };
  const effect = [];
  await refreshAfterProviderError({ status: 403 }, submit, async () => {
    assert.equal(submit.disabled, true);
    effect.push('reload');
  });
  assert.deepEqual(effect, ['reload']);
  assert.equal(submit.disabled, true);
});

test('a stale profile edit leaves its form open for explicit reloading', async () => {
  const submit = { disabled: true };
  const effect = [];
  await refreshAfterProviderError({ status: 409 }, submit, async () => effect.push('reload'));
  assert.deepEqual(effect, []);
  assert.equal(submit.disabled, false);
});

test('staff panel can revoke an explicit judge assignment that overlaps organization membership', () => {
  const { inherited, overlapping } = appFunctions(['adminTournamentStaffContent'], `({
    inherited: adminTournamentStaffContent({ tournament: { providerId: 3 }, staff: { staff: [
      { userId: 5, name: 'Organization judge', role: 'judge', providerRole: 'judge', automatic: true, active: true }
    ] } }),
    overlapping: adminTournamentStaffContent({ tournament: { providerId: 3 }, staff: { staff: [
      { userId: 5, name: 'Organization judge', role: 'judge', providerRole: 'judge', automatic: true,
        assigned: true, active: true, canRevoke: true, expiresAt: '2026-12-01' }
    ] } })
  })`, {
    state: { me: { isSuperAdmin: false } },
    KTEntityLinks: require('../../public/entity-links'),
    adminLabel: (_ru, en) => en,
    escapeHtml: String,
    fmtDate: String
  });
  assert.match(inherited, /Organization membership/);
  assert.doesNotMatch(inherited, /Platform role access|data-judge-revoke/);
  assert.match(overlapping, /Organization membership/);
  assert.match(overlapping, /Tournament judge assignment · 2026-12-01/);
  assert.match(overlapping, /data-judge-revoke="5"/);
});

test('staff ownership transfer is limited to personal tournaments', () => {
  const controls = appFunctions(['adminTournamentStaffContent'], `[
    adminTournamentStaffContent({ tournament: { providerId: null }, staff: { staff: [] } }),
    adminTournamentStaffContent({ tournament: { providerId: 7 }, staff: { staff: [] } })
  ]`, { state: { me: { isSuperAdmin: true } }, adminLabel: (_ru, en) => en });
  assert.match(controls[0], /data-transfer-owner/);
  assert.doesNotMatch(controls[1], /data-transfer-owner/);
});

const scheduleFunctions = ['adminTournamentSchedule', 'adminTournamentWallTime'];

test('calendar prefills keep the original instant during a repeated hour and use the venue zone when edited', () => {
  const schedule = appFunctions(scheduleFunctions, 'adminTournamentSchedule');
  for (const original of ['2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z']) {
    assert.equal(schedule('2026-11-01T01:30', 'America/New_York', original), original);
  }
  assert.equal(schedule('2026-11-01T02:30', 'America/Chicago', '2026-11-01T07:30:00.000Z'), '2026-11-01T08:30:00.000Z');
  assert.equal(schedule('2026-11-01T01:30', 'America/New_York'), '2026-11-01T06:30:00.000Z');
  assert.equal(schedule('2026-12-01T00:15', 'Asia/Kathmandu'), '2026-11-30T18:30:00.000Z');
  assert.equal(schedule('', 'Europe/Moscow'), null);
});

test('a missing hour at the start of daylight saving time cannot silently move a tournament', () => {
  const schedule = appFunctions(scheduleFunctions, 'adminTournamentSchedule', {adminLabel: (_ru,en) => en});
  assert.throws(() => schedule('2026-03-08T02:30', 'America/New_York'), /does not exist/);
  assert.equal(schedule('2026-03-08T03:30', 'America/New_York'), '2026-03-08T07:30:00.000Z');
});

test('venue time in an IRL form, local TTS time and the fee survive editing from Yerevan', () => {
  const bindings = {
    Intl: {DateTimeFormat: function(locale, options) {
      return new Intl.DateTimeFormat(locale, {timeZone:'Asia/Yerevan',...options});
    }},
    escapeHtml:String, t:String, adminLabel:(_ru,en) => en,
    datetimeLocalValue: instant => appFunctions(scheduleFunctions, 'adminTournamentWallTime')(instant, 'Asia/Yerevan')
  };
  const {render,body,update} = appFunctions([...scheduleFunctions, 'adminTournamentStartFields','adminTournamentTimeHint',
    'adminTournamentBodyFromForm','setFormValue','updateTournamentStart'],
    '({render:adminTournamentStartFields,body:adminTournamentBodyFromForm,update:updateTournamentStart})', bindings);
  const tournament = {startsAt:'2026-12-28T09:00:00.000Z',venueMode:'irl',calendarTimeZone:'Europe/Moscow'};
  const html = render(tournament, '');
  assert.match(html,/value="2026-12-28T12:00"/);
  assert.match(html,/Venue time · Europe\/Moscow/);
  assert.doesNotMatch(html,/name="calendarTimeZone"/);
  assert.doesNotMatch(html,/name="showInCalendar"/);
  assert.match(render(tournament,'',true),/name="showInCalendar" checked/);
  const hidden = render({...tournament,showInCalendar:false},'disabled',true);
  assert.match(hidden,/role="switch" name="showInCalendar"\s*>/);
  assert.match(render({...tournament, venueMode:'tts'},''),/value="2026-12-28T13:00"/);
  assert.match(render({venueMode:'irl'},''),/name="calendarTimeZone"/);
  const startsAt = { value:'2026-12-28T12:30', validity:{valid:true}, setCustomValidity() {},
    dataset:{venue:'irl',calendarZone:'Europe/Moscow',displayZone:'Europe/Moscow',original:tournament.startsAt} };
  const entryFee = {value:'900.50'};
  const hint = {};
  const factionDeadline = {dataset:{atStart:'1'}};
  const form = {dataset:{}, elements:{startsAt,venueMode:{value:'irl'},entryFee,factionDeadline}, querySelector:()=>hint, querySelectorAll:()=>[]};
  update(form);
  assert.equal(factionDeadline.value,'2026-12-28T13:30');
  factionDeadline.dataset.atStart='0';
  factionDeadline.value='2026-12-27T20:30';
  assert.equal(body(form).startsAt,'2026-12-28T09:30:00.000Z');
  assert.equal(body(form).calendarTimeZone,'Europe/Moscow');
  assert.equal(body(form).entryFee,900.5);
  entryFee.value='0';
  assert.equal(body(form).entryFee,0);
  entryFee.value='';
  assert.equal(body(form).entryFee,null);
  entryFee.disabled=true;
  assert.equal(Object.hasOwn(body(form),'entryFee'),false);
  form.elements.venueMode.value='tts';
  update(form);
  assert.equal(startsAt.value,'2026-12-28T13:30');
  assert.equal(factionDeadline.value,'2026-12-27T20:30');
  assert.equal(hint.textContent,'Your local time · Asia/Yerevan');
  assert.equal(body(form).startsAt,'2026-12-28T09:30:00.000Z');
  assert.equal(body(form).calendarTimeZone,'Europe/Moscow');
});

test('autosave only sends changed calendar visibility and allows it on locked forms', async () => {
  const requests = [];
  const showInCalendar = {checked:true,defaultChecked:true};
  const form = {dataset:{},elements:{showInCalendar,name:{value:'Cup'}},querySelectorAll:()=>[]};
  const save = appFunctions(['saveAdminTournamentUpdate','adminTournamentBodyFromForm','setFormValue'],
    'saveAdminTournamentUpdate', {
      state:{adminTournamentDetail:{tournament:{id:1}}},
      api: async (_path,{body}) => {
        requests.push(body);
        return {tournament:{id:1,showInCalendar:body.showInCalendar}};
      }
    });
  const autosave = () => save(form,{renderAfterSave:false});
  await autosave();
  assert.equal(Object.hasOwn(requests[0],'showInCalendar'),false);
  showInCalendar.checked = false;
  await autosave();
  assert.equal(requests[1].showInCalendar,false);
  assert.equal(showInCalendar.defaultChecked,false);
  form.dataset.setupLocked = '';
  await autosave();
  assert.equal(requests.length,2);
  showInCalendar.checked = true;
  await autosave();
  assert.equal(requests[2].showInCalendar,true);
  assert.equal(Object.hasOwn(requests[2],'name'),false);
});

test('autosave leaves an untouched calendar fee alone and sends its previous value on edits', async () => {
  const requests = [];
  const entryFee = {value:'0',defaultValue:'0'};
  const form = {dataset:{},elements:{entryFee},querySelectorAll:()=>[]};
  const save = appFunctions(['saveAdminTournamentUpdate','adminTournamentBodyFromForm','setFormValue'],
    'saveAdminTournamentUpdate', {
      state:{adminTournamentDetail:{tournament:{id:1,entryFee:0}}},
      api: async (_path,{body}) => {
        requests.push(body);
        return {tournament:{id:1,entryFee:body.entryFee}};
      }
    });
  const autosave = () => save(form,{renderAfterSave:false});
  await autosave();
  assert.equal(Object.hasOwn(requests[0],'entryFee'),false);
  entryFee.value = '1200';
  await autosave();
  assert.equal(requests[1].entryFee,1200);
  assert.equal(requests[1].expectedEntryFee,0);
  entryFee.value = '';
  await autosave();
  assert.equal(requests[2].entryFee,null);
  assert.equal(requests[2].expectedEntryFee,1200);
});

test('platform administrators can choose active nonmember organizations on later catalog pages', async () => {
  const catalog = [
    [{ id: 3, name: 'First club', viewer: { canCreateEvents: true } }],
    [{ id: 4, name: 'Second club', viewer: { canCreateEvents: true } },
      { id: 5, name: 'Archived club', viewer: { canCreateEvents: false } }]
  ];
  for (const permission of ['isAdmin', 'isSuperAdmin']) {
    const paths = [];
    const picker = await appFunctions(['loadCreationProviders', 'loadEventProviderOptions'],
      `loadEventProviderOptions()`, {
        state: { me: { id: 1, [permission]: true, providerMemberships: [] } },
        loadTournamentProvidersUi: async () => ({ eventCreationOptions }),
        api: async path => {
          paths.push(path);
          const page = Number(new URL(path, 'https://example.com').searchParams.get('page'));
          return { providers: catalog[page - 1], pagination: { page, totalPages: 2 } };
        }
      });
    assert.deepEqual(paths, ['/api/tournament-providers?page=1', '/api/tournament-providers?page=2']);
    assert.deepEqual(picker.options.map(option => option.value), ['', '3', '4']);
  }
});

test('an organization organizer loads event choices from their membership dashboard', async () => {
  const paths = [];
  const picker = await appFunctions(['loadCreationProviders', 'loadEventProviderOptions'],
    `loadEventProviderOptions()`, {
      state: { me: { id: 2, capabilities: { canCreateProviderEvents: true } } },
      loadTournamentProvidersUi: async () => ({ eventCreationOptions }),
      api: async path => {
        paths.push(path);
        return { providers: [
          { id: 8, name: 'Organizer club', viewer: { canCreateEvents: true } },
          { id: 9, name: 'Judge club', viewer: { canCreateEvents: false } }
        ] };
      }
    });
  assert.deepEqual(paths, ['/api/tournament-providers/dashboard']);
  assert.deepEqual(picker.options.map(option => option.value), ['8']);
});


test('an inherited organization judge can receive a separate tournament assignment', async () => {
  const listener = [];
  const playerPicker = [];
  const staff = [{ userId: 5, active: true, providerRole: 'judge' }, { userId: 6, active: true, assigned: true }];
  appFunctions(['wireAdminTournamentStaff'], 'wireAdminTournamentStaff()', {
    state: {
      adminTournamentDetail: { tournament: { providerId: 3 }, staff: { staff } },
      adminUsers: [{ id: 5, name: 'Inherited judge' }, { id: 6, name: 'Assigned judge' }]
    },
    document: {
      querySelector: selector => selector === '[data-judge-assign]'
        ? { addEventListener: (_, handler) => listener.push(handler) } : null,
      querySelectorAll: () => []
    },
    adminLabel: (_ru, en) => en,
    escapeHtml: String,
    loadAdminUsers: async () => {},
    administrationDialog: (_title, markup) => {
      playerPicker.push(markup);
      return { querySelector: () => ({}) };
    },
    wireComboFields: () => {}
  });
  await listener[0]();
  assert.match(playerPicker[0], /value="5">Inherited judge/);
  assert.doesNotMatch(playerPicker[0], /value="6">Assigned judge/);
  assert.match(playerPicker[0], /data-user-search-remote data-user-search-exclude="6"/);
});

test('direct public paths keep the catalog page or league track without a fragment', () => {
  for (const [path, tab, slug, track, page] of [
    ['/leagues', 'leagues', '', null], ['/leagues/cup?track=solo', 'leagues', 'cup', 'solo'],
    ['/leagues/cup?track=admin', 'leagues', 'cup', null], ['/tournaments?page=2', 'public', undefined, undefined, 2]
  ]) {
    const route = appFunctions(['appRouteFromHash','pathSegments','hashSegments'], 'appRouteFromHash()', {
      window: { location: new URL(path, 'https://ktcompanion.ru') },
      tournamentSlugFromLocation: () => '', sharedChallengeTokenFromHash: () => ''
    });
    assert.equal(route.tournamentsTab, tab);
    assert.equal(route.leagueSlug, slug);
    assert.equal(route.leagueTrack, track);
    assert.equal(route.page, page);
  }
});

test('only the public catalog uses crawlable pagination links', () => {
  const render = appFunctions(['paginationMarkup','catalogPageUrl','escapeHtml'], 'paginationMarkup',
    {t: key => key, plural: () => ''});
  const data = {currentPage: 2, totalPages: 3, start: 20, end: 40, total: 41};
  assert.match(render('tournaments', data), /href="\/tournaments"[\s\S]*href="\/tournaments\?page=3"/);
  for (const target of ['admin-tournaments','my-tournaments']) {
    assert.ok(render(target, data).includes(`data-pagination-target="${target}"`));
    assert.doesNotMatch(render(target, data), /href=/);
  }
});
