// The MMR and team pairing guides said that TTS results always need the
// opponent's confirmation. In tournaments the organizer decides that with a
// setting. Only the exact previous sentences are replaced, so edited pages keep
// their editorial text.
const replacements = {
  "mmr": {
    "ru": [
      [
        "Для TTS требуется подтверждение соперника либо сохранение администратором; неподтверждённый результат рейтинг не меняет.",
        "Результат обычной игры подтверждает соперник. В турнире подтверждение требуется, если организатор включил его в настройках. Пока результат ждёт подтверждения, рейтинг не меняется."
      ]
    ],
    "en": [
      [
        "TTS needs opponent confirmation or an administrator's save; a pending result does not change rating.",
        "Your opponent confirms the result of a regular game. In a tournament, confirmation is needed only if the organizer turned it on in the settings. A result awaiting confirmation does not change rating."
      ]
    ]
  },
  "wtc-pairings": {
    "ru": [
      [
        "Если участник вносит результат своей TTS-игры, его подтверждает",
        "По умолчанию внесённый результат сохраняется сразу. Если организатор включил подтверждение результатов, действуют такие правила. Когда участник вносит результат своей TTS-игры, его подтверждает"
      ],
      [
        "В TTS результат подтверждает второй игрок; в IRL он сохраняется сразу.",
        "По умолчанию внесённый результат сохраняется сразу. Если организатор включил подтверждение результатов, в TTS его подтверждает второй игрок."
      ]
    ],
    "en": [
      [
        "When a participant reports their own TTS game,",
        "By default, a reported result is saved immediately. If the organizer turned on result confirmation, the following rules apply. When a participant reports their own TTS game,"
      ]
    ]
  }
};

module.exports = {
  version: 213,
  name: "result_confirmation_help",
  replacements,
  async up(client) {
    for (const [page, locales] of Object.entries(replacements)) {
      for (const [locale, pairs] of Object.entries(locales)) {
        const { rows: [current] } = await client.query(`
          SELECT markdown FROM tournaments.documentation_pages
          WHERE page_id=$1 AND locale=$2 FOR UPDATE
        `, [page, locale]);
        if (!current) continue;
        let markdown = current.markdown;
        for (const [previous, next] of pairs) if (!markdown.includes(next)) markdown = markdown.replaceAll(previous, next);
        if (markdown === current.markdown) continue;
        await client.query(`
          UPDATE tournaments.documentation_pages SET markdown=$3, version=version+1, updated_at=NOW()
          WHERE page_id=$1 AND locale=$2
        `, [page, locale, markdown]);
      }
    }
  }
};
