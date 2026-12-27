const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.57 - 28 декабря 2026\n\n- На вкладке «Участники» откройте меню «⋯» рядом с именем игрока, чтобы отметить оплату, посмотреть контакты и ответы на вопросы, сменить киллтим, заменить, снять или вернуть игрока. На телефоне меню открывается внизу экрана.\n- В личном турнире при замене на прокси игрок снимается с турнира. Его имя остаётся зачёркнутым в таблице. Прокси участвует в жеребьёвке без отдельной строки в таблице. Можно убрать прокси, вернуть прежнего игрока или назначить нового. Сменщик занимает то же место с накопленными очками и результатами. Игры за прокси без привязки к игроку не попадают в личную статистику лиги.\n- По прибытии нажмите «Чек-ин» на карточке турнира или на его странице. Организатор может отметить каждого игрока в списке участников и видит, сколько человек пришло. По умолчанию чек-ин включён для очных турниров и выключен для TTS. Переключатель находится в настройках формата. Чек-ин не влияет на жеребьёвку.",
  "en": "## 1.10.57 - 28 December 2026\n\n- On the Participants tab, open the “⋯” menu next to a player to mark payment, view contact details and registration answers, change their kill team, replace them, drop them or bring them back. On phones, the menu opens at the bottom of the screen.\n- In an individual tournament, assigning a proxy drops the player and crosses out their name in the standings. The proxy takes part in pairings without a separate standings entry. Organizers can remove the proxy, bring the player back or assign a replacement. The replacement takes over the same place, points and results. Unassigned proxy games do not count toward personal league statistics.\n- When you arrive, select “Check in” on the tournament card or page. Organizers can mark individual players present and see how many have arrived. Check-in is on by default for in-person tournaments and off for TTS. You can change it in the format settings. Check-in does not affect pairings."
};

module.exports = {
  version: 238,
  name: "participant_management_release_notes",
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
      if (/^##[ \t]+v?1\.10\.57(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
