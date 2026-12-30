'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../public/killzone-studio/map-library-editor.js'), 'utf8');
const api = '/api/studio/killzone-maps';
const origin = 'https://ktcompanion.test';
const mapUrl = origin + '/killzone-studio/?map=original';
const documentFixture = { version: 1, title: 'Original', boardId: 'standard', grid: true, texture: false, objects: [] };
const map = { id: 'original', title: 'Original', author: { id: 1, name: 'Owner' }, document: documentFixture,
  revision: 4, published: true, owned: false };

function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key), values };
}

async function openEditor({ user, url = mapUrl, session = storage(), local = storage(), read = map, write }) {
  const elements = new Map(), calls = [];
  const element = id => {
    if (!elements.has(id)) elements.set(id, { dataset: {}, replaceChildren(...nodes) { this.children = nodes; } });
    return elements.get(id);
  };
  const location = new URL(url);
  location.assign = target => { location.href = new URL(target, location).href; };
  const context = {
    state: null, originalLayout: null, URL, URLSearchParams, location, sessionStorage: session, localStorage: local,
    crypto: { randomUUID: () => 'ec786e25-ff6a-457b-ab7e-c6dd35a60dec' },
    validState: doc => doc?.version === 1 && Array.isArray(doc.objects),
    document: { getElementById: element, querySelector: element, createElement: tagName => ({ tagName }), addEventListener() {} },
    window: {
      addEventListener() {}, confirm: () => true,
      history: { replaceState: (_state, _title, target) => location.assign(target) },
      KillzoneAccount: {
        api, user, verified: true, ready: Promise.resolve(), loginUrl: next => '/account?' + new URLSearchParams({ next }),
        async request(pathname, options = {}) {
          const call = { path: pathname, method: options.method || 'GET', body: options.body && JSON.parse(options.body) };
          calls.push(call);
          if (call.method === 'GET') return { map: structuredClone(read) };
          return { map: write(call) };
        }
      }
    }
  };
  const editor = vm.runInNewContext(source + '\nMapLibraryEditor', context);
  context.state = structuredClone(await editor.open('killzone-studio.map.v1'));
  editor.start();
  editor.changed();
  return { editor, context, element, calls, location };
}

test('a map author opens in a separate tab and a missing account stays plain text', async () => {
  const editor = await openEditor({ user: null });
  const [, author] = editor.element('mapAccess').children;
  assert.equal(author.tagName, 'a');
  assert.equal(author.href, '/tournament#/players/1');
  assert.equal(author.textContent, 'Owner');
  assert.equal(author.target, '_blank');
  assert.equal(author.rel, 'noopener');
  const old = await openEditor({ user: null, read: { ...map, author: { name: 'Former player' } } });
  assert.equal(old.element('mapAccess').textContent, 'Карта автора Former player');
});

test('guest resumes edited public map after login and saves it as a private copy', async () => {
  const session = storage(), local = storage();
  const guest = await openEditor({ user: null, session, local });
  guest.context.state.title = 'Guest changes';
  guest.editor.changed();
  await guest.element('cloudSave').onclick();
  assert.equal(guest.location.pathname, '/account');
  const next = new URL(guest.location.searchParams.get('next'));
  assert.equal(next.pathname, '/killzone-studio/');
  assert.equal(next.searchParams.get('map'), map.id);
  assert.ok(next.searchParams.get('resume'));
  assert.deepEqual(guest.calls.map(call => call.method), ['GET']);

  const reader = await openEditor({ user: { id: 2 }, url: next, session, local,
    write: call => ({ ...map, id: 'copy', author: { id: 2, name: 'Reader' }, owned: true,
      revision: 1, published: false, document: call.body.document }) });
  assert.equal(reader.context.state.title, 'Guest changes');
  assert.equal(reader.location.searchParams.has('resume'), false);
  assert.equal(reader.element('cloudPublish').hidden, true);
  await reader.element('cloudSave').onclick();
  assert.deepEqual(reader.calls.map(call => [call.method, call.path]), [
    ['GET', api + '/original'], ['POST', api]
  ]);
  assert.equal(reader.calls[1].body.document.title, 'Guest changes');
  assert.ok(reader.calls[1].body.creationId);
  assert.equal(reader.calls[1].body.published, undefined);
  assert.equal(reader.location.searchParams.get('map'), 'copy');
  assert.equal(reader.editor.remote.published, false);
  assert.equal(local.values.size, 0);
});

test('owner saves private edits before publishing the acknowledged revision', async () => {
  let saved = { ...map, owned: true, published: false };
  const owner = await openEditor({ user: { id: 1 }, read: saved,
    write(call) {
      saved = { ...saved, ...call.body, revision: saved.revision + 1 };
      return saved;
    }
  });
  owner.context.state.title = 'Updated';
  owner.editor.changed();
  assert.equal(owner.element('cloudPublish').disabled, true);
  await owner.element('cloudSave').onclick();
  assert.equal(owner.editor.remote.published, false);
  assert.equal(owner.element('cloudPublish').disabled, false);

  owner.context.window.confirm = () => false;
  await owner.element('cloudPublish').onclick();
  assert.equal(owner.calls.length, 2);
  owner.context.window.confirm = () => true;
  await owner.element('cloudPublish').onclick();
  await owner.element('cloudPublish').onclick();
  assert.deepEqual(owner.calls.slice(1), [
    { path: api + '/original', method: 'PUT', body: { document: { ...documentFixture, title: 'Updated' }, revision: 4 } },
    { path: api + '/original', method: 'PATCH', body: { published: true, revision: 5 } },
    { path: api + '/original', method: 'PATCH', body: { published: false, revision: 6 } }
  ]);
  assert.equal(owner.editor.remote.published, false);
});

test('account drafts restored from the same tab are private to the account that edited them', async () => {
  const session = storage(), local = storage();
  const author = await openEditor({ user: { id: 1 }, read: { ...map, owned: true }, session, local });
  author.context.state.title = 'Unpublished local edits';
  author.editor.changed();
  const reader = await openEditor({ user: { id: 2 }, session, local });
  assert.equal(reader.context.state.title, 'Original');
  const restored = await openEditor({ user: { id: 1 }, read: { ...map, owned: true }, session, local });
  assert.equal(restored.context.state.title, 'Unpublished local edits');
  assert.equal(local.values.size, 0);
});
