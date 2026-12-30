(() => {
  "use strict";
  const assetBase = new URL(".", document.currentScript.src);
  const cards = window.AO2026_CARDS;
  const escape = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);
  const opLabel = { tac: "Tac Op", crit: "Crit Op", kill: "Kill Op" };
  function cardHelp(type, name = "", locale = "ru") {
    if (!opLabel[type]) return "";
    const label = (locale === "ru" ? "Открыть карту" : "Open card") + " · " + (name || opLabel[type]);
    return `<button class="ao-help" type="button" data-ao-type="${type}" data-ao-name="${escape(name)}" data-ao-lang="${escape(locale)}" aria-label="${escape(label)}" aria-haspopup="dialog">?</button>`;
  }
  function killOpButton(locale) {
    const label = locale === "ru" ? "Показать Kill Op" : "Show Kill Op";
    return `<button type="button" class="ghost-button ao-kill-op" data-ao-type="kill" data-ao-lang="${escape(locale)}" aria-haspopup="dialog">${label}</button>`;
  }
  function openRules(type, name, locale) {
    const group = cards.filter(card => card.type === type);
    const card = group.find(item => item.name === name);
    const options = card ? [card] : group;
    const dialog = document.createElement("dialog");
    dialog.className = "ao-dialog";
    dialog.setAttribute("aria-label", card?.name || opLabel[type]);
    dialog.innerHTML = `<div class="ao-dialog-head"><strong>${escape(card?.name || opLabel[type])}</strong><button type="button" aria-label="${locale === "ru" ? "Закрыть" : "Close"}">×</button></div>` +
      (options.length > 1 ? `<select aria-label="${opLabel[type]}">${options.map(item => `<option>${escape(item.name)}</option>`).join("")}</select>` : "") +
      '<img class="ao-face">';
    const show = item => {
      const img = dialog.querySelector("img");
      img.src = new URL(item.image, assetBase).href;
      img.alt = item.name;
    };
    show(options[0]);
    dialog.querySelector("select")?.addEventListener("change", event => show(options[event.target.selectedIndex]));
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
  }
  document.addEventListener("click", event => {
    const button = event.target.closest("button[data-ao-type]");
    if (button) openRules(button.dataset.aoType, button.dataset.aoName, button.dataset.aoLang);
  });

  // Only the prototype supplies an in-memory transport. Live clients receive
  // readiness flags from the server and receive both choices together on reveal.
  function mount(host, { players, tournament, critOp, locale = "ru", read, write, onPhase, playerName = player => escape(player.name) }) {
    const L = (ru, en) => locale === "ru" ? ru : en;
    const archetypes = window.AO2026_ARCHETYPES;
    const draft = { faction: "", tacOp: "", primary: "", aspectArchetype: "", pass: false, passOpponent: false };
    let state, writing = false, requestId = 0, timer, currentSection = "tac", error = "";
    const ready = id => state.ready.some(key => String(key) === String(id));
    const esc = escape;
    const button = (text, attrs = "") => `<button type="button" class="ao-button" ${attrs}>${esc(text)}</button>`;
    const selected = (value, other) => `aria-pressed="${value === other}"`;
    function draw() {
      if (!host.isConnected) return;
      onPhase(state);
      if (state.phase === "off") { host.hidden = true; return; }
      host.hidden = false;
      const me = players.find(p => String(p.id) === String(state.mine));
      const other = players.find(p => p !== me);
      const mineDone = me && ready(me.id);
      const theirsDone = other && ready(other.id);
      if (theirsDone) draft.passOpponent = false;
      let content = "";
      if (state.phase === "choosing") {
        const statuses = players.map(p => `<span class="ao-status ${ready(p.id) ? "ao-done" : ""}">${playerName(p)} · ${ready(p.id) ? L("Готово", "Ready") : L("Выбирает", "Choosing")}</span>`).join("");
        content += `<div class="ao-statuses">${statuses}</div>`;
        if (me && !mineDone) {
          const choices = me.factions?.filter(Boolean).length ? me.factions : me.faction ? [me.faction] : Object.keys(archetypes);
          const factions = tournament?.classifiedOnly ? choices.filter(window.KTEntityLinks.isClassified) : choices;
          const labels = window.KTCustomKillTeams?.pickerLabels(factions);
          if (!draft.faction && factions.length === 1) draft.faction = factions[0];
          const custom = window.KTCustomKillTeams?.parse(draft.faction);
          let allowed = (custom ? state.customArchetypes?.[custom.id] : archetypes[draft.faction]) || [];
          content += `<fieldset class="ao-picker"><legend>${playerName(me)}</legend>`;
          if (tournament?.classifiedOnly) content += window.KTEntityLinks.classifiedBadge(locale);
          content += `<label>${L("Киллтим", "Kill team")} <team-picker><select data-ao-faction aria-label="${L("Киллтим", "Kill team")}" required><option value="">${L("Найти киллтим", "Search kill teams")}</option>${factions.map(f => `<option value="${esc(f)}" ${f === draft.faction ? "selected" : ""}>${esc(labels?.get(f) ?? f)}</option>`).join("")}</select></team-picker></label>`;
          if (draft.faction === "Blades of Khaine") {
            const aspects = { Security:"Dire Avenger", Recon:"Howling Banshee", Infiltration:"Striking Scorpion" };
            content += `<label>${L("Самый многочисленный аспект (при равенстве выберите один)", "Most common Aspect (choose one if tied)")} <select data-ao-aspect><option value="">—</option>${Object.entries(aspects).map(([key,name]) => `<option value="${key}" ${draft.aspectArchetype === key ? "selected" : ""}>${name}</option>`).join("")}</select></label>`;
            allowed = allowed.filter(a => a === "Seek & Destroy" || a === draft.aspectArchetype);
          }
          content += `<div class="ao-rule-tabs">${["tac","crit"].map(type =>
            button(opLabel[type], `data-section="${type}" ${selected(type, currentSection)}`) + cardHelp(type, type === "tac" ? draft.tacOp : critOp, locale)).join("")}</div>`;
          if (currentSection === "crit") {
            content += `<p>${esc(critOp || L("Crit Op ещё не назначен.", "The Crit Op has not been assigned."))}</p>`;
          } else if (allowed.length) {
            for (const archetype of allowed) {
              content += `<h4>${esc(archetype)}</h4><div class="ao-rule-grid">` + cards.filter(c => c.type === "tac" && c.archetype === archetype)
                .map(c => `<div class="ao-rule">${button(c.name, `data-tac="${esc(c.name)}" ${selected(c.name, draft.tacOp)}`)}${cardHelp("tac", c.name, locale)}</div>`).join("") + "</div>";
            }
          } else {
            content += `<p>${draft.faction ? L("Для этой команды архетипы ещё не указаны. Доступен пас.", "This team has no recorded archetypes yet. You can pass.") : L("Выберите киллтим.", "Choose your kill team.")}</p>`;
          }
          content += '<h4>Primary Op</h4><div class="ao-primary">' + ["crit","tac","kill"].map(type =>
            `<div class="ao-rule">${button(opLabel[type], `data-primary="${type}" ${selected(type, draft.primary)}`)}${cardHelp(type, type === "crit" ? critOp : type === "tac" ? draft.tacOp : "", locale)}</div>`).join("") + "</div></fieldset>";
        }
        if (me && (!mineDone || !theirsDone)) {
          content += '<div class="ao-actions">';
          if (!mineDone) content += button(L("Пас за себя", "Pass for myself"), `data-pass="pass" aria-pressed="${draft.pass}"`);
          if (!theirsDone) content += button(L("Пас за оппонента", "Pass for opponent"), `data-pass="passOpponent" aria-pressed="${draft.passOpponent}"`);
          const canConfirm = mineDone ? draft.passOpponent : draft.pass || Boolean(draft.tacOp && draft.primary);
          content += button(L("Подтвердить", "Confirm"), `data-confirm ${canConfirm ? "" : "disabled"}`) + "</div>";
          if (mineDone && !theirsDone) content += `<p>${L("Ваш выбор сохранён. Ожидаем соперника.", "Your choice is saved. Waiting for your opponent.")}</p>`;
        }
      } else if (state.phase === "ready") {
        content = `<p>${L("Оба игрока готовы. Tac Op и Primary скрыты.", "Both players are ready. Tac Op and Primary are hidden.")}</p>` +
          (me ? button(L("Показать выбор", "Reveal choices"), "data-reveal") : "");
      } else if (state.phase === "revealed") {
        content = players.map(p => {
          const choice = state.choices[p.id];
          if (!choice) return "";
          return `<div class="ao-summary"><b>${playerName(p)}</b>${choice.passed ? `<span>${L("Пас · ручной ввод", "Pass · manual entry")}</span>` :
            `<span>${esc(choice.tacOp)}</span><span>Primary · ${esc(opLabel[choice.primary])}</span>`}</div>`;
        }).join("");
      }
      host.innerHTML = `<section class="ao-panel"><h3>${state.phase === "revealed" ? L("Выбор игроков", "Player choices") : L("Пре-матч", "Pre-match")}</h3>${content}<p class="ao-error" role="alert">${esc(error)}</p></section>`;
    }
    async function update(body) {
      if (writing || !host.isConnected) return;
      const request = ++requestId;
      clearTimeout(timer);
      writing = Boolean(body);
      if (body) host.inert = true;
      try {
        const next = await (body ? write(body) : read());
        if (!host.isConnected || request !== requestId) return;
        const changed = JSON.stringify(next) !== JSON.stringify(state);
        state = next;
        if (changed || body || error) { error = ""; draw(); }
      } catch (err) {
        if (!host.isConnected || request !== requestId) return;
        error = err.message;
        if (state) draw();
        else { host.hidden = false; host.textContent = error; }
      } finally {
        if (request === requestId) {
          writing = false;
          host.inert = false;
          if (host.isConnected && (!state || ["choosing","ready"].includes(state.phase))) timer = setTimeout(() => update(), 4000);
        }
      }
    }
    host.onchange = event => {
      if (event.target.matches("[data-ao-faction]")) { draft.faction = event.target.value; draft.aspectArchetype = ""; draft.tacOp = ""; draw(); }
      if (event.target.matches("[data-ao-aspect]")) { draft.aspectArchetype = event.target.value; draft.tacOp = ""; draw(); }
    };
    host.onclick = event => {
      const target = event.target.closest("button");
      if (!state || !target || target.disabled || target.matches("[data-ao-type], [data-classified-help]")) return;
      if (target.hasAttribute("data-reveal")) return update({ action: "reveal" });
      if (target.hasAttribute("data-confirm")) {
        const action = ready(state.mine) ? "pass-opponent" : draft.pass ? "pass" : "confirm";
        const search = host.querySelector("team-picker > input");
        if (action === "confirm" && search && !search.reportValidity()) return;
        return update({ action, passOpponent: draft.passOpponent, ...(action === "confirm" ? {
          faction: draft.faction, tacOp: draft.tacOp, primary: draft.primary, aspectArchetype: draft.aspectArchetype
        } : {}) });
      }
      if (target.dataset.section) currentSection = target.dataset.section;
      if (target.dataset.pass) draft[target.dataset.pass] = !draft[target.dataset.pass];
      if (target.dataset.tac) { draft.tacOp = target.dataset.tac; draft.pass = false; }
      if (target.dataset.primary) { draft.primary = target.dataset.primary; draft.pass = false; }
      draw();
      const key = ["pass","section","tac","primary"].find(k => target.dataset[k]);
      if (key) host.querySelector(`[data-${key}="${CSS.escape(target.dataset[key])}"]`)?.focus({ preventScroll: true });
    };
    update();
  }
  // The website and Mini App keep their native score entry and validation.
  function attachForm({ form, game, locale, read, write, playerName, mini = false, allowManualResult = false, refresh = () => {} }) {
    const players = game.players;
    const crit = form.elements.namedItem("critOp");
    const mission = game.teamTournamentGame?.mission || game.tournamentMatch?.mission || game.mission || {};
    const section = document.createElement("div");
    form.before(section);
    function field(id, key) {
      const name = mini ? id + ":" + key : (key === "tacOp" ? "tac-op" : key) + "-" + id;
      return form.elements.namedItem(name);
    }
    const privateFields = [];
    for (const player of players) {
      const tac = field(player.id,"tacOp");
      const primary = field(player.id,"primary");
      const firstPrimary = primary?.[0]?.tagName === "INPUT" ? primary[0] : primary;
      const parent = firstPrimary?.closest?.("fieldset.primary-op-field") || firstPrimary?.closest?.("label");
      if (parent) privateFields.push(parent);
      if (tac) privateFields.push(tac.closest(".field, label") || tac);
    }
    const submit = form.querySelector('[type="submit"]');
    const initialSubmitDisabled = submit?.disabled;
    const setChoice = (id, key, value) => {
      const control = field(id,key);
      if (!control || !value) return;
      control.value = value;
      const combo = control.closest?.("[data-combo]");
      const visible = combo?.querySelector("[data-combo-input]");
      if (visible) visible.value = value;
      if (combo) {
        for (const input of combo.querySelectorAll("input, button")) input.inert = true;
      } else if (control[0]?.type === "radio") {
        for (const input of control) input.disabled = true;
      } else {
        // Keep the selected value in the submission and its statistics link usable.
        control.inert = true;
        control.closest?.("team-picker")?.sync?.();
      }
    };
    const skip = document.createElement("button");
    skip.type = "button";
    skip.className = "ghost-button";
    skip.textContent = locale === "ru" ? "Пропустить пре-матч и внести результат" : "Skip pre-match and enter result";
    skip.hidden = true;
    if (allowManualResult) form.before(skip);
    let phase;
    function updateForm(state) {
      phase = state;
      const choosing = state.phase === "choosing" || state.phase === "ready";
      if (!choosing) delete form.dataset.skipPreMatch;
      const manual = form.dataset.skipPreMatch === "true";
      const locked = choosing && !manual;
      section.style.display = manual ? "none" : "";
      skip.hidden = !locked;
      form.hidden = locked && state.phase === "choosing";
      for (const f of privateFields) f.hidden = locked;
      if (submit) submit.disabled = Boolean(initialSubmitDisabled || locked);
      if (state.phase === "revealed") {
        for (const [id, choice] of Object.entries(state.choices)) {
          if (choice.passed) continue;
          for (const key of ["faction","tacOp","primary"]) setChoice(id,key,choice[key]);
        }
        refresh();
      }
    }
    skip.onclick = () => {
      form.dataset.skipPreMatch = "true";
      updateForm(phase);
      form.querySelector("input:not([type=hidden]), select")?.focus();
    };
    form.hidden = true;
    mount(section, { players, tournament: game.tournament, critOp: crit?.value || mission.critOp, locale, read, write, playerName, onPhase: updateForm });
  }
  window.AO2026Match = { mount, cardHelp, killOpButton, attachForm };
})();
