const { defaultPages } = require("../../domain/documentation");

const { recalculateCompletedGameRatings } = require("../../api/rating-replay");

const releaseNotes = {
  ru: `## 1.8.10 — 1 декабря 2026

- В рейтинговой партии победа над проксиботом приносит личный Elo как за победу над соперником с рейтингом 1000. При поражении и ничьей рейтинг игрока сохраняется. Правило действует и для ранее сыгранных партий в личных и командных турнирах.`,
  en: `## 1.8.10 — 1 December 2026

- Winning a ranked game against a proxy bot earns personal Elo against a fixed opponent rating of 1000. A loss or draw leaves the player’s rating unchanged. This also applies to past games in individual and team tournaments.`
};

module.exports = {
  version: 136,
  name: "proxy_win_elo",
  async up(client) {
    await recalculateCompletedGameRatings(client, { proxyWinsOnly: true });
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
      if (/^##[ \t]+v?1\.8\.10(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
