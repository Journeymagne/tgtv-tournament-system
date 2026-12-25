const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {"en":"## 1.10.47 - 25 December 2026\n\n- Documentation has a new Layout catalogue section with 91 maps from 14 sets, including Volkus, Tomb World, Gallowdark and WTC. Each set has its own link that you can send to other players.\n- The layout catalogue now looks like the rest of Companion, with the shared menu, your profile, and light and dark themes. It is available in Russian and English.","ru":"## 1.10.47 - 25 декабря 2026\n\n- В «Документации» появился раздел «Каталог расстановок»: 91 карта из 14 наборов, среди них Volkus, Tomb World, Gallowdark и WTC. Каждый набор открывается отдельной ссылкой, её можно отправить другим игрокам.\n- Каталог расстановок выглядит как остальные страницы Компаньона: общее меню, профиль, светлая и тёмная темы. Он работает на русском и английском."};

module.exports = {
  version: 221,
  name: "map_catalog_release_notes",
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
      if (/^##[ \t]+v?1\.10\.47(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
