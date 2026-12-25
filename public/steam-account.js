// Links a Steam profile, so games sent from Tabletop Simulator reach their players.
(() => {
  const tr = (ru, en) => document.documentElement.lang === "en" ? en : ru;
  const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  function markup() {
    return `<section class="settings-block profile-dashboard-card" data-steam-settings>
      <h3>Steam</h3><div class="profile-card-content" data-steam-content aria-live="polite">${tr("Загрузка…", "Loading…")}</div>
      <p data-steam-error role="alert" class="small-note"></p></section>`;
  }
  function mount(accountId) {
    const root = document.querySelector("[data-steam-settings]");
    if (!root) return;
    const content = root.querySelector("[data-steam-content]"), error = root.querySelector("[data-steam-error]");
    let link = null, code = null, busy = false, timer;
    const alive = () => root.isConnected;
    async function request(method = "GET") {
      const response = await fetch("/api/table-games/steam", { method, credentials: "same-origin", cache: "no-store",
        ...(method !== "GET" && { headers: { "Content-Type": "application/json", "X-KT-Account": String(accountId) }, body: "{}" }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(result.error || tr("Не удалось сохранить настройки.", "Could not save settings."));
      return result;
    }
    function render() {
      if (!alive()) return;
      if (code && new Date(code.expiresAt).getTime() <= Date.now()) code = null;
      if (link) {
        content.innerHTML = `<p>${tr("Подключён:", "Connected:")} <strong>${escape(link.name || link.steamId)}</strong></p>
          <p class="muted">${tr("Игры, отправленные со стола TTS, появятся в разделе «История игр».", "Games sent from the TTS table appear in Game history.")}</p>
          <div class="row-actions"><button type="button" class="danger-button" data-steam-action="unlink">${tr("Отвязать", "Disconnect")}</button></div>`;
      } else if (code) {
        content.innerHTML = `<p>${tr("Введите этот код на столе KT24 Fork, в окне Companion:", "Enter this code on the KT24 Fork table, in the Companion window:")}</p>
          <p><strong style="font-size:28px;letter-spacing:.08em">${escape(code.code)}</strong></p>
          <p class="muted">${tr("Код действует 10 минут и срабатывает один раз.", "The code works once, within 10 minutes.")}</p>
          <div class="row-actions"><button type="button" class="small-button" data-steam-action="create">${tr("Новый код", "New code")}</button></div>`;
      } else {
        content.innerHTML = `<p class="muted">${tr("Привяжите Steam, чтобы получать игры, отправленные со стола в Tabletop Simulator.", "Connect Steam to receive games sent from the table in Tabletop Simulator.")}</p>
          <div class="row-actions"><button type="button" class="small-button" data-steam-action="create">${tr("Получить код", "Get a code")}</button></div>`;
      }
    }
    async function refresh() {
      clearTimeout(timer);
      if (!alive()) return;
      if (!busy) {
        link = (await request()).link;
        if (link) code = null;
        render();
      }
      if (code) timer = setTimeout(() => refresh().catch(show), 4000);
    }
    const show = failure => { if (alive()) error.textContent = failure.message; };
    root.addEventListener("click", async event => {
      const button = event.target.closest("[data-steam-action]");
      if (!button || busy) return;
      const unlink = button.dataset.steamAction === "unlink";
      if (unlink && !window.confirm(tr("Отвязать Steam? Новые игры со стола перестанут приходить.", "Disconnect Steam? New games from the table will stop arriving."))) return;
      busy = true; button.disabled = true; error.textContent = "";
      try {
        if (unlink) { await request("DELETE"); code = null; } else code = await request("POST");
      } catch (failure) { show(failure); }
      busy = false;
      await refresh().catch(show);
      button.disabled = false;
    });
    refresh().catch(show);
  }
  window.KTSteam = { markup, mount };
})();
