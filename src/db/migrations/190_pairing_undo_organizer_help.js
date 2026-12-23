// The pairing guide said that either captain can undo at any time. A captain
// can now undo only until a personal game of the match is completed. The exact
// previous paragraphs are replaced, so an edited guide keeps its editorial text.
const replacements = {
  ru: [
    [
      "Пока турнир идёт, любой из двух капитанов или организатор с правом управления турниром может нажать «Отменить последнее действие» в паринге командной встречи. Оба капитана вернутся на один шаг назад.",
      "Пока турнир идёт, любой из двух капитанов может нажать «Отменить последнее действие» в паринге командной встречи, пока ни одна личная игра этой встречи не завершена. После первой завершённой игры отменить действие может только организатор с правом управления турниром. Оба капитана вернутся на один шаг назад."
    ],
    [
      "Если результат хотя бы одной игры отправлен на подтверждение или уже подтверждён, портал попросит подтвердить удаление результатов и пересчитает личные и командные рейтинги.",
      "Если результат игры отправлен на подтверждение, портал попросит капитана подтвердить его удаление. Когда результат подтверждён, отменить действие может только организатор: портал попросит подтвердить удаление результатов и пересчитает личные и командные рейтинги."
    ]
  ],
  en: [
    [
      "While the tournament is in progress, either captain or an organizer with permission to manage the tournament can select Undo last action in a team match. Both captains return to the previous step.",
      "While the tournament is in progress, either captain can select Undo last action in a team match until an individual game of that match is completed. After the first completed game, only an organizer with permission to manage the tournament can undo. Both captains return to the previous step."
    ],
    [
      "If any game has a result awaiting confirmation or a confirmed result, the portal asks you to confirm removal of the results and recalculates player and team ratings.",
      "If a game has a result awaiting confirmation, the portal asks the captain to confirm its removal. Once a result is confirmed, only an organizer can undo: the portal asks to confirm removal of the results and recalculates player and team ratings."
    ]
  ]
};

module.exports = {
  version: 190,
  name: "pairing_undo_organizer_help",
  replacements,
  async up(client) {
    for (const [locale, pairs] of Object.entries(replacements)) {
      const { rows: [current] } = await client.query(`
        SELECT markdown FROM tournaments.documentation_pages
        WHERE page_id='pairing-instructions' AND locale=$1 FOR UPDATE
      `, [locale]);
      if (!current) continue;
      let markdown = current.markdown;
      for (const [previous, next] of pairs) markdown = markdown.replaceAll(previous, next);
      if (markdown === current.markdown) continue;
      await client.query(`
        UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='pairing-instructions' AND locale=$1
      `, [locale, markdown]);
    }
  }
};
