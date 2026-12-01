const { defaultPages } = require('../../domain/documentation');

// Keep this release's additions independent of later edits to the seed documents.
const changes = {
  ru: {
    note: `## 1.8.11 — 1 декабря 2026

- Помощник администратора формулирует ответ по материалам портала и учитывает уточнения в чате. В справке описано, что происходит при отмене шага паринга, сбросе встречи и откате раунда.
- В поддерживаемых странах помощник использует официальный API OpenAI, когда у портала подключён ключ. В настройках виджета можно указать HTTPS-адрес OpenAI-совместимого сервиса, модель и личный ключ. Браузер отправляет ключ выбранному сервису и хранит его только до окончания сессии виджета.`,
    pairing: [
      `## Отменить последнее действие

Пока турнир идёт, любой из двух капитанов или организатор с правом управления турниром может нажать «Отменить последнее действие» в паринге командной встречи. Оба капитана вернутся на один шаг назад. Предыдущие выборы сохранятся, а последний шаг можно выполнить заново. Кнопка доступна, когда есть действие для отмены и паринг встречи открыт.

Если личные игры этой встречи уже созданы, они будут удалены. Если результат хотя бы одной игры отправлен на подтверждение или уже подтверждён, портал попросит подтвердить удаление результатов и пересчитает личные и командные рейтинги. Если после этой встречи уже создан следующий раунд, сначала нужно откатить более поздние раунды.`,
      `## Сбросить паринг

Пока турнир идёт, в «Администрировании» организатор с правом управления турниром может вернуть одну командную встречу к выбранному этапу. В карточке встречи выберите «Сбросить до этапа», укажите этап и нажмите «Сбросить паринг». Выборы с этого этапа делают заново. В пошаговом WTC Doubles сброс возвращает к инициативе. В ручном формате снова заполняют назначения. При бае, техническом исходе или снятии состава паринг встречи закрыт.

Сброс очищает историю шагов и удаляет все созданные личные игры этой встречи вместе с отправленными и подтверждёнными результатами. После подтверждения сброса портал пересчитывает личные и командные рейтинги. Если уже создан следующий раунд, сначала нужно откатить более поздние раунды.`,
      `## Откатить раунд

На вкладке «Матчи» в «Администрировании» организатор с правом управления турниром может нажать «Откатить раунд». Последний раунд идущего турнира целиком возвращается в редактируемый черновик. В командном турнире можно также откатить подготовленный первый раунд до старта турнира. Если в раунде уже отправлен или подтверждён результат игры, он блокирует откат. Чтобы продолжить, сначала нужно сбросить такие результаты. Пока открыт черновик, откатить ещё один раунд нельзя.

В командном турнире черновик сохраняет пары составов, номера линий, столы с номерами и изображениями и миссии. Активные личные игры раунда удаляются. После повторного запуска раунда капитаны заново выбирают пары игроков, столы и миссии своих встреч. В одиночном турнире черновик сохраняет пары участников, назначенные столы, миссию и бай, если он был. Активные игры этого раунда также удаляются.`
    ]
  },
  en: {
    note: `## 1.8.11 — 1 December 2026

- The administrator’s assistant uses portal guides to compose its answers and follows the conversation. The pairing guide explains how undoing a step, resetting a match’s pairings and rolling back a round affect games and results.
- In supported countries, the assistant uses the official OpenAI API when the portal has a key configured. Widget settings also accept the HTTPS endpoint, model name and personal key for an OpenAI-compatible service. The browser sends the key to the selected service and keeps it only for the current widget session.`,
    pairing: [
      `## Undo last action

While the tournament is in progress, either captain or an organizer with permission to manage the tournament can select Undo last action in a team match. Both captains return to the previous step. Earlier choices are kept and the last step can be played again. The button is available when the match is open for pairing and has an action to undo.

If the match already has individual games, those games are deleted. If any game has a result awaiting confirmation or a confirmed result, the portal asks you to confirm removal of the results and recalculates player and team ratings. If a later round has already been created, undo later rounds first.`,
      `## Reset pairing

While the tournament is in progress, an organizer with permission to manage the tournament can return one team match to a selected phase in Administration. On the match card, choose a phase under Reset to, then select Reset pairing. Choices from that phase onward must be made again. Step-by-step WTC Doubles restarts from initiative. Manual formats reopen the assignments. A bye, forfeit or withdrawn roster closes the match for pairing.

Resetting clears the pairing history and removes all individual games for this match, including submitted and confirmed results. After you confirm the reset, the portal recalculates player and team ratings. If a later round has already been created, undo later rounds first.`,
      `## Undo round

On the Matches tab in Administration, an organizer with permission to manage the tournament can select Undo round. The entire latest round of a tournament in progress returns to an editable draft. In a team tournament, the prepared first round can also be undone before the tournament starts. A submitted or confirmed game result blocks the rollback. To proceed, reset those results first. Finish editing the restored round before undoing another round.

In a team tournament, the draft keeps the team matchups, line numbers, tables with their numbers and images, and missions. Active individual games in the round are removed. When the round restarts, captains choose the player pairings, tables and missions for their matches again. In a solo tournament, the draft keeps the player pairings, assigned tables, mission and any bye. Active games from that round are also removed.`
    ]
  }
};

function appendPairingSections(markdown, sections) {
  const headings = new Set(Array.from(markdown.matchAll(/^##[ \t]+(.+)$/gm),
    match => match[1].trim().toLowerCase()));
  const missing = sections.filter(section => !headings.has(section.split('\n', 1)[0].slice(3).trim().toLowerCase()));
  return missing.length ? markdown.trimEnd() + '\n\n' + missing.join('\n\n') + '\n' : markdown;
}

function insertRelease(markdown, note) {
  if (/^##[ \t]+v?1\.8\.11(?=[ \t\r\n]|$)/mi.test(markdown)) return markdown;
  const index = markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
  if (index === -1) return markdown.trimEnd() + '\n\n' + note + '\n';
  return markdown.slice(0, index) + note + '\n\n' + markdown.slice(index);
}

module.exports = {
  version: 137,
  name: 'portal_model_help',
  async up(client) {
    for (const page of defaultPages().filter(page => ['changelog', 'pairing-instructions'].includes(page.id))) {
      const { rows: [current] } = await client.query(
        'SELECT markdown FROM tournaments.documentation_pages WHERE page_id=$1 AND locale=$2 FOR UPDATE',
        [page.id, page.locale]
      );
      if (!current) {
        await client.query(`INSERT INTO tournaments.documentation_pages (page_id, locale, category, title, summary, markdown, position)
          VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (page_id, locale) DO NOTHING`,
          [page.id, page.locale, page.category, page.title, page.summary, page.markdown, page.position ?? 0]);
        continue;
      }
      const { note, pairing } = changes[page.locale];
      const markdown = page.id === 'changelog' ? insertRelease(current.markdown, note) : appendPairingSections(current.markdown, pairing);
      if (current.markdown !== markdown) {
        await client.query(`UPDATE tournaments.documentation_pages SET markdown=$3, version=version+1, updated_at=NOW()
          WHERE page_id=$1 AND locale=$2`, [page.id, page.locale, markdown]);
      }
    }
  }
};
