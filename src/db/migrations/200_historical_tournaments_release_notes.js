const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {"en":"## 1.10.33 — 24 December 2026\n\n- Added a historical tournament archive for EZL, TTS and TG, including results and rosters.\n- Personal Elo is now seasonal for IRL, TTS and Combined. Team Elo carries over between seasons.\n- Historical games from the previous edition and technical draws do not affect personal Elo.\n- Historical records are corrected through the archive interface.","ru":"## 1.10.33 — 24 декабря 2026\n\n- Добавлен архив исторических турниров ЕЗЛ, TTS и TG с результатами и составами.\n- Личный Elo теперь рассчитывается по сезонам отдельно для IRL, TTS и Combined. Командный рейтинг сохраняется между сезонами.\n- Исторические матчи предыдущей редакции и технические ничьи не влияют на личный рейтинг.\n- Архивные записи исправляются через отдельный интерфейс архива."};

module.exports = {
  version: 200,
  name: "historical_tournaments_release_notes",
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
      if (/^##[ \t]+v?1\.10\.33(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
