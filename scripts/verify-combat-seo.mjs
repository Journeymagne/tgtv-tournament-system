// Exercise the actual Companion mount. The standalone dev server has no /combat redirect.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { handleSiteRequest } from '../src/http/sites.js';
import { handleCombatRequest } from '../src/http/combat.js';
import { sendStatic } from '../src/http/static.js';
import { launchChrome, openPage, evaluate, screenshot, sleep, stopChrome }
  from '../services/combat-lab/.cursor/skills/verify-ktcalc/scripts/lib/browser.mjs';

const dir = 'services/combat-lab/verify-artifacts';
await mkdir(dir, { recursive: true });
const server = createServer((req, res) => {
  if (!handleSiteRequest(req, res) && !handleCombatRequest(req, res)) sendStatic(req, res);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
let chrome, tab;

async function result(previous) {
  const end = Date.now() + 30000;
  let snapshot;
  while (Date.now() < end) {
    snapshot = await evaluate(tab, `(() => {
      const attacks = document.getElementById('s1-atk-Attacks');
      const damage = [...document.querySelectorAll('.calc-result-grid .ResultList')]
        .map(panel => panel.querySelector('.ResultRow-value')?.textContent);
      return {
        attacks: attacks?.value, damage,
        canonical: [...document.querySelectorAll('link[rel=canonical]')].map(el => el.href),
        og: document.querySelector('meta[property="og:url"]')?.content,
        heading: document.querySelector('h1')?.textContent
      };
    })()`);
    if (snapshot.attacks && snapshot.damage.length === 2 && snapshot.damage.every(Boolean) &&
        snapshot.damage[0] !== previous) return snapshot;
    await sleep(200);
  }
  throw Error('No updated shooting readout: ' + JSON.stringify(snapshot));
}

try {
  const redirect = await fetch(origin + '/combat/', { redirect: 'manual' });
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get('location'), '/combat');
  chrome = await launchChrome({userDataDir: await mkdtemp(join(tmpdir(), 'kt-combat-')), pidFile: join(dir, 'chrome.pid')});
  tab = await openPage(chrome.port, 'about:blank');
  await tab.send('Page.navigate', { url: origin + '/combat' });
  const before = await result();
  await screenshot(tab, join(dir, 'shoot-before.png'));
  await evaluate(tab, `document.getElementById('s1-atk-Attacks').nextElementSibling.click()`);
  const after = await result(before.damage[0]);
  await screenshot(tab, join(dir, 'shoot-after.png'));
  await writeFile(join(dir, 'shoot-result.json'), JSON.stringify({before, after}, null, 2));
  console.log({before, after});
  for (const page of [before, after]) {
    assert.deepEqual(page.canonical, [origin + '/combat']);
    assert.equal(page.og, origin + '/combat');
  }
  assert.notEqual(before.attacks, after.attacks);
  assert.equal(before.damage[1], after.damage[1]);
} catch (error) {
  if (tab) await screenshot(tab, join(dir, 'failure.png')).catch(() => {});
  throw error;
} finally {
  tab?.close();
  stopChrome(chrome?.pid);
  server.close();
  server.closeAllConnections();
}
