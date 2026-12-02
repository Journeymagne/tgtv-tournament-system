const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  ru: `## 1.9.1 — 3 декабря 2026

- В пре-матче и при вводе результата киллтим можно найти по части названия и выбрать из подсказок. В русской версии кнопка «Показать выбор» открывает раздел «Выбор игроков».
- В постматче AO 2026 карточка Kill Op открывается кнопкой «Показать Kill Op» в разделе «Миссия». Кнопки «?» у полей счёта и в сводке убраны.`,
  en: `## 1.9.1 — 3 December 2026

- Type part of a kill team name in pre-match or score entry and select a suggestion. Reveal choices opens the Player choices section.
- In AO 2026, use Show Kill Op in the Mission section to read the card. Score fields and result summaries no longer display “?” buttons.`
};

module.exports = {
  version: 142,
  name: "post_match_release_notes",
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
      if (/^##[ \t]+v?1\.9\.1(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
