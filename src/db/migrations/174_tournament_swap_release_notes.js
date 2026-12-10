const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.20 — 11 декабря 2026\n\n- В настройках формата организатор может разрешить от 1 до 5 Swap на игрока и выбрать условие: после первого поражения, после двух поражений или когда угодно. Поражения считаются с начала турнира.\n- После старта участник может сменить килл-тиму во вкладке «Моя регистрация». Там виден остаток Swap. После двойного подтверждения новая килл-тима вступает в игру со следующего тура. В предыдущих матчах сохраняются прежние команды и результаты.",
  "en": "## 1.10.20 — 11 December 2026\n\n- Organizers can allow 1 to 5 swaps per player in the tournament format settings. Swaps can unlock after one loss, after two losses or at any time. Losses count from the start of the tournament.\n- During the tournament, players can change their kill team in My registration and see how many swaps they have left. After two confirmations, the new kill team takes effect next round. Earlier matches keep their original teams and results."
};

module.exports = {
  version: 174,
  name: "tournament_swap_release_notes",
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
      if (/^##[ \t]+v?1\.10\.20(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
