const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  ru: "## 1.9.0 — 3 декабря 2026\n\n- Новые турниры и вызовы по умолчанию используют Approved Ops 2026. В документации доступны PDF и все 22 карты. В матче кнопка «?» открывает карту правила.\n- Перед матчем игроки могут тайно выбрать Tac Op и Primary, пасовать за себя или за соперника и менять решение до подтверждения. Кнопка Reveal choices открывает оба выбора. После паса Tac Op и Primary можно указать при вводе результата. Организатор может отключить предматчевый выбор.\n- С 3 декабря игры по новой колоде входят в сезон Dataslate Q4 AO 2026. В статистике можно выбрать колоду. Legion Of The Damned и Nobz Mob доступны в челленджах и статистике.",
  en: "## 1.9.0 — 3 December 2026\n\n- New tournaments and challenges default to Approved Ops 2026. The documentation includes the printable PDF and all 22 card faces. Select “?” in a match to read a rule card.\n- Before a match, players can secretly choose a Tac Op and Primary, pass for themselves or their opponent, and change their decision before confirming. Reveal choices shows both selections. Players who passed can enter their Tac Op and Primary when recording the score. Organizers can turn off pre-match choices.\n- Games played with the new deck from 3 December count towards Dataslate Q4 AO 2026. Statistics can be filtered by deck. Legion Of The Damned and Nobz Mob are available in challenges and statistics."
};

module.exports = {
  version: 141,
  name: "approved_ops_release_notes",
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
      if (/^##[ \t]+v?1\.9\.0(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
