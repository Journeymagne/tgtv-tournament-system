const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.56 - 28 декабря 2026\n\n- В окне «Изменить активные пары» личного швейцарского турнира можно сменить Crit Op, киллзону и раскладку для всего раунда. После сохранения новые назначения видны во всех парах, включая сыгранные и ожидающие подтверждения. Счёт, турнирные очки и рейтинг сохраняются.\n- В очном турнире можно выбрать общую карту или использовать карты отдельных столов.",
  "en": "## 1.10.56 - 28 December 2026\n\n- In individual Swiss tournaments, open “Edit active pairings” to change the Crit Op, killzone and layout for the whole round. The new assignments apply to all pairings, including completed matches and those awaiting confirmation. Scores, tournament points and ratings stay the same.\n- For in-person events, choose one map for the round or use each table’s own map."
};

module.exports = {
  version: 235,
  name: "active_pairing_mission_release_notes",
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
      if (/^##[ \t]+v?1\.10\.56(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
