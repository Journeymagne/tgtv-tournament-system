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
  const accountPanels = [];
  const mounts = [...document.querySelectorAll("[data-companion-nav]")];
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
    title.href = active === "account" ? "/account" : active === "maps" ? "/maps/index.html" : serviceUrl(active) + (active === "studio" ? "#/library" : active === "tournament" ? "#/leaderboard" : "");
    const name = document.createElement("span"); name.className = "companion-service-name";
    name.textContent = "KT COMPANION";
    title.append(name);
    const label = ({ account: path === "/account-email.html" ? "Почта и доступ" : "Единый аккаунт", maps: "Каталог расстановок", tournament: "Турнирная система", initiative: "Калькулятор инициативы", tracker: "Трекер активаций", studio: "КТ Студия", killzoneStudio: "Killzone Studio", dice: "Генератор кубов", faq: "TTS Community FAQ", combat: "КТ Калькулятор", training: "Know Thy Kill Team", tierlist: "Тирлисты" })[active];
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
        language.setAttribute("aria-label", window.KTAppearance.locale === "ru" ? "RU · Переключить на английский" : "EN · Switch to Russian");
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
      accountPanels.push(accountPanel(bar, profile, controls, account, status));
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
    mountServices(mounts[0]);
  }
  function avatarElement(person) {
    const avatar = document.createElement('span'); avatar.className = 'companion-avatar'; avatar.setAttribute('aria-hidden', 'true');
    const initials = String(person.name || 'KT').trim().split(/\s+/).slice(0,2).map(part=>Array.from(part)[0] || '').join('').toUpperCase() || 'KT';
    avatar.textContent = initials;
    if (person.avatarUrl) {
      const image = document.createElement('img'); image.alt = ''; image.decoding = 'async';
      image.addEventListener('error',()=>avatar.replaceChildren(document.createTextNode(initials)),{once:true});
      image.src = person.avatarUrl; avatar.replaceChildren(image);
    }
    return avatar;
  }
  // A phone or a small tablet has room for one row: the profile, language, theme and sign-out move
  // into a panel behind the avatar. The controls themselves are the same nodes.
  function accountPanel(bar, profile, controls, account, status) {
    const narrow = window.matchMedia?.("(max-width:900px)");
    const toggle = document.createElement("button"); toggle.type = "button"; toggle.className = "companion-panel-toggle";
    const panel = document.createElement("div"); panel.className = "companion-panel"; panel.hidden = true;
    panel.id = "companion-panel-" + accountPanels.length;
    toggle.setAttribute("aria-controls", panel.id);
    const openProfile = document.createElement("button"); openProfile.type = "button"; openProfile.className = "companion-panel-profile";
    openProfile.addEventListener("click", () => { close(); profile.querySelector("a")?.click(); });
    const theme = controls.querySelector(".companion-theme-switch");
    const appearance = window.KTAppearance;
    const row = control => {
      const line = document.createElement("div"); line.className = "companion-panel-row";
      const label = document.createElement("span"); line.append(label, control);
      return { line, label };
    };
    const languages = document.createElement("div"); languages.className = "companion-language-switch"; languages.setAttribute("role", "group");
    for (const locale of appearance ? ["ru", "en"] : []) {
      const button = document.createElement("button"); button.type = "button"; button.dataset.localeChoice = locale;
      button.textContent = locale.toUpperCase(); button.setAttribute("aria-label", locale === "ru" ? "RU · Русский" : "EN · English");
      button.addEventListener("click", () => appearance.setLocale(locale));
      languages.append(button);
    }
    const language = appearance && row(languages), themeSlot = document.createElement("div"), themes = appearance && row(themeSlot);
    if (appearance) panel.append(language.line, themes.line);
    let signedIn = null;
    function close() { panel.hidden = true; toggle.setAttribute("aria-expanded", "false"); }
    function label() {
      const english = appearance?.locale === "en";
      openProfile.textContent = english ? "Open profile" : "Открыть профиль";
      const name = signedIn ? (english ? "Profile and settings" : "Профиль и настройки") : (english ? "Settings" : "Настройки");
      toggle.setAttribute("aria-label", name); toggle.title = name;
      if (!appearance) return;
      language.label.textContent = english ? "Language" : "Язык"; themes.label.textContent = english ? "Theme" : "Тема";
      languages.setAttribute("aria-label", language.label.textContent);
      for (const button of languages.children) button.setAttribute("aria-pressed", String(button.dataset.localeChoice === appearance.locale));
    }
    function arrange() {
      const phone = Boolean(narrow?.matches);
      if (!phone) {
        close();
        bar.prepend(profile);
        const toggleLanguage = controls.querySelector("[data-lang-toggle]");
        if (theme) toggleLanguage.after(theme);
        if (theme) theme.after(account); else controls.prepend(account);
        openProfile.remove();
        return;
      }
      if (theme) themeSlot.append(theme);
      if (signedIn) { panel.prepend(profile, openProfile); panel.append(account); }
      else { controls.prepend(account); openProfile.remove(); bar.prepend(profile); }
    }
    toggle.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      toggle.setAttribute("aria-expanded", String(!panel.hidden));
    });
    document.addEventListener("click", event => {
      if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) close();
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !panel.hidden) { close(); toggle.focus(); }
    });
    profile.addEventListener("click", close);
    window.addEventListener("kt:appearance", label);
    narrow?.addEventListener("change", arrange);
    bar.append(toggle, panel, status);
    return function show(person) {
      signedIn = person || null;
      if (signedIn) toggle.replaceChildren(avatarElement(signedIn));
      else toggle.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9m5 0h2M4 17h2m5 0h9"/><circle cx="15.5" cy="7" r="2.5"/><circle cx="8.5" cy="17" r="2.5"/></svg>';
      close(); arrange(); label();
    };
  }
  // Home shows the service icons inline. Other pages use the rail and mobile drawer.
  // In the tournament app the rail opens together with the app's own sections (body.sidebar-open).
  function mountServices(mount) {
    const services = [
      ["home", "Главная", "Home", "Главная", "Home", '<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/>'],
      ["tournament", "Турниры", "Tournaments", "Турнирная система", "Tournament system", '<path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 20h8"/>'],
      ["combat", "Калькулятор", "Calculator", "КТ Калькулятор", "KT Calculator", '<circle cx="12" cy="12" r="7"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/>'],
      ["initiative", "Инициатива", "Initiative", "Калькулятор инициативы", "Initiative Calculator", '<rect x="4" y="4" width="16" height="16" rx="4"/><path stroke-width="3" d="M9 9h.01M15 15h.01M12 12h.01"/>'],
      ["tracker", "Трекер", "Tracker", "Трекер активаций", "Activation Tracker", '<path d="M3 6h6v12H3zM15 6h6v12h-6zM12 4v16"/>'],
      ["faq", "FAQ", "FAQ", "TTS Community FAQ", "TTS Community FAQ", '<path d="M3 5q5-1 9 2 4-3 9-2v14q-5-1-9 2-4-3-9-2zM12 7v14"/>'],
      ["studio", "Студия", "Studio", "КТ Студия", "KT Studio", '<path d="m4 20 1-5L16 4l4 4L9 19zM14 6l4 4"/>'],
      ["killzoneStudio", "Карты", "Maps", "Killzone Studio", "Killzone Studio", '<path d="m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"/>'],
      ["dice", "Кубики", "Dice", "Генератор кубов", "Dice Generator", '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>'],
      ["training", "Тренажёр", "Training", "Know Thy Kill Team", "Know Thy Kill Team", '<path d="m2 9 10-5 10 5-10 5zM6 11v5q6 4 12 0v-5"/>'],
      ["tierlist", "Тирлисты", "Tier lists", "Тирлисты", "Tier lists", '<path d="M4 6h16M4 12h11M4 18h6"/>']
    ].filter(([name]) => !sites.hidden?.includes(name));
    const icon = body => '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + '</svg>';
    const english = () => window.KTAppearance?.locale === "en";
    const labels = [];
    // The page translator skips the tournament app, so the menu carries both languages itself.
    const relabel = () => { for (const label of labels) label(); };
    function list(full) {
      const nav = document.createElement("nav"); nav.className = "companion-services"; nav.dataset.uiSkip = "";
      labels.push(() => nav.setAttribute("aria-label", english() ? "Services" : "Сервисы"));
      for (const [name, shortRu, shortEn, fullRu, fullEn, body] of services) {
        const link = document.createElement("a"); link.href = serviceUrl(name); link.innerHTML = icon(body);
        if (name === active) link.setAttribute("aria-current", "page");
        const text = document.createElement("span"); link.append(text);
        labels.push(() => {
          const title = english() ? fullEn : fullRu;
          text.textContent = full ? title : english() ? shortEn : shortRu;
          if (!full) link.title = title;
        });
        nav.append(link);
      }
      return nav;
    }

    if (active === "home") {
      for (const [key, , , , , drawing] of services) {
        const link = document.querySelector(`[data-companion-service="${key}"]`);
        link?.insertAdjacentHTML("afterbegin", icon(drawing));
      }
      return;
    }

    const rail = document.createElement("div"); rail.className = "companion-rail";
    rail.append(list(false));
    mount.after(rail);

    const open = document.createElement("button"); open.type = "button"; open.className = "companion-menu-button";
    open.setAttribute("aria-haspopup", "dialog"); open.innerHTML = icon('<path d="M4 7h16M4 12h16M4 17h16"/>');
    const dialog = document.createElement("dialog"); dialog.className = "companion-services-dialog"; dialog.dataset.uiSkip = "";
    // Focus starts on the drawer itself: a ring around the close button would greet every tap.
    dialog.tabIndex = -1; dialog.setAttribute("autofocus", "");
    const head = document.createElement("div"); head.className = "companion-services-head";
    const title = document.createElement("strong");
    const close = document.createElement("button"); close.type = "button"; close.innerHTML = icon('<path d="M6 6l12 12M18 6 6 18"/>');
    head.append(title, close); dialog.append(head, list(true));
    labels.push(() => {
      title.textContent = english() ? "Services" : "Сервисы";
      dialog.setAttribute("aria-label", title.textContent);
      close.setAttribute("aria-label", english() ? "Close menu" : "Закрыть меню");
      open.setAttribute("aria-label", english() ? "Open menu" : "Открыть меню");
    });
    open.addEventListener("click", () => dialog.showModal());
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    // The drawer belongs to narrow screens: turning a tablet brings the rail back.
    window.matchMedia("(min-width: 901px)").addEventListener("change", () => dialog.close());
    // A page restored by the Back button must not come back with the menu still open.
    window.addEventListener("pagehide", () => dialog.close());
    mount.querySelector(".companion-service-brand").prepend(open);
    document.body.append(dialog);

    relabel();
    window.addEventListener("kt:locale", relabel);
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
  function invalidateSession() {
    sessionVersion++;
    latestSession = null;
  }
  function setUser(value) {
    invalidateSession();
    publishUser(value);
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
          const avatar = avatarElement(user);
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
    for (const show of accountPanels) show(user);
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
      throw error;
    }
    if (version !== sessionVersion) return latestSession || { user: user ?? null };
    const changedAccount = user !== undefined && (user?.id ?? null) !== (result.user?.id ?? null);
    const changedFAQAccess = active === "faq" && user !== undefined &&
      ["isAdmin", "isSuperAdmin", "isFAQModerator"].some(flag => Boolean(user?.[flag]) !== Boolean(result.user?.[flag]));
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
  // Only a sideways swipe closes a panel: the finger moving up and down belongs to the list in it.
  // The panel needs touch-action: pan-y, or the browser takes the sideways movement for itself.
  function swipeToClose(panel, close) {
    let touch = null;
    const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const place = (shift, animated) => {
      panel.style.transition = animated && !calm() ? "transform .16s ease-out, opacity .16s ease-out" : "";
      panel.style.transform = shift ? `translateX(${shift}px)` : "";
      panel.style.opacity = shift ? String(Math.max(0, 1 - Math.abs(shift) / panel.offsetWidth)) : "";
    };
    panel.addEventListener("pointerdown", event => {
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      touch = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, sideways: false };
    });
    panel.addEventListener("pointermove", event => {
      if (touch?.id !== event.pointerId) return;
      const dx = event.clientX - touch.x, dy = event.clientY - touch.y;
      if (!touch.sideways) {
        if (Math.hypot(dx, dy) < 10) return;
        if (Math.abs(dx) < Math.abs(dy) * 1.5) { touch = null; return; }
        touch.sideways = true;
        panel.setPointerCapture(event.pointerId);
      }
      place(dx);
    });
    const finish = event => {
      if (touch?.id !== event.pointerId) return;
      const { sideways, x, at } = touch;
      touch = null;
      if (!sideways) return;
      const dx = event.clientX - x, distance = Math.abs(dx);
      const far = distance > Math.min(120, panel.offsetWidth / 3);
      const quick = distance > 40 && distance / Math.max(1, event.timeStamp - at) > 0.5;
      if (event.type === "pointercancel" || !(far || quick)) { place(0, true); return; }
      place(Math.sign(dx) * panel.offsetWidth, true);
      setTimeout(() => { close(); place(0); }, calm() ? 0 : 160);
    };
    panel.addEventListener("pointerup", finish);
    panel.addEventListener("pointercancel", finish);
  }
  const ready = session();
  ready.catch(() => {
    // The tournament's /api/me may already have supplied a valid account.
    if (user !== undefined) return;
    setUser(null);
    for (const account of accounts) account.closest('.companion-account-bar').querySelector('.companion-account-status').textContent = "Не удалось проверить вход. Обновите страницу.";
  });
  window.KTCompanion = { ready, session, setUser, changed, loginUrl, accountReturnUrl, returnAfterLogin, serviceUrl, setTournamentHeader, brandLogoUrl, swipeToClose };
  if (active !== 'tournament' && mounts[0]) {
    const script = document.createElement('script'); script.src='/companion-notifications.js?v=shared-0f6d882ce972'; document.head.append(script);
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
  // Returning to the tab fires focus and visibilitychange together; one check answers both.
  let resumedAt = 0;
  const resume = () => {
    if (Date.now() - resumedAt < 1000) return;
    resumedAt = Date.now();
    void session().catch(() => {});
  };
  window.addEventListener("focus", resume);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) resume(); });
  window.addEventListener("pagehide", event => {
    if (event.persisted) invalidateSession();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) void session().catch(() => {});
  });
})();
