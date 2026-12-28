const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.55 - 28 декабря 2026\n\n- На вкладке «Матчи» под временем окончания раунда теперь видны киллзона и Crit Op. Если на столах разные киллзоны, каждая указана один раз. В командных турнирах здесь же показан пул Crit Ops.",
  "en": "## 1.10.55 - 28 December 2026\n\n- The Matches tab now shows the killzone and Crit Op below each round’s end time. If tables use different killzones, each appears once. Team tournaments show the round’s Crit Ops pool."
};

module.exports = {
  version: 234,
  name: "round_mission_release_notes",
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
      if (/^##[ \t]+v?1\.10\.55(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
