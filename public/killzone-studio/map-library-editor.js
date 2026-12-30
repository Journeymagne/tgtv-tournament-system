"use strict";

const MapLibraryEditor = (() => {
  const account = window.KillzoneAccount;
  const byId = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const prefix = "killzone-studio.library.v1.";
  let remote, baseline, dirty = false, conflict = false, busy = false;
  let localKey, remoteKey, pendingCreation, localBaseline;
  let ready = false, leaving = false, storageFailed = false;
  const scopedKey = suffix => prefix + (account.user ? "account." + account.user.id : "guest") + "." + suffix;
  const readTab = key => {
    try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
  };
  // PostgreSQL JSONB can return the same document with a different property order.
  function signature(doc) {
    return JSON.stringify(doc, (_, value) => value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  }
  function feedback(text) { byId("cloudFeedback").textContent = text; }
  function controls() {
    const owned = Boolean(remote?.owned && account.user);
    const access = byId("mapAccess");
    if (remote && !owned && Number.isSafeInteger(remote.author?.id) && remote.author.id > 0 && remote.author.name) {
      const author = document.createElement("a");
      author.href = "/tournament#/players/" + remote.author.id;
      author.target = "_blank";
      author.rel = "noopener";
      author.textContent = remote.author.name;
      access.replaceChildren("Карта автора ", author);
    } else {
      access.textContent = !remote ? "Черновик" : owned ? (remote.published ? "Ваша опубликованная карта" : "Ваша личная карта")
        : remote.author?.name ? "Карта автора " + remote.author.name : "Опубликованная карта";
    }
    byId("cloudSave").textContent = !account.user ? "Войти и сохранить" : owned
      ? (remote.published ? "Обновить публикацию" : "Сохранить изменения")
      : remote ? "Сохранить личную копию" : "Сохранить в мои карты";
    byId("cloudSave").disabled = busy || (owned && (!dirty || conflict));
    byId("cloudCopy").hidden = !owned;
    byId("cloudPublish").hidden = !owned;
    byId("cloudPublish").textContent = remote?.published ? "Снять с публикации" : "Опубликовать";
    byId("cloudPublish").disabled = busy || conflict || (dirty && !remote?.published);
    if (owned && !remote.published && dirty) byId("mapAccess").textContent += " · Сохраните правки перед публикацией";
    byId("cloudReload").hidden = !conflict;
    byId("cloudDelete").hidden = !owned;
    for (const id of ["cloudCopy","cloudReload","cloudDelete","newMap"]) byId(id).disabled = busy;
  }
  function feedbackForConflict() {
    feedback("Карта в библиотеке изменилась. Сохраните правки личной копией или загрузите версию из библиотеки.");
  }
  function setRemote(map) {
    if (!validState(map?.document)) throw Error("Не удалось прочитать сохранённую карту.");
    remote = map;
    byId("newDescription").textContent = "Открыть пустое поле для новой карты? Текущая карта останется в библиотеке.";
    remoteKey = scopedKey("map." + map.id);
    baseline = signature(map.document);
  }
  async function open(key) {
    await account.ready;
    localKey = params.has("draft") ? key + ".new." + params.get("draft") : key;
    const mapId = params.get("map");
    let stored;
    if (mapId) {
      try {
        const result = await account.request(account.api + "/" + encodeURIComponent(mapId));
        setRemote(result.map);
      } catch (error) {
        if (error.status === 404) throw Error("Карта недоступна. Для личной карты войдите под аккаунтом автора.");
        throw error;
      }
      const recovery = readTab(remoteKey);
      if (validState(recovery?.document)) {
        stored = recovery.document;
        if (recovery.revision !== remote.revision && signature(stored) !== baseline) {
          conflict = true;
          feedbackForConflict();
        }
      }
      stored ||= remote.document;
    } else {
      if (account.user || !account.verified) stored = readTab(scopedKey(localKey));
      if (!stored) {
        // Browser drafts from the standalone editor include one draft for each atlas layout.
        try { stored = JSON.parse(localStorage.getItem(localKey)); } catch {}
      }
    }
    const transfer = params.get("resume");
    if (account.user && transfer) {
      const transferKey = prefix + "transfer." + transfer;
      const handoff = readTab(transferKey);
      if ((handoff?.mapId || null) === (mapId || null) && validState(handoff?.document)) {
        stored = handoff.document;
        const url = new URL(location.href);
        url.searchParams.delete("resume");
        if (!remote) {
          url.searchParams.set("draft",transfer);
          localKey = key + ".new." + transfer;
        }
        // Commit the handoff before consuming it so a reload can recover the document.
        const target = remote ? remoteKey : scopedKey(localKey);
        sessionStorage.setItem(target, JSON.stringify(remote ? {document:stored,revision:handoff.revision} : stored));
        if (remote && handoff.revision !== remote.revision) {
          conflict = true;
          feedbackForConflict();
        }
        window.history.replaceState(null,"",url);
        sessionStorage.removeItem(transferKey);
      }
    }
    pendingCreation = readTab(scopedKey("create." + (remoteKey || localKey)));
    return stored;
  }
  function changed() {
    if (!ready) return;
    const status = byId("saveState");
    try {
      if (remote) {
        dirty = signature(state) !== baseline;
        if (dirty) {
          const previous = readTab(remoteKey);
          sessionStorage.setItem(remoteKey, JSON.stringify({revision:conflict ? previous?.revision : remote.revision, document:state}));
        } else {
          sessionStorage.removeItem(remoteKey);
        }
        status.textContent = dirty ? "Изменения в этой вкладке" : remote.owned ? "Сохранено в библиотеке" : "Открыта опубликованная карта";
      } else if (account.user || !account.verified) {
        dirty = signature(state) !== localBaseline;
        sessionStorage.setItem(scopedKey(localKey), JSON.stringify(state));
        status.textContent = "Черновик в этой вкладке";
      } else {
        localStorage.setItem(localKey, JSON.stringify(state));
        status.textContent = "Сохранено в этом браузере";
      }
      storageFailed = false;
    } catch {
      storageFailed = true;
      status.textContent = "Браузер не сохранил правки. Сохраните карту в библиотеке.";
    }
    status.dataset.error = String(storageFailed);
    controls();
  }
  function login(next = location.href) {
    const target = new URL(next, location.origin);
    if (ready && !account.user) {
      try {
        const nonce = crypto.randomUUID();
        sessionStorage.setItem(prefix + "transfer." + nonce, JSON.stringify({document:state, mapId:remote?.id || null, revision:remote?.revision}));
        target.searchParams.set("resume",nonce);
      } catch {
        feedback("Не удалось сохранить черновик перед входом. Освободите место в браузере и повторите попытку.");
        return;
      }
    }
    leaving = true;
    location.assign(account.loginUrl(target));
  }
  function mapPath() { return account.api + "/" + encodeURIComponent(remote.id); }
  function changeUrl(id) {
    const url = new URL("./", location.href);
    url.searchParams.set("map",id);
    window.history.replaceState(null,"",url);
    originalLayout = null;
    byId("layoutSource").hidden = true;
    document.querySelector(".studio-nav a[href*='atlas.html']").href = "atlas.html";
  }
  async function operate(action) {
    if (busy) return;
    if (!account.user) { login(); return; }
    if (action === "delete" && !window.confirm("Удалить «" + remote.title + "» из библиотеки? Отменить удаление нельзя.")) return;
    if (action === "publish" && !remote.published && !window.confirm("Опубликовать «" + remote.title + "»? Все посетители смогут открыть карту и сохранить себе копию.")) return;
    if (action === "reload" && !window.confirm("Заменить правки в этой вкладке версией из библиотеки?")) return;
    busy = true;
    if (action === "reload" || action === "delete") document.querySelector(".layout").inert = true;
    feedback("Выполняется…");
    controls();
    try {
      const create = action === "copy" || (action === "save" && !remote?.owned);
      let result;
      if (create) {
        const createKey = scopedKey("create." + (remoteKey || localKey));
        pendingCreation ||= crypto.randomUUID();
        try { sessionStorage.setItem(createKey, JSON.stringify(pendingCreation)); } catch {}
        result = await account.request(account.api, {method:"POST",body:JSON.stringify({document:state,creationId:pendingCreation})});
        const oldRecovery = remoteKey;
        setRemote(result.map);
        changeUrl(remote.id);
        pendingCreation = null;
        try {
          sessionStorage.removeItem(createKey);
          if (oldRecovery) sessionStorage.removeItem(oldRecovery);
        } catch {}
        conflict = false;
        feedback("Личная карта сохранена.");
      } else if (action === "reload") {
        result = await account.request(mapPath());
        setRemote(result.map);
        state = structuredClone(remote.document);
        history.length = future.length = 0;
        selectOne(null);
        update();
        conflict = false;
        feedback("Загружена версия из библиотеки.");
      } else if (action === "delete") {
        await account.request(mapPath(), {method:"DELETE",body:JSON.stringify({revision:remote.revision})});
        leaving = true;
        try { sessionStorage.removeItem(remoteKey); } catch {}
        location.replace("library.html?scope=mine");
        return;
      } else if (action === "publish") {
        result = await account.request(mapPath(), {method:"PATCH",body:JSON.stringify({published:!remote.published, revision:remote.revision})});
        setRemote(result.map);
        feedback(remote.published ? "Карта опубликована." : "Карта снята с публикации.");
      } else {
        result = await account.request(mapPath(), {method:"PUT",body:JSON.stringify({document:state,revision:remote.revision})});
        setRemote(result.map);
        feedback("Изменения сохранены.");
      }
      changed();
    } catch (error) {
      if (error.status === 409 && remote?.owned && !error.quota && action !== "copy") {
        conflict = true;
        feedbackForConflict();
      } else if ([400,413].includes(error.status)) {
        feedback(error.message);
      } else if (error.status === 410 && pendingCreation) {
        pendingCreation = null;
        try { sessionStorage.removeItem(scopedKey("create." + (remoteKey || localKey))); } catch {}
        feedback("Предыдущая копия уже удалена. Чтобы создать новую карту, нажмите кнопку сохранения ещё раз.");
      } else if (error.quota) {
        const quotaMessages = {
          studioStorageBytes: "В личной библиотеке закончилось место. Удалите ненужную карту и повторите сохранение.",
          studioProjects: "Достигнут лимит личных проектов. Удалите ненужный проект, чтобы сохранить новый.",
          studioCreateDay: "Достигнут суточный лимит новых проектов. Сохраните карту позже.",
          studioSaveMinute: "Слишком много сохранений подряд. Повторите через минуту.",
          studioSaveHour: "Достигнут часовой лимит сохранений. Повторите позже.",
          studioPublishHour: "Достигнут часовой лимит публикаций. Повторите позже."
        };
        feedback(quotaMessages[error.quota.key] || error.message);
      } else if (error.status === 404 && remote) {
        conflict = true;
        feedback("Карта больше недоступна. Правки можно сохранить личной копией.");
      } else if ([401,403].includes(error.status)) {
        feedback("Проверьте вход в Компаньон и повторите действие.");
      } else {
        feedback("Не удалось выполнить действие. Правки остались в редакторе. Повторите попытку.");
      }
    } finally {
      busy = false;
      document.querySelector(".layout").inert = false;
      controls();
    }
  }
  function start() {
    ready = true;
    if (!remote) localBaseline = signature(state);
    byId("cloudActions").hidden = false;
    for (const action of ["save","copy","publish","reload","delete"]) {
      const id = "cloud" + action[0].toUpperCase() + action.slice(1);
      byId(id).onclick = () => operate(action);
    }
    document.addEventListener("click", event => {
      if (!account.user && !event.ctrlKey && !event.metaKey && event.target.closest(".companion-login")) {
        event.preventDefault();
        login();
      }
    });
    controls();
  }
  window.addEventListener("beforeunload", event => {
    if (!leaving && (busy || dirty || storageFailed)) { event.preventDefault(); event.returnValue = ""; }
  });
  window.addEventListener("killzone:account-change", () => { leaving = true; });
  return {open, start, changed, get remote() { return remote; }};
})();
