const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.53 - 28 декабря 2026\n\n- В КТ Студии вкладка «Мои команды» объединяет черновики и публикации. На карточке видны версии, даты, оценки и комментарии. Команды можно искать, фильтровать, дублировать и отправлять на конкурс.\n- Через меню «•••» можно снять команду с публикации и позже вернуть её по прежней ссылке. Сохраняются черновик, последняя опубликованная версия, оценки, обзоры и обсуждение.\n- Чтобы протестировать новые правила, выберите «Плейтест по ссылке». В библиотеке останется текущая версия. Участники смогут открыть и экспортировать тестовую версию без входа в аккаунт. Плейтест можно обновить по той же ссылке или отозвать ссылку в любой момент.",
  "en": "## 1.10.53 - 28 December 2026\n\n- My teams in KT Studio brings drafts and published teams together. Each card shows versions, dates, ratings and comments. You can search, filter and duplicate teams or enter them in a contest.\n- Use the “•••” menu to unpublish a team and restore it later at the same link. Your draft, last published version, ratings, reviews and discussion are preserved.\n- Choose “Share for playtesting” to try new rules while keeping the current version in the library. Anyone with the link can view and export the test version without signing in. You can update the playtest at the same link or revoke access at any time."
};

module.exports = {
  version: 231,
  name: "studio_publications_release_notes",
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
      if (/^##[ \t]+v?1\.10\.53(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
