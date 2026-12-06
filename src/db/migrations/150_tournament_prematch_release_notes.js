const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  ru: `## 1.10.4 — 6 декабря 2026

- Организатор и администратор могут пропустить пре-матч в личной или командной турнирной игре и сразу внести результат. Закрытые выборы игроков остаются скрытыми.
- В пре-матче Nobz Mob доступны шесть Tac Ops из архетипов Seek & Destroy и Security.`,
  en: `## 1.10.4 — 6 December 2026

- Tournament organizers and administrators can skip pre-match and enter the score directly for an individual or team tournament game. Sealed player choices stay private.
- Nobz Mob can choose from six Seek & Destroy and Security Tac Ops during pre-match.`
};

module.exports = {
  version: 150,
  name: "tournament_prematch_release_notes",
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
      if (/^##[ \t]+v?1\.10\.4(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
