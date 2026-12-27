const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.52 - 27 декабря 2026\n\n- На главной во вкладке «Сервисы» появились две группы. Нажмите «Твори», чтобы открыть КТ Студию или Генератор кубов. В группе «Инструменты» доступны КТ Калькулятор и Калькулятор инициативы.\n- Обе ссылки появляются на месте группы. Чтобы свернуть её, нажмите на крестик, клавишу Esc или в любом месте за пределами группы. Подписи меню меняются вместе с языком сайта.",
  "en": "## 1.10.52 - 27 December 2026\n\n- The Services tab on the home page now has two groups. Select Create for KT Studio and Dice Generator, or Tools for KT Calculator and Initiative Calculator.\n- Each group expands in place to show both links. To close it, select the ×, press Esc or click outside the group. Menu labels follow the language you select for the site."
};

module.exports = {
  version: 228,
  name: "home_service_groups_release_notes",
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
      if (/^##[ \t]+v?1\.10\.52(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
