const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.21 — 18 декабря 2026\n\n- В индивидуальной швейцарке можно добавить двух игроков в текущий тур, даже если он последний. У формы добавления видно, кто ждёт соперника. Когда присоединяется второй игрок, у них сразу появляется матч. Остальные пары, результаты и BYE сохраняются.\n- Каталог турниров теперь открывается по адресу /tournaments. У каждой страницы списка и каждой лиги есть своя ссылка. Старые закладки продолжают работать.\n- Для поиска уточнили названия и описания турниров, команд, лиг и разделов FAQ. Обновили адреса страниц Combat Lab и библиотеки карт для поисковых систем.",
  "en": "## 1.10.21 — 18 December 2026\n\n- In individual Swiss tournaments, organizers can add two players to the current round, even if it is the final round. The entry form shows who is waiting for an opponent. When the second player joins, they get a match right away. Existing pairings, results and byes stay intact.\n- The tournament catalog is now at /tournaments. Each page of the list and each league has its own link. Existing bookmarks still work.\n- We improved search titles and descriptions for tournaments, teams, leagues and FAQ sections. We also updated the URLs that search engines use for Combat Lab and the map library."
};

module.exports = {
  version: 175,
  name: "public_pages_swiss_release_notes",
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
      if (/^##[ \t]+v?1\.10\.21(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
