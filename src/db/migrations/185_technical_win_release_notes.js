const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.28 — 22 декабря 2026\n\n- Организатор и судья могут записать техническую победу 12-0 любому из игроков матча в личном или командном турнире. Кнопки находятся под формой результата. Матч идёт в турнирную таблицу, а в рейтинговых турнирах личный Elo меняется по обычным правилам.\n- В статистике турнира такие матчи собраны в строке «Техническая победа». На показатели киллтимов они не влияют.",
  "en": "## 1.10.28 — 22 December 2026\n\n- Organizers and judges can record a 12-0 technical win for either player in an individual or team tournament match. The buttons are below the result form. The match counts in the standings, and ranked tournaments update personal Elo by the usual rules.\n- Tournament statistics group these matches in a “Technical win” row. They do not affect kill team statistics."
};

module.exports = {
  version: 185,
  name: "technical_win_release_notes",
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
      if (/^##[ \t]+v?1\.10\.28(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
