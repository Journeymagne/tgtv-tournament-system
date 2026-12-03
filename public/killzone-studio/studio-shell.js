"use strict";
const themeSwitch = document.querySelector(".kt-theme-switch");
for (const [theme, label] of [["light", "Светлая тема"], ["dark", "Тёмная тема"]]) {
  const button = KTComponents.button(label, { icon: theme });
  button.dataset.themeChoice = theme;
  button.title = label;
  button.addEventListener("click", () => KTAppearance.setTheme(theme));
  themeSwitch.append(button);
}
function syncShell() {
  // The artwork catalogue and the editor are in Russian in both palettes.
  document.documentElement.lang = "ru";
  for (const button of themeSwitch.children) {
    button.setAttribute("aria-pressed", String(button.dataset.themeChoice === KTAppearance.theme));
  }
  document.querySelector('meta[name="theme-color"]').content =
    getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
}
syncShell();
for (const event of ["kt:appearance", "pageshow", "focus"]) window.addEventListener(event, syncShell);
document.addEventListener("visibilitychange", syncShell);

/* A document stays bound to the account that opened it, including in other tabs. */
window.KillzoneAccount = (() => {
  let user = null, initialized = false, locked = false, verified = false;
  const api = "/api/studio/killzone-maps";
  function lock(value) {
    locked = value;
    document.body.toggleAttribute("data-account-locked", value);
  }
  function accept(next) {
    if (initialized && String(user?.id ?? "") !== String(next?.id ?? "")) {
      lock(true);
      window.dispatchEvent(new Event("killzone:account-change"));
      location.reload();
      return;
    }
    user = next || null;
    initialized = verified = true;
    lock(false);
  }
  const ready = (window.KTCompanion?.ready || fetch("/api/me", {cache:"no-store", credentials:"same-origin"}).then(async response => {
    if (!response.ok) throw Error();
    return response.json();
  })).then(result => accept(result.user)).catch(() => {
    initialized = true;
  });
  window.addEventListener("kt:session", event => {
    if (initialized) accept(event.detail.user);
  });
  window.addEventListener("storage", event => {
    if (event.key !== "kt-companion-session-change") return;
    lock(true);
    // The shared shell already started revalidation for this storage event.
    if (!window.KTCompanion) location.reload();
  });
  window.addEventListener("pagehide", event => { if (event.persisted) lock(true); });
  window.addEventListener("pageshow", event => { if (event.persisted && !window.KTCompanion) location.reload(); });
  async function request(path, options = {}) {
    if (locked) throw Error("Вход изменился. Обновите страницу.");
    const headers = user ? {"X-Studio-Account":String(user.id)} : {};
    if (options.method) {
      if (!user) throw Error("Для сохранения войдите в Компаньон.");
      const session = await request("/api/studio/session");
      if (!session.csrfToken || locked) throw Error("Обновите страницу и повторите попытку.");
      headers["X-CSRF-Token"] = session.csrfToken;
      headers["Content-Type"] = "application/json";
    }
    const response = await fetch(path, {...options, headers, credentials:user ? "same-origin" : "omit", cache:"no-store"});
    const data = await response.json().catch(() => ({}));
    if (locked) throw Error("Вход изменился. Обновите страницу.");
    if (!response.ok) {
      const error = Error(data.error || "Не удалось выполнить запрос.");
      error.status = response.status;
      error.quota = data.quota;
      if ([401,403].includes(error.status)) void window.KTCompanion?.session().catch(() => {});
      throw error;
    }
    return data;
  }
  function loginUrl(next = location.href) {
    return "/account?" + new URLSearchParams({next:new URL(next, location.origin).href});
  }
  // The atlas updates its URL as visitors choose layouts.
  function updateReturn(event) {
    const link = event.target.closest?.(".companion-login");
    if (link) link.href = loginUrl();
  }
  document.addEventListener("pointerdown", updateReturn, true);
  document.addEventListener("focusin", updateReturn, true);
  document.addEventListener("click", updateReturn, true);
  return {ready, request, loginUrl, api, get user() { return user; }, get verified() { return verified; }};
})();
