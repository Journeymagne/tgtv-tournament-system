(function () {
  "use strict";
  const viewport = document.querySelector('meta[name="viewport"]');
  if (viewport && !viewport.content.includes('viewport-fit')) viewport.content += ', viewport-fit=cover';
  function brandLogoUrl(kind = "mark") {
    const theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    return `/brand/kt-companion/${kind}-${theme}.png`;
  }
  function syncBrandLogos() {
    for (const image of document.querySelectorAll("img[data-companion-logo]")) {
      image.src = brandLogoUrl(image.dataset.companionLogo);
    }
  }
  window.addEventListener("kt:appearance", syncBrandLogos);
  syncBrandLogos();
  const sites = window.KT_SITES || { subdomains: false, urls: {
    home: "/", initiative: "/initiative", tracker: "/tracker",
    tournament: "/tournament", studio: "/studio", killzoneStudio: "/killzone-studio/", dice: "/dice", faq: "/faq", combat: "/combat", training: "/knowthykt", tierlist: "/tierlist"
  } };
  const serviceUrl = name => new URL(sites.urls[name], location.origin).href;
  const path = location.pathname;
  const active = document.body.dataset.companionSection || sites.current ||
    (path.includes("initiative") ? "initiative" : path.includes("activation") ? "tracker" :
      path.startsWith("/tournament") || path.startsWith("/teams/") || path === "/index.html" ? "tournament" : "home");
  if (active === "home" && location.hash) {
    location.replace(serviceUrl("tournament") + location.search + location.hash);
    return;
  }
  for (const link of document.querySelectorAll("[data-companion-service]")) link.href = serviceUrl(link.dataset.companionService);
  let user;
  let tournamentHeader;
  const accounts = [];
  const mounts = [...document.querySelectorAll("[data-companion-nav]")];
  const hasPortalHelp = mounts.length > 0 && window.self === window.top;
  let helpSession = null, helpStyle, helpScript, mountHelp;
  let sessionVersion = 0, latestSession;
  const mainContent = document.querySelector('#app, main, #studio-workspace, #root');
  if (mainContent && !document.querySelector('.skip-link')) {
    if (!mainContent.id) mainContent.id = 'companion-main';
    if (!mainContent.hasAttribute('tabindex')) mainContent.tabIndex = -1;
    const skip = document.createElement('a');
    skip.className = 'companion-skip-link'; skip.href = '#' + mainContent.id;
    const labelSkip = () => { skip.textContent = window.KTAppearance?.locale === 'en' ? 'Skip to content' : 'Перейти к содержимому'; };
    labelSkip(); window.addEventListener('kt:locale', labelSkip);
    // Keep application hash routes intact when skipping the shared header.
    skip.addEventListener('click', event => { event.preventDefault(); mainContent.focus(); mainContent.scrollIntoView({ block: 'start' }); });
    document.body.prepend(skip);
  }
  for (const mount of mounts) {
    mount.className = "companion-utility";
    const brand = document.createElement("div");
    brand.className = "companion-service-brand";
    const home = document.createElement("a"); home.className = "companion-logo-link";
    home.href = serviceUrl("home"); home.setAttribute("aria-label", "На главную KT Companion"); home.title = "На главную KT Companion";
    const logo = document.createElement("img"); logo.dataset.companionLogo = "mark"; logo.src = brandLogoUrl(); logo.alt = ""; logo.width = 56; logo.height = 50;
    home.append(logo);
    const title = document.createElement("a");
    title.className = "companion-service-link";
    title.href = active === "account" ? "/account" : serviceUrl(active) + (active === "studio" ? "#/library" : active === "tournament" ? "#/leaderboard" : "");
    const name = document.createElement("span"); name.className = "companion-service-name";
    name.textContent = "KT COMPANION";
    title.append(name);
    const label = ({ account: "Почта и доступ", tournament: "Турнирная система", initiative: "Калькулятор инициативы", tracker: "Трекер активаций", studio: "КТ Студия", killzoneStudio: "Killzone Studio", dice: "Dice Generator", faq: "TTS Community FAQ", combat: "Combat Lab", training: "Know Thy Kill Team", tierlist: "Тирлист" })[active];
    if (label) {
      const tool = document.createElement("small"); tool.className = "companion-service-tool";
      tool.textContent = label; title.append(tool);
    }
    brand.append(home, title); mount.append(brand);
    const bar = document.createElement("div"); bar.className = "companion-account-bar";
    const profile = document.createElement("div"); profile.className = "companion-profile-slot"; profile.hidden = true;
    const controls = document.createElement("div"); controls.className = "companion-tools";
    bar.append(profile, controls); mount.append(bar);
    const status = document.createElement('span'); status.className = 'companion-account-status'; status.setAttribute('role','status'); bar.append(status);
    if (window.KTAppearance) {
      const language = document.createElement("button"); language.type = "button"; language.dataset.langToggle = "";
      const theme = document.createElement("div"); theme.className = "companion-theme-switch"; theme.setAttribute("role", "group");
      const themeButtons = [];
      const icons = {
        light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
        dark: '<path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"/>'
      };
      for (const value of ["light", "dark"]) {
        const button = document.createElement("button"); button.type = "button"; button.className = "companion-theme-button"; button.dataset.themeChoice = value;
        button.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[value] + '</svg>';
        button.addEventListener("click", () => window.KTAppearance.setTheme(value));
        themeButtons.push(button); theme.append(button);
      }
      function syncAppearance() {
        language.textContent = window.KTAppearance.locale.toUpperCase();
        language.setAttribute("aria-label", window.KTAppearance.locale === "ru" ? "Switch to English" : "Переключить на русский");
        language.title = language.getAttribute("aria-label");
        theme.setAttribute("aria-label", window.KTAppearance.locale === "ru" ? "Тема оформления" : "Color theme");
        for (const button of themeButtons) {
          const light = button.dataset.themeChoice === "light";
          const label = window.KTAppearance.locale === "ru" ? (light ? "Светлая тема" : "Тёмная тема") : (light ? "Light theme" : "Dark theme");
          button.setAttribute("aria-label", label); button.title = label;
          button.setAttribute("aria-pressed", String(window.KTAppearance.theme === button.dataset.themeChoice));
        }
      }
      language.addEventListener("click", () => window.KTAppearance.setLocale(window.KTAppearance.locale === "ru" ? "en" : "ru"));
      window.addEventListener("kt:appearance", syncAppearance); syncAppearance(); controls.append(language, theme);
    }
    {
      const account = document.createElement("div");
      account.className = "companion-account";
      controls.append(account);
      accounts.push(account);
    }
  }
  if (mounts[0]) {
    if (active === "tournament") {
      const menu = document.createElement("div"); menu.className = "companion-tournament-menu"; menu.hidden = true;
      const profile = mounts[0].querySelector(".companion-profile-slot");
      mounts[0].querySelector(".companion-service-brand").prepend(menu);
      tournamentHeader = { mount: mounts[0], menu, profile };
    }
    const notifications = document.querySelector(".floating-controls");
    if (notifications) {
      notifications.className = "companion-notifications";
      mounts[0].querySelector(".companion-tools").append(notifications);
    }
    const updateHeight = () => document.documentElement.style.setProperty("--companion-bar-height", mounts[0].offsetHeight + "px");
    updateHeight();
    new ResizeObserver(updateHeight).observe(mounts[0]);
  }
  function accountReturnUrl(next) {
    // Older sign-in links can wrap the original destination in several account URLs.
    while (next) {
      let target;
      try { target = new URL(next, location.origin); }
      catch { return null; }
      if (!["http:", "https:"].includes(target.protocol) || target.origin !== location.origin || target.username || target.password) return null;
      if (!["/account", "/account/", "/account/index.html"].includes(target.pathname)) return target.href;
      next = target.searchParams.get("next");
      if (!next) return location.origin + "/account";
    }
    return null;
  }
  function loginUrl(next = location.href) {
    const destination = new URL('/account', location.origin);
    const target = accountReturnUrl(next);
    if (target && target !== destination.href) destination.searchParams.set("next", target);
    return destination.href;
  }
  function setTournamentHeader(profile = null, menu = null) {
    if (!tournamentHeader) return false;
    profile?.classList.add("companion-profile");
    if (profile) {
      const name = profile.querySelector('.tournament-header-name');
      if (name) name.title = name.textContent;
      const image = profile.querySelector('.avatar-button img');
      image?.addEventListener('error', () => {
        const initials = String(name?.textContent || 'KT').trim().split(/\s+/).slice(0,2).map(part=>Array.from(part)[0] || '').join('').toUpperCase();
        image.parentElement?.replaceChildren(document.createTextNode(initials));
      }, { once:true });
    }
    tournamentHeader.profile.replaceChildren(...(profile ? [profile] : []));
    tournamentHeader.menu.replaceChildren(...(menu ? [menu] : []));
    tournamentHeader.profile.hidden = !profile;
    tournamentHeader.menu.hidden = !menu;
    tournamentHeader.mount.classList.toggle("companion-tournament-header", Boolean(profile));
    return true;
  }
  function adminAccountId(value) {
    return value?.isAdmin === true && value.id != null ? String(value.id) : null;
  }
  function removePortalHelp() {
    helpSession?.controller.abort();
    helpSession = null;
  }
  function invalidateSession() {
    sessionVersion++;
    latestSession = null;
    removePortalHelp();
  }
  function mountVerifiedHelp() {
    if (!helpSession || helpSession.mounted || !mountHelp || !helpStyle?.sheet) return;
    const { accountId, controller } = helpSession;
    helpSession.mounted = true;
    mountHelp(accountId, controller.signal, () => {
      if (controller.signal.aborted) return;
      invalidateSession();
      void session().catch(() => {});
    }, helpSession.canManage);
  }
  function registerPortalHelp(mount) {
    mountHelp = mount;
    mountVerifiedHelp();
  }
  function syncPortalHelp(verifiedUser) {
    if (!hasPortalHelp) return;
    const accountId = adminAccountId(verifiedUser);
    const canManage = verifiedUser?.isSuperAdmin === true;
    if ((helpSession?.accountId ?? null) !== accountId || (helpSession && helpSession.canManage !== canManage)) {
      removePortalHelp();
      if (accountId !== null) helpSession = { accountId, canManage, controller: new AbortController(), mounted: false };
    }
    if (!helpSession) return;
    if (!helpStyle) {
      const style = document.createElement('link');
      style.rel = 'stylesheet';
      style.href = '/portal-help.css?v=shared-f83eb8552e1a';
      style.onload = mountVerifiedHelp;
      style.onerror = () => { style.remove(); helpStyle = null; };
      helpStyle = style;
      document.head.append(style);
    }
    if (!mountHelp && !helpScript) {
      const script = document.createElement('script');
      script.src = '/portal-help.js?v=shared-f83eb8552e1a';
      script.onerror = () => { script.remove(); helpScript = null; };
      helpScript = script;
      document.head.append(script);
    }
    mountVerifiedHelp();
  }
  function setUser(value) {
    // Tournament screens also publish /api/me. Revoke immediately on a change
    // and let a fresh shared session authorize a newly announced administrator.
    const accountId = adminAccountId(value);
    const verifiedAdmin = accountId !== null && helpSession?.accountId === accountId;
    if (!verifiedAdmin) invalidateSession();
    publishUser(value);
    if (hasPortalHelp && accountId !== null && !verifiedAdmin) void session().catch(() => {});
  }
  function publishUser(value) {
    const previousId = user?.id;
    user = value;
    // Republish verified identity even when the shell's account is unchanged:
    // a consumer may have independently cleared authentication after a 401.
    window.dispatchEvent(new CustomEvent('kt:session', { detail: { user: user || null } }));
    if (active === "tournament") {
      for (const link of document.querySelectorAll('.companion-service-link')) link.href = serviceUrl('tournament') + (user ? '#/mygames' : '#/leaderboard');
    }
    if (!user) setTournamentHeader();
    for (const account of accounts) {
      account.replaceChildren();
      const slot = account.closest('.companion-account-bar').querySelector('.companion-profile-slot');
      // Preserve the tournament's in-app profile link and its navigation handler.
      if (!user || active !== 'tournament' || previousId !== user.id || !slot.querySelector('[data-header-profile]')) {
        slot.replaceChildren(); slot.hidden = !user;
        if (user) {
          const profile = document.createElement('a'); profile.className = 'companion-profile';
          profile.href = serviceUrl('tournament') + '#/profile'; profile.dataset.uiSkip = '';
          const avatar = document.createElement('span'); avatar.className = 'companion-avatar'; avatar.setAttribute('aria-hidden', 'true');
          const initials = String(user.name || 'KT').trim().split(/\s+/).slice(0,2).map(part=>Array.from(part)[0] || '').join('').toUpperCase() || 'KT';
          avatar.textContent = initials;
          if (user.avatarUrl) {
            const image = document.createElement('img'); image.alt = ''; image.decoding = 'async';
            image.addEventListener('error',()=>avatar.replaceChildren(document.createTextNode(initials)),{once:true});
            image.src = user.avatarUrl; avatar.replaceChildren(image);
          }
          const name = document.createElement('span'); name.className = 'companion-profile-name'; name.textContent = user.name; name.title = user.name;
          profile.append(avatar, name);
          const rating = user.ratings?.combined ?? user.rating;
          if (rating != null && Number.isFinite(Number(rating))) {
            const badge = document.createElement('span'); badge.className = 'companion-rating'; badge.textContent = 'MMR ' + Number(rating); profile.append(badge);
          }
          slot.append(profile);
        }
      }
      if (!user) {
        const link = document.createElement('a'); link.className = 'companion-login'; link.href = loginUrl(); link.textContent = 'Войти'; account.append(link);
      }
      if (user) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Выйти";
        button.addEventListener("click", async () => {
          const status = account.closest('.companion-account-bar').querySelector('.companion-account-status');
          status.textContent = '';
          button.disabled = true;
          try {
            await window.KTCommunity?.flush?.();
            const response = await fetch("/api/logout", { method: "POST", credentials: "same-origin" });
            if (!response.ok) throw Error("Не удалось выйти. Повторите попытку.");
            setUser(null);
            changed();
            location.reload();
          } catch (error) { button.disabled = false; status.textContent = error.message; }
        });
        account.append(button);
      }
    }
  }
  function changed() {
    try { localStorage.setItem("kt-companion-session-change", Date.now() + ":" + Math.random()); } catch {}
  }
  function session() {
    latestSession = readSession(++sessionVersion);
    return latestSession;
  }
  async function readSession(version) {
    let response, result;
    try {
      response = await fetch("/api/session", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw Error("Не удалось проверить вход. Обновите страницу.");
      result = await response.json();
    } catch (error) {
      if (version !== sessionVersion) return latestSession || { user: user ?? null };
      if (response?.status === 401 || response?.status === 403) removePortalHelp();
      throw error;
    }
    if (version !== sessionVersion) return latestSession || { user: user ?? null };
    const changedAccount = user !== undefined && (user?.id ?? null) !== (result.user?.id ?? null);
    const changedFAQAccess = active === "faq" && user !== undefined &&
      ["isAdmin", "isSuperAdmin", "isFAQModerator"].some(flag => Boolean(user?.[flag]) !== Boolean(result.user?.[flag]));
    syncPortalHelp(result.user);
    publishUser(result.user);
    if ((window.KTAccount?.id != null && String(result.user?.id) !== String(window.KTAccount.id)) ||
        (["tournament", "faq", "training"].includes(active) && changedAccount) || changedFAQAccess) location.reload();
    return result;
  }
  function returnAfterLogin() {
    const next = new URLSearchParams(location.search).get("next");
    if (!next || !user) return false;
    try {
      const target = new URL(next, location.origin);
      const origins = Object.keys(sites.urls).map(name => new URL(serviceUrl(name)).origin);
      // Exact configured origins only; never accept a wildcard suffix.
      if (!origins.includes(target.origin) || target.username || target.password) return false;
      target.searchParams.delete("next");
      location.replace(target.href);
      return true;
    } catch { return false; }
  }
  const ready = session();
  ready.catch(() => {
    // The tournament's /api/me may already have supplied a valid account.
    if (user !== undefined) return;
    setUser(null);
    for (const account of accounts) account.closest('.companion-account-bar').querySelector('.companion-account-status').textContent = "Не удалось проверить вход. Обновите страницу.";
  });
  window.KTCompanion = { ready, session, setUser, changed, loginUrl, accountReturnUrl, returnAfterLogin, serviceUrl, setTournamentHeader, brandLogoUrl, registerPortalHelp };
  if (active !== 'tournament' && mounts[0]) {
    const script = document.createElement('script'); script.src='/companion-notifications.js?v=shared-f83eb8552e1a'; document.head.append(script);
  }
  const exports = document.querySelector(".studio-export-menu");
  if (exports) {
    document.addEventListener("click", event => {
      if (!exports.contains(event.target) || event.target.closest(".studio-export-options button")) exports.open = false;
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && exports.open) { exports.open = false; exports.querySelector("summary").focus(); }
    });
  }
  window.addEventListener("storage", event => {
    if (event.key === "kt-companion-session-change") {
      invalidateSession();
      if (["tournament", "faq", "training"].includes(active) || (active === "studio" && window.KTAccount?.id != null)) location.reload();
      else void session().catch(() => {});
    }
  });
  window.addEventListener("focus", () => { void session().catch(() => {}); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void session().catch(() => {});
  });
  window.addEventListener("pagehide", event => {
    if (event.persisted) invalidateSession();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) void session().catch(() => {});
  });
})();
