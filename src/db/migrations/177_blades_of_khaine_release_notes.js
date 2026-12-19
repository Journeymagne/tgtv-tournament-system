const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.22 — 19 декабря 2026\n\n- В Know Thy Kill Team появился курс Blades of Khaine. В нём 98 вопросов на русском и английском, включая ситуации из FAQ. Можно выбрать один из четырёх уровней сложности или смешанную тренировку. Чтобы получить звание, ответьте верно на каждый вопрос хотя бы один раз.",
  "en": "## 1.10.22 — 19 December 2026\n\n- Know Thy Kill Team now offers a Blades of Khaine course with 98 questions in English and Russian, including scenarios from the FAQ. Choose one of four difficulty levels or mix them in a single session. Answer every question correctly at least once to earn the title."
};

module.exports = {
  version: 177,
  name: "blades_of_khaine_release_notes",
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
      if (/^##[ \t]+v?1\.10\.22(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
