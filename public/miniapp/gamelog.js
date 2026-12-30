(() => {
  "use strict";
  // The game log screens of the Mini App: the list, one game and the form.
  // app.js owns signing in, navigation, the toast and the confirmation dialog.
  const OPS = ["crit", "tac", "kill"], OP_NAMES = { crit: "Crit Op", tac: "Tac Op", kill: "Kill Op" };
  const LETTERS = { wins: "W", draws: "D", losses: "L" }, PAGE = 20;

  function create({ api, tr, esc, locale, icon, stat, heading, empty, playerName, teamLink, websiteButton, done }) {
    const view = { data: null, catalog: null, team: "", source: "", rating: "", shown: PAGE };
    const number = value => value == null ? "—" : new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(value);
    // Days follow Yerevan time, like the seasons counted on the server.
    const day = game => !game.playedAt ? tr("Дата не указана") : new Date(game.playedAt).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Yerevan" });
    const score = game => game.own.total == null || game.other.total == null ? "—" : `${game.own.total} : ${game.other.total}`;
    const teamName = name => name || tr("Команда не записана");
    const opponentName = game => game.opponent.userId ? playerName(game.opponent) : esc(game.opponent.name);
    function logTeam(name, key) {
      if (!name) return esc(teamName(name));
      // The log keeps the Studio identity separate from the recorded display name.
      return teamLink(key?.startsWith("studio:") ? `${key}:${name}` : name);
    }
    // A game added without teams is named after the opponent.
    const teamless = game => game.source === "manual" && !game.team && !game.opponentTeam;
    const title = game => teamless(game) ? game.opponent.name : `${teamName(game.team)} — ${teamName(game.opponentTeam)}`;
    const sourceName = game => ({ tournament: tr("Турнир"), challenge: tr("Челлендж"), table: tr("Стол TTS"), manual: tr("Записана вручную") })[game.source];
    const option = (value, label, selected) => `<option value="${esc(value)}"${value === selected ? " selected" : ""}>${esc(label)}</option>`;
    const find = id => view.data?.games.find(game => game.id === id);
    const editable = path => path[1] === "edit" ? find(path[0]) : null;
    const isForm = path => path[0] === "new" || path[1] === "edit";

    async function load(path, refresh) {
      const tasks = [];
      if (refresh || !view.data) tasks.push(api("/gamelog").then(data => { view.data = data; }));
      if (isForm(path) && !view.catalog) tasks.push(api("/gamelog/catalog").then(data => { view.catalog = data; }));
      await Promise.all(tasks);
      if (find(path[0])?.teamEditable && !view.catalog) view.catalog = await api("/gamelog/catalog");
    }

    function listScreen() {
      const { data } = view, stats = data.statistics;
      let html = heading(tr("История игр")) + `<a class="primary wide log-add" href="#log/new">${tr("Записать игру")}</a>`;
      if (!data.total) return html + empty(tr("В истории пока нет игр"), tr("Турнирные игры и челленджи появятся здесь сами. Остальные можно записать."), "", "log");
      const games = data.games.filter(game => (!view.team || game.teamKey === view.team) && (!view.source || game.source === view.source) && (!view.rating || game.rating === view.rating));
      const count = outcome => games.filter(game => game.outcome === outcome).length, wins = count("wins");
      const whole = !view.team && !view.source && !view.rating;
      html += `<div class="form-row"><label>${tr("Киллтим")}<select data-log-filter="team">${option("", tr("Все киллтимы"), view.team)}${data.options.teams.map(team => option(team.id, `${team.name} · ${team.games}`, view.team)).join("")}</select></label>
        <label>${tr("Источник")}<select data-log-filter="source">${[["", tr("Все игры")], ["tournament", tr("Турниры")], ["challenge", tr("Челленджи")], ["table", tr("Со стола TTS")], ["manual", tr("Записанные вручную")]].map(([id, label]) => option(id, label, view.source)).join("")}</select></label></div>
        <label class="log-field">${tr("Рейтинг")}<select data-log-filter="rating">${[["", tr("Все игры")], ["ranked", tr("Рейтинговые")], ["unranked", tr("Без рейтинга")]].map(([id, label]) => option(id, label, view.rating)).join("")}</select></label>
        <dl class="kt-metric-strip log-strip">${stat(games.length, tr("Игры"))}${stat(`${wins}-${count("draws")}-${count("losses")}`, "W-D-L")}${stat(games.length ? Math.round(wins / games.length * 100) + "%" : "—", tr("Винрейт"), true)}${whole && stats.score.games ? stat(`${number(stats.score.own)} : ${number(stats.score.opponent)}`, tr("Средний счёт")) : ""}</dl>`;
      if (!games.length) return html + empty(tr("Таких игр нет"), tr("Измените фильтры."), "", "log");
      const rest = games.length - view.shown;
      html += games.slice(0, view.shown).map(game => {
        const opponent = opponentName(game);
        const names = teamless(game) ? opponent : `${logTeam(game.team, game.teamKey)} — ${logTeam(game.opponentTeam, game.opponentTeamKey)}`;
        const meta = [!teamless(game) && opponent, esc(game.tournament?.name || sourceName(game)), esc(day(game))].filter(Boolean).join(" · ");
        const label = [tr("Открыть игру"), title(game), day(game), score(game)].join(" · ");
        return `<div class="match-link"><span><strong>${names}</strong><small>${meta}</small></span>
          <a class="score log-score" href="#log/${esc(game.id)}" aria-label="${esc(label)}" data-outcome="${game.outcome}"><small>${LETTERS[game.outcome]}</small>${score(game)}</a></div>`;
      }).join("");
      if (rest > 0) html += `<button type="button" class="secondary wide" data-log-more>${tr("Показать ещё {count}", { count: Math.min(PAGE, rest) })}</button>`;
      return html + `<div class="actions log-actions">${websiteButton("/tournament#/games/analytics", tr("Аналитика на сайте"))}</div>`;
    }

    const missing = () => heading(tr("История игр")) + empty(tr("Игра не найдена"), tr("Возможно, её удалили или результат отменён."), `<a class="secondary" href="#log">${tr("К истории игр")}</a>`, "log");

    const teamPicker = (name, label, selected, required) => `<label class="picker">${label}<team-picker><select name="${name}"${required ? " required" : ""}>${option("", tr(required ? "Найти киллтим" : "Не указано"), selected || "")}${view.catalog.teams.map(item => option(item, item, selected)).join("")}</select></team-picker></label>`;

    function gameScreen(id) {
      const game = find(id);
      if (!game) return missing();
      const cell = value => value ?? "—", detailed = [game.own, game.other].some(side => side.crit != null);
      const primary = side => cell(side.primary) + (side.primaryOp ? ` (${OP_NAMES[side.primaryOp]})` : "");
      const rows = [...(detailed ? [...OPS.map(key => [OP_NAMES[key], cell(game.own[key]), cell(game.other[key])]), ["Primary", primary(game.own), primary(game.other)]] : []),
        [tr("Итог"), cell(game.own.total), cell(game.other.total)]];
      const facts = [[tr("Дата"), day(game)], [tr("Источник"), sourceName(game)], [tr("Рейтинг"), game.rating === "ranked" ? tr("Рейтинговая игра") : tr("Без рейтинга")],
        game.venue && [tr("Площадка"), game.venue === "irl" ? tr("Вживую") : "TTS"],
        game.tournament && [tr("Турнир"), game.tournament.name + (game.tournament.round ? ` · ${tr("Раунд")} ${game.tournament.round}` : "")],
        game.killzone && [tr("Киллзона"), game.killzone], game.critOp && ["Crit Op", game.critOp],
        (game.own.tacOp || game.other.tacOp) && ["Tac Op", `${game.own.tacOp || "—"} / ${game.other.tacOp || "—"}`]].filter(Boolean);
      const registered = game.teamFromRegistration || game.opponentTeamFromRegistration;
      return heading(`${LETTERS[game.outcome]} · ${score(game)}`) + `<section class="card"><div class="table-scroll"><table class="log-points"><thead><tr><th></th><th scope="col">${tr("Вы")}</th><th scope="col">${tr("Соперник")}</th></tr></thead><tbody>
          <tr><td>${tr("Киллтим")}</td><td>${logTeam(game.team, game.teamKey)}</td><td>${logTeam(game.opponentTeam, game.opponentTeamKey)}</td></tr>
          ${rows.map(([label, own, other]) => `<tr><td>${esc(label)}</td><td>${esc(own)}</td><td>${esc(other)}</td></tr>`).join("")}</tbody></table></div>
          ${registered ? `<p class="subtle log-hint">${tr("Команда взята из заявки на турнир.")}</p>` : ""}${game.technical ? `<p class="subtle log-hint">${tr("Технический результат")}</p>` : ""}</section>
        <dl class="match-facts log-facts"><div><dt>${tr("Соперник")}</dt><dd>${opponentName(game) || tr("Без имени")}</dd></div>
          ${facts.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>` +
        (game.manualId ? `${game.note ? `<section class="card log-note">${esc(game.note)}</section>` : ""}<p class="notice error" data-log-error role="alert" hidden></p>
          <div class="actions log-actions"><a class="primary" href="#log/${esc(game.id)}/edit">${tr("Изменить")}</a><button type="button" class="danger" data-log-remove="${esc(game.id)}">${tr("Удалить")}</button><a class="secondary" href="#log">${tr("К истории игр")}</a></div>`
          : `<form class="card" data-log-form="note" data-game="${esc(game.id)}">${game.teamEditable ? teamPicker("team", tr("Ваш киллтим"), game.teamKey) + `<p class="subtle">${tr("В турнире команда не записана. Ваш выбор виден только в этой истории и попадает в её статистику.")}</p>` : ""}<label class="log-field">${tr("Заметка")}<textarea name="note" maxlength="2000">${esc(game.note)}</textarea></label><p class="subtle">${tr("Заметку видите только вы.")}</p>
          <p class="notice error" data-log-error role="alert" hidden></p><div class="actions"><button type="submit" class="primary">${tr("Сохранить")}</button><a class="secondary" href="#log">${tr("К истории игр")}</a></div></form>`);
    }

    const today = () => { const now = new Date(); return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, "0")).join("-"); };
    function formScreen(path) {
      const game = editable(path);
      if (path[1] === "edit" && !game?.manualId) return missing();
      const { teams, packs, killzones, defaultPack } = view.catalog, last = view.data.games[0], own = game?.own || {};
      const pack = packs.find(item => item.id === (game?.approvedOpsId || defaultPack)) || packs[0];
      // A saved game keeps a map that has since left the list.
      const maps = game?.killzone && !killzones.includes(game.killzone) ? [game.killzone, ...killzones] : killzones;
      const blank = selected => option("", tr("Не указано"), selected || "");
      const team = (name, label, selected) => teamPicker(name, label, selected, false);
      const choose = selected => option("", tr("Выберите"), selected || "");
      const points = (name, label, value, max) => `<div><label for="log-${name}">${label}</label><score-stepper><input id="log-${name}" name="${name}" type="number" inputmode="numeric" min="0" max="${max}" step="1" required value="${value ?? 0}"></score-stepper></div>`;
      const ops = (name, selected) => choose(selected) + pack[name + "Options"].map(item => option(item, item, selected)).join("");
      return heading(game ? tr("Изменить игру") : tr("Новая игра")) + `<form class="card" data-log-form="game" data-game="${esc(game?.id || "")}">
        <p class="subtle">${tr("Другие игроки увидят игру в вашем профиле. Заметка видна только вам. Игра не влияет на Elo.")}</p>
        <label class="log-field">${tr("Имя соперника")}<opponent-picker data-free="${esc(tr("Выберите игрока Companion или впишите любое имя."))}" data-linked="${esc(tr("Выбран игрок Companion."))}"><input name="opponentName" maxlength="80" autocomplete="off" required value="${esc(game?.opponent.name)}"><input type="hidden" name="opponentUserId" value="${esc(game?.opponent.userId)}"></opponent-picker></label>
        <div class="form-row"><label>Crit Op<select name="critOp" required>${ops("critOp", game?.critOp)}</select></label><label>Tac Op<select name="tacOp" required>${ops("tacOp", own.tacOp)}</select></label></div>
        <label class="log-field">${tr("Primary Op")}<select name="primary" required>${choose(own.primaryOp)}${OPS.map(key => option(key, OP_NAMES[key], own.primaryOp)).join("")}</select></label>
        <div class="score-fields">${points("crit", tr("Очки Crit"), own.crit, 6)}${points("tac", tr("Очки Tac"), own.tac, 6)}${points("kill", tr("Очки Kill"), own.kill, 6)}${points("opponentScore", tr("Счёт соперника"), game?.other.total, 21)}</div>
        <div class="score-total"><span>${tr("Ваш счёт с бонусом Primary Op")}</span><b data-log-total>—</b></div>
        <details open><summary>${tr("Необязательно")}</summary>
          ${team("team", tr("Ваш киллтим"), game ? game.teamKey : teams.includes(last?.teamKey) ? last.teamKey : "")}${team("opponentTeam", tr("Киллтим соперника"), game?.opponentTeamKey)}
          <div class="form-row"><label>${tr("Дата")}<input type="date" name="playedOn" min="2018-01-01" max="${today()}" value="${game ? game.playedOn || "" : today()}"></label>
            <label>${tr("Площадка")}<select name="venueMode">${[["", tr("Не указано")], ["tts", "TTS"], ["irl", tr("Вживую")]].map(([id, label]) => option(id, label, game ? game.venue : last?.venue || "")).join("")}</select></label></div>
          <div class="form-row"><label>Approved Ops<select name="approvedOpsId">${packs.map(item => option(item.id, item.name, pack.id)).join("")}</select></label><label>${tr("Киллзона")}<select name="killzone">${blank(game?.killzone)}${maps.map(item => option(item, item, game?.killzone)).join("")}</select></label></div>
          <label class="log-field">${tr("Заметка")}<textarea name="note" maxlength="2000">${esc(game?.note)}</textarea></label></details>
        <p class="notice error" data-log-error role="alert" hidden></p>
        <div class="actions log-actions"><button type="submit" class="primary">${tr("Сохранить")}</button><a class="secondary" href="#log${game ? "/" + esc(game.id) : ""}">${tr("Отмена")}</a></div></form>`;
    }

    function screen(path) {
      if (!view.data) return "";
      return isForm(path) ? formScreen(path) : path[0] ? gameScreen(path[0]) : listScreen();
    }
    function refreshTotal(root) {
      const form = root.querySelector('[data-log-form="game"]');
      if (!form) return;
      form.querySelector("opponent-picker").search = async query => (await api("/gamelog/players?q=" + encodeURIComponent(query))).players;
      const value = name => name && Number(form.elements[name].value) || 0;
      const own = value("crit") + value("tac") + value("kill") + Math.ceil(value(form.elements.primary.value) / 2), other = value("opponentScore");
      form.querySelector("[data-log-total]").textContent = `${own} · ${LETTERS[own > other ? "wins" : own < other ? "losses" : "draws"]}`;
    }
    // Returns true when the change was a filter and the list must be drawn again.
    function changed(target) {
      if (target.dataset.logFilter) { view[target.dataset.logFilter] = target.value; view.shown = PAGE; return true; }
      if (target.name === "approvedOpsId") {
        const form = target.form, pack = view.catalog.packs.find(item => item.id === target.value);
        for (const name of ["critOp", "tacOp"]) {
          const selected = form.elements[name].value;
          form.elements[name].innerHTML = option("", tr("Выберите"), selected) + pack[name + "Options"].map(item => option(item, item, selected)).join("");
        }
      }
      return false;
    }
    function more() { view.shown += PAGE; }

    function request(form) {
      const values = Object.fromEntries(new FormData(form)), game = find(form.dataset.game);
      if (form.dataset.logForm === "note") return api(`/gamelog/games/${game.gameId}/note`, values, "PUT")
        .then(() => done("#log/" + game.id, tr("Изменения сохранены")));
      for (const key of [...OPS, "opponentScore"]) values[key] = Number(values[key]);
      values.opponentUserId = Number(values.opponentUserId) || null;
      if (game) return api("/gamelog/manual/" + game.manualId, { ...values, revision: game.revision }, "PATCH")
        .then(() => done("#log/" + game.id, tr("Изменения сохранены")));
      return api("/gamelog/manual", values, "POST").then(result => done("#log/m" + result.id, tr("Игра записана")));
    }
    function remove(id) {
      const game = find(id);
      return api("/gamelog/manual/" + game.manualId, { revision: game.revision }, "DELETE").then(() => done("#log", tr("Игра удалена")));
    }
    const describe = id => { const game = find(id); return `${title(game)}\n${score(game)}, ${day(game)}`; };
    function reset() { Object.assign(view, { data: null, team: "", source: "", rating: "", shown: PAGE }); }

    return { load, screen, isForm, refreshTotal, changed, more, request, remove, describe, reset };
  }
  window.KTMiniGameLog = { create };
})();
