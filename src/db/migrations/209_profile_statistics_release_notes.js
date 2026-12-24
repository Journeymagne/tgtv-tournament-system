const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {"en": "## 1.10.39 - 24 December 2026\n\n- Player profiles have a \"Personal stats\" tab, visible to everyone. It shows the average score, best win streak, recent games, Elo graph, the player's kill teams, results against kill teams, points by operation, Tac Ops and frequent opponents, with venue and season filters.\n- \"Elo change\" in a profile is now \"Season Elo\". It covers the current season, like the MMR beside it.", "ru": "## 1.10.39 - 24 декабря 2026\n\n- В профиле игрока появилась вкладка «Статистика», её видят все. В ней средний счёт, лучшая серия побед, последние игры, график Elo, киллтимы игрока, результаты против киллтимов, очки за операции, Tac Ops и частые соперники. Есть фильтры по площадке и сезону.\n- «Изменение Elo» в профиле заменено на «Elo за сезон». Цифра считается за текущий сезон, как MMR рядом."};

module.exports = {
  version: 209,
  name: "profile_statistics_release_notes",
  async up(client) {
    for (const [locale, note] of Object.entries(releaseNotes)) {
      const { rows: [current] } = await client.query(
        "SELECT markdown FROM tournaments.documentation_pages WHERE page_id='changelog' AND locale=$1 FOR UPDATE",
        [locale]
      );
      if (!current) {
        const page = defaultPages().find(page => page.id === "changelog" && page.locale === locale);
        await client.query(`INSERT INTO tournaments.documentation_pages
          (page_id, locale, category, title, summary, markdown, position)
          VALUES ($1, $2, $3, $4, $5, $6, 0) ON CONFLICT (page_id, locale) DO NOTHING`,
          [page.id, locale, page.category, page.title, page.summary, page.markdown]);
        continue;
      }
      if (/^##[ \t]+v?1\.10\.39(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
