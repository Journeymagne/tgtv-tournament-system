const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  ru: `## 1.8.9 — 1 декабря 2026

- Администраторы могут нажать «?» и найти инструкции в русской или английской справке KT Companion. В результатах поиска есть выдержки и ссылки на источники.
- В помощнике можно проверить и отредактировать черновик обращения в поддержку. Нажмите «Отправить обращение», чтобы отправить его и получить номер.
- Когда из помощника или формы «Обратная связь» приходит новое обращение, портал отправляет письмо на подтверждённый адрес суперадминистратора. В письме есть ссылка на список обращений.`,
  en: `## 1.8.9 — 1 December 2026

- Administrators can select “?” to search the Russian or English KT Companion guides. Results include excerpts and links to their sources.
- In the help widget, review and edit a support request draft. Select “Send request” to submit it and get a request number.
- When someone submits a new request through the help widget or the Feedback form, the portal emails the super administrator at their verified address. The email links to the feedback inbox.`
};

module.exports = {
  version: 135,
  name: "portal_help_release_notes",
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
      if (/^##[ \t]+v?1\.8\.9(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
