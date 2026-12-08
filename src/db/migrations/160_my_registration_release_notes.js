const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.11 — 8 декабря 2026\n\n- На вкладке «Моя регистрация» игрок может изменить свой Kill Team и ответы на вопросы организатора, сохранив место в турнире. Вкладка доступна до старта турнира, в том числе после закрытия регистрации.\n- В командном турнире каждый участник ростера может изменить свой Kill Team. Общие ответы команды могут редактировать капитан и лидер команды, входящий в ростер.",
  "en": "## 1.10.11 — 8 December 2026\n\n- Players can change their Kill Team and registration answers in the My registration tab and keep their tournament spot. The tab stays available until the tournament starts, including after registration closes.\n- In team tournaments, each roster member can change their own Kill Team. The captain and a team leader on the roster can edit the team's shared answers."
};

module.exports = {
  version: 160,
  name: "my_registration_release_notes",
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
      if (/^##[ \t]+v?1\.10\.11(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
