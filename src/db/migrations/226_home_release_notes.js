const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.50 - 27 декабря 2026\n\n- На главной появились афиши ближайших IRL- и TTS-турниров. Нажмите на афишу, чтобы открыть турнир. Если новых TTS-турниров пока нет, справа отображается турнир с открытой регистрацией или список текущих TTS-турниров.\n- Вместо бокового меню на главной теперь пять вкладок. В «Сервисах» собраны все девять инструментов, а под меню видны анонсы из календаря и последние обновления KT Companion.",
  "en": "## 1.10.50 - 27 December 2026\n\n- The home page now shows the next in-person and TTS tournaments. Select a poster to open the tournament. If no upcoming TTS tournament is scheduled, the page shows one with registration still open or the TTS tournaments in progress.\n- Five tabs replace the sidebar on the home page. Find all nine tools under Services, with upcoming events and the latest KT Companion updates below the menu."
};

module.exports = {
  version: 226,
  name: "home_release_notes",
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
      if (/^##[ \t]+v?1\.10\.50(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
