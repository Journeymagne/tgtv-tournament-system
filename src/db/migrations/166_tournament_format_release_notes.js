const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.15 — 9 декабря 2026\n\n- Организатор может разрешить команды Kill Team Studio с Seal Of Approval в настройках формата. Они доступны при регистрации, редактировании заявки и состава. Вкладка «Кастом» показывает их статистику, включая встречи с официальными командами. Матчи с командой Studio исключены из общей сезонной статистики.\n- В конце вкладки «Формат» собраны три настройки с подсказками: тайный выбор Tac Op и Primary Op, подтверждение результатов и допуск кастомных команд.\n- В подробностях турнирного матча отображается назначенная карта. Если раскладка заранее не назначена, название и изображение берутся из результата матча.\n- Прегейм с тайным выбором Tac Op и Primary Op доступен только в турнирах Approved Ops 2026 с включённой настройкой. Вне турниров можно сразу внести счёт. Новые турниры создаются с выключенным прегеймом.",
  "en": "## 1.10.15 — 9 December 2026\n\n- Organizers can allow Kill Team Studio teams with the Seal of Approval in the tournament format settings. Players can select them at registration and when editing their entry or roster. The Custom tab tracks Studio teams, including games against official teams. Games involving a Studio team are excluded from general season statistics.\n- Three options now appear together at the end of the Format tab, each with a help button: secret Tac Op and Primary Op selection, result confirmation, and custom team eligibility.\n- Tournament match details show the assigned map. When no layout was assigned in advance, the map name and image come from the match result.\n- Secret Tac Op and Primary Op selection is available only in Approved Ops 2026 tournaments with pre-match enabled. Outside tournaments, players can enter the score directly. Pre-match is off by default for new tournaments."
};

module.exports = {
  version: 166,
  name: "tournament_format_release_notes",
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
      if (/^##[ \t]+v?1\.10\.15(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
