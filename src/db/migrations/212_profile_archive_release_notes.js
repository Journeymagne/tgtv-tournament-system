const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {"en": "## 1.10.42 - 24 December 2026\n\n- Your own profile and other players' profiles share one header: name, registration date, MMR, contacts and the archive link keep the same places. Long names no longer break in the middle of a word.\n- A player's archive shows their place on every tournament card. Players who did not reach the playoffs see their place in the group.\n- The notification panel has a close button, and \"Mark all as read\" stays at the top while scrolling. On phones, a tap outside the panel closes it.", "ru": "## 1.10.42 - 24 декабря 2026\n\n- У своего и чужого профиля одинаковая шапка: имя, дата регистрации, MMR, контакты и ссылка на архив стоят на одних и тех же местах. Длинные имена не разрываются посреди слова.\n- В архиве игрока на карточке каждого турнира видно его место. Если игрок не вышел в плей-офф, показано место в группе.\n- В панели уведомлений появилась кнопка закрытия, а «Прочитать все» остаётся сверху при прокрутке. На телефоне касание мимо панели закрывает её."};

module.exports = {
  version: 212,
  name: "profile_archive_release_notes",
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
      if (/^##[ \t]+v?1\.10\.42(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
