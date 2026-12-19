const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.25 — 20 декабря 2026\n\n- «Перемешать пары» в первом туре распределяет соперников случайно. Со второго тура кнопка использует правила автоматической жеребьёвки. Матчи с результатами и назначенные столы сохраняются.\n- В новых индивидуальных турнирах тайбрейкеры по умолчанию идут в порядке Head to Head → SoS → VP Total → VP Diff. Для команд и пар настройки остались прежними.\n- При публикации итогов игроки с равными показателями по всем выбранным критериям делят место. На карточках призёров и в изображении итогов видны все, кто разделил призовые места.",
  "en": "## 1.10.25 — 20 December 2026\n\n- “Shuffle pairings” pairs players at random in round one. From round two onward, it follows the automatic pairing rules. Matches with results and assigned tables stay in place.\n- New individual tournaments use Head to Head → SoS → VP Total → VP Diff as the default tiebreaker order. Team and doubles defaults stay the same.\n- Players tied on all selected criteria now share a place when results are published. Podium cards and the exported results image show everyone who shares a podium place."
};

module.exports = {
  version: 182,
  name: "tournament_pairings_release_notes",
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
      if (/^##[ \t]+v?1\.10\.25(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
