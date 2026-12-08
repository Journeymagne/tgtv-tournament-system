const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.13 — 8 декабря 2026\n\n- В личном швейцарском турнире организатор может поставить поздних участников в пары текущего раунда и удалить несыгранный паринг. После удаления пары оба игрока остаются в турнире.\n- При переключении вкладок турнира боковое меню и шапка сохраняют своё положение. На узком экране широкая таблица прокручивается внутри вкладки.",
  "en": "## 1.10.13 — 8 December 2026\n\n- In individual Swiss tournaments, organizers can pair late entrants in the current round and remove an unplayed pairing. Both players stay in the tournament when a pairing is removed.\n- The sidebar and tournament header stay in place when switching tabs. Wide tables scroll within the tab on narrow screens."
};

module.exports = {
  version: 162,
  name: "tournament_round_editor_release_notes",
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
      if (/^##[ \t]+v?1\.10\.13(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
