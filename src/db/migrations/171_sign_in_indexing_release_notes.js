const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.19 — 10 декабря 2026\n\n- После входа по старой ссылке с несколькими вложенными переходами вы вернётесь на исходную страницу. В атласе сохраняется выбранная карта.\n- Страница входа теперь помечена для исключения из поиска. Для атласа, редактора карт и тирлистов указаны основные адреса для поисковых систем.",
  "en": "## 1.10.19 — 10 December 2026\n\n- Signing in through an old link with several nested redirects now takes you back to the original page. Atlas links keep the selected map.\n- The sign-in page now asks search engines to exclude it from results. The atlas, map editor and tier lists each specify a canonical address."
};

module.exports = {
  version: 171,
  name: "sign_in_indexing_release_notes",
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
      if (/^##[ \t]+v?1\.10\.19(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
