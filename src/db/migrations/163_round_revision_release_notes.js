const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.14 — 8 декабря 2026\n\n- Исправлено сохранение пар активного раунда швейцарского турнира. Когда порядок посева отличался от порядка регистрации, редактор мог сообщать об изменении раунда при добавлении пары. Та же проверка исправлена при сбросе результата матча.",
  "en": "## 1.10.14 — 8 December 2026\n\n- Active Swiss round pairings now save when seeding differs from registration order. The editor could incorrectly report that the round had changed when adding a pairing. The same fix applies when resetting a match result."
};

module.exports = {
  version: 163,
  name: "round_revision_release_notes",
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
      if (/^##[ \t]+v?1\.10\.14(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
