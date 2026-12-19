const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.26 — 20 декабря 2026\n\n- Администраторы платформы могут открыть помощника кнопкой «?», задать вопрос о сайте и подготовить обращение в поддержку.\n- В настройках помощника суперадминистратор может проверить и включить общую модель через сервер в Нидерландах. Поддерживаются Responses и Chat Completions.",
  "en": "## 1.10.26 — 20 December 2026\n\n- Platform administrators can open the assistant with the “?” button, ask questions about the site and draft a support request.\n- In the assistant settings, the super administrator can test and enable a shared model through the server in the Netherlands. Both Responses and Chat Completions are supported."
};

module.exports = {
  version: 183,
  name: "portal_provider_release_notes",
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
      if (/^##[ \t]+v?1\.10\.26(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
