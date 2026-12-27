const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {"en": "## 1.10.49 - 27 December 2026\n\n- Sign in and open Game History on any player’s profile to see all tournament games, challenges and games added by hand, including older entries. Notes and personal kill team corrections stay private.\n- Filter history and analytics by ranked or unranked games. This filter is also available in the Telegram Mini App. Games added by hand still have no effect on Elo.\n- Game History now has a compact summary and a Filters button. Analytics shows results, monthly activity, average points and best operations at the top. Select a kill team to see its scoring and matchups.", "ru": "## 1.10.49 - 27 декабря 2026\n\n- После входа откройте вкладку «История игр» в профиле любого игрока. В ней видны все турнирные партии, челленджи и игры, добавленные вручную, в том числе до этого обновления. Заметки и личные уточнения киллтима видит только автор.\n- В истории и аналитике можно выбрать рейтинговые игры или игры без рейтинга. Фильтр работает и в истории Telegram Mini App. Ручные записи по-прежнему не влияют на Elo.\n- В истории появилась компактная сводка, а фильтры открываются по кнопке. В аналитике сразу видны результаты, игры по месяцам, средние очки и лучшие операции. Нажмите на киллтим, чтобы посмотреть его очки и результаты против других команд."};

module.exports = {
  version: 225,
  name: "profile_game_log_release_notes",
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
      if (/^##[ \t]+v?1\.10\.49(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
