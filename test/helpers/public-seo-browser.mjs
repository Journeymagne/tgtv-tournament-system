// Run against the application server and the same PostgreSQL fixtures as the HTTP checks.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { launchChrome, openPage, evaluate, screenshot, sleep, stopChrome }
  from '../../services/combat-lab/.cursor/skills/verify-ktcalc/scripts/lib/browser.mjs';

export async function checkPublicPages(server, leagueSlug, directory) {
  await mkdir(directory, { recursive: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let chrome, tab;
  const open = path => tab.send('Page.navigate', { url: origin + path });
  const click = selector => evaluate(tab, `document.querySelector(${JSON.stringify(selector)}).click()`);
  async function ready(path, selector, canonical = path) {
    const deadline = Date.now() + 20000;
    let page;
    while (Date.now() < deadline) {
      page = await evaluate(tab, `({
        path: location.pathname + location.search + location.hash,
        visible: !!document.querySelector(${JSON.stringify(selector)}),
        summaryFlashed: window.summaryFlashed,
        loading: !!document.querySelector('.app-skeleton'),
        canonical: [...document.querySelectorAll('link[rel=canonical]')].map(el => new URL(el.href).pathname + new URL(el.href).search),
        og: document.querySelector('meta[property="og:url"]')?.content,
        text: document.body?.innerText.slice(0, 180)
      })`);
      if (page.path === path && page.visible) {
        assert.ok(!page.summaryFlashed, 'Server summary appeared during startup at ' + path);
        assert.ok(!page.loading, 'Loading skeleton remained after rendering ' + path);
        if (canonical) {
          assert.deepEqual(page.canonical, [canonical]);
          const og = new URL(page.og);
          assert.equal(og.pathname + og.search, canonical);
        }
        return;
      }
      await sleep(150);
    }
    throw Error(`Missing ${selector} at ${path}: ${JSON.stringify(page)}`);
  }
  try {
    chrome = await launchChrome({ userDataDir: await mkdtemp(join(tmpdir(), 'kt-pages-')), pidFile: join(directory, 'chrome.pid') });
    tab = await openPage(chrome.port, 'about:blank');
    await tab.send('Network.enable');
    await tab.send('Network.setBlockedURLs', { urls: ['https://*'] });
    await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      requestAnimationFrame(function sample() {
        const summary = document.querySelector('#app > main.public-tournament-layout');
        if (summary?.getClientRects().length) window.summaryFlashed = true;
        if (document.readyState === 'loading' || summary) requestAnimationFrame(sample);
      });
    ` });
    await open('/');
    const tournament = 'a[data-companion-service="tournament"]';
    await ready('/', tournament, null);
    await click(tournament);
    const catalog = 'a[data-view="tournaments"]';
    await ready('/tournament', catalog);
    await click(catalog);
    const card = '[data-tournament-open="opening"]';
    await ready('/tournaments', card);
    await click(card);
    await ready('/tournaments/opening', '[data-public-back]');
    await screenshot(tab, join(directory, 'from-home.png'));

    await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await open('/tournaments/opening?source=direct');
    await ready('/tournaments/opening?source=direct', '[data-public-back]', '/tournaments/opening');
    await screenshot(tab, join(directory, 'direct-mobile.png'));
    await open('/tournaments?page=2');
    await ready('/tournaments?page=2', '[data-tournament-open]');
    await open('/teams/cats-dogs');
    await ready('/teams/cats-dogs', '[data-team-profile-tab]');
    await open('/tournament#/tournaments/leagues/' + leagueSlug);
    await ready('/leagues/' + leagueSlug, '[data-action="page"]');
    await open('/leagues/' + leagueSlug + '?track=solo');
    await ready('/leagues/' + leagueSlug + '?track=solo', '[data-action="page"]', '/leagues/' + leagueSlug);
  } catch (error) {
    if (tab) await screenshot(tab, join(directory, 'failure.png')).catch(() => {});
    throw error;
  } finally {
    tab?.close();
    stopChrome(chrome?.pid);
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  }
}
