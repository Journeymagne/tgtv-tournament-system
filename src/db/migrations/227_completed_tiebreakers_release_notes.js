const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.51 - 27 декабря 2026\n\n- Суперадминистратор может изменить порядок тайбрейкеров в завершённом личном или командном турнире. В разделе «Настройки» → «Тайбрейки» нажмите «Пересчитать места и медали» и подтвердите замену опубликованных мест. Счёт матчей и рейтинг Elo сохраняются.\n- В личных турнирах с одним киллтимом и выключенным Swap команда из протокола переходит в следующие паринги после подтверждения результата или его сохранения администратором. В сыгранных раундах видна команда из протокола каждого матча.",
  "en": "## 1.10.51 - 27 December 2026\n\n- Super admins can change the tiebreaker order in a completed singles or team tournament. Go to Settings → Tiebreakers, select “Recalculate places and medals” and confirm the replacement of published places. Match scores and Elo ratings stay the same.\n- In singles tournaments with one kill team and Swap disabled, the team recorded in a match carries over to the next pairings once the result is confirmed or saved by an admin. Past rounds show the team played in each match."
};

module.exports = {
  version: 227,
  name: "completed_tiebreakers_release_notes",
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
      if (/^##[ \t]+v?1\.10\.51(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
