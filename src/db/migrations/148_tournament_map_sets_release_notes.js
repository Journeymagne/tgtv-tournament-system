const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  ru: `## 1.10.2 — 6 декабря 2026

- Для турнирных столов доступны Volkus 2026, Tomb World 2026 и Armageddon 2026, по шесть расстановок в каждом наборе. Прежний набор Tomb World теперь называется Tomb World 2025.
- Организатор может выбрать Volkus Any для случайного выбора одной из 18 карт или Tomb World Any для выбора одной из 12. В матче видны выпуск и номер выпавшей карты.`,
  en: `## 1.10.2 — 6 December 2026

- Tournament tables now offer Volkus 2026, Tomb World 2026 and Armageddon 2026, with six layouts per set. The previous Tomb World set is listed as Tomb World 2025.
- Organizers can roll one of 18 layouts with Volkus Any or one of 12 with Tomb World Any. The match shows the edition and number of the selected layout.`
};

module.exports = {
  version: 148,
  name: "tournament_map_sets_release_notes",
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
      if (/^##[ \t]+v?1\.10\.2(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
