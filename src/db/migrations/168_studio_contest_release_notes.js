const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.16 — 9 декабря 2026\n\n- В Kill Team Studio автор может поставить отметку «На конкурс» при первой публикации команды или изменить её при обновлении уже опубликованной команды. В библиотеке конкурсные команды отмечены на карточках. Фильтры «На конкурс» и Seal of Approval работают по отдельности и вместе.",
  "en": "## 1.10.16 — 9 December 2026\n\n- Kill Team Studio authors can mark a team as a contest entry when first publishing it or change the mark when updating an existing publication. Contest entries carry a badge in the library. The contest and Seal of Approval filters can be used separately or together."
};

module.exports = {
  version: 168,
  name: "studio_contest_release_notes",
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
      if (/^##[ \t]+v?1\.10\.16(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
