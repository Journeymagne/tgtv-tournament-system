const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  ru: `## 1.10.0 — 4 декабря 2026

- В редакторе карт Killzone Studio можно открыть раскладку из атласа, переставить стены и цели или собрать карту из террейна разных наборов.
- Войдите в свой аккаунт KT Companion, чтобы сохранять карты в личной библиотеке. После публикации карту смогут открыть другие игроки и сохранить свою копию. Автор может снять карту с публикации.`,
  en: `## 1.10.0 — 4 December 2026

- Open an atlas layout in Killzone Studio to move its walls and objectives, or build a map with terrain from several sets.
- Sign in with your KT Companion account to save maps in your personal library. Publish a map so other players can open it and save their own copy. The author can unpublish it at any time.`
};

module.exports = {
  version: 145,
  name: "killzone_studio_release_notes",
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
      if (/^##[ \t]+v?1\.10\.0(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
