const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.32 — 23 декабря 2026\n\n- В командных турнирах капитан может отменить паринг, пока в матче не завершена ни одна личная игра. После первой завершённой игры паринг отменяет организатор.\n- В командных турнирах результат прошлого раунда нельзя изменить после создания следующего, а результаты завершённого турнира не меняются. В личных турнирах эти правила уже действовали.\n- Исправленная организатором командная игра сохраняет исходную дату и место в истории рейтинга. Если зачёт All Kill Team Challenge в турнире отключён, командные игры тоже в него не попадают.\n- В WTC Doubles форма результата предлагает только заявленные фракции игрока. Раньше она показывала все, а сервер отклонял результат.\n- В Telegram Mini App таблица командного турнира показывает тайбрейкеры, по которым турнир распределяет места. В классическом формате добавлены его колонки.\n- «Изменение Elo» в профиле считается по Combined MMR, который показан рядом.\n- Страница турнира обновляется только при изменениях в этом турнире.\n- Ограничение частоты запросов считается отдельно для каждого аккаунта, поэтому игроки в одной сети клуба не мешают друг другу.\n- После сохранения результата рейтинг пересчитывается начиная с изменённой игры, а не по всей истории.\n- Поиск игрока в администрировании находит его по имени пользователя Telegram в любой записи: с «@», без него или ссылкой t.me.\n- Вход и выход из аккаунта принимаются только со страниц KT Companion.",
  "en": "## 1.10.32 — 23 December 2026\n\n- In team tournaments a captain can undo pairing until a personal game of the match is completed. After the first completed game, the organizer undoes pairing.\n- In team tournaments a result of an earlier round cannot be changed once the next round exists, and the results of a finished tournament stay as they are. Individual tournaments already followed these rules.\n- A team game corrected by the organizer keeps its original date and its place in rating history. When All Kill Team Challenge credit is switched off in a tournament, team games do not count towards it either.\n- In WTC Doubles the result form offers only the factions the player registered. It used to list all of them, and the server then refused the result.\n- In the Telegram Mini App, team tournament standings show the tie-breakers the tournament ranks by. The classic format shows its own columns.\n- \"Elo change\" in a profile follows Combined MMR, the rating shown beside it.\n- A tournament page refreshes only when that tournament changes.\n- The request limit is counted per account, so players on one club network no longer use up each other's allowance.\n- After a result is saved, ratings are recalculated from the changed game on instead of over the whole history.\n- Player search in administration finds a Telegram username however it was entered: with \"@\", without it, or as a t.me link.\n- Sign-in and sign-out are accepted only from KT Companion pages."
};

module.exports = {
  version: 196,
  name: "review_fixes_release_notes",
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
      if (/^##[ \t]+v?1\.10\.32(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
