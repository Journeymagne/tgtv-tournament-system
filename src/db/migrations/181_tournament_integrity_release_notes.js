const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.24 — 19 декабря 2026\n\n- В личных и командных турнирах By TP подбирает пары с минимальным числом реваншей. Повторные встречи подсвечены, судья может переставить пары вручную.\n- При подтверждении, отклонении и правке результата, а также при публикации итогов сервис проверяет, что данные с момента просмотра не изменились. Если результат изменился, откройте его заново.\n- Судья не может удалить турнир. Завершённый турнир может удалить только суперадминистратор. Из панели администратора убрали удаление аккаунтов.\n- После выхода капитана из команды организатор назначает нового. Участники сохраняют историю завершённых вызовов с удалёнными игроками. При пересчёте Elo учитывается рейтинг соперника на момент игры.\n- В длинных обсуждениях FAQ появился переход по страницам. В Know Thy Kill Team обновление пула вопросов меньше мешает параллельным тренировкам.",
  "en": "## 1.10.24 — 19 December 2026\n\n- By TP now minimizes rematches in individual and team tournaments. Judges can review highlighted rematches and adjust pairings manually.\n- When you confirm, reject or edit a result or publish standings, KT Companion checks that the data still matches what you reviewed. Reopen the result if it has changed.\n- Judges cannot delete tournaments. Only super admins can delete completed tournaments. Account deletion is no longer available in the admin panel.\n- When a captain leaves a team, the organizer appoints a replacement. Players keep completed challenge games against deleted accounts. Elo recalculation uses the opponent’s rating at the time of each game.\n- Long FAQ discussions now have page controls. Updating the Know Thy Kill Team question pool causes fewer interruptions to other training sessions."
};

module.exports = {
  version: 181,
  name: "tournament_integrity_release_notes",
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
      if (/^##[ \t]+v?1\.10\.24(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
