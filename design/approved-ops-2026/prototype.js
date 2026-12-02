(() => {
  const players = [{ id:1, name:"Vega", faction:"Kasrkin" }, { id:2, name:"Rook", faction:"Kommandos" }];
  const rules = window.AO2026Match;
  const mission = { critOp:"Signal Pulse" };
  const view = document.getElementById("view");
  const title = document.getElementById("title");
  let role = 1, enabled = true, revealed = false, choices = {}, scores = {};
  function state() {
    const ready = Object.keys(choices).map(Number);
    const phase = !enabled ? "off" : revealed ? "revealed" : ready.length === 2 ? "ready" : "choosing";
    return { mine:role, ready, phase, choices:revealed ? choices : {} };
  }
  function write(body) {
    if (body.action === "reveal") revealed = true;
    else {
      if (body.action === "confirm") choices[role] = { faction:body.faction, tacOp:body.tacOp, primary:body.primary, passed:false };
      if (body.action === "pass") choices[role] = { passed:true };
      if (body.action === "pass-opponent" || body.passOpponent) choices[3-role] ||= { passed:true };
    }
    return state();
  }
  const scoreField = (p,key) => `<label>${key.toUpperCase()} OP <input name="${p.id}:${key}" type="number" min="0" max="6" value="${scores[p.id]?.[key] ?? 0}"></label>`;
  function totals() {
    for (const p of players) {
      const form = view.querySelector("form");
      const val = key => form.elements.namedItem(p.id+":"+key).value;
      const ops = ["crit","tac","kill"];
      const primary = val("primary");
      const points = ops.reduce((sum,key) => sum + Number(val(key)), 0);
      form.querySelector(`[data-total="${p.id}"]`).textContent = (points + (primary ? Math.ceil(Number(val(primary))/2) : 0)) + " VP";
      scores[p.id] = Object.fromEntries([...ops,"primary","tacOp","faction"].map(key => [key,val(key)]));
    }
  }
  function render() {
    for (const b of document.querySelectorAll("[data-role]")) {
      const active = b.dataset.role === String(role);
      b.classList.toggle("active",active);
      b.setAttribute("aria-pressed",String(active));
    }
    if (role === "organizer") {
      title.textContent = "Настройки турнира";
      view.innerHTML = `<section class="settings"><h2>Thundergrounds Open</h2><p>Approved Ops 2026 · Dataslate Q4 AO 2026</p>
        <label><input type="checkbox" id="enabled" ${enabled ? "checked" : ""}> Tac Op Choice</label>
        <p><small>При выключенном пре-матче игроки сразу вводят результат. Карты правил доступны в обоих режимах.</small></p></section>`;
      view.querySelector("#enabled").onchange = event => { enabled = event.target.checked; choices = {}; revealed = false; scores = {}; };
      return;
    }
    title.textContent = "Стол 4";
    const face = p => `<article><img alt="" src="../../public/tierlist/images/${p.faction.toLowerCase()}.png"><div><b>${p.name}${role === p.id ? " · вы" : ""}</b><small>${p.faction}</small></div></article>`;
    view.innerHTML = `<div class="versus">${face(players[0])}<b>VS</b>${face(players[1])}</div>
      <div class="facts"><span>Approved Ops 2026</span><span>Volkus</span><span>Crit Op · ${mission.critOp}</span></div>
      <form><h2>Результат матча</h2><div class="score-grid">${players.map(p => {
        const select = (key, values) => `<select aria-label="${key}" name="${p.id}:${key}"><option value="">—</option>${values.map(v => `<option ${(scores[p.id]?.[key] || (key === "faction" ? p.faction : "")) === v ? "selected" : ""}>${v}</option>`).join("")}</select>`;
        return `<div class="result-player"><div class="score-head"><b>${p.name}</b><strong data-total="${p.id}">0 VP</strong></div>
          <label>Киллтим <team-picker>${select("faction",[p.faction])}</team-picker></label>
          ${["crit","tac","kill"].map(k => scoreField(p,k)).join("")}
          <label>Tac Op ${select("tacOp",AO2026_CARDS.filter(c => c.type === "tac" && AO2026_ARCHETYPES[p.faction].includes(c.archetype)).map(c => c.name))}</label>
          <label>Primary Op ${select("primary",["crit","tac","kill"])}</label></div>`;
      }).join("")}</div><section><h3>Миссия</h3><div class="facts"><span>Киллзона · Volkus</span><span>Crit Op · ${mission.critOp}</span><span>Раскладка · 1</span>${rules.killOpButton("ru")}</div></section></form>`;
    const form = view.querySelector("form");
    form.oninput = totals;
    totals();
    rules.attachForm({ form, game:{players,mission},locale:"ru",mini:true,read:state,write,refresh:totals });
  }
  document.querySelectorAll("[data-role]").forEach(b => b.onclick = () => {
    role = b.dataset.role === "organizer" ? "organizer" : Number(b.dataset.role);
    render();
  });
  document.getElementById("reset").onclick = () => {
    enabled = true; revealed = false; choices = {}; scores = {}; role = 1; render();
  };
  render();
})();
