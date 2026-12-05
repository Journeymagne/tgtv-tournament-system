const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  ru: `## 1.10.1 — 5 декабря 2026

- В турнирных сводках, Mini App и игровых инструментах показатели собраны в единую строку. На узком экране они переносятся на следующую строку.
- Для фракционных достижений «Опытный», «Знаток» и «Мастер» теперь требуется минимум 10 зачётных игр за одну фракцию. Пороги Уилсона остались прежними.`,
  en: `## 1.10.1 — 5 December 2026

- Tournament summaries, the Mini App and game tools now group their metrics in a single row that wraps on narrow screens.
- Experienced, Connoisseur and Master faction achievements now require at least 10 eligible games with the same faction. Their Wilson score thresholds are unchanged.`
};

module.exports = {
  version: 146,
  name: "metrics_mastery_release_notes",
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
      if (/^##[ \t]+v?1\.10\.1(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
