const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.7 — 7 декабря 2026\n\n- В KnowThyKT добавлены 23 вопроса по всем 12 Tac Ops Approved Ops 2026 на русском и английском. Курс «Знаток Approved Ops 2026» выдаёт звание за один верный ответ на каждый вопрос.\n- Для аккаунтов, зарегистрированных после обновления, новые вопросы входят в общий курс. Прежним пользователям они доступны отдельным курсом. Ответ засчитывается в обоих курсах; заработанные XP и звания сохраняются.\n- Вопросы по Tac Ops 2025 сняты с выдачи. Их тексты, прежние ответы и история сохранены.\n- В командном турнире капитан с правами управления этим турниром может сразу внести окончательный результат за себя или игрока своего состава. Результат сразу учитывается в итогах тура.",
  "en": "## 1.10.7 — 7 December 2026\n\n- KnowThyKT adds 23 questions covering all 12 Approved Ops 2026 Tac Ops in Russian and English. Answer every question correctly once to earn the Approved Ops 2026 expert title.\n- New questions join the general course for accounts registered after this update. Existing users can take them in a separate course. Each answer counts in both courses; earned XP and titles are retained.\n- Approved Ops 2025 Tac Op questions are retired from training. Their wording, previous answers and history are retained.\n- In a team tournament, a captain with management rights for that tournament can submit a final result for their own game or a roster member’s game. The result immediately counts towards the round standings."
};

module.exports = {
  version: 155,
  name: "knowthykt_ao2026_release_notes",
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
      if (/^##[ \t]+v?1\.10\.7(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
