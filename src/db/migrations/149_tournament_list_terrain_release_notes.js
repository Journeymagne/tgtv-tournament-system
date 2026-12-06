const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  ru: `## 1.10.3 — 6 декабря 2026

- В разделе «Предстоящие» турниры идут по дате и времени старта, начиная с ближайшего. Турниры без даты показаны в конце раздела.
- Из выбора террейна убраны Squad-Games Gallowdark+, Volkus, Bheta-Decima, Octarius, WTC ITD, WTC Open и Non-specific. Наборы с годом в названии, включая Octarius 2025, доступны для новых столов.`,
  en: `## 1.10.3 — 6 December 2026

- Upcoming tournaments are ordered by start date and time, with the earliest first. Events without a start date appear at the end of the section.
- The terrain picker no longer offers Squad-Games Gallowdark+, Volkus, Bheta-Decima, Octarius, WTC ITD, WTC Open or Non-specific. Year-specific sets, including Octarius 2025, are available for new tables.`
};

module.exports = {
  version: 149,
  name: "tournament_list_terrain_release_notes",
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
      if (/^##[ \t]+v?1\.10\.3(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
