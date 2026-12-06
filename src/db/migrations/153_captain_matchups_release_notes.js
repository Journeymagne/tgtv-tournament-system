const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  ru: `## 1.10.6 — 7 декабря 2026

- При составлении пар капитан может выбрать игрока, уже назначенного в другую игру. Игроки одного состава сразу меняются местами. Обмен доступен и на шаге выбора пар в WTC Doubles.
- В форме результата на сайте и в Telegram Mini App кнопки «−» и «+» меняют счёт на одно очко. При вводе с клавиатуры первая цифра заменяет начальный ноль.
- В новых личных и командных турнирах прематч по умолчанию выключен. Организатор может включить его в настройках турнира.`,
  en: `## 1.10.6 — 7 December 2026

- When setting pairings, a captain can select a player already assigned to another game. The two players on that roster immediately swap places. This also works during the pairing step in WTC Doubles.
- On the website and in the Telegram Mini App, the − and + buttons adjust the score by one point. Typing a digit replaces the initial zero.
- Pre-match choices are off by default in new individual and team tournaments. Organizers can enable them in tournament settings.`
};

module.exports = {
  version: 153,
  name: "captain_matchups_release_notes",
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
      if (/^##[ \t]+v?1\.10\.6(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
