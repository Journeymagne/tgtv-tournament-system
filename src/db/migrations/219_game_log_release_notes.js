const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {"en": "## 1.10.46 - 25 December 2026\n\n- The Games tab is now the Game History section. It holds all your tournament games and challenges: scores, operation points, kill teams, opponents, maps and dates. The games you played earlier are already there.\n- You can filter the history by kill team, season, venue and source. The Analytics tab shows your win rate, results against kill teams, points for Crit Op, Tac Op and Primary, and games per month. The former list of everyone's games is on the All players tab.\n- You can add any other game by hand. The opponent, the score, Crit Op, Tac Op and Primary are required. Pick the opponent from Companion players or type any name. Only you can see these games, and they do not affect ratings.\n- You can write a private note for every game.\n- If an old tournament game has no kill team, the site takes it from the tournament registration. If it is missing there too, you can enter your own kill team, and only you will see it.\n- Game history is also in Telegram: the History tab in the Mini App and the /log command in the bot.\n- The My Games menu item is now called Active Games.", "ru": "## 1.10.46 - 25 декабря 2026\n\n- Вкладка «Игры» стала разделом «История игр». В нём собраны все ваши турнирные игры и челленджи: счёт, очки за операции, киллтимы, соперники, карты и даты. Игры, сыгранные раньше, уже там.\n- Историю можно фильтровать по киллтиму, сезону, площадке и источнику. Вкладка «Аналитика» показывает винрейт, результаты против киллтимов, очки за Crit Op, Tac Op и Primary и число игр по месяцам. Прежний список игр всех участников открывается на вкладке «Все игроки».\n- Любую другую игру можно добавить вручную. Обязательны соперник, счёт, Crit Op, Tac Op и Primary. Соперника можно выбрать среди игроков Companion или вписать любое имя. Эти игры видите только вы, на рейтинг они не влияют.\n- К каждой игре можно написать личную заметку.\n- Если в старой турнирной игре не записан киллтим, сайт берёт его из заявки на турнир. Когда его нет и там, вы можете указать свой киллтим сами: его увидите только вы.\n- История игр есть и в Telegram: вкладка «История» в миниаппе и команда /log в боте.\n- Пункт меню «Мои игры» теперь называется «Активные игры»."};

module.exports = {
  version: 219,
  name: "game_log_release_notes",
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
      if (/^##[ \t]+v?1\.10\.46(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
