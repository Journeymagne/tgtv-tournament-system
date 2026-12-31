// Administration UI, loaded on demand.
// Event organizers and judges also load this UI; the API enforces resource scope.
//
// Nothing here runs for a player who is not an administrator, and it was a
// fifth of the client bundle -- so app.js fetches this file only after /api/me
// says the visitor is one. It is a classic script loaded after app.js and shares
// that file's global scope, which is where state, api, t, escapeHtml and the
// render helpers come from. The export at the bottom is the surface app.js calls
// back into.

function adminTournamentSettingsContent(data, creating = false) {
  const tournament = data.tournament || {};
  const canApplyTiebreakers = (tournament.status === "in_progress" && !tournament.finalResults?.length) ||
    (tournament.status === "completed" && tournament.viewer?.canChangeCompletedTiebreakers);
  const hasTables = !creating && (tournament.venueMode === "irl" || tournament.participantMode === "team");
  const tabs = [
    ["tournament", t("admin.tournament.setup.tournament")],
    ["format", t("admin.tournament.setup.format")],
    ["registration", t("tournaments.registration.fields.heading")],
    ["rules", t("admin.tournament.setup.rules")],
    ["tiebreakers", t("admin.tournament.setup.tiebreakers")]
  ];
  if (hasTables) tabs.push(["tables", t("tournaments.tab.tables")]);
  const active = tabs.some(([id]) => id === state.tournamentSetupTab) ? state.tournamentSetupTab : "tournament";

  return `
    <div class="tournament-setup" data-tournament-setup>
      <div class="tabs tournament-setup-tabs" role="tablist" aria-label="${t("tournaments.tab.settings")}">
        ${tabs.map(([id, label]) => `
          <button type="button" class="tab ${id === active ? "active" : ""}" role="tab"
            id="tournament-setup-tab-${id}" aria-controls="tournament-setup-panel-${id}" aria-selected="${id === active}"
            tabindex="${id === active ? "0" : "-1"}" data-tournament-setup-tab="${id}">${label}</button>
        `).join("")}
      </div>
      ${adminTournamentSetupForm(data, { active, creating, canApplyTiebreakers })}
      ${canApplyTiebreakers ? adminTournamentSetupPanel("tiebreakers", active, adminLiveTiebreakersForm(tournament)) : ""}
      ${hasTables ? adminTournamentSetupPanel("tables", active, adminTournamentTablesContent(data)) : ""}
    </div>
  `;
}

function adminTournamentSetupPanel(id, active, content) {
  return `<section class="tournament-setup-panel" role="tabpanel" id="tournament-setup-panel-${id}"
    aria-labelledby="tournament-setup-tab-${id}" data-tournament-setup-panel="${id}" ${active === id ? "" : "hidden"}>
    ${content}
  </section>`;
}

function wireFeedbackAdminActions() {
  document.querySelectorAll("[data-feedback-status]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await api(`/api/admin/feedback/${button.dataset.feedbackStatus}`, {
          method: "PATCH",
          body: { status: button.dataset.status }
        });
        await loadFeedback();
        renderFeedback();
      } catch (err) {
        setMessage(err.message, true);
      }
    });
  });
  document.querySelectorAll("[data-feedback-delete]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (!await confirmDelete(t("dialog.feedback.delete"))) return;
      try {
        await api(`/api/admin/feedback/${button.dataset.feedbackDelete}`, { method: "DELETE" });
        await loadFeedback();
        renderFeedback();
      } catch (err) {
        setMessage(err.message, true);
      }
    });
  });
}

function adminPlayerToolsCard(user) {
  const reset = state.adminPasswordReset?.userId === user.id ? state.adminPasswordReset : null;
  return `
    <div class="card panel">
      <div class="panel-header">
        <div>
          <h3>${t("profile.admin.toolsTitle")}</h3>
          <p class="muted">${t("profile.admin.toolsSubtitle")}</p>
        </div>
      </div>
      <div class="row-actions">
        <button class="danger-button" data-admin-reset-password="${user.id}">${t("profile.admin.resetPassword")}</button>
      </div>
      ${reset?.delivery === 'email' ? '<p class="muted">' + adminLabel('Запрос на восстановление принят. Письмо будет отправлено на подтверждённую почту; повторная отправка ограничена одной в минуту.', 'Recovery requested. An email will be sent to the confirmed address; resends are limited to once per minute.') + '</p>' : ''}
      ${reset?.password ? `
        <div class="row-card admin-password-card">
          <div class="row-main">
            <div class="row-title">${t("profile.admin.tempPasswordTitle")}</div>
            <div class="row-meta">${t("profile.admin.tempPasswordHint")}</div>
          </div>
          <div class="row-actions">
            <code class="admin-password-value">${escapeHtml(reset.password)}</code>
            <button class="small-button" data-admin-copy-password="${escapeHtml(reset.password)}">${t("profile.admin.copy")}</button>
          </div>
        </div>
      ` : ""}
    </div>
  `;
}

function wireAdminPlayerTools(profileUserId) {
  document.querySelector("[data-admin-reset-password]")?.addEventListener("click", async () => {
    const confirmed = await confirmAction({ message: t("dialog.admin.resetPassword"), confirmLabel: t("profile.admin.resetPassword") });
    if (!confirmed) return;
    try {
      const data = await api(`/api/admin/users/${profileUserId}/reset-password`, { method: "POST" });
      state.adminPasswordReset = { userId: profileUserId, password: data.password, delivery: data.delivery };
      renderShell();
    } catch (err) {
      setPlayerProfileMessage(err.message, true);
    }
  });
  document.querySelector("[data-admin-copy-password]")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const originalText = button.textContent;
    try {
      await copyText(button.dataset.adminCopyPassword);
      button.textContent = t("profile.admin.copied");
      button.disabled = true;
      window.setTimeout(() => {
        button.textContent = originalText;
        button.disabled = false;
      }, 1400);
    } catch (err) {
      setPlayerProfileMessage(err.message, true);
    }
  });
}

function adminPendingGamesCard(profile) {
  const games = profile.pendingGames || [];
  return `
    <div class="card panel">
      <div class="panel-header">
        <div>
          <h3>${t("profile.admin.pendingGamesTitle")}</h3>
          <p class="muted">${t("profile.admin.pendingGamesSubtitle")}</p>
        </div>
      </div>
      <div class="list">
        ${games.length ? games.map((game) => `
          <div class="row-card">
            <div class="row-main">
              <div class="row-title">${gamePlayerLinks(game)}</div>
              <div class="row-meta">${pendingResultSummary(game, { links: true })}</div>
            </div>
            <div class="row-actions">
              <a href="/tournament#/administration/games/game/${game.id}" data-app-link class="small-button" data-admin-pending-open="${game.id}">${t("tournaments.card.open")}</a>
              ${game.sourceType !== "tournament_match" ? `<button class="small-button" data-admin-pending-confirm="${game.id}" data-result-revision="${game.resultRevision}">${t("games.detail.forceConfirm")}</button>` : ""}
              ${!["team_match_game", "tournament_match"].includes(game.sourceType) ? `<button class="danger-button" data-admin-pending-delete="${game.id}">${t("common.delete")}</button>` : ""}
            </div>
          </div>
        `).join("") : `<div class="empty">${t("profile.admin.pendingGamesEmpty")}</div>`}
      </div>
    </div>
  `;
}

function wireAdminPendingGameButtons(profileUserId) {
  document.querySelectorAll("[data-admin-pending-open]").forEach((button) => {
    button.addEventListener("click", async () => {
      await openGameDetail(Number(button.dataset.adminPendingOpen));
    });
  });
  document.querySelectorAll("[data-admin-pending-delete]").forEach((button) => {
    button.addEventListener("click", async () => {
      await adminDeleteGame(Number(button.dataset.adminPendingDelete), profileUserId);
    });
  });
  document.querySelectorAll("[data-admin-pending-confirm]").forEach((button) => {
    button.addEventListener("click", async () => {
      await adminForceConfirmGame(Number(button.dataset.adminPendingConfirm), profileUserId, button.dataset.resultRevision);
    });
  });
}

function adminChallengeActions(progress) {
  const current = progress.teams.find((item) => item.status === "current");
  return `
    <div class="row-actions">
      ${current ? `<button class="primary-button" data-credit-user="${progress.user.id}" data-credit-team="${escapeHtml(current.team)}">${t("challenge.admin.creditNext")}</button>` : ""}
      ${progress.wildcards.filter((item) => item.status !== "completed").map((item) => `
        <button class="small-button" data-credit-user="${progress.user.id}" data-credit-team="${escapeHtml(item.team)}">${t("challenge.admin.creditTeam", { team: escapeHtml(item.team) })}</button>
      `).join("")}
    </div>
  `;
}

// The stems are the Kill Team names; only the spellings that differ from the
// file on disk are listed. WebP at the same 256x256 is visually identical to
// the PNG it replaced and 42% of the bytes -- which matters because the stats
// and challenge screens render all 48 of these at once.

async function adminChallengeCredit(userId, team, action) {
  if (action === "remove" && !await confirmAction({
    message: t("challenge.admin.confirmSubtract", { team }),
    confirmLabel: t("challenge.card.subtract")
  })) return;
  try {
    const data = await api(`/api/admin/users/${userId}/challenge-credit`, { method: "POST", body: { team, action, track: state.challengeTab } });
    upsertChallengeProgress(data.progress);
    state.selectedChallengeUserId = userId;
    renderChallenge();
  } catch (err) {
    setMessage(err.message, true);
  }
}

async function adminDeleteGame(gameId, profileUserId = null) {
  const game = getKnownGame(gameId);
  const confirmed = await confirmDelete(
    game?.status === "pending_confirmation" ? t("dialog.games.deletePendingGame") : t("dialog.games.deleteActiveGame")
  );
  if (!confirmed) return;
  try {
    await api(`/api/admin/games/${gameId}`, { method: "DELETE" });
    await refresh();
    if (state.me?.isAdmin) await loadAdminGames();
    await loadGames();
    if (profileUserId) {
      await loadPlayerProfile(profileUserId);
      renderShell();
      setPlayerProfileMessage(t("message.games.deleted"));
      return;
    }
    state.view = "games";
    state.gamesTab = state.me?.isAdmin ? "sessions" : "history";
    state.selectedGameId = null;
    syncAppHash();
    renderShell();
  } catch (err) {
    setMessage(err.message, true);
    setPlayerProfileMessage(err.message, true);
  }
}

async function adminRecalculateGameRating(gameId, button) {
  if (button.disabled) return;
  button.disabled = true;
  const isCurrent = () => state.view === "gameDetail" && Number(state.selectedGameId) === Number(gameId);
  try {
    if (!await confirmAction({ message: t("dialog.games.recalculateRating"), confirmLabel: t("games.detail.recalculateRating"), danger: false })) return;
    await api(`/api/admin/games/${gameId}/recalculate-rating`, { method: "POST" });
    await refresh();
    await Promise.all([loadTop(), loadGames()]);
    await loadGame(gameId);
    if (isCurrent()) {
      renderShell();
      setMessage(t("message.games.ratingRecalculated"));
    }
  } catch (err) {
    if (isCurrent()) setMessage(err.message, true);
  } finally {
    button.disabled = false;
  }
}

async function adminForceConfirmGame(gameId, profileUserId = null, expectedResultRevision) {
  const confirmed = await confirmAction({ message: t("dialog.games.forceConfirmResult"), confirmLabel: t("games.detail.forceConfirm"), danger: false });
  if (!confirmed) return;
  try {
    await api(`/api/admin/games/${gameId}/confirm-result`, { method: "POST", body: { expectedResultRevision } });
    await refresh();
    if (state.me?.isAdmin) await loadAdminGames();
    await loadTop();
    await loadGames();
    if (profileUserId) {
      await loadPlayerProfile(profileUserId);
      renderShell();
      setPlayerProfileMessage(t("message.games.forceConfirmed"));
      return;
    }
    if (state.view === "gameDetail") {
      state.selectedGameId = gameId;
      await loadGame(gameId);
    }
    renderShell();
  } catch (err) {
    if (err.status === 409) {
      if (profileUserId) await loadPlayerProfile(profileUserId);
      else if (state.view === "gameDetail") await loadGame(gameId);
      else await loadAdminGames();
      renderShell();
    }
    setMessage(err.message, true);
    setPlayerProfileMessage(err.message, true);
  }
}

async function loadAdminTeams() {
  const sequence=loadAdminTeams.sequence=(loadAdminTeams.sequence||0)+1;
  const data = await api(`/api/admin/teams?page=${state.adminTeamsPage || 1}&q=${encodeURIComponent(state.adminTeamsQuery || "")}`);
  if(sequence!==loadAdminTeams.sequence)return;
  state.adminTeams = data.teams || []; state.adminTeamsPagination = data.pagination;
}

function adminTeamsPanel() {
  return `<section class="card panel">
    <div class="panel-header"><div><h2>${t("teams.admin.title")}</h2><p class="muted">${t("teams.admin.hint")}</p></div></div>
    <div class="filter-row"><div class="field compact-field"><label for="admin-teams-search">${t("teams.search.label")}</label><input id="admin-teams-search" type="search" value="${escapeHtml(state.adminTeamsQuery)}" placeholder="${t("teams.search.placeholder")}" data-admin-teams-search></div></div>
    <div data-admin-teams-results>${teamsTable(state.adminTeams, { admin: true })}</div>
    <div class="message" data-message></div>
  </section>`;
}

function wireAdminTeams() {
  wireTeamLinks(); wirePaginationControls();
  wireRemoteAdminSearch('[data-admin-teams-search]','adminTeamsQuery','adminTeamsPage',loadAdminTeams,() => {
    document.querySelector('[data-admin-teams-results]').innerHTML=teamsTable(state.adminTeams,{admin:true});
    wireTeamLinks(); wirePaginationControls();
  });
}
function wireRemoteAdminSearch(selector,key,pageKey,load,render) {
  const input=document.querySelector(selector); if(!input)return;
  let timer,sequence=0;
  input.oninput=()=>{
    clearTimeout(timer); const current=++sequence;
    state[key]=input.value; state[pageKey]=1;
    timer=setTimeout(async()=>{try{
      await load(); if(current!==sequence || !input.isConnected)return; render();
    }catch(error){if(current===sequence)setMessage(error.message,true);}},220);
  };
}

async function loadAdminUsers() {
  const sequence=loadAdminUsers.sequence=(loadAdminUsers.sequence||0)+1;
  const data = await api(`${state.me?.isAdmin ? "/api/admin/users" : "/api/users"}?page=${state.adminUsersPage || 1}&q=${encodeURIComponent(state.adminUsersQuery || "")}`);
  if(sequence!==loadAdminUsers.sequence)return;
  state.adminUsers = data.users || []; state.adminUsersPagination = data.pagination;
}

async function loadAdminGames() {
  const data = await api("/api/admin/games");
  state.adminGames = data.games || [];
}

async function loadAdminTournaments() {
  const data = await api(`/api/admin/tournaments?page=${state.adminTournamentsPage || 1}`);
  state.adminTournaments = data.tournaments || []; state.adminTournamentsPagination = data.pagination;
}

async function openAdminTournamentList() {
  await loadAdminTournaments();
  state.adminTournamentMode = "list";
  state.selectedTournamentId = null;
  state.adminTournamentDetail = null;
  syncAppHash();
  renderTournaments();
}

async function loadTournamentAdmin() {
  if (state.selectedTournamentId) {
    await loadAdminTournamentDetail(state.selectedTournamentId);
    return;
  }
  if (state.adminTournamentMode !== "create") await loadAdminTournaments();
  else {
    state.calendarTournamentSource = null;
    state.tournamentCreateOptions = null;
    state.tournamentCreateError = "";
    const origin = navigationUrl();
    try {
      const { source, options } = await loadTournamentCreateContext();
      if (navigationUrl() !== origin) return;
      state.calendarTournamentSource = source;
      state.tournamentCreateOptions = options;
    } catch (error) {
      if (navigationUrl() === origin) state.tournamentCreateError = error.message;
    }
  }
}

async function loadTournamentCreateContext() {
  const query = new URLSearchParams(location.search);
  const sourceId = query.get('calendarEvent');
  const source = sourceId ? await api(`/api/admin/calendar-events/${encodeURIComponent(sourceId)}`) : null;
  const event = source?.event;
  if (event?.tournamentCreated) return { source, options: { options: [] } };
  const fixed = event ? {
    id: event.providerId ?? "",
    provider: event.provider && { ...event.provider, viewer: { canCreateEvents: event.viewer?.canCreateTournament } }
  } : null;
  const options = await loadEventProviderOptions(query.get("provider") || "", fixed);
  return { source, options };
}

async function loadAdminTournamentDetail(id) {
  state.selectedTournamentId = Number(id);
  const origin = navigationUrl();
  const data = await api(`/api/admin/tournaments/${state.selectedTournamentId}`);
  if (navigationUrl() !== origin || state.selectedTournamentId !== Number(id)) return;
  state.adminTournamentDetail = data;
  await loadAdminUsers();
}

function adminTournamentAdminView() {
  if (state.adminTournamentDetail) return adminTournamentDetailPanel(state.adminTournamentDetail);
  if (state.adminTournamentMode === "create") return adminTournamentCreatePanel();
  return adminTournamentsPanel();
}

function adminTournamentsPanel() {
  const tournaments = state.adminTournaments || [];
  return `
    <section class="card panel admin-tournaments-panel">
      <div class="panel-header">
        <div>
          <h2>${t("tournaments.tab.adminList")}</h2>
          <p class="muted">${t("admin.tournament.list.hint")}</p>
        </div>
        ${canCreateTournamentUi() ? `<a class="primary-button" data-app-link data-app-route href="/tournament#/administration/tournaments/admin/create">${t("admin.tournament.list.create")}</a>` : ""}
      </div>
      ${tournamentListSections(tournaments, { admin: true, renderCard: adminTournamentRow })}
      ${state.adminTournamentsPagination ? paginationMarkup("admin-tournaments",state.adminTournamentsPagination,"tournaments.pagination.items") : ""}
      <div class="message" data-message></div>
    </section>
  `;
}

function adminRegistrationLimitField(tournament = {}, disabled = "") {
  const locked = Boolean(disabled) || tournament.viewer?.canManageWaitlist === false;
  const limitLocked = disabled || (locked && tournament.waitlistEnabled);
  return `<div class="field">
    <label for="tournament-registration-limit">${t("tournaments.registration.limit")}</label>
    <input id="tournament-registration-limit" name="registrationLimit" type="number" min="1" step="1" value="${tournament.registrationLimit || ""}" placeholder="${t("tournaments.registration.optional")}" ${limitLocked ? "disabled" : ""}>
    <label class="checkbox-line"><input name="waitlistEnabled" type="checkbox" role="switch"
      ${tournament.waitlistEnabled ? "checked" : ""} ${locked ? 'data-locked="1"' : ""}
      ${locked || !tournament.registrationLimit ? "disabled" : ""}>
      ${t("tournaments.waitlist.title")}</label>
  </div>`;
}

function adminFactionCountField(tournament = {}, disabled = "") {
  return `<div class="field"><label for="tournament-faction-count">${t("tournaments.factions.count")}</label>
    <select id="tournament-faction-count" name="factionCount" ${disabled}>
      ${[1, 2, 3].map(count => `<option value="${count}" ${(tournament.factionCount || 1) === count ? "selected" : ""}>${count}</option>`).join("")}
    </select><span class="field-help">${t("tournaments.factions.countHint")}</span></div>`;
}

function registrationPaymentCheckbox(entry, kind, canManagePayments) {
  const individual = kind === "participants";
  if (entry.isProxy || typeof entry.paid !== "boolean") return individual ? "<span>—</span>" : "";
  const label = escapeHtml(t("admin.players.paymentFor", { name: individual ? entry.displayName : entry.name }));
  return `<div class="registration-payment">
    <label title="${label}"><input type="checkbox" data-registration-paid="${entry.id}" data-registration-kind="${kind}"
      aria-label="${label}" ${entry.paid ? "checked" : ""} ${!canManagePayments || entry.status === "removed" ? "disabled" : ""}>
      ${individual ? "" : t("tournaments.registration.paid")}</label>
    <span class="field-help" data-payment-status role="status"></span>
  </div>`;
}

function adminRegistrationAnswerDetails(entry, kind, tournament) {
  if (tournament.viewer?.canAdmin === false || !canManageTournamentUi(tournament)) return "";
  return `<details class="admin-settings-section" data-registration-answers="${entry.id}" data-registration-kind="${kind}">
    <summary>${registrationFieldText("answers")}</summary><div data-answer-content aria-live="polite"></div>
  </details>`;
}

async function registrationAnswersMarkup(tournamentId, kind, entryId) {
  const { answers } = await api(`/api/admin/tournaments/${tournamentId}/registration-answers/${kind}/${entryId}`);
  return answers.length ? `<dl>${answers.map(({ title, value }) => {
    const answer = typeof value === "boolean" ? t(value ? "common.yes" : "common.no") : value;
    return `<dt><strong>${escapeHtml(title)}</strong></dt><dd>${escapeHtml(answer).replace(/\r?\n/g, "<br>")}</dd>`;
  }).join("")}</dl>` : `<p class="muted">${registrationFieldText("noAnswers")}</p>`;
}

function wireAdminRegistrationAnswers(data) {
  const tournament = data?.tournament;
  const panel = document.querySelector(".tournament-participant-admin");
  if (!panel || panel.answersWired || !tournament || tournament.viewer?.canAdmin === false || !canManageTournamentUi(tournament)) return;
  panel.answersWired = true;
  const requests = new WeakMap();
  panel.addEventListener("toggle", async event => {
    const details = event.target;
    if (!details.matches("[data-registration-answers]") || !details.open) return;
    const content = details.querySelector("[data-answer-content]");
    content.textContent = t("common.loading");
    try {
      if (!requests.has(details)) {
        const { registrationKind, registrationAnswers: entryId } = details.dataset;
        requests.set(details, registrationAnswersMarkup(tournament.id, registrationKind, entryId));
      }
      content.innerHTML = await requests.get(details);
    } catch (error) {
      requests.delete(details);
      content.textContent = error.message;
    }
  }, true);
}

async function updateRegistrationPayment(data, kind, entryId, paid) {
  const result = await api(`/api/admin/tournaments/${data.tournament.id}/${kind}/${entryId}/payment`, {
    method: "PATCH", body: { paid }
  });
  const entry = data[kind]?.find(item => item.id === Number(entryId));
  if (entry) entry.paid = result.paid;
  return result.paid;
}

function wireRegistrationPayments(data) {
  if (!data?.tournament?.viewer?.canManagePayments) return;
  document.querySelectorAll("[data-registration-paid]").forEach((input) => {
    onLive(input, "change", async () => {
      const paid = input.checked;
      const kind = input.dataset.registrationKind;
      const status = input.closest(".registration-payment").querySelector("[data-payment-status]");
      input.disabled = true;
      status.textContent = t("admin.tournament.autosave.saving");
      try {
        input.checked = await updateRegistrationPayment(data, kind, input.dataset.registrationPaid, paid);
        status.textContent = t("admin.tournament.autosave.saved");
      } catch (err) {
        input.checked = !paid;
        status.textContent = err.message;
        if (kind === "participants") window.alert(err.message);
      } finally {
        input.disabled = false;
      }
    });
  });
}

function clearCalendarTournamentSource() {
  state.calendarTournamentSource = null;
  const url = new URL(window.location.href);
  url.searchParams.delete('calendarEvent');
  url.searchParams.delete('provider');
  pushAppLocation(url.href, { replace: true });
}

function adminTournamentCreatePanel() {
  const source = state.calendarTournamentSource;
  const data = source ? {
    tournament: { ...source.tournamentDefaults, calendarTimeZone: source.event.timeZone }
  } : {};
  if (source?.event.tournamentCreated) return `<section class="card panel"><h2>${t('calendar.alreadyCreated')}</h2><a class="primary-button" href="/tournament#/administration/tournaments/admin/${source.event.tournament.id}">${t('calendar.openTournament')}</a></section>`;
  return `
    <section class="card panel">
      <div class="panel-header">
        <div>
          <h2>${t("admin.tournament.create.title")}</h2>
          <p class="muted">${t("admin.tournament.create.hint")}</p>
        </div>
        <button type="button" class="ghost-button" data-admin-tournament-create-cancel>${t("common.back")}</button>
      </div>
      ${state.tournamentCreateOptions?.options.length ? adminTournamentSettingsContent(data, true)
        : `<p role="alert" class="empty">${escapeHtml(state.tournamentCreateError || t("providers.permissionLost"))}</p>`}
      <div class="message" data-message role="status"></div>
    </section>
  `;
}

function adminTournamentRow(tournament) {
  return `
    <div class="row-card tournament-card">
      <div class="row-main tournament-card-heading">
        ${tournament.logoData || tournament.provider ? tournamentLogoMarkup(tournament) : ""}
        <div>
        <a href="/tournament#/administration/tournaments/admin/${tournament.id}" data-app-link class="text-button row-title" data-admin-tournament-open="${tournament.id}">${escapeHtml(tournament.name || t("tournaments.list.untitled"))}</a>
        ${tournament.provider ? eventProviderLink(tournament.provider) : ""}
        <div class="row-meta">${escapeHtml(tournamentFormatLabel(tournament))} / ${escapeHtml(tournament.slug)} / ${tournamentDateLabel(tournament)}</div>
        </div>
      </div>
      <div class="tournament-card-actions">
        <span class="status ${tournamentStatusClass(tournament.status)}">${escapeHtml(tournamentStatusLabel(tournament.status))}</span>
        <div class="tournament-card-buttons">
          <a href="/tournament#/administration/tournaments/admin/${tournament.id}" data-app-link class="small-button" data-admin-tournament-open="${tournament.id}">${t("admin.action.open")}</a>
        </div>
      </div>
    </div>
  `;
}

function adminTournamentDetailPanel(data) {
  const workflow = adminTournamentWorkflow(data);
  const editButton = state.tournamentInfoTab !== "settings" && data.tournament?.viewer?.canAdmin !== false && canManageTournamentUi(data.tournament)
    ? `<button type="button" class="${workflow ? "small-button" : "primary-button"}" data-tournament-info-tab="settings">${t("admin.workflow.settings")}</button>`
    : "";
  return `
    <section class="card panel admin-tournament-detail" data-live-view="adminTournament">
      ${tournamentInfoPanel(data, {
        admin: true, showBack: true, workflow,
        actions: adminTournamentMenu(data, tournamentCheckInButton(data.tournament) + editButton),
        tabActions: (tab) => adminTournamentActionButtons(data, tab)
      })}
      <div class="message" data-message></div>
    </section>
  `;
}

function adminTournamentMenu(data, editButton = "") {
  const tournament = data.tournament || {};
  const canExport = tournament.id && tournament.participantMode !== "team";
  const maintenance = adminTournamentActionButtons(data, "maintenance");
  return `
    <div class="tournament-toolbar" role="group" aria-label="${t("admin.tournament.detail.management")}">
      ${editButton}
      <button type="button" class="small-button" data-admin-tournament-copy="${escapeHtml(tournamentPublicUrl(tournament))}">${t("admin.tournament.detail.copyLink")}</button>
      <details class="tournament-settings-menu">
        <summary class="small-button">${t("admin.workflow.more")}
          <svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>
        </summary>
        <div class="tournament-settings-panel">
          <div class="tournament-settings-group">
            <button type="button" data-tournament-history>
              <svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2.4 7M3 4v7h7M12 7v5l3 2"/></svg>
              ${t("admin.tournament.detail.history")}
            </button>
            ${canExport ? `<button type="button" data-admin-tournament-action="export-excel">
              <svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/></svg>
              ${t("admin.tournament.action.exportExcel")}
            </button>` : ""}
          </div>
          ${maintenance ? `<div class="tournament-settings-group">${maintenance}</div>` : ""}
          ${tournament.viewer?.canDelete ? `<div class="tournament-settings-group">
            <button type="button" data-admin-tournament-action="delete">
              <svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>
              ${t("admin.tournament.detail.delete")}
            </button>
          </div>` : ""}
        </div>
      </details>
    </div>
  `;
}

function preparedFirstRound(data) {
  return data.tournament.status === "registration_closed"
    ? data.rounds?.find(round => round.roundNumber === 1 && round.status === "not_ready") : null;
}

function adminTournamentWorkflow(data, emptyMatches = false) {
  const tournament = data.tournament;
  if (!["draft", "registration_open", "registration_closed"].includes(tournament.status)) return "";
  const action = (id, label, style = "small-button") =>
    `<button type="button" class="${style}" data-admin-tournament-action="${id}">${t(label)}</button>`;
  const entries = (style) => `<button type="button" class="${style}" data-tournament-info-tab="participants" data-focus-entries>${t(tournament.participantMode === "team" ? "admin.workflow.manageRosters" : "admin.workflow.managePlayers")}</button>`;
  let status = tournamentStatusLabel(tournament.status);
  let primary, secondary = "", hint = "";
  const issue = data.firstRoundEntryIssue;
  if (issue) {
    const key = `admin.workflow.${issue.reason}`;
    hint = issue.missing ? plural(key, issue.missing) : t(key, issue);
  }
  if (tournament.status === "draft") {
    status = t("admin.workflow.draftSaved");
    primary = action("publish-open", "admin.tournament.action.publishOpen", "primary-button");
    secondary = action("publish-closed", "admin.tournament.action.publishClosed");
  } else if (tournament.status === "registration_open") {
    primary = action("close-registration", "admin.tournament.action.closeRegistration", "primary-button");
    if (hint) secondary = entries("small-button");
  } else {
    secondary = action("reopen-registration", "admin.tournament.action.reopenRegistration");
    if (preparedFirstRound(data) && issue?.reason !== "pendingFactions") {
      status = t("admin.workflow.pairsReady");
      hint = t("admin.workflow.entriesResetPairs");
      primary = action("start", "admin.tournament.action.start", "primary-button");
      secondary = action("generate-next-round", "admin.tournament.action.editFirst") + secondary;
    } else {
      const style = emptyMatches ? "small-button" : "primary-button";
      primary = issue ? entries(style) : action("generate-next-round", tournament.roundDraft ? "admin.round.resumeDraft" : "admin.workflow.prepareFirst", style);
    }
  }
  if (emptyMatches) return `<div class="empty tournament-empty-pairings"><p>${escapeHtml(hint || t("admin.workflow.noPairs"))}</p>${primary}</div>`;
  const attendance = tournament.checkInEnabled ? tournamentCheckInPlayers(data) : [];
  return `<div class="tournament-workflow">
    <p class="tournament-compact-status"><span class="status-dot ${tournamentStatusClass(tournament.status)}" aria-hidden="true"></span>${escapeHtml(status)}</p>
    ${attendance.length ? `<div class="workflow-attendance">
      <button type="button" class="small-button" data-tournament-info-tab="participants" data-focus-entries data-check-in-count>${tournamentCheckInCount(attendance)}</button>
      <span class="field-help">${t("admin.workflow.optionalCheckIn")}</span>
    </div>` : ""}
    ${hint ? `<p class="field-help">${escapeHtml(hint)}</p>` : ""}
    <fieldset class="row-actions tournament-workflow-actions" aria-label="${t("admin.tournament.detail.management")}">${primary}${secondary}</fieldset>
  </div>`;
}

function adminTournamentActionButtons(data, tab) {
  const tournament = data.tournament || {};
  const buttons = [];
  if ((!tab || tab === "matches") && tournament.participantMode === "team" && tournament.status === "registration_closed" && preparedFirstRound(data)) {
    buttons.push(`<button class="danger-button" data-admin-tournament-action="rollback-latest-round">${t("admin.tournament.action.rollbackLatestRound")}</button>`);
  }
  if ((!tab || tab === "matches") && tournament.status === "in_progress") {
    const rollbackState = rollbackRoundActionState(data);
    if (tournament.venueMode === "tts" && data.rounds?.some(round => round.status === "active")) {
      buttons.push(`<button type="button" class="small-button" data-admin-tournament-action="edit-round-deadline">${t("admin.round.editDeadline")}</button>`);
    }
    if (tournament.participantMode !== "team" && tournament.format === "swiss" &&
        data.rounds?.[data.rounds.length - 1]?.status === "active" && !tournament.roundDraft) {
      buttons.push(`<button class="small-button" data-admin-tournament-action="edit-active-pairings">${t("admin.round.editPairings")}</button>`);
    }
    if (tournament.participantMode === "team" && (data.rounds || []).length && !tournament.roundDraft) {
      buttons.push(`<button class="small-button" data-admin-tournament-action="edit-round-tables">${t("admin.round.editTables")}</button>`);
    }
    if (rollbackState.roundNumber) {
      buttons.push(`<button class="danger-button" data-admin-tournament-action="rollback-latest-round" ${rollbackState.canRollback ? "" : "disabled"}>${t("admin.tournament.action.rollbackLatestRound")}</button>`);
      if (!rollbackState.canRollback) buttons.push(`<span class="field-help">${t("admin.round.resultsLocked")}</span>`);
    }
    if (!tournamentFinalStandingsReady(data)) {
      const nextRoundState = nextRoundActionState(data);
      if (nextRoundState.canGenerate) {
        const label = tournament.roundDraft ? t("admin.round.resumeDraft") : (data.rounds || []).length ? t("admin.tournament.action.generateNext") : t("admin.tournament.action.generateFirst");
        buttons.push(`<button class="primary-button" data-admin-tournament-action="generate-next-round">${label}</button>`);
      } else if (nextRoundState.message) {
        buttons.push(`<span class="muted">${escapeHtml(nextRoundState.message)}</span>`);
      }
    }
  }
  const published = tournament.status === "completed" || Boolean(tournament.finalResults?.length);
  if ((!tab || tab === "maintenance") && tournament.participantMode !== "team" &&
      ["in_progress", "completed"].includes(tournament.status) && (!published || canFinishTournamentUi(data))) {
    buttons.push(`<button type="button" class="small-button" data-admin-tournament-action="recalculate-standings">
      <svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M5.4 7a8 8 0 0 1 13.2-2L20 7M4 17l1.4 2A8 8 0 0 0 18.6 17"/></svg>
      ${t("admin.tournament.action.recalculateStandings")}</button>`);
  }
  return buttons.join("");
}

function adminTournamentVenueAddressField(tournament = {}, disabledAttrs = "") {
  const id = `tournament-venue-address-${tournament.id || "new"}`;
  return `
    <div class="field wide-panel" data-tournament-venue-address-field ${tournament.venueMode === "irl" ? "" : "hidden"}>
      <label for="${id}">${t("admin.tournament.field.venueAddress")}</label>
      <input id="${id}" name="venueAddress" type="text" maxlength="500"
        value="${escapeHtml(tournament.venueAddress || "")}"
        placeholder="${t("admin.tournament.field.venueAddressPlaceholder")}" ${disabledAttrs}>
    </div>
  `;
}

function updateTournamentVenueAddressField(form) {
  const venue = form.elements.venueMode?.value || "tts";
  if (form.elements.startsAt) updateTournamentStart(form);
  const checkIn = form.elements.checkInEnabled;
  if (checkIn && !checkIn.disabled && checkIn.dataset.venue !== venue) {
    checkIn.checked = venue === "irl";
    checkIn.dataset.venue = venue;
  }
  const field = form.querySelector("[data-tournament-venue-address-field]");
  const input = form.elements.venueAddress;
  if (!field || !input) return;
  if (input.dataset.venueBaseDisabled === undefined) {
    input.dataset.venueBaseDisabled = input.disabled ? "1" : "0";
  }
  const isIrl = venue === "irl";
  field.hidden = !isIrl;
  input.disabled = !isIrl || input.dataset.venueBaseDisabled === "1";
}

function registrationFieldText(key) {
  return t(`tournaments.registration.fields.${key}`);
}

function adminRegistrationFieldRows(fields, locked) {
  if (!fields.length) return `<p class="muted">${registrationFieldText("empty")}</p>`;
  return fields.map((field, index) => `<div class="row-card" data-registration-field="${escapeHtml(field.id)}">
    <div class="row-main"><strong class="row-title">${escapeHtml(field.title)}</strong>
      <div class="row-meta">${registrationFieldText(field.type)} · ${registrationFieldText(field.required ? "required" : "optional")}${field.visible ? "" : ` · ${registrationFieldText("hidden")}`}</div>
    </div>
    ${locked ? "" : `<div class="row-actions">
      <button type="button" class="small-button" data-field-action="up" aria-label="${registrationFieldText("up")}" ${index === 0 ? "disabled" : ""}>↑</button>
      <button type="button" class="small-button" data-field-action="down" aria-label="${registrationFieldText("down")}" ${index === fields.length - 1 ? "disabled" : ""}>↓</button>
      <button type="button" class="small-button" data-field-action="edit">${t("common.edit")}</button>
      <button type="button" class="danger-button" data-field-action="remove">${t("common.delete")}</button>
    </div>`}
  </div>`).join("");
}

function adminRegistrationFieldEditor(tournament, locked) {
  const fields = tournament.registrationFields || [];
  return `<input type="hidden" name="registrationFields" value="${escapeHtml(JSON.stringify(fields))}" ${locked ? "disabled" : ""}>
    <div class="row-actions">
      ${locked ? "" : `<button type="button" class="small-button" data-registration-field-add ${fields.length >= 24 ? "disabled" : ""}>${registrationFieldText("add")}</button>`}
      <button type="button" class="small-button" data-registration-field-preview>${registrationFieldText("preview")}</button>
    </div>
    <div class="list" data-registration-field-list>${adminRegistrationFieldRows(fields, locked)}</div>`;
}

function openRegistrationFieldDialog(field, onApply) {
  const dialog = administrationDialog(registrationFieldText(field ? "edit" : "add"), `
    <form class="admin-dialog-form" data-registration-field-form>
      <label>${registrationFieldText("title")}<input name="title" required maxlength="120" pattern=".*\\S.*" value="${escapeHtml(field?.title || "")}"></label>
      <label>${registrationFieldText("hint")}<input name="hint" maxlength="500" value="${escapeHtml(field?.hint || "")}"></label>
      <label>${registrationFieldText("type")}<select name="type">
        ${["text", "textarea", "select", "checkbox"].map(type => `<option value="${type}" ${field?.type === type ? "selected" : ""}>${registrationFieldText(type)}</option>`).join("")}
      </select></label>
      <label data-field-choices>${registrationFieldText("choices")}<textarea name="choices" rows="4">${escapeHtml((field?.choices || []).join("\n"))}</textarea></label>
      <label class="checkbox-line"><input type="checkbox" name="visible" ${field?.visible === false ? "" : "checked"}>${registrationFieldText("visible")}</label>
      <label class="checkbox-line"><input type="checkbox" name="required" ${field?.required ? "checked" : ""}>${registrationFieldText("required")}</label>
      <div class="row-actions"><button class="primary-button" type="submit">${t("common.save")}</button></div>
    </form>`);
  const form = dialog.querySelector("[data-registration-field-form]");
  const controls = form.elements;
  const choices = () => controls.choices.value.split("\n").map(value => value.trim()).filter(Boolean);
  const updateChoices = () => {
    const isList = controls.type.value === "select";
    form.querySelector("[data-field-choices]").hidden = !isList;
    controls.choices.disabled = !isList;
    const values = choices();
    const valid = values.length > 0 && values.length <= 40 && new Set(values).size === values.length && values.every(value => value.length <= 120);
    controls.choices.setCustomValidity(isList && !valid ? registrationFieldText("choicesInvalid") : "");
  };
  controls.type.addEventListener("change", updateChoices);
  controls.choices.addEventListener("input", updateChoices);
  updateChoices();
  form.addEventListener("submit", event => {
    event.preventDefault();
    dialog.close();
    onApply({
      id: field?.id || crypto.randomUUID(), title: controls.title.value.trim(), hint: controls.hint.value.trim(),
      type: controls.type.value, choices: controls.type.value === "select" ? choices() : [],
      visible: controls.visible.checked, required: controls.required.checked
    });
  });
  controls.title.focus();
}

function wireAdminRegistrationFields(form) {
  const input = form.elements.registrationFields;
  if (!input || input.dataset.wired) return;
  input.dataset.wired = "1";
  const list = form.querySelector("[data-registration-field-list]");
  const add = form.querySelector("[data-registration-field-add]");
  const fields = JSON.parse(input.value);
  const update = (focusIndex) => {
    input.value = JSON.stringify(fields);
    list.innerHTML = adminRegistrationFieldRows(fields, input.disabled);
    add.disabled = fields.length >= 24;
    form.dataset.liveDirty = "1";
    form.dispatchEvent(new CustomEvent("tournament-autosave-request"));
    (list.children[focusIndex]?.querySelector('[data-field-action="edit"]') || add).focus();
  };
  form.querySelector("[data-registration-field-preview]").addEventListener("click", () => {
    const preview = tournamentRegistrationFieldsHtml({ registrationFields: fields });
    administrationDialog(registrationFieldText("preview"), preview || `<p class="muted">${registrationFieldText("previewEmpty")}</p>`);
  });
  if (input.disabled) return;
  add.addEventListener("click", () => openRegistrationFieldDialog(null, field => {
    fields.push(field);
    update(fields.length - 1);
  }));
  list.addEventListener("click", async event => {
    const action = event.target.closest("[data-field-action]")?.dataset.fieldAction;
    if (!action) return;
    const index = fields.findIndex(field => field.id === event.target.closest("[data-registration-field]").dataset.registrationField);
    if (index < 0) return;
    const field = fields[index];
    if (action === "edit") {
      openRegistrationFieldDialog(field, edited => {
        fields[index] = edited;
        update(index);
      });
    } else if (action === "remove") {
      if (!await confirmDelete(t("tournaments.registration.fields.deleteConfirm", { title: field.title }))) return;
      fields.splice(index, 1);
      update(Math.min(index, fields.length - 1));
    } else {
      const next = index + (action === "up" ? -1 : 1);
      if (next < 0 || next >= fields.length) return;
      [fields[index], fields[next]] = [fields[next], fields[index]];
      update(next);
    }
  });
}

function tournamentFormatCheckbox(name, labelKey, checked, attrs) {
  const hintId = `format-${name}-hint`;
  return `<div data-format-option>
    <div class="checkbox-help-line">
      <label class="checkbox-line"><input type="checkbox" name="${name}" aria-describedby="${hintId}" ${checked ? "checked" : ""} ${attrs}>
        <span>${t(labelKey)}</span></label>
      <button type="button" class="info-icon-button" data-format-help aria-controls="${hintId}" aria-expanded="false" aria-label="${t(labelKey + "Help")}">!</button>
    </div>
    <div class="field-help" id="${hintId}" hidden>${t(labelKey + "Hint")}</div>
  </div>`;
}

function adminTournamentSetupForm(data, { active, creating, canApplyTiebreakers }) {
  const tournament = data.tournament || {};
  const readOnly = ["completed", "cancelled"].includes(tournament.status);
  const lockAttrs = tournament.status === "in_progress" || readOnly ? "disabled" : "";
  const textLockAttrs = readOnly ? "disabled" : "";
  const running = tournament.status === "in_progress";
  const createdRounds = running
    ? Math.max(1, Number(tournament.roundDraft?.roundNumber) || 0, ...(data.rounds || []).map((round) => Number(round.roundNumber) || 0))
    : 1;
  const canChangeRounds = running && tournament.format === "swiss" && canFinishTournamentUi(data);
  const canChangeSeason = creating || Boolean(state.me?.isSuperAdmin);
  const canManageCalendar = creating || tournament.viewer?.canManageCalendar === true;
  const existingRulesLinkType = tournament.rulesLinkType || "";
  const rulesLinkValue = existingRulesLinkType === "url" ? tournament.rulesLink : "";
  const isTeam = tournament.participantMode === "team";
  const doubles = tournament.pairingType === "doubles";
  const wtcDoubles = tournament.pairingType === "wtc_doubles";
  const tbdEnabled = Boolean(tournament.tbdAtStart || tournament.factionDeadline);
  const externalPanel = active === "tables" || (canApplyTiebreakers && active === "tiebreakers");
  return `
    <form class="admin-tournament-form tournament-settings-form" ${creating ? "data-admin-tournament-create" : "data-admin-tournament-update"}
      data-existing-rules-link-type="${existingRulesLinkType}" ${readOnly ? "data-setup-locked" : ""} ${externalPanel ? "hidden" : ""}>
      ${adminTournamentSetupPanel("tournament", active, `
        <div class="grid-2 tournament-setup-grid">
          ${creating ? providerEventField(state.tournamentCreateOptions, "tournament-setup-provider", "providers.event.personalTournament") : ""}
          <div class="field">
            <label for="tournament-setup-name">${t("admin.tournament.field.name")}</label>
            <input id="tournament-setup-name" name="name" maxlength="120" value="${escapeHtml(tournament.name || "")}"
              ${creating ? `required placeholder="${t("admin.tournament.field.namePlaceholder")}"` : lockAttrs}>
          </div>
          ${adminTournamentStartFields(tournament, textLockAttrs, canManageCalendar)}
          <div class="field">
            <label for="tournament-setup-ops">${t("games.field.approvedOpsPack")}</label>
            <select id="tournament-setup-ops" name="approvedOpsId" ${tournament.roundDraft || data.rounds?.length ? "disabled" : lockAttrs}>
              ${approvedOpsOptionsHtml(creating ? DEFAULT_APPROVED_OPS : opsForGame(tournament).id)}
            </select>
          </div>
          <div class="field">
            <label for="tournament-setup-season">${t("tournaments.field.season")}</label>
            <select id="tournament-setup-season" name="seasonId" ${canChangeSeason ? "" : "disabled"}>
              ${seasons.map((season) => `<option value="${escapeHtml(season.id)}" ${(tournament.seasonId || newTournamentDefaultSeason().id) === season.id ? "selected" : ""}>${escapeHtml(season.name)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="tournament-setup-venue">${t("tournaments.field.venue")}</label>
            <select id="tournament-setup-venue" name="venueMode" ${lockAttrs}>
              ${venueModeOptions.map((option) => `<option value="${escapeHtml(option.key)}" ${(tournament.venueMode || "tts") === option.key ? "selected" : ""}>${escapeHtml(t(option.labelKey))}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="tournament-setup-fee">${t("calendar.entryFee")} (₽)</label>
            <input id="tournament-setup-fee" name="entryFee" type="number" inputmode="decimal" min="0" max="1000000" step="0.01"
              aria-describedby="tournament-setup-fee-hint" value="${escapeHtml(String(tournament.entryFee ?? ""))}"
              ${creating || canFinishTournamentUi(data) ? textLockAttrs : "disabled"}>
            <span class="field-help" id="tournament-setup-fee-hint">${adminLabel("Оставьте поле пустым, если сумма пока неизвестна. Укажите 0 для бесплатного участия.", "Leave blank if the fee is undecided. Enter 0 for free entry.")}</span>
          </div>
          ${adminTournamentVenueAddressField(tournament, textLockAttrs)}
        </div>
        <details class="admin-settings-section">
          <summary>${t("admin.tournament.setup.extra")}</summary>
          ${creating ? `<div class="field">
            <label for="tournament-setup-slug">${t("admin.tournament.field.slug")}</label>
            <input id="tournament-setup-slug" name="slug" maxlength="120" placeholder="${t("admin.tournament.optionalPlaceholder")}">
          </div>` : ""}
          ${tournamentLogoField(tournament, textLockAttrs)}
        </details>
        ${adminTournamentStaffContent(data)}
      `)}
      ${adminTournamentSetupPanel("format", active, `
        <div class="grid-2 tournament-setup-grid">
          <div class="field">
            <label for="tournament-setup-participants">${t("admin.tournament.field.participantMode")}</label>
            <select id="tournament-setup-participants" name="participantMode" data-admin-tournament-participant-mode ${lockAttrs}>
              <option value="individual" ${isTeam ? "" : "selected"}>${t("tournaments.participantMode.individual")}</option>
              <option value="team" ${isTeam ? "selected" : ""}>${t("tournaments.participantMode.team")}</option>
            </select>
          </div>
          <div class="field" data-individual-mode-field>
            <label for="tournament-setup-format">${t("admin.tournament.field.format")}</label>
            <select id="tournament-setup-format" name="format" data-admin-tournament-format ${lockAttrs}>
              <option value="single_elimination" ${tournament.format === "single_elimination" ? "selected" : ""}>${t("tournaments.format.singleElimination")}</option>
              <option value="swiss" ${tournament.format === "swiss" ? "selected" : ""}>${t("tournaments.format.swiss")}</option>
            </select>
          </div>
          <div class="field" data-format-field="single_elimination">
            <label for="tournament-setup-bracket">${t("admin.tournament.field.bracketSize")}</label>
            <select id="tournament-setup-bracket" name="singleEliminationSize" ${lockAttrs}>
              ${singleEliminationSizes.map((size) => `<option value="${size}" ${!creating && Number(tournament.singleEliminationSize || 8) === size ? "selected" : ""}>${plural("admin.tournament.playerCount", size)}</option>`).join("")}
            </select>
          </div>
          <div class="field" data-format-field="swiss">
            <label for="tournament-setup-rounds">${t("admin.tournament.field.swissRounds")}</label>
            <input id="tournament-setup-rounds" name="swissRoundCount" type="number" min="${createdRounds}" value="${tournament.swissRoundCount || 3}" ${canChangeRounds ? 'aria-describedby="tournament-setup-rounds-help"' : lockAttrs}>
            ${canChangeRounds ? `<span class="field-help" id="tournament-setup-rounds-help">${t("admin.tournament.field.swissRoundsRunningHelp", { count: createdRounds })}</span>` : ""}
          </div>
          <div class="field" data-format-field="swiss">
            <label for="tournament-setup-pairing-mode">${t("admin.tournament.field.pairingMode")}</label>
            <select id="tournament-setup-pairing-mode" name="pairingMode" ${textLockAttrs}><option value="backet_random">Backet Random</option><option value="by_tp" ${tournament.pairingMode === "by_tp" ? "selected" : ""}>By TP</option></select>
          </div>
          <div class="field" data-team-mode-field ${isTeam ? "" : "hidden"}>
            <label for="tournament-setup-team-size">${t("admin.tournament.field.teamSize")}</label>
            <input id="tournament-setup-team-size" data-team-size-label value="${t(doubles || wtcDoubles ? "doubles.teamSize" : "tournaments.teamVariant.teamsOfThree")}" readonly ${lockAttrs}>
          </div>
          <div class="field" data-team-mode-field ${isTeam ? "" : "hidden"}>
            <label for="tournament-setup-pairing-type">${t("admin.tournament.field.pairingType")}</label>
            <select id="tournament-setup-pairing-type" name="pairingType" ${lockAttrs}>
              <option value="shield_sword" ${tournament.pairingType === "shield_sword" ? "selected" : ""}>${t("tournaments.pairingType.shieldSword")}</option>
              <option value="sword_shield_classic" ${tournament.pairingType === "sword_shield_classic" ? "selected" : ""}>${t("classic.name")}</option>
              <option value="doubles" ${doubles ? "selected" : ""}>${t("doubles.name")}</option>
              <option value="wtc_doubles" ${wtcDoubles ? "selected" : ""}>${t("wtcDoubles.name")}</option>
            </select>
            <p class="field-help" data-wtc-doubles-hint ${wtcDoubles ? '' : 'hidden'}>${t('wtcDoubles.settingsHint')}</p>
          </div>
          ${adminRegistrationLimitField(tournament, lockAttrs)}
          <div class="field">
            <label for="tournament-registration-deadline">${t("tournaments.registration.deadline")}</label>
            <input id="tournament-registration-deadline" name="registrationDeadline" type="datetime-local"
              value="${escapeHtml(datetimeLocalValue(tournament.registrationDeadline))}" data-original="${escapeHtml(tournament.registrationDeadline || "")}"
              aria-describedby="registration-deadline-hint" ${lockAttrs}>
            <span class="field-help" id="registration-deadline-hint">${escapeHtml(t("admin.tournament.field.registrationDeadlineHint", { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }))}</span>
          </div>
          ${adminFactionCountField(tournament, lockAttrs)}
          <div class="field">
            <label for="tournament-faction-reveal">${t("admin.tournament.field.factionRevealMode")}</label>
            <select id="tournament-faction-reveal" name="factionRevealMode" ${lockAttrs}>
              ${["first_round", "registration_closed", "manual"].map(mode => `<option value="${mode}" ${tournament.factionRevealMode === mode ? "selected" : ""}>${t("admin.tournament.reveal." + mode)}</option>`).join("")}
            </select>
            <div data-manual-faction-reveal ${tournament.factionRevealMode === "manual" && !tournament.startedAt ? "" : "hidden"}>
              <label class="checkbox-line"><input type="checkbox" name="factionsRevealed" ${tournament.factionsRevealed ? "checked" : ""} ${lockAttrs}>${t("admin.tournament.reveal.show")}</label>
              <span class="field-help">${t("admin.tournament.reveal.hint")}</span>
            </div>
          </div>
          <div class="field">
            <label for="tournament-setup-rating">${t("admin.tournament.field.ratingPolicy")}</label>
            <select id="tournament-setup-rating" name="ratingPolicy" ${lockAttrs}>
              <option value="ranked" ${tournament.ratingPolicy === "ranked" ? "selected" : ""}>${t("tournaments.card.ranked")}</option>
              <option value="unranked" ${tournament.ratingPolicy === "unranked" ? "selected" : ""}>${t("tournaments.card.unranked")}</option>
            </select>
          </div>
          <div class="field">
            <label for="tournament-setup-challenge">${t("nav.challenge")}</label>
            <select id="tournament-setup-challenge" name="challengeCreditPolicy" ${lockAttrs}>
              <option value="count" ${tournament.challengeCreditPolicy === "count" ? "selected" : ""}>${t("admin.tournament.field.enabled")}</option>
              <option value="none" ${tournament.challengeCreditPolicy === "none" ? "selected" : ""}>${t("admin.tournament.field.disabled")}</option>
            </select>
          </div>
          <div class="field">
            <label for="tournament-setup-game">${t("admin.tournament.field.gameSystem")}</label>
            <select id="tournament-setup-game" name="gameSystem" ${lockAttrs}>
              ${gameSystemOptions.map((option) => `<option value="${escapeHtml(option)}" ${(tournament.gameSystem || gameSystemOptions[0]) === option ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}
            </select>
          </div>
        </div>
        ${teamTournamentSettingsFields(tournament, textLockAttrs)}
        <div class="tournament-format-options">
          ${tournamentFormatCheckbox("tacOpChoice", "admin.tournament.field.tacOpChoice",
            tournament.tacOpChoice === true, `data-read-only="${readOnly}" ${textLockAttrs}`)}
          ${tournamentFormatCheckbox("requireResultConfirmation", "admin.tournament.field.requireResultConfirmation",
            tournament.requireResultConfirmation === true, textLockAttrs)}
          ${tournamentFormatCheckbox("checkInEnabled", "admin.tournament.field.checkIn",
            tournament.checkInEnabled ?? (tournament.venueMode === "irl"), `data-venue="${escapeHtml(tournament.venueMode || "tts")}" ${textLockAttrs}`)}
          ${tournamentFormatCheckbox("requireMatchTiebreakers", "admin.tournament.field.requireMatchTiebreakers",
            tournament.requireMatchTiebreakers === true, running && tournament.fifthTurn ? "disabled" : textLockAttrs)}
          ${tournamentFormatCheckbox("fifthTurn", "admin.tournament.field.fifthTurn", tournament.fifthTurn, lockAttrs)}
          ${tournamentFormatCheckbox("lockFactions", "admin.tournament.field.lockFactions", tournament.lockFactions, lockAttrs)}
          ${tournamentFormatCheckbox("proxyMatch", "admin.tournament.field.proxyMatch", tournament.proxyMatch, lockAttrs)}
          ${tournamentFormatCheckbox("classifiedOnly", "tournaments.factions.classifiedOnly",
            tournament.classifiedOnly, tournament.startedAt ? "disabled" : lockAttrs)}
          <div data-classified-error class="message error" role="alert" hidden></div>
          ${tournamentFormatCheckbox("customAllowed", "tournaments.factions.customAllowed",
            tournament.customAllowed, tournament.startedAt ? "disabled" : lockAttrs)}
          <div data-individual-mode-field ${isTeam ? "hidden" : ""}>
            ${tournamentFormatCheckbox("tbdEnabled", "admin.tournament.field.tbd", tbdEnabled, lockAttrs)}
            <div data-faction-deadline ${tbdEnabled ? "" : "hidden"}>
              <div class="field">
                <label for="tournament-faction-deadline">${t("tournaments.registration.factionDeadline")}</label>
                <input id="tournament-faction-deadline" name="factionDeadline" type="datetime-local"
                  data-at-start="${tournament.tbdAtStart || !tournament.factionDeadline ? "1" : "0"}"
                  value="${escapeHtml(datetimeLocalValue(tournament.factionDeadline))}" data-original="${escapeHtml(tournament.factionDeadline || "")}"
                  ${tbdEnabled ? lockAttrs : "disabled"}>
              </div>
            </div>
          </div>
          ${tournamentFormatCheckbox("swapEnabled", "admin.tournament.field.swap", tournament.swapLimit > 0, textLockAttrs)}
          <div class="grid-2 tournament-setup-grid" data-swap-settings ${tournament.swapLimit > 0 ? "" : "hidden"}>
            <div class="field">
              <label for="tournament-swap-limit">${t("admin.tournament.field.swapLimit")}</label>
              <select id="tournament-swap-limit" name="swapLimit" ${textLockAttrs}>
                ${[1, 2, 3, 4, 5].map(limit => `<option value="${limit}" ${(tournament.swapLimit || 1) === limit ? "selected" : ""}>${limit}</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label for="tournament-swap-condition">${t("admin.tournament.field.swapCondition")}</label>
              <select id="tournament-swap-condition" name="swapRequiredLosses" ${textLockAttrs}>
                ${[1, 2, 0].map(losses => `<option value="${losses}" ${(tournament.swapRequiredLosses ?? 1) === losses ? "selected" : ""}>${t("admin.tournament.swap.losses." + losses)}</option>`).join("")}
              </select>
            </div>
          </div>
        </div>
      `)}
      ${adminTournamentSetupPanel("registration", active, adminRegistrationFieldEditor(tournament, Boolean(lockAttrs)))}
      ${adminTournamentSetupPanel("rules", active, `
        ${markdownEditorField({
          name: "tournamentRules",
          maxlength: 60000,
          label: t("admin.tournament.field.rules"),
          placeholder: t("admin.tournament.field.rulesPlaceholder"),
          value: tournamentRulesValue(tournament),
          disabledAttrs: textLockAttrs
        })}
        <div class="field tournament-rules-upload">
          <label for="tournament-setup-rules-link">${t("admin.tournament.field.rulesLink")}</label>
          <input id="tournament-setup-rules-link" name="rulesLink" maxlength="2048" value="${escapeHtml(rulesLinkValue)}"
            placeholder="${t("admin.tournament.field.rulesLinkPlaceholder")}" ${textLockAttrs}>
          <div class="rules-file-row">
            <input type="file" accept="application/pdf,.pdf" data-tournament-rules-file ${textLockAttrs}>
            <input type="hidden" name="rulesFileData">
            <span class="field-help" data-tournament-rules-file-status>${t(existingRulesLinkType === "pdf" ? "admin.tournament.field.existingPdf" : "admin.tournament.field.noPdfSelected")}</span>
          </div>
          ${tournament.rulesLink ? tournamentRulesLinkMarkup(tournament) : ""}
        </div>
      `)}
      ${canApplyTiebreakers ? "" : adminTournamentSetupPanel("tiebreakers", active, `
        <div data-individual-mode-field>
          ${tournamentIndividualTiebreakerFields(tournament, lockAttrs)}
        </div>
        <div data-team-mode-field ${isTeam ? "" : "hidden"}>
          <div data-team-tiebreaker-settings data-pairing-type="${tournament.pairingType || 'shield_sword'}" data-locked="${textLockAttrs ? '1' : '0'}">
            ${teamTournamentTiebreakerFields(tournament, textLockAttrs)}
          </div>
        </div>
      `)}
      <div class="admin-save-row">
        ${creating ? `<button class="primary-button" type="submit">${t("admin.tournament.setup.createDraft")}</button>` : `
          <button class="primary-button admin-save-button" type="submit" data-admin-tournament-save-button ${readOnly && !canChangeSeason && !canManageCalendar ? "disabled" : ""}>${t("admin.tournament.edit.save")}</button>
          <span class="autosave-status" data-admin-tournament-autosave-status aria-live="polite"></span>
        `}
      </div>
    </form>
  `;
}

function adminLiveTiebreakersForm(tournament) {
  if (tournament.pairingType === 'wtc_doubles') return teamTournamentTiebreakerFields(tournament);
  return `
    <form class="tournament-live-tiebreakers" data-admin-tournament-tiebreakers>
      ${tournament.participantMode === "team" ? teamTournamentTiebreakerFields(tournament) : tournamentIndividualTiebreakerFields(tournament)}
      <div class="admin-save-row">
        <button class="primary-button" type="submit">${tournament.status === "completed"
          ? adminLabel("Пересчитать места и медали", "Recalculate places and medals")
          : t("admin.tournament.setup.recalculate")}</button>
        <span class="autosave-status" data-tiebreaker-save-status role="status"></span>
      </div>
    </form>
  `;
}

const adminSoloTableDrafts = new Map();
const adminSoloTableSaves = new Set();
let adminSoloTableWrites = Promise.resolve();

function adminTournamentTablesContent(data) {
  const tournament = data.tournament || {};
  const size = teamSizeFor(tournament);
  const tables = data.tables || [];
  const readOnly = ["completed", "cancelled"].includes(tournament.status) || tournament.teamTablesLocked;
  const sharedTables = tournament.participantMode === "team" && tournament.venueMode === "tts" && tournament.pairingType !== "sword_shield_classic";
  const soloIrl = tournament.venueMode === "irl" && tournament.participantMode !== "team";
  const cannotAdd = readOnly || (sharedTables && tables.length >= size);
  if (tournament.venueMode !== "irl" && tournament.participantMode !== "team") return `<div class="empty">${t("admin.tournament.tables.irlOnly", { venue: t("venue.irl") })}</div>`;
  return `
    <div class="tournament-table-admin" ${soloIrl ? "data-admin-solo-tables" : ""}>
      <p><a href="/maps/index.html" target="_blank" rel="noopener">Каталог расстановок</a></p>
      <form class="admin-table-form" data-admin-tournament-table-add>
        <div class="grid-3">
          <div class="field">
            <label>${t("admin.tournament.tables.field.number")}</label>
            <input name="tableNumber" type="number" min="1" placeholder="${t("admin.tournament.tables.field.numberPlaceholder")}" ${readOnly ? "disabled" : ""}>
          </div>
          <div class="field">
            <label>${t("games.result.killzoneLabel")}</label>
            <select name="killzone" ${readOnly ? "disabled" : ""}>
              <option value="">${t("games.result.notSelected")}</option>
              ${optionsHtml(killzoneOptions, "")}
            </select>
          </div>
          <div class="field">
            <label>${t("admin.tournament.tables.field.deployment")}</label>
            <select name="deployment" ${readOnly ? "disabled" : ""}>
              <option value="">${t("games.result.notSelected")}</option>
              ${mapLayoutNumbers("").map((item) => `<option value="${item}">${item}</option>`).join("")}
            </select>
          </div>
        </div>
        <button class="small-button" type="submit" ${cannotAdd ? "disabled" : ""}>${t("admin.tournament.tables.add")}</button>
      </form>
      <div class="list">
        ${tables.length ? tables.map((table, index) => `${tournament.participantMode === "team" && !sharedTables && index % size === 0 ? `<h4>${t("classic.line", { number: index / size + 1 })}</h4>` : ""}${adminTournamentTableRow(table, readOnly, soloIrl)}`).join("") : `<div class="empty">${t("admin.tournament.tables.empty")}</div>`}
      </div>
    </div>
  `;
}

function adminTournamentTableRow(table, readOnly, soloIrl) {
  const selection = (soloIrl && !readOnly && adminSoloTableDrafts.get(table.id)) || table;
  const disabled = readOnly || (soloIrl && adminSoloTableSaves.has(table.id)) ? "disabled" : "";
  return `
    <div class="row-card compact-row-card tournament-table-row" data-map-image-id="${Number(table.imageId) || 0}"
      ${soloIrl ? `data-admin-solo-table="${table.id}" ${readOnly ? "data-table-read-only" : ""}` : ""}>
      <div class="row-main">
        <div class="row-title">${t("tournaments.match.table", { number: table.tableNumber })}
          ${soloIrl ? `<span class="autosave-status" data-admin-table-status role="status"></span>` : ""}
        </div>
        ${soloIrl ? "" : `<div class="row-meta">${escapeHtml(table.killzone || t("admin.tournament.tables.noKillzone"))} / ${t("tournaments.mission.deployment", { layout: mapLayoutLabel(table) || "-" })}</div>`}
        <div class="table-admin-controls">
          <div class="field">
            <label for="table-killzone-${table.id}">${t("games.result.killzoneLabel")}</label>
            <select id="table-killzone-${table.id}" name="table-killzone-${table.id}" ${disabled}>
              <option value="">${t("games.result.notSelected")}</option>
              ${killzoneOptionsHtml(selection.killzone)}
            </select>
          </div>
          <div class="field">
            <label for="table-deployment-${table.id}">${t("admin.tournament.tables.field.deployment")}</label>
            <select id="table-deployment-${table.id}" name="table-deployment-${table.id}" ${disabled}>
              <option value="">${t("games.result.notSelected")}</option>
              ${mapLayoutNumbers(selection.killzone).map((item) => `<option value="${item}" ${Number(selection.deployment) === item ? "selected" : ""}>${item}</option>`).join("")}
            </select>
          </div>
        </div>
      </div>
      <div class="row-actions">
        ${soloIrl ? `<button type="button" class="small-button" data-admin-table-generate aria-describedby="table-generate-hint-${table.id}" disabled>${adminLabel("Сгенерировать", "Generate")}</button>` : ""}
        <button type="button" class="${soloIrl ? "primary-button" : "small-button"}" data-admin-table-save="${table.id}" ${disabled}>${t("common.save")}</button>
        <button type="button" class="danger-button" data-admin-table-delete="${table.id}" ${disabled}>${t("common.delete")}</button>
      </div>
      ${soloIrl ? `<p class="field-help" id="table-generate-hint-${table.id}" data-admin-table-generate-hint hidden></p>` : ""}
    </div>
  `;
}

function participantCheckIn(player, readOnly, showLabel = false) {
  if (typeof player.checkedIn !== "boolean") return `<span class="participant-check-in">—</span>`;
  const name = player.displayName || player.displayNameSnapshot;
  const label = escapeHtml(t("admin.players.checkInFor", { name }));
  return `<label class="participant-check-in" title="${label}">
    ${showLabel ? t("admin.tournament.field.checkIn") : ""}
    <input type="checkbox" data-check-in-entry="${player.id}" aria-label="${label}"
      ${player.checkedIn ? "checked" : ""} ${readOnly ? "disabled" : ""}>
  </label>`;
}

function adminTournamentParticipantsContent(data) {
  const tournament = data.tournament || {};
  if (tournament.participantMode === "team") return adminTeamRostersContent(data);
  const participants = data.participants || [];
  const readOnly = ["completed", "cancelled"].includes(tournament.status);
  const seedLocked = readOnly || tournament.status === "in_progress";
  const rows = listedTournamentParticipants(participants);
  const owners = new Map(data.removedParticipants?.filter(p => p.proxySeatId).map(p => [p.proxySeatId, p]));
  if (data.removedParticipants?.length) {
    rows.push(...data.removedParticipants);
    rows.sort((a, b) => a.seed - b.seed || (a.proxySeatId || a.id) - (b.proxySeatId || b.id) ||
      Number(Boolean(b.proxySeatId)) - Number(Boolean(a.proxySeatId)));
  }
  const canSeed = !seedLocked && rows.some(p => ["joined", "active"].includes(p.status));
  const checkIns = tournament.checkInEnabled ? tournamentCheckInPlayers(data) : [];
  const showCheckIn = checkIns.length > 0;
  const showPayment = tournament.viewer?.canViewPayments;
  return `
    <div class="tournament-participant-admin" data-participant-list>
      ${readOnly ? "" : `<details class="participant-add" ${rows.length ? "" : "open"}>
        <summary class="small-button">${t("admin.tournament.participants.add")}</summary>
        <div class="muted">
          ${tournament.format === "swiss" && tournament.status === "in_progress" ? t("admin.tournament.participants.lateAddsNote") : t("admin.tournament.participants.hint")}
        </div>
        <form class="admin-participant-form" data-admin-tournament-add-participant>
          <div class="grid-2">
            ${comboField(t("admin.tournament.participants.tgtvUserLabel"), "userId", "users", "", t("admin.tournament.participants.unregisteredPlaceholder"), {
              optional: true,
              valueMode: "value",
              items: userComboItems(availableTournamentUsers(participants))
            })}
            <div class="field">
              <label>${t("admin.tournament.participants.displayNameLabel")}</label>
              <input name="displayName" maxlength="80" placeholder="${t("admin.tournament.participants.displayNamePlaceholder")}">
            </div>
          </div>
          ${tournamentFactionFields(tournament, "faction", {}, { optional: !tournament.startedAt || !(tournament.tbdAtStart || tournament.factionDeadline) })}
          ${tournamentRegistrationFieldsHtml(tournament)}
          <button class="small-button" type="submit">${t("admin.tournament.participants.add")}</button>
        </form>
        ${seedLocked ? "" : `<form class="admin-participant-form" data-admin-tournament-bulk>
          <div class="field">
            <label>${t("admin.tournament.participants.bulkLabel")}</label>
            <textarea name="names" placeholder="${t("admin.tournament.participants.bulkPlaceholder")}"></textarea>
          </div>
          <button class="small-button" type="submit">${t("admin.tournament.participants.bulkAdd")}</button>
        </form>`}
      </details>
      <div class="message" data-participant-add-feedback role="status" hidden></div>`}
      ${showCheckIn ? `<div class="participant-check-in-count" role="status" data-check-in-count>${tournamentCheckInCount(checkIns)}</div>` : ""}
      ${rows.length ? `<div class="field participant-filters">
        <input type="search" data-participant-search autocomplete="off" aria-label="${t("admin.players.searchRoster")}" placeholder="${t("admin.players.searchRoster")}">
        ${showCheckIn ? `<select data-attendance-filter aria-label="${t("admin.tournament.field.checkIn")}">
          <option value="">${t("admin.players.allAttendance")}</option>
          <option value="present">${t("admin.players.present")}</option>
          <option value="absent">${t("admin.players.absent")}</option>
        </select>` : ""}
      </div><div class="empty" data-participant-no-results hidden>${t("tournaments.table.noResults")}</div>
      <div class="participant-list ${canSeed ? "can-seed" : ""} ${showCheckIn ? "with-check-in" : ""} ${showPayment ? "with-payment" : ""}">
        <div class="participant-line participant-head" aria-hidden="true">
          <span class="participant-seeding">${t("admin.players.seed")}</span><span class="participant-number">№</span>
          <span>${t("admin.players.player")}</span>
          <span class="participant-team">${t("admin.players.team")}</span>
          ${showCheckIn ? `<span class="participant-check-in">${t("admin.tournament.field.checkIn")}</span>` : ""}
          ${showPayment ? `<span class="participant-payment">${t("tournaments.registration.paid")}</span>` : ""}
        </div>
        ${rows.map(p => adminTournamentParticipantAdminRow(p, canSeed, owners.get(p.id), {
          hasActions: !p.isProxy || participantMenuOptions(p, data).length > 0, showCheckIn, showPayment,
          canManagePayments: tournament.viewer?.canManagePayments, readOnly
        })).join("")}
      </div>` : `<div class="empty">${t("tournaments.participants.empty")}</div>`}
      ${canSeed ? `<div class="row-actions">
        <button class="small-button" data-admin-tournament-regenerate-seeds>${t("admin.tournament.participants.regenerateSeeds")}</button>
        <button class="small-button" data-admin-tournament-save-seeds>${t("admin.tournament.participants.saveSeeds")}</button>
      </div>` : ""}
    </div>
  `;
}

function participantContactMarkup(user, inline = true, registrationContact = "") {
  const contact = String(registrationContact || user?.telegramContact || "").trim();
  if (!contact) return "";
  const match = contact.match(/^(?:(?:https?:\/\/)?(?:t\.me|telegram\.me)\/|@)([a-z][a-z0-9_]{0,31})\/?$/i);
  const username = match?.[1];
  const label = username
    ? `<a href="https://t.me/${username}" target="_blank" rel="noopener noreferrer" aria-label="Telegram @${username}">@${username}</a>`
    : escapeHtml(contact);
  return inline ? ` <small class="muted">· ${label}</small>` : label;
}

function participantIcon(name) {
  const icons = {
    more: '<circle cx="5" cy="12" r="1.1" fill="currentColor"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/><circle cx="19" cy="12" r="1.1" fill="currentColor"/>',
    right: '<path d="m9 6 6 6-6 6"/>',
    back: '<path d="m11 5-7 7 7 7M4 12h16"/>',
    close: '<path d="M6 6l12 12M6 18 18 6"/>',
    form: '<rect x="8" y="2" width="8" height="5" rx="1.5"/><path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M8 12h8m-8 5h5"/>',
    team: '<path d="m12 2 8 4v6c0 5-4 8-8 10-4-2-8-5-8-10V6l8-4Z"/><path d="M12 7v9M8 10h8"/>',
    swap: '<path d="M3 7h17l-4-4m4 4-4 4M21 17H4l4-4m-4 4 4 4"/>',
    user: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2"/>',
    proxy: '<circle cx="8.5" cy="7" r="3.5"/><path d="M2 20v-2a4.5 4.5 0 0 1 4.5-4.5h4A4.5 4.5 0 0 1 15 18v2M15 4a3.5 3.5 0 0 1 0 6.5m3 3.5a4 4 0 0 1 3.5 4v2"/>',
    remove: '<circle cx="8" cy="7" r="4"/><path d="M1.5 21v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M16 11h7"/>',
    restore: '<path d="M3 4v6h6m-6 0a9 9 0 1 1 2.5 8M12 8v5l3 2"/>'
  };
  return `<svg class="inline-icon participant-icon-${name}" aria-hidden="true" viewBox="0 0 24 24">${icons[name]}</svg>`;
}

function adminTournamentParticipantAdminRow(player, canSeed, owner, { hasActions = true, showCheckIn, showPayment, canManagePayments, readOnly } = {}) {
  const removed = player.status === "removed";
  const status = escapeHtml(tournamentParticipantStatusLabel(player.status));
  const name = tournamentParticipantProfileLink(player);
  const team = tournamentFactionsMarkup(player);
  const proxyFor = owner && t("admin.players.proxyFor", { name: KTEntityLinks.player(owner) });
  const contact = proxyFor || participantContactMarkup(player.user, false, player.registrationContact);
  const label = escapeHtml(t("admin.players.actions", { name: player.displayName }));
  return `<div class="participant-line participant-admin-row${removed ? " is-removed" : ""}" data-live-key="participant-${player.id}" role="group" aria-label="${escapeHtml(player.displayName)}, ${status}">
    ${canSeed && ["joined", "active"].includes(player.status)
      ? `<input class="seed-input" aria-label="${escapeHtml(t("admin.players.seedFor", { name: player.displayName }))}" type="number" inputmode="numeric" min="1" value="${player.seed || 1}" data-participant-seed="${player.id}">`
      : `<span class="participant-seed">${player.seed || "—"}</span>`}
    <div class="participant-identity">
      <div class="participant-name">${removed ? `<s>${name}</s>` : name}</div>
      ${contact ? `<span class="participant-contact">${contact}</span>` : ""}
      <span class="participant-compact-team">${proxyFor || team}</span>
    </div>
    <span class="participant-team">${team}</span>
    ${showCheckIn ? participantCheckIn(player, readOnly) : ""}
    ${showPayment ? `<div class="participant-payment">${registrationPaymentCheckbox(player, "participants", canManagePayments)}</div>` : ""}
    ${hasActions ? `<button type="button" class="participant-more" aria-label="${label}" aria-haspopup="dialog"
      aria-expanded="false" data-participant-menu="${player.id}">${participantIcon("more")}</button>` : ""}
  </div>`;
}

function participantMenuOptions(player, data) {
  const { tournament } = data;
  const removed = player.status === "removed";
  const readOnly = ["completed", "cancelled"].includes(tournament.status);
  const edit = !removed && !readOnly;
  const actions = [];
  if (player.isProxy) {
    if (edit && !["eliminated", "finished"].includes(player.status) && !participantResultPending(data, player.id)) {
      actions.push("account");
      if (data.removedParticipants?.some(p => p.proxySeatId === player.id)) actions.push("restore");
      if (canRemoveTournamentParticipant(data, player)) actions.push("remove");
    }
    return actions;
  }
  if (tournament.viewer?.canAdmin !== false && canManageTournamentUi(tournament)) actions.push("contacts");
  if (edit) {
    actions.push("team");
    if (!["eliminated", "finished"].includes(player.status)) actions.push("swap");
  }
  if (player.proxySeatId) {
    const seat = data.participants?.find(p => p.id === player.proxySeatId && p.isProxy);
    if (!readOnly && seat && !["eliminated", "finished"].includes(seat.status) && !participantResultPending(data, seat.id)) {
      actions.push("restore");
    }
  } else if (removed && tournament.status === "in_progress" && tournament.format === "swiss" && !tournament.roundDraft) {
    actions.push("restore");
  } else if (canRemoveTournamentParticipant(data, player)) {
    actions.push("remove");
  }
  return actions;
}

function participantAction(action, icon, key, next = false, params) {
  return `<button type="button" class="participant-action" data-player-action="${action}">
    ${participantIcon(icon)}<span>${escapeHtml(t(key, params))}</span>${next ? participantIcon("right") : ""}
  </button>`;
}

function participantActionsMarkup(player, data) {
  const owner = player.isProxy && data.removedParticipants?.find(p => p.proxySeatId === player.id);
  const keys = {
    contacts: ["form", "admin.players.contacts", true], team: ["team", "admin.players.changeTeam", true],
    swap: ["swap", "admin.players.swap", true], account: ["user", "admin.players.replaceProxy", true],
    restore: owner ? ["restore", "admin.round.restoreName", false, { name: owner.displayName }] : ["restore", "admin.players.restore"],
    remove: ["remove", player.isProxy ? "admin.players.deleteProxy" :
      data.tournament.status === "in_progress" ? "admin.players.remove" : "admin.tournament.participants.remove"]
  };
  return participantMenuOptions(player, data).map(action => participantAction(action, ...keys[action])).join("");
}

function participantContacts(player) {
  const field = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  return `<div class="participant-contacts">
    <dl>
      ${field(t("admin.players.player"), KTEntityLinks.player(player))}
      ${field(t("tournaments.field.telegram"), participantContactMarkup(player.user, false, player.registrationContact) || "—")}
      ${field("TGTV", KTEntityLinks.player(player, player.user?.name || participantUserLabel(player)))}
      ${field(t("admin.players.team"), tournamentFactionsMarkup(player))}
      ${field(t("admin.players.seed"), player.seed || "—")}
      ${field(t("admin.players.status"), escapeHtml(tournamentParticipantStatusLabel(player.status)))}
    </dl>
    <strong>${registrationFieldText("answers")}</strong>
    <div data-answer-content aria-live="polite">${t("common.loading")}</div>
  </div>`;
}

function participantAccountForm(player, data) {
  const users = availableTournamentUsers(data.participants, { seatUserId: player.userId });
  const replace = player.userId || player.isProxy;
  const placeholder = t(replace ? "admin.tournament.participants.replacePlaceholder" : "admin.tournament.participants.linkPlaceholder");
  return `<form class="participant-replace-control">
    ${comboField(t("admin.tournament.participants.registeredUserLabel"), `replacement-user-${player.id}`, "users", "", placeholder, {
      valueMode: "value", items: userComboItems(users), valueAttributes: `data-admin-participant-replace-user="${player.id}"`
    })}
    <button type="submit" class="primary-button">${t(replace ? "admin.tournament.participants.replace" : "admin.tournament.participants.linkUser")}</button>
  </form>`;
}

function participantMenuPage(page, player, data) {
  const title = { contacts: "admin.players.contacts", team: "admin.players.changeTeam", swap: "admin.players.swap", account: "admin.players.account" };
  const content = () => {
    switch (page) {
      case "contacts": return participantContacts(player);
      case "team": return `<form class="participant-faction-control">
        ${tournamentFactionFields(data.tournament, `participant-faction-${player.id}`, player, { optional: !data.tournament.startedAt || !(data.tournament.tbdAtStart || data.tournament.factionDeadline) })}
        <button type="submit" class="primary-button">${t("common.save")}</button>
      </form>`;
      case "swap": return participantAction("account", "user", "admin.players.account", true) +
        (participantResultPending(data, player.id) ? `<p class="muted">${t("admin.players.proxyPending")}</p>` :
          participantAction("proxy", "proxy", "admin.tournament.participants.replaceProxy"));
      case "account": return participantAccountForm(player, data);
      default: return participantActionsMarkup(player, data);
    }
  };
  return `<div class="participant-menu-body">
    <div class="participant-menu-top">
      ${page === "home" ? "" : `<button type="button" data-player-action="back" aria-label="${t("common.back")}">${participantIcon("back")}</button>`}
      <strong>${page === "home" ? KTEntityLinks.player(player) : t(title[page])}</strong>
      <button type="button" data-player-action="close" aria-label="${t("common.close")}">${participantIcon("close")}</button>
    </div>
    ${content()}
    <div role="alert" class="participant-menu-error"></div>
  </div>`;
}

function adminTournamentRoundsPanel(data) {
  const rounds = data.rounds || [];
  if (!rounds.length) {
    return `<section class="admin-subpanel wide-panel"><div class="empty">${t("tournaments.matches.empty")}</div></section>`;
  }
  // One history for the whole render: building it per match is quadratic in the number of matches.
  const withHistory = data.pairingHistory ? data : { ...data, pairingHistory: tournamentPairingHistory(data) };
  return `
    <section class="admin-subpanel wide-panel">
      <div class="panel-header">
        <div>
          <h3>${t("admin.tournament.rounds.title")}</h3>
          ${data.tournament?.status === "in_progress" ? `<p class="muted">${t("admin.tournament.rounds.hint")}</p>` : ""}
        </div>
      </div>
      ${tournamentRoundsTabbedMarkup(rounds, match => adminTournamentMatchMarkup(match, withHistory), data.tournament?.id, data.tournament)}
    </section>
  `;
}

// Mirrors assertCompletedMatchEditable: a later Swiss round or an activated
// bracket child locks a completed result on the server.
function adminCompletedMatchEditable(match, data = {}) {
  if (match.status !== "completed") return true;
  const matches = (data.rounds || []).flatMap(round => round.matches || []);
  if (data.tournament?.format === "swiss") return !matches.some(item => item.roundNumber > match.roundNumber);
  return !matches.some(item => (item.sourceMatchAId === match.id || item.sourceMatchBId === match.id) && item.status !== "not_ready");
}

function adminTournamentMatchMarkup(match, data = {}) {
  const canResult = !match.doubleForfeit && data.tournament?.status === "in_progress" &&
    ["active", "pending_confirmation", "completed"].includes(match.status) && !match.isBye && match.participantA && match.participantB &&
    adminCompletedMatchEditable(match, data);
  const ownSubmission = Boolean(state.me?.id) && match.pendingResult?.submittedBy === state.me.id;
  const canReview = canResult && match.status === "pending_confirmation" && match.pendingResult?.result && !ownSubmission;
  const canReset = (!match.doubleForfeit || match.judgeDoubleForfeit) && data.tournament?.status === "in_progress" && data.tournament?.format === "swiss" &&
    data.tournament?.participantMode !== "team" && !data.tournament?.roundDraft &&
    data.rounds?.[data.rounds.length - 1]?.id === match.roundId && !match.isBye &&
    ["completed", "pending_confirmation"].includes(match.status);
  const actionLabel = match.status === "active" ? t("play.action.enterResult") : t("play.action.editResult");
  const canRestore = data.tournament?.status === "in_progress" && data.tournament?.format === "swiss" && !data.tournament.roundDraft;
  const removed = canRestore ? [match.participantA, match.participantB].filter(p => p?.status === "removed" &&
    data.removedParticipants?.some(seat => seat.id === p.id && seat.userId === p.userId && seat.displayName === p.displayName)) : [];
  const actions = `
    ${removed.map(p => `<button type="button" class="small-button" data-admin-participant-restore="${p.id}">${escapeHtml(t("admin.round.restoreName", { name: p.displayName }))}</button>`).join("")}
    ${canReview ? `<button class="primary-button" data-admin-tournament-match-review="${match.id}">${t("play.action.reviewResult")}</button>` : ""}
    ${canResult ? `<button class="small-button" data-admin-tournament-match-result="${match.id}">${actionLabel}</button>` : ""}
    ${canReset ? `<button class="danger-button" data-admin-tournament-match-reset="${match.id}">${t("admin.round.resetMatch")}</button>` : ""}
  `;
  return publicMatchMarkup({ ...match, pairingWarnings: individualPairingWarnings(match, data) }, data.tournament, actions);
}

function adminActiveGamesPanel() {
  const games = state.adminGames || [];
  return `
    <section class="card panel" data-live-view="sessions">
      <div class="panel-header">
        <div>
          <h2>${t("games.tabs.sessions")}</h2>
          <p class="muted">${t("admin.games.hint")}</p>
        </div>
      </div>
      <div class="list">
        ${games.length ? games.map((game) => {
          const pending = game.status === "pending_confirmation";
          return `
            <div class="row-card">
              <div class="row-main">
                <div class="row-title">${gamePlayerLinks(game)}</div>
                <div class="row-meta">${pending ? pendingResultSummary(game, { links: true }) : escapeHtml(t("admin.games.acceptedMatch", { date: fmtDate(game.createdAt) }))}</div>
              </div>
              <div class="row-actions">
                <span class="status ${pending ? "pending" : "open"}">${pending ? t("play.game.status.pending") : t("admin.games.status.open")}</span>
                <a href="/tournament#/administration/games/game/${game.id}" data-app-link class="small-button" data-admin-game-open="${game.id}">${t("admin.action.open")}</a>
                ${pending && game.pendingResult?.result && game.sourceType !== "tournament_match" ? `<button class="small-button" data-admin-game-confirm="${game.id}" data-result-revision="${game.resultRevision}">${t("games.detail.forceConfirm")}</button>` : ""}
                ${!["team_match_game", "tournament_match"].includes(game.sourceType) ? `<button class="danger-button" data-admin-game-delete="${game.id}">${t("common.delete")}</button>` : ""}
              </div>
            </div>
          `;
        }).join("") : `<div class="empty">${t("admin.games.empty")}</div>`}
      </div>
    </section>
  `;
}

function adminTeamRostersContent(data) {
  const tournament = data.tournament || {};
  const started = Boolean(tournament.startedAt) || ["in_progress", "completed"].includes(tournament.status);
  const rosters = data.rosters || [];
  const seedLocked = ["in_progress", "completed", "cancelled"].includes(tournament.status);
  const canAddRoster = !["in_progress", "completed", "cancelled"].includes(tournament.status);
  const canRemoveRoster = tournament.status !== "completed" || canFinishTournamentUi(data);
  const active = rosters.filter((roster) => roster.status !== "withdrawn");
  const checkIns = tournament.checkInEnabled ? tournamentCheckInPlayers(data) : [];
  return `<div class="tournament-participant-admin">
    <div class="panel-header">
      <div class="row-actions"><button class="primary-button" data-admin-team-roster-add ${canAddRoster ? "" : "disabled"}>${t("teams.tournament.add")}</button><button class="small-button" data-admin-team-roster-reserve ${canAddRoster ? "" : "disabled"}>${t("teams.reserve.add")}</button></div>
    </div>
    ${checkIns.length ? `<div class="participant-check-in-count" role="status" data-check-in-count>${tournamentCheckInCount(checkIns)}</div>` : ""}
    <div class="list">${rosters.length ? rosters.map((roster) => `
      <div class="row-card team-roster-admin-row ${roster.status === "withdrawn" ? "is-muted" : ""}">
        <div class="row-main">
          <div class="roster-heading roster-heading-compact">${rosterTeamLogoMarkup(roster)}<div>
            <div class="row-title">${teamRosterLabel(roster)}</div>
            <div class="row-meta">${t("teams.roster.seed", { seed: roster.seed || "-" })} · ${rosterTeamLinkMarkup(roster)} · ${escapeHtml(teamRosterStatusLabel(roster.status))}</div>
          </div></div>
          <div class="team-roster-members">${activeRosterMembersForUi(roster).map((member) => `
            <div class="team-roster-player">
              <div>${KTEntityLinks.player(member, member.displayNameSnapshot)}${participantContactMarkup(member.user)} · ${tournamentFactionsMarkup(member)}${member.userId && member.userId === roster.captainUserId ? ` · ${t("teams.role.captain")}` : ""}</div>
              ${checkIns.length && typeof member.checkedIn === "boolean" ? participantCheckIn(member, ["completed", "cancelled"].includes(tournament.status), true) : ""}
            </div>`).join("")}</div>
          ${adminRegistrationAnswerDetails(roster, "rosters", tournament)}
        </div>
        <div class="row-actions">
          ${roster.status !== "withdrawn" ? `<input class="seed-input" type="number" min="1" value="${roster.seed || 1}" data-team-roster-seed="${roster.id}" ${seedLocked ? "disabled" : ""}>` : ""}
          ${tournament.viewer?.canViewPayments ? registrationPaymentCheckbox(roster, "rosters", tournament.viewer.canManagePayments) : ""}
          ${canEditTeamRosterDetails(data, roster) ? `<button class="small-button" data-roster-details-edit="${roster.id}">${t("teams.roster.editDetails")}</button>` : ""}
          ${!["withdrawn", "finished"].includes(roster.status) && !["completed", "cancelled"].includes(tournament.status) ? `<button class="small-button" data-admin-team-roster-edit="${roster.id}">${t(roster.isReserve ? "teams.reserve.fill" : "teams.tournament.edit")}</button>` : ""}
          ${!seedLocked && roster.status !== "withdrawn" ? `<button class="danger-button" data-admin-team-roster-withdraw="${roster.id}">${t("teams.tournament.withdraw")}</button>` : ""}
          ${canRemoveRoster && (!started || roster.status !== "withdrawn") ? `<button class="danger-button" data-admin-team-roster-delete="${roster.id}">${t("teams.tournament.delete")}</button>` : ""}
        </div>
      </div>`).join("") : `<div class="empty">${t("teams.tournament.rostersEmpty")}</div>`}</div>
    <div class="row-actions"><button class="small-button" data-admin-team-roster-save-seeds ${seedLocked || !active.length ? "disabled" : ""}>${t("admin.tournament.participants.saveSeeds")}</button></div>
  </div>`;
}

function openReservedRosterCreator(data) {
  const dialog = document.createElement("dialog");
  dialog.className = "tiebreaker-help-dialog";
  dialog.innerHTML = `<form class="tiebreaker-help-content"><h3>${t("teams.reserve.add")}</h3><p>${t("teams.reserve.hint")}</p>
    <label>${t("teams.tournament.rosterName")}<input name="name" minlength="2" maxlength="80" required></label>
    <p class="message" data-reserve-error></p><div class="row-actions"><button type="button" class="small-button" data-cancel>${t("common.cancel")}</button><button class="primary-button" type="submit">${t("common.save")}</button></div></form>`;
  document.body.appendChild(dialog);
  const close = () => { dialog.close(); dialog.remove(); };
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
  dialog.querySelector("[data-cancel]").addEventListener("click", close);
  dialog.querySelector("form").addEventListener("submit", async event => {
    event.preventDefault();
    const submit = event.currentTarget.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await api(`/api/admin/tournaments/${data.tournament.id}/rosters`, { method: "POST", body: { reserve: true, name: event.currentTarget.elements.name.value } });
      close();
      await refreshTeamTournamentUi(data, { admin: true });
    } catch (error) { dialog.querySelector("[data-reserve-error]").textContent = error.message; submit.disabled = false; }
  });
  wireRemoteUserPickers(dialog);
  dialog.showModal();
  dialog.querySelector("input").focus();
}

async function openAdminTeamRosterCreator(data, reserve = null) {
  const response = await api("/api/teams");
  const teams = (response.teams || []).filter((team) => !team.archivedAt);
  if (!teams.length) {
    setMessage(t("teams.tournament.adminNoEligibleTeam"), true);
    return;
  }

  const dialog = document.createElement("dialog");
  dialog.className = "tiebreaker-help-dialog team-roster-editor-dialog";
  dialog.innerHTML = `<form class="tiebreaker-help-content" data-admin-team-roster-creator>
    <div class="tiebreaker-help-header"><div><h3>${t("teams.tournament.addTitle")}</h3></div><button class="dialog-close-button" type="button" data-team-roster-creator-close aria-label="${t("common.close")}">&times;</button></div>
    <div class="grid-2">
      <div class="field"><label>${t("teams.tournament.team")}</label><team-picker><select name="teamId" required>${teams.map((team) => `<option value="${team.id}">${escapeHtml(team.name)}</option>`).join("")}</select></team-picker></div>
      <div class="field"><label>${t("teams.tournament.rosterName")}</label><input name="name" minlength="2" maxlength="80" data-default-name="${escapeHtml(suggestedRosterName(teams[0], data.rosters))}" value="${escapeHtml(suggestedRosterName(teams[0], data.rosters))}"></div>
    </div>
    <div data-admin-team-roster-creator-members><div class="empty">${t("teams.loading")}</div></div>
    ${tournamentRegistrationFieldsHtml(data.tournament)}
    <div class="message" data-admin-team-roster-creator-message></div>
    <div class="row-actions"><button class="small-button" type="button" data-team-roster-creator-cancel>${t("common.cancel")}</button><button class="primary-button" type="submit" data-team-roster-creator-submit disabled>${t("teams.tournament.add")}</button></div>
  </form>`;
  document.body.appendChild(dialog);
  const close = () => { dialog.close(); dialog.remove(); };
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  dialog.querySelector("[data-team-roster-creator-close]")?.addEventListener("click", close);
  dialog.querySelector("[data-team-roster-creator-cancel]")?.addEventListener("click", close);
  const form = dialog.querySelector("[data-admin-team-roster-creator]");
  if (reserve) form.elements.name.value = reserve.name;
  const fields = form.querySelector("[data-admin-team-roster-creator-members]");
  const submit = form.querySelector("[data-team-roster-creator-submit]");
  const message = form.querySelector("[data-admin-team-roster-creator-message]");
  let loadedTeamId = null;
  let loadVersion = 0;
  const showError = (value = "") => {
    message.textContent = value;
    message.classList.toggle("error", Boolean(value));
  };
  const loadSelectedTeam = async () => {
    const version = ++loadVersion;
    const team = teams.find((item) => item.id === Number(form.elements.teamId.value));
    loadedTeamId = null;
    submit.disabled = true;
    showError();
    fields.innerHTML = `<div class="empty">${t("teams.loading")}</div>`;
    if (!reserve) updateRosterNameDefault(form, team, data.rosters);
    try {
      const profile = await api(`/api/teams/${team.id}/members`);
      if (version !== loadVersion) return;
      const selectedTeam = { ...profile.team, members: profile.currentMembers || [] };
      fields.innerHTML = teamRosterMemberFields(selectedTeam, null, { allowProxies: true, teamSize: teamSizeFor(data.tournament), tournament: data.tournament });
      wireTeamRosterMemberSelection(form);
      loadedTeamId = selectedTeam.id;
      submit.disabled = false;
    } catch (err) {
      if (version !== loadVersion) return;
      fields.innerHTML = "";
      showError(err.message);
    }
  };
  form.elements.teamId.addEventListener("change", loadSelectedTeam);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const teamId = Number(form.elements.teamId.value);
    if (!loadedTeamId || loadedTeamId !== teamId) return;
    const selected = teamRosterMembersFromForm(form);
    if (!teamRosterPlayersAreUnique(selected)) {
      showError(t("teams.tournament.uniquePlayersRequired"));
      return;
    }
    submit.disabled = true;
    showError();
    try {
      await api(reserve ? `/api/tournaments/${data.tournament.id}/rosters/${reserve.id}` : `/api/admin/tournaments/${data.tournament.id}/rosters`, { method: reserve ? "PATCH" : "POST", body: {
        teamId,
        registrationAnswers: tournamentRegistrationAnswersFromForm(form),
        name: rosterNameFromForm(form),
        captainUserId: form.elements.captainUserId.value ? Number(form.elements.captainUserId.value) : null,
        members: selected
      } });
      close();
      await refreshTeamTournamentUi(data, { admin: true });
    } catch (err) {
      showError(err.message);
      submit.disabled = false;
    }
  });
  wireRemoteUserPickers(dialog);
  dialog.showModal();
  await loadSelectedTeam();
}

async function openAdminTeamRosterEditor(data, roster) {
  if (roster.isReserve) return openAdminTeamRosterCreator(data, roster);
  const profile = await api(`/api/teams/${roster.teamId}/members`);
  const members = profile.currentMembers || [];
  const dialog = document.createElement("dialog");
  dialog.className = "tiebreaker-help-dialog team-roster-editor-dialog";
  dialog.innerHTML = `<form class="tiebreaker-help-content" data-admin-team-roster-editor>
    <div class="tiebreaker-help-header"><div><h3>${t("teams.tournament.editTitle")}</h3><p>${escapeHtml(roster.teamNameSnapshot || "")}</p></div><button class="dialog-close-button" type="button" data-team-roster-editor-close aria-label="${t("common.close")}">&times;</button></div>
    <div class="field"><label>${t("teams.tournament.rosterName")}</label><input name="name" minlength="2" maxlength="80" value="${escapeHtml(roster.name || "")}" required></div>
    ${teamRosterMemberFields({ members }, roster, { allowProxies: true, teamSize: teamSizeFor(data.tournament), tournament: data.tournament })}
    <div class="row-actions"><button class="small-button" type="button" data-team-roster-editor-cancel>${t("common.cancel")}</button><button class="primary-button" type="submit">${t("common.save")}</button></div>
  </form>`;
  document.body.appendChild(dialog);
  const close = () => { dialog.close(); dialog.remove(); };
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  dialog.querySelector("[data-team-roster-editor-close]")?.addEventListener("click", close);
  dialog.querySelector("[data-team-roster-editor-cancel]")?.addEventListener("click", close);
  const form = dialog.querySelector("[data-admin-team-roster-editor]");
  wireTeamRosterMemberSelection(form);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const selected = teamRosterMembersFromForm(form);
    if (!teamRosterPlayersAreUnique(selected)) {
      setMessage(t("teams.tournament.uniquePlayersRequired"), true);
      return;
    }
    try {
      await api(`/api/tournaments/${data.tournament.id}/rosters/${roster.id}`, { method: "PATCH", body: rosterEditPatch(roster, {
        name: form.elements.name.value.trim(),
        captainUserId: form.elements.captainUserId.value ? Number(form.elements.captainUserId.value) : null,
        members: selected
      }) });
      close();
      await refreshTeamTournamentUi(data, { admin: true });
    } catch (err) { setMessage(err.message, true); }
  });
  wireRemoteUserPickers(dialog);
  dialog.showModal();
}

function adminUsersPanel() {
  const filteredUsers = state.adminUsers;
  return `
    <section class="card panel">
      <div class="panel-header">
        <div>
          <h2>${t("leaderboard.tab.users")}</h2>
          <p class="muted">${t("leaderboard.users.hint")}</p>
        </div>
      </div>
      <div class="filter-row">
        <div class="field compact-field">
          <label for="admin-users-search">${t("leaderboard.users.searchLabel")}</label>
          <input id="admin-users-search" type="search" value="${escapeHtml(state.adminUsersQuery)}" placeholder="${t("leaderboard.users.searchPlaceholderTelegram")}" autocomplete="off" data-admin-users-search>
          <span class="field-help">${t("leaderboard.users.searchHint")}</span>
        </div>
      </div>
      <div data-admin-users-results>
        ${adminUsersResultsMarkup(filteredUsers)}
      </div>
      <div class="message" data-message></div>
    </section>
  `;
}

function adminTeamPairingOverrideForm(match) {
  if (match.phase !== "environment_selection" || (match.games || []).length || !(match.pairings || []).length) return "";
  const membersA = activeRosterMembersForUi(match.rosterA);
  const membersB = activeRosterMembersForUi(match.rosterB);
  const options = (members, selectedId) => members.map((member) => `<option value="${member.id}" data-profile-id="${KTEntityLinks.playerId(member)}" ${member.id === Number(selectedId) ? "selected" : ""}>${escapeHtml(teamPairingMemberLabel(member))}</option>`).join("");
  return `<form class="team-pairing-override" data-team-pairings-override="${match.id}" data-pairing-phase="${escapeHtml(match.phase)}">
    <strong>${t("teams.pairing.override")}</strong>
    ${(match.pairings || []).map((pairing, index) => `<div class="team-pairing-override-row"><span>${index + 1}</span><select name="pair-a-${index + 1}" data-user-search data-user-search-label="${t("admin.roundSetup.playerA")}" required>${options(membersA, pairing.rosterAMemberId)}</select><span>vs</span><select name="pair-b-${index + 1}" data-user-search data-user-search-label="${t("admin.roundSetup.playerB")}" required>${options(membersB, pairing.rosterBMemberId)}</select></div>`).join("")}
    <button class="small-button" type="submit">${t("teams.pairing.saveOverride")}</button>
  </form>`;
}

function adminUsersResultsMarkup(users, options = {}) {
  const pageData = remotePage(users,options.special?state.adminSpecialUsersPagination:state.adminUsersPagination,options.special?state.adminSpecialUsersPage:state.adminUsersPage);
  state[options.special?'adminSpecialUsersPage':'adminUsersPage'] = pageData.currentPage;
  return '<div class="list">' + pageData.items.map(user => `<div class="row-card"><div class="row-main"><a href="/tournament#/administration/players/${user.id}" data-app-link class="text-link-button" data-profile-user="${user.id}">${escapeHtml(user.name)}</a><div class="row-meta">${adminUserRoleLabels(user)}${user.suspendedUntil && new Date(user.suspendedUntil) > new Date() ? ' · ' + adminLabel('Заблокирован','Suspended') : ''}</div></div><button class="small-button" data-role-user="${user.id}">${adminLabel('Управление','Manage')}</button></div>`).join('') + '</div>' + paginationMarkup(options.special?'admin-special-users':'admin-users',pageData,'leaderboard.users.pagination.users');
}

function wireAdminUserControls() {
  wireRemoteAdminSearch('[data-admin-users-search]','adminUsersQuery','adminUsersPage',loadAdminUsers,()=>{
    document.querySelector('[data-admin-users-results]').innerHTML=adminUsersResultsMarkup(state.adminUsers);
    wirePaginationControls(); wireAdminUserRowControls();
  });
  wireAdminUserRowControls();
}

function wireAdminUserRowControls() {
  wireRoleUserButtons();
  document.querySelectorAll("[data-save-rating]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.dataset.saveRating;
      const ratingCombined = Number(document.querySelector(`[data-rating-combined="${id}"]`).value);
      const ratingTts = Number(document.querySelector(`[data-rating-tts="${id}"]`).value);
      const ratingIrl = Number(document.querySelector(`[data-rating-irl="${id}"]`).value);
      await adminPatch(id, { ratingCombined, ratingTts, ratingIrl });
    });
  });
  document.querySelectorAll("[data-admin-toggle]").forEach((checkbox) => {
    checkbox.addEventListener("change", async () => {
      await adminPatch(checkbox.dataset.adminToggle, { isAdmin: checkbox.checked });
    });
  });
  wireLeaderboardProfiles();
}

function wireAdminGameButtons() {
  wireLeaderboardProfiles();
  document.querySelectorAll("[data-admin-game-open]").forEach((button) => {
    onLive(button, "click", async () => {
      await openGameDetail(Number(button.dataset.adminGameOpen));
    });
  });
  document.querySelectorAll("[data-admin-game-confirm]").forEach((button) => {
    onLive(button, "click", async () => {
      await adminForceConfirmGame(Number(button.dataset.adminGameConfirm), null, button.dataset.resultRevision);
    });
  });
  document.querySelectorAll("[data-admin-game-delete]").forEach((button) => {
    onLive(button, "click", async () => {
      await adminDeleteGame(Number(button.dataset.adminGameDelete));
    });
  });
}

function wireAdminTournamentSetupTabs() {
  const setup = document.querySelector("[data-tournament-setup]");
  if (!setup) return;
  const form = setup.querySelector(".tournament-settings-form");
  const tabs = [...setup.querySelectorAll("[data-tournament-setup-tab]")];
  const panels = [...setup.querySelectorAll("[data-tournament-setup-panel]")];
  const selectTab = (tab) => {
    const id = tab.dataset.tournamentSetupTab;
    tabs.forEach((button) => {
      const selected = button === tab;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    panels.forEach((panel) => { panel.hidden = panel.dataset.tournamentSetupPanel !== id; });
    form.hidden = !form.contains(document.getElementById(tab.getAttribute("aria-controls")));
    state.tournamentSetupTab = id;
    rememberNavigationContext();
  };
  tabs.forEach((tab, index) => {
    onLive(tab, "click", () => selectTab(tab));
    onLive(tab, "keydown", (event) => {
      const keys = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 };
      if (!Object.hasOwn(keys, event.key)) return;
      event.preventDefault();
      const next = tabs[keys[event.key]];
      selectTab(next);
      next.focus();
    });
  });
  // Reveal the first invalid field before the browser focuses it on submit.
  form.addEventListener("invalid", (event) => {
    if (event.target !== form.querySelector(":invalid")) return;
    const panel = event.target.closest("[data-tournament-setup-panel]");
    if (panel?.hidden) selectTab(tabs.find((tab) => tab.getAttribute("aria-controls") === panel.id));
  }, true);
}

function wireAdminTournamentFormBehavior() {
  wireAdminTournamentSetupTabs();
  document.querySelectorAll(".admin-tournament-form").forEach((form) => {
    wireTournamentLogo(form);
    wireAdminRegistrationFields(form);
    const { fifthTurn, requireMatchTiebreakers } = form.elements;
    if (fifthTurn && requireMatchTiebreakers) {
      onLive(fifthTurn, "change", () => { if (fifthTurn.checked) requireMatchTiebreakers.checked = true; });
      onLive(requireMatchTiebreakers, "change", () => { if (!requireMatchTiebreakers.checked) fifthTurn.checked = false; });
    }
    const reveal = form.elements.factionRevealMode;
    if (reveal) onLive(reveal, "change", () => {
      form.querySelector("[data-manual-faction-reveal]").hidden = reveal.value !== "manual";
      if (reveal.value !== "manual") form.elements.factionsRevealed.checked = false;
    });
    const { tbdEnabled, factionDeadline } = form.elements;
    if (tbdEnabled) {
      onLive(tbdEnabled, "change", () => {
        updateTournamentParticipantModeFields(form);
        if (tbdEnabled.checked) updateTournamentStart(form);
      });
      onLive(factionDeadline, "input", () => {
        factionDeadline.dataset.atStart = factionDeadline.value ? "0" : "1";
      });
      onLive(factionDeadline, "blur", () => {
        if (!factionDeadline.value && !factionDeadline.validity.badInput) updateTournamentStart(form);
      });
    }
    const swapEnabled = form.elements.swapEnabled;
    if (swapEnabled) {
      onLive(swapEnabled, "change", () => {
        form.querySelector("[data-swap-settings]").hidden = !swapEnabled.checked;
      });
    }
    const { classifiedOnly, customAllowed } = form.elements;
    if (classifiedOnly && customAllowed) {
      onLive(classifiedOnly, "change", () => {
        form.querySelector("[data-classified-error]").hidden = true;
        if (classifiedOnly.checked) customAllowed.checked = false;
      });
      onLive(customAllowed, "change", () => { if (customAllowed.checked) classifiedOnly.checked = false; });
    }
    for (const button of form.querySelectorAll("[data-format-help]")) {
      onLive(button, "click", () => {
        const hint = form.querySelector("#" + button.getAttribute("aria-controls"));
        if (hint.id === "format-classifiedOnly-hint" && !hint.querySelector("ul")) {
          hint.insertAdjacentHTML("beforeend", KTEntityLinks.classifiedTeamList());
        }
        hint.hidden = !hint.hidden;
        button.setAttribute("aria-expanded", String(!hint.hidden));
      });
    }
    const packField = form.elements.approvedOpsId;
    const choiceField = form.elements.tacOpChoice;
    if (packField && choiceField) {
      const syncChoice = () => {
        const applicable = packField.value === "approved-ops-2026";
        choiceField.closest("[data-format-option]").hidden = !applicable;
        choiceField.disabled = !applicable || choiceField.dataset.readOnly === "true";
      };
      packField.addEventListener("change", syncChoice);
      syncChoice();
    }
    const formatSelect = form.querySelector("[data-admin-tournament-format]");
    if (formatSelect && formatSelect.dataset.modeBaseDisabled === undefined) {
      formatSelect.dataset.modeBaseDisabled = formatSelect.disabled ? "1" : "0";
    }
    if (formatSelect) {
      const updateFormatFields = () => updateTournamentParticipantModeFields(form);
      formatSelect.addEventListener("change", updateFormatFields);
    }
    form.querySelector("[data-admin-tournament-participant-mode]")?.addEventListener("change", () => {
      updateTournamentParticipantModeFields(form);
    });
    form.querySelector('[name="singleEliminationSize"]')?.addEventListener("change", () => updateTournamentParticipantModeFields(form));
    updateTournamentParticipantModeFields(form);
    form.elements.venueMode?.addEventListener("change", () => updateTournamentVenueAddressField(form));
    form.elements.startsAt?.addEventListener("input", () => updateTournamentStart(form));
    form.elements.calendarTimeZone?.addEventListener("change", () => updateTournamentStart(form));
    updateTournamentVenueAddressField(form);

    const rulesFile = form.querySelector("[data-tournament-rules-file]");
    if (rulesFile) {
      rulesFile.addEventListener("change", () => handleTournamentRulesFile(rulesFile));
    }

    const rulesLink = form.elements.rulesLink;
    if (rulesLink) {
      rulesLink.addEventListener("input", () => {
        if (!rulesLink.value) return;
        if (form.elements.rulesFileData) form.elements.rulesFileData.value = "";
        if (rulesFile) rulesFile.value = "";
        const status = form.querySelector("[data-tournament-rules-file-status]");
        if (status) status.textContent = t("admin.tournament.field.noPdfSelected");
      });
    }

    form.querySelectorAll("[data-tournament-tiebreaker-select]").forEach((select) => {
      select.addEventListener("change", () => updateTournamentTiebreakerSelects(form));
    });
    wireTournamentTiebreakerHelp(form);
    syncTournamentTiebreakerFields(form);
    form.addEventListener('change', event => {
      if (event.target.matches('[data-standings-tiebreakers] input[type="checkbox"]')) syncTournamentTiebreakerFields(form);
    });
    updateTournamentTiebreakerSelects(form);
    wireMarkdownEditors(form);
    wireAdminTournamentAutosave(form);
  });
  wireAdminTournamentTiebreakers();
}

function wireTournamentTiebreakerHelp(form) {
  const help = form.querySelector("[data-tournament-tiebreaker-help]");
  onLive(form.querySelector("[data-tournament-tiebreaker-help-open]"), "click", () => help?.showModal?.());
  onLive(form.querySelector("[data-tournament-tiebreaker-help-close]"), "click", () => help?.close());
  onLive(help, "click", event => {
    if (event.target === help) help.close();
  });
}

function wireAdminTournamentTiebreakers() {
  const form = document.querySelector("[data-admin-tournament-tiebreakers]");
  if (!form) return;
  wireTournamentTiebreakerHelp(form);
  const tournament = state.adminTournamentDetail.tournament;
  const completed = tournament.status === "completed";
  const team = tournament.participantMode === "team";
  const original = team ? tournament.teamTiebreakerOrder : tournament.tiebreakerOrder;
  const selects = Array.from(form.querySelectorAll("select"));
  const custom = form.elements.customTeamTiebreakers || form.elements.customIndividualTiebreakers;
  const button = form.querySelector("button[type='submit']");
  const status = form.querySelector("[data-tiebreaker-save-status]");
  let values = selects.map(select => select.value);
  const selectedOrder = () => custom?.checked === false ? (team ? null : []) : values.filter(Boolean);
  const unchanged = () => completed && JSON.stringify(selectedOrder()) === JSON.stringify(original);
  let saving = false;
  const setStatus = (text, kind) => {
    status.textContent = text;
    status.dataset.status = kind;
  };
  const syncControls = () => {
    button.disabled = saving || unchanged();
    if (custom) {
      custom.disabled = saving;
      form.querySelector(".tiebreaker-rank-list").hidden = !custom.checked;
    }
    selects.forEach(select => { select.disabled = saving || custom?.checked === false; });
  };
  syncControls();

  onLive(form, "change", event => {
    const index = selects.indexOf(event.target);
    if (index !== -1) {
      const value = selects[index].value;
      const other = value ? selects.findIndex((select, slot) => slot !== index && select.value === value) : -1;
      if (other !== -1) selects[other].value = values[index];
      values = selects.map(select => select.value);
    }
    syncControls();
    if (unchanged()) {
      delete form.dataset.liveDirty;
      setStatus("", "");
    } else setStatus(t("admin.tournament.autosave.unsaved"), "pending");
  });
  onLive(form, "submit", async event => {
    event.preventDefault();
    const detail = state.adminTournamentDetail;
    if (detail?.tournament?.id !== tournament.id || state.adminStandingsRecalculating || unchanged()) return;
    const tiebreakerOrder = selectedOrder();
    const body = { tiebreakerOrder, expectedUpdatedAt: detail.tournament.updatedAt };
    state.adminStandingsRecalculating = saving = true;
    syncControls();
    try {
      if (completed) {
        body.replacePublished = true;
        body.standingsRevision = detail.standingsRevision;
        if (!await confirmAction({
          message: t("dialog.admin.recalculatePublishedStandings"),
          confirmLabel: button.textContent, danger: true
        })) return;
      }
      setStatus(t("admin.tournament.autosave.saving"), "saving");
      const data = await api(`/api/admin/tournaments/${tournament.id}/standings/recalculate`, {
        method: "POST", body
      });
      if (state.adminTournamentDetail?.tournament?.id === tournament.id) {
        state.adminTournamentDetail = { ...state.adminTournamentDetail, ...data };
        state.adminTournamentPreview = null;
        if (completed) {
          if (form.isConnected) state.tournamentInfoTab = "standings";
          renderTournaments();
          setMessage(adminLabel("Итоговые места и медали пересчитаны", "Final places and medals recalculated"));
          return;
        }
        if (!form.isConnected && state.view === "tournaments" && state.tournamentsTab === "admin") renderTournaments();
      }
      if (tiebreakerOrder) {
        selects.forEach((select, index) => { select.value = tiebreakerOrder[index] || ""; });
        values = selects.map(select => select.value);
      }
      delete form.dataset.liveDirty;
      setStatus(adminLabel("Таблица пересчитана", "Standings recalculated"), "saved");
    } catch (err) {
      setStatus(err.message, "error");
    } finally {
      state.adminStandingsRecalculating = saving = false;
      syncControls();
    }
  });
}

function wireAdminTournamentAutosave(form) {
  if (!form.matches("[data-admin-tournament-update]") || form.dataset.autosaveWired === "1") return;
  form.dataset.autosaveWired = "1";

  let timer = null;
  let saving = false;
  let pending = false;
  let lastSnapshot = adminTournamentAutosaveSnapshot(form);
  const status = form.querySelector("[data-admin-tournament-autosave-status]");

  const setStatus = (text, kind = "") => {
    const actions = form.closest(".tournament-compact-page")?.querySelector(".tournament-workflow-actions");
    if (actions) actions.disabled = Boolean(kind && kind !== "saved");
    if (!status) return;
    status.textContent = text;
    status.dataset.status = kind;
  };

  const runSave = async () => {
    timer = null;
    if (!form.isConnected) return;
    if (saving) {
      pending = true;
      return;
    }
    const snapshot = adminTournamentAutosaveSnapshot(form);
    if (!snapshot) {
      setStatus(t("admin.tournament.autosave.notSaved"), "error");
      return;
    }
    if (snapshot === lastSnapshot) {
      delete form.dataset.liveDirty;
      setStatus("", "");
      return;
    }

    saving = true;
    setStatus(t("admin.tournament.autosave.saving"), "saving");
    try {
      await saveAdminTournamentUpdate(form, { renderAfterSave: false });
      lastSnapshot = snapshot;
      if (adminTournamentAutosaveSnapshot(form) === snapshot) delete form.dataset.liveDirty;
      setStatus(t("admin.tournament.autosave.saved"), "saved");
    } catch (err) {
      if (adminTournamentAutosaveSnapshot(form) === lastSnapshot) {
        delete form.dataset.liveDirty;
        setStatus("", "");
      } else setStatus(t("admin.tournament.autosave.saveFailed"), "error");
      setMessage(err.message, true);
    } finally {
      saving = false;
      if (pending) {
        pending = false;
        schedule(TOURNAMENT_AUTOSAVE_CHANGE_DELAY_MS);
      }
    }
  };

  const schedule = (delay) => {
    if (!adminTournamentCanAutosave(form)) {
      setStatus(t("admin.tournament.autosave.notSaved"), "error");
      return;
    }
    setStatus(t("admin.tournament.autosave.unsaved"), "pending");
    window.clearTimeout(timer);
    timer = window.setTimeout(runSave, delay);
  };

  form.addEventListener("tournament-autosave-request", () => schedule(TOURNAMENT_AUTOSAVE_CHANGE_DELAY_MS));
  form.querySelectorAll("input, select, textarea").forEach((control) => {
    if (control.type === "hidden" || control.type === "submit") return;
    const isTextControl = control.tagName === "TEXTAREA" || ["text", "datetime-local", "number"].includes(control.type);
    control.addEventListener("input", () => schedule(isTextControl ? TOURNAMENT_AUTOSAVE_TEXT_DELAY_MS : TOURNAMENT_AUTOSAVE_CHANGE_DELAY_MS));
    control.addEventListener("change", () => schedule(TOURNAMENT_AUTOSAVE_CHANGE_DELAY_MS));
  });
}

function adminTournamentCanAutosave(form) {
  if (!state.adminTournamentDetail?.tournament?.id) return false;
  if (form.dataset.rulesFileLoading === "1") return false;
  if (form.dataset.logoLoading === "1") return false;
  if (form.querySelector(":invalid")) return false;
  const rulesLink = form.elements.rulesLink;
  const rulesFileData = form.elements.rulesFileData?.value || "";
  const rulesLinkValue = String(rulesLink?.value || "").trim();
  if (rulesLink && !rulesLink.disabled && rulesLinkValue && !rulesFileData && !/^https?:\/\/\S+$/i.test(rulesLinkValue)) {
    return false;
  }
  return true;
}

function adminTournamentAutosaveSnapshot(form) {
  if (!adminTournamentCanAutosave(form)) return "";
  try {
    return JSON.stringify(adminTournamentBodyFromForm(form));
  } catch (err) {
    return "";
  }
}

function wireTournamentTableAdminControls() {
  onLive(document.querySelector("[data-admin-tournament-table-add]"), "submit", async (event) => {
    event.preventDefault();
    await submitAdminTournamentTable(event.currentTarget);
  });

  document.querySelectorAll("[data-admin-table-save]").forEach((button) => {
    onLive(button, "click", async () => {
      await saveAdminTournamentTable(Number(button.dataset.adminTableSave));
    });
  });

  document.querySelectorAll("[data-admin-table-delete]").forEach((button) => {
    onLive(button, "click", async () => {
      await deleteAdminTournamentTable(Number(button.dataset.adminTableDelete));
    });
  });

  document.querySelectorAll("[data-admin-solo-table]").forEach(wireAdminSoloTableRow);
}

function wireAdminSoloTableRow(row) {
  const killzone = row.querySelector("select[name^='table-killzone-']");
  const deployment = row.querySelector("select[name^='table-deployment-']");
  TGTVBindMapLayoutControls(killzone, deployment);

  onLive(killzone, "change", () => {
    deployment.value = "";
    deployment.dispatchEvent(new Event("change", { bubbles: true }));
  });
  onLive(deployment, "change", () => syncAdminSoloTableRow(row));
  onLive(row.querySelector("[data-admin-table-generate]"), "click", () => {
    const otherTables = state.adminTournamentDetail.tables
      .filter(table => table.id !== Number(row.dataset.adminSoloTable))
      .map(table => adminSoloTableDrafts.get(table.id) || table);
    const choices = suggestedTableLayouts(killzone.value, deployment.value, otherTables);
    if (!choices.length) return;
    deployment.value = String(choices[Math.floor(Math.random() * choices.length)].slot);
    deployment.dispatchEvent(new Event("change", { bubbles: true }));
  });
  syncAdminSoloTableRow(row);
}

function suggestedTableLayouts(killzone, currentSlot, otherTables) {
  const choices = TGTVMapCatalog.mapsFor(killzone).filter(map => map.slot !== Number(currentSlot));
  if (!choices.length) return [];
  const usage = new Map(choices.map(map => [map.imageUrl, 0]));
  for (const table of otherTables) {
    const map = TGTVMapCatalog.find(table);
    if (map && usage.has(map.imageUrl)) {
      usage.set(map.imageUrl, usage.get(map.imageUrl) + 1);
    }
  }
  const leastUsed = Math.min(...usage.values());
  return choices.filter(map => usage.get(map.imageUrl) === leastUsed);
}

function syncAdminSoloTableRow(row) {
  if (!row) return;
  const id = Number(row.dataset.adminSoloTable);
  const table = state.adminTournamentDetail?.tables?.find(item => item.id === id);
  if (!table) return;

  const killzone = row.querySelector("select[name^='table-killzone-']");
  const deployment = row.querySelector("select[name^='table-deployment-']");
  const readOnly = row.hasAttribute("data-table-read-only");
  const saving = adminSoloTableSaves.has(id);
  const locked = readOnly || saving;
  const dirty = !readOnly && (killzone.value !== (TGTVMapCatalog.editionName(table.killzone) || "") || deployment.value !== String(table.deployment ?? ""));
  if (dirty) adminSoloTableDrafts.set(id, { killzone: killzone.value, deployment: deployment.value });
  else adminSoloTableDrafts.delete(id);

  const maps = TGTVMapCatalog.mapsFor(killzone.value);
  const currentMap = maps.some(map => String(map.slot) === deployment.value);
  const canGenerate = maps.some(map => String(map.slot) !== deployment.value);
  const generate = row.querySelector("[data-admin-table-generate]");
  generate.textContent = currentMap ? adminLabel("Перегенерировать", "Regenerate") : adminLabel("Сгенерировать", "Generate");
  generate.disabled = locked || !canGenerate;
  const hint = row.querySelector("[data-admin-table-generate-hint]");
  hint.hidden = locked || canGenerate;
  if (!hint.hidden) {
    hint.textContent = !killzone.value ? adminLabel("Выберите Killzone для генерации.", "Choose a Killzone to generate a layout.")
      : !maps.length ? adminLabel("Для этого Killzone в каталоге пока нет раскладок.", "This Killzone has no layouts in the catalog.")
      : adminLabel("В наборе одна раскладка.", "This set has one layout.");
  }

  const status = row.querySelector("[data-admin-table-status]");
  status.dataset.status = saving ? "saving" : dirty ? "pending" : table.deployment ? "saved" : "";
  status.textContent = saving ? t("admin.tournament.autosave.saving") : dirty ? t("tournaments.status.draft")
    : table.deployment ? t("admin.tournament.autosave.saved") : adminLabel("Без раскладки", "No layout");
  killzone.disabled = deployment.disabled = locked;
  row.querySelector("[data-admin-table-save]").disabled = locked || !dirty;
  row.querySelector("[data-admin-table-delete]").disabled = locked;
}

function openParticipantMenu(trigger, data) {
  const id = Number(trigger.dataset.participantMenu);
  const player = data.participants.find(p => p.id === id) || data.removedParticipants?.find(p => p.id === id);
  if (!player || !canManageTournamentParticipants(data)) return;
  const dialog = document.createElement("dialog");
  dialog.className = "participant-menu";
  dialog.setAttribute("aria-label", trigger.getAttribute("aria-label"));
  trigger.closest("[data-participant-list]").append(dialog);
  trigger.focus({ preventScroll: true });
  trigger.setAttribute("aria-expanded", "true");

  // Keep the menu inside the visible part of the screen when a keyboard opens.
  const viewport = window.visualViewport;
  function place() {
    if (!dialog.open || !dialog.isConnected) return;
    const height = viewport?.height || window.innerHeight;
    const top = viewport?.offsetTop || 0;
    dialog.style.maxHeight = `calc(${height - 24}px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))`;
    if (window.innerWidth <= 600) {
      dialog.style.top = "auto";
      dialog.style.left = "0";
      dialog.style.bottom = `${12 + Math.max(0, window.innerHeight - top - height)}px`;
      return;
    }
    dialog.style.bottom = "auto";
    const rect = trigger.getBoundingClientRect();
    const below = rect.bottom + 6;
    const lastTop = top + height - dialog.offsetHeight - 12;
    const above = rect.top - dialog.offsetHeight - 6;
    const y = below <= lastTop ? below : above >= top + 12 ? above : lastTop;
    const right = below > lastTop && above < top + 12 ? rect.left - 8 : rect.right;
    dialog.style.top = `${Math.max(top + 12, y)}px`;
    dialog.style.left = `${Math.max(12, Math.min(right, document.documentElement.clientWidth - 12) - dialog.offsetWidth)}px`;
  }
  const observer = new ResizeObserver(() => {
    if (dialog.isConnected) place();
    else cleanup();
  });
  function cleanup() {
    observer.disconnect();
    viewport?.removeEventListener("resize", place);
    viewport?.removeEventListener("scroll", place);
    window.removeEventListener("resize", place);
    trigger.setAttribute("aria-expanded", "false");
    dialog.remove();
  }

  function render(page, focusAction) {
    dialog.dataset.page = page;
    dialog.innerHTML = participantMenuPage(page, player, data);
    scopeAdministrationLinks(dialog);
    dialog.scrollTop = 0;
    if (page === "account") {
      wireComboFields(dialog);
      wireRemoteAccountCombos(dialog, data.participants, player.userId);
    }
    if (page === "contacts") {
      const content = dialog.querySelector("[data-answer-content]");
      registrationAnswersMarkup(data.tournament.id, "participants", id)
        .then(html => { content.innerHTML = html; })
        .catch(error => { content.textContent = error.message; });
    }
    if (!dialog.open) dialog.showModal();
    place();
    const focus = focusAction && dialog.querySelector(`[data-player-action="${focusAction}"]`);
    (focus || dialog.querySelector(".participant-action, [data-player-action=back]"))?.focus({ preventScroll: true });
  }

  async function save(button, action) {
    const error = dialog.querySelector("[role=alert]");
    error.textContent = "";
    button.disabled = true;
    try {
      await action();
    } catch (err) {
      if (dialog.open) error.textContent = err.message;
      else setMessage(err.message, true);
    } finally {
      button.disabled = false;
    }
  }

  dialog.addEventListener("click", event => {
    if (event.target === dialog || event.target.closest("a[data-app-route]")) return dialog.close();
    const button = event.target.closest("[data-player-action]");
    if (!button) return;
    const action = button.dataset.playerAction;
    switch (action) {
      case "close": return dialog.close();
      case "back": return render(dialog.dataset.page === "account" && !player.isProxy ? "swap" : "home", dialog.dataset.page);
      case "remove": dialog.close(); return removeAdminTournamentParticipant(id);
      case "restore": {
        const owner = player.isProxy && data.removedParticipants?.find(p => p.proxySeatId === id);
        dialog.close();
        return restoreAdminTournamentParticipant(owner ? owner.id : id);
      }
      case "proxy":
        return save(button, () => changeParticipantAccount(dialog, data.tournament, player, null));
      default: render(action);
    }
  });
  dialog.addEventListener("submit", event => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector("[type=submit]");
    if (button.disabled) return;
    if (dialog.dataset.page === "account") {
      const userId = Number(form.querySelector("[data-combo-value-input]").value);
      if (!userId) return form.querySelector("[data-combo-input]").reportValidity();
      return save(button, () => changeParticipantAccount(dialog, data.tournament, player, userId));
    }
    const factions = factionsFromForm(form, `participant-faction-${id}`);
    return save(button, () => saveParticipantChanges(dialog, data.tournament, id, { factions }));
  });
  dialog.addEventListener("keydown", event => {
    if (!event.target.matches(".participant-action") || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const options = [...dialog.querySelectorAll(".participant-action:not(:disabled)")];
    const step = event.key === "ArrowUp" ? -1 : 1;
    const index = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 :
      (options.indexOf(event.target) + step + options.length) % options.length;
    event.preventDefault();
    options[index].focus();
  });
  dialog.addEventListener("close", cleanup, { once: true });
  viewport?.addEventListener("resize", place);
  viewport?.addEventListener("scroll", place);
  window.addEventListener("resize", place);
  observer.observe(dialog);
  render("home");
}

function wireTournamentParticipantAdminControls(data) {
  wireParticipantFilters();
  wireRegistrationPayments(data);
  wireRemoteAccountCombos(document.querySelector("[data-admin-tournament-add-participant]"), data.participants);
  document.querySelectorAll("[data-participant-menu]").forEach(button => {
    onLive(button, "click", () => openParticipantMenu(button, data));
  });
  onLive(document.querySelector("[data-admin-tournament-add-participant]"), "submit", async (event) => {
    event.preventDefault();
    await submitAdminTournamentParticipant(event.currentTarget);
  });

  onLive(document.querySelector("[data-admin-tournament-bulk]"), "submit", async (event) => {
    event.preventDefault();
    await submitAdminTournamentBulk(event.currentTarget);
  });

  onLive(document.querySelector("[data-admin-tournament-save-seeds]"), "click", async (event) => {
    event.preventDefault();
    await saveAdminTournamentSeeds();
  });

  onLive(document.querySelector("[data-admin-tournament-regenerate-seeds]"), "click", async (event) => {
    event.preventDefault();
    await regenerateAdminTournamentSeeds();
  });
}

function watchTournamentCreatePermissions(form) {
  if (!form || form.dataset.providerPermissionWatch) return;
  form.dataset.providerPermissionWatch = "true";
  const origin = navigationUrl();
  const timer = window.setInterval(async () => {
    if (!form.isConnected || origin !== navigationUrl()) { window.clearInterval(timer); return; }
    if (document.hidden || form.dataset.providerPermissionLost) return;
    try {
      await refreshProviderIdentity();
      const { options } = await loadTournamentCreateContext();
      if (!form.isConnected || origin !== navigationUrl()) return;
      const picker = form.elements.providerId;
      const selected = picker?.value ?? "";
      if (!options.options.some(option => option.value === selected)) lock();
      else if (picker instanceof HTMLSelectElement) {
        for (const option of Array.from(picker.options)) {
          if (!options.options.some(item => item.value === option.value)) option.remove();
        }
      }
    } catch (error) {
      if ([401, 403, 404].includes(error.status) && form.isConnected && origin === navigationUrl()) lock();
    }
  }, 15000);
  function lock() {
    form.dataset.providerPermissionLost = "true";
    form.querySelector("button[type='submit']").disabled = true;
    setMessage(t("providers.permissionLost"), true);
  }
}

function dismissTournamentSettings(event) {
  if (event.type === "keydown" && event.key !== "Escape") return;
  const menu = document.querySelector(".tournament-settings-menu[open]");
  if (!menu) return;
  const inside = menu.contains(event.target);
  const selected = inside && event.type === "click" && event.target.closest("button");
  if (inside && !selected && event.type !== "keydown") return;
  menu.open = false;
  if (selected || event.type === "keydown") menu.querySelector("summary").focus();
  if (event.type === "keydown") event.preventDefault();
}

function wireTournamentSettingsMenu() {
  const menu = document.querySelector(".tournament-settings-menu");
  if (!menu) return;
  // Capture before a selection opens its dialog, including after a live render.
  for (const type of ["click", "focusin", "keydown"]) {
    document.addEventListener(type, dismissTournamentSettings, true);
  }
  onLive(menu, "toggle", () => {
    if (!menu.open) liveRefresh.flush();
    else if (document.activeElement === menu.querySelector("summary")) {
      menu.querySelector("button")?.focus({ preventScroll: true });
    }
  });
}

function wireAdminTournamentActions(root) {
  root.querySelectorAll("[data-admin-tournament-action]").forEach(button => {
    onLive(button, "click", async () => {
      const controls = button.closest(".tournament-workflow, .tournament-empty-pairings")
        ? document.querySelectorAll(".tournament-workflow button, .tournament-empty-pairings button") : [];
      for (const control of controls) control.disabled = true;
      try {
        await runAdminTournamentAction(button.dataset.adminTournamentAction);
      } finally {
        for (const control of controls) control.disabled = false;
      }
    });
  });
}

function wireParticipantFilters() {
  const list = document.querySelector("[data-participant-list]");
  const search = list?.querySelector("[data-participant-search]");
  if (!search) return;
  const attendance = list.querySelector("[data-attendance-filter]");
  const filter = () => {
    const needle = search.value.trim().toLocaleLowerCase();
    let count = 0;
    for (const row of list.querySelectorAll(".participant-admin-row")) {
      const box = row.querySelector("[data-check-in-entry]");
      const present = box ? (box.checked ? "present" : "absent") : "";
      const text = row.querySelector(".participant-name").textContent + " " + row.querySelector(".participant-team").textContent;
      row.hidden = (attendance?.value && attendance.value !== present) || !text.toLocaleLowerCase().includes(needle);
      if (!row.hidden) count++;
    }
    list.querySelector("[data-participant-no-results]").hidden = count > 0;
  };
  onLive(search, "input", filter);
  if (attendance) onLive(attendance, "change", filter);
  onLive(list, "attendance-updated", filter);
  filter();
}

function wireAdminTournamentControls(options = {}) {
  wireTournamentSettingsMenu();
  wireTournamentListSections();
  wireAdminTournamentStaff();
  onLive(document.querySelector("[data-tournament-history]"), "click", async () => {
    try {
      const endpoint = `/api/admin/tournaments/${state.selectedTournamentId}/audit`;
      const data = await api(endpoint);
      showAuditEvents(data.events || [], data.pagination, endpoint);
    } catch (err) { setMessage(err.message, true); }
  });
  wireAdminTournamentFormBehavior();
  wireTournamentInfoControls(state.adminTournamentDetail, { admin: true, ...options });

  onLive(document.querySelector("[data-admin-tournament-create-cancel]"), "click", async () => {
    try {
      clearCalendarTournamentSource();
      await navigateBack("/tournament#/administration/tournaments");
    } catch (err) {
      setMessage(err.message, true);
    }
  });

  onLive(document.querySelector("[data-admin-tournament-create]"), "submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type='submit']");
    if (button.disabled) return;
    button.disabled = true;
    try {
      const body = adminTournamentBodyFromForm(form, { includeSlug: true, calendarSource: state.calendarTournamentSource });
      if (form.elements.providerId?.value) body.providerId = Number(form.elements.providerId.value);
      if (state.calendarTournamentSource) body.calendarEventId = state.calendarTournamentSource.event.id;
      const data = await api("/api/admin/tournaments", { method: "POST", body });
      clearCalendarTournamentSource();
      state.selectedTournamentId = data.tournament.id;
      state.adminTournamentMode = "detail";
      state.tournamentInfoTab = "preview";
      state.tournamentSetupTab = "tournament";
      await loadTournamentAdmin();
      syncAppHash();
      renderShell();
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        form.dataset.providerPermissionLost = "true";
        await refreshProviderIdentity().catch(() => {});
      }
      setMessage(form.dataset.providerPermissionLost ? t("providers.permissionLost") : err.message, true);
    } finally {
      button.disabled = Boolean(form.dataset.providerPermissionLost);
    }
  });
  watchTournamentCreatePermissions(document.querySelector("[data-admin-tournament-create]"));

  document.querySelectorAll("[data-admin-tournament-open]").forEach((button) => {
    onLive(button, "click", async () => {
      try {
        state.view = "tournaments";
        state.tournamentsTab = "admin";
        state.adminTournamentMode = "detail";
        state.tournamentInfoTab = "";
        state.tournamentSetupTab = "tournament";
        await loadAdminTournamentDetail(Number(button.dataset.adminTournamentOpen));
        syncAppHash();
        renderTournaments();
      } catch (err) {
        setMessage(err.message, true);
      }
    });
  });

  onLive(document.querySelector("[data-admin-tournament-close]"), "click", async () => {
    try {
      await navigateBack("/tournament#/administration/tournaments");
    } catch (err) {
      setMessage(err.message, true);
    }
  });

  onLive(document.querySelector("[data-admin-tournament-update]"), "submit", async (event) => {
    event.preventDefault();
    try {
      await saveAdminTournamentUpdate(event.currentTarget);
    } catch (err) {
      setMessage(err.message, true);
    }
  });

  wireAdminTournamentActions(document);

  onLive(document.querySelector("[data-admin-tournament-copy]"), "click", async (event) => {
    const button = event.currentTarget;
    try {
      await copyText(button.dataset.adminTournamentCopy);
      button.textContent = t("admin.tournament.detail.copied");
      window.setTimeout(() => {
        button.textContent = t("admin.tournament.detail.copyLink");
      }, 1400);
    } catch (err) {
      setMessage(err.message, true);
    }
  });

  document.querySelectorAll("[data-admin-participant-restore]").forEach(button => {
    onLive(button, "click", () => restoreAdminTournamentParticipant(Number(button.dataset.adminParticipantRestore)));
  });

  document.querySelectorAll("[data-admin-tournament-match-review]").forEach((button) => {
    onLive(button, "click", () => {
      const detail = state.adminTournamentDetail;
      const match = findTournamentMatch(detail, Number(button.dataset.adminTournamentMatchReview));
      if (match) renderTournamentResultReview(detail, match);
    });
  });
  document.querySelectorAll("[data-admin-tournament-match-result]").forEach((button) => {
    onLive(button, "click", () => {
      const detail = state.adminTournamentDetail;
      const match = findTournamentMatch(detail, Number(button.dataset.adminTournamentMatchResult));
      if (match) renderTournamentResultForm(detail, match, { admin: true });
    });
  });
  document.querySelectorAll("[data-admin-tournament-match-reset]").forEach((button) => {
    onLive(button, "click", async () => {
      const tournament = state.adminTournamentDetail?.tournament;
      if (!tournament || button.disabled) return;
      button.disabled = true;
      try {
        const endpoint = `/api/admin/tournaments/${tournament.id}/matches/${button.dataset.adminTournamentMatchReset}/reset`;
        const preview = await api(endpoint);
        if (!await confirmAction({ message: t("dialog.admin.resetMatch", {
          playerA: preview.match.participantA?.displayName || t("tournaments.participant.fallback"),
          playerB: preview.match.participantB?.displayName || t("tournaments.participant.fallback")
        }), confirmLabel: t("admin.round.resetMatch"), danger: true })) return;
        await api(endpoint, { method: "POST", body: { expectedRevision: preview.revision, confirmResultsReset: true } });
        await loadTournamentAdmin();
        state.tournamentInfoTab = "matches";
        renderTournaments();
        setMessage(t("admin.round.matchReset"));
        const pairings = await api(`/api/admin/tournaments/${tournament.id}/rounds/${preview.roundId}/pairings`);
        renderRoundSetupModal(pairings);
      } catch (err) { setMessage(err.message, true); }
      finally { button.disabled = false; }
    });
  });
}

async function saveAdminTournamentUpdate(form, options = {}) {
  const { renderAfterSave = true } = options;
  const previous = state.adminTournamentDetail?.tournament;
  const id = previous?.id;
  const previousCheckIn = previous?.checkInEnabled;
  const hadTbd = Boolean(previous?.tbdAtStart || previous?.factionDeadline);
  const body = adminTournamentBodyFromForm(form);
  const visibility = form.elements.showInCalendar;
  if (visibility && body.showInCalendar === visibility.defaultChecked) delete body.showInCalendar;
  if (form.dataset.setupLocked !== undefined && !Object.keys(body).length) return;
  const fee = form.elements.entryFee;
  if (Object.hasOwn(body, "entryFee")) {
    const original = fee.defaultValue === "" ? null : Number(fee.defaultValue);
    if (body.entryFee === original) delete body.entryFee;
    else body.expectedEntryFee = original;
  }
  let data;
  try {
    data = await api(`/api/admin/tournaments/${id}`, {
      method: "PATCH",
      body: { ...body, expectedUpdatedAt: previous.updatedAt }
    });
  } catch (error) {
    if (error.status === 409 && body.classifiedOnly && !previous.classifiedOnly && form.elements.classifiedOnly.checked) {
      form.elements.classifiedOnly.checked = false;
      form.elements.customAllowed.checked = previous.customAllowed;
      const message = form.querySelector("[data-classified-error]");
      message.textContent = error.message;
      message.hidden = false;
    }
    throw error;
  }
  if (data?.tournament && state.adminTournamentDetail?.tournament?.id === data.tournament.id) {
    if (Object.hasOwn(body, "showInCalendar")) visibility.defaultChecked = body.showInCalendar;
    if (Object.hasOwn(body, "entryFee")) fee.defaultValue = String(data.tournament.entryFee ?? "");
    if (data.tournament.calendarTimeZone && form.elements.calendarTimeZone) {
      form.elements.startsAt.dataset.calendarZone = data.tournament.calendarTimeZone;
      form.elements.calendarTimeZone.closest("[data-venue-zone]").remove();
    }
    state.adminTournamentDetail.tournament = {
      ...state.adminTournamentDetail.tournament,
      ...data.tournament
    };
    const metrics = form.isConnected && form.closest(".tournament-compact-page")?.querySelector(".tournament-metrics");
    if (metrics) {
      metrics.querySelector(".tournament-card-policy")?.remove();
      metrics.insertAdjacentHTML("beforeend", tournamentFactionPolicy(state.adminTournamentDetail.tournament));
    }
  }
  if (data?.tournament) {
    state.adminTournaments = (state.adminTournaments || []).map((tournament) =>
      tournament.id === data.tournament.id ? { ...tournament, ...data.tournament } : tournament
    );
    for (const collection of ["statisticsGames", "games"]) {
      state[collection] &&= state[collection].map(game => game.tournament?.id === data.tournament.id
        ? { ...game, tournament: { ...game.tournament, seasonId: data.tournament.seasonId } } : game);
    }
  }
  if (renderAfterSave) {
    await loadTournamentAdmin();
    renderTournaments();
  } else if (form.isConnected && (data.preparationChanged || previousCheckIn !== data.tournament.checkInEnabled || hadTbd !== Boolean(data.tournament.tbdAtStart || data.tournament.factionDeadline))) {
    // Refresh the participant list and header without replacing an editor in use.
    const detail = await api(`/api/admin/tournaments/${id}`);
    if (form.isConnected && state.adminTournamentDetail?.tournament?.id === id) {
      Object.assign(state.adminTournamentDetail, detail);
      const header = form.closest(".tournament-compact-page")?.querySelector(".tournament-compact-header");
      const workflow = header?.querySelector(".tournament-workflow");
      if (data.preparationChanged && workflow) {
        workflow.outerHTML = adminTournamentWorkflow(detail);
        wireAdminTournamentActions(header);
        wireTournamentTabButtons(header, state.adminTournamentDetail, { admin: true, publicRoute: Boolean(tournamentSlugFromLocation()) });
      }
      const toolbar = header?.querySelector(".tournament-toolbar");
      if (toolbar && previousCheckIn !== detail.tournament.checkInEnabled) {
        toolbar.querySelector("[data-my-check-in]")?.remove();
        toolbar.insertAdjacentHTML("afterbegin", tournamentCheckInButton(detail.tournament));
        wireTournamentCheckIns(toolbar, state.adminTournamentDetail);
      }
    }
  }
  return data;
}

function adminTournamentWallTime(instant, zone) {
  if (!instant) return "";
  // A personal announcement can supply a wall time with no UTC offset yet.
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(instant)) return instant;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(instant));
  const p = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

function adminTournamentSchedule(value, zone, original) {
  if (!value) return null;
  if (original && /(?:Z|[+-]\d\d:\d\d)$/.test(original) && value === adminTournamentWallTime(original, zone)) return original;
  // Try the offsets on both sides of a clock change. Prefer the later occurrence
  // of a repeated time, matching PostgreSQL AT TIME ZONE for calendar events.
  const wall = Date.parse(value + "Z");
  if (Number.isFinite(wall)) {
    for (const sample of [wall + 86400000, wall - 86400000]) {
      const offset = Date.parse(adminTournamentWallTime(sample, zone) + "Z") - sample;
      const instant = new Date(wall - offset).toISOString();
      if (adminTournamentWallTime(instant, zone) === value) return instant;
    }
  }
  throw new Error(adminLabel("Такого времени в этом часовом поясе нет. Выберите другое время.", "This time does not exist in this time zone. Choose another time."));
}

function adminTournamentStartFields(tournament, disabledAttrs, canManageCalendar = false) {
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zone = tournament.calendarTimeZone || local;
  const irl = tournament.venueMode === "irl";
  const display = irl ? zone : local;
  const value = adminTournamentWallTime(tournament.startsAt, display);
  const zones = tournament.calendarTimeZone ? [] : [...new Set([zone, "UTC", ...Intl.supportedValuesOf?.("timeZone") || []])];
  return `<div class="field">
    <label for="tournament-setup-start">${t("admin.tournament.field.startsAt")}</label>
    <input id="tournament-setup-start" name="startsAt" type="datetime-local" value="${escapeHtml(value)}" ${disabledAttrs}
      data-original="${escapeHtml(tournament.startsAt || "")}" data-venue="${irl ? 'irl' : 'tts'}" data-display-zone="${escapeHtml(display)}"
      data-calendar-zone="${escapeHtml(tournament.calendarTimeZone || "")}" aria-describedby="tournament-setup-timezone">
    <span class="field-help" id="tournament-setup-timezone">${escapeHtml(adminTournamentTimeHint(irl, display))}</span>
    ${canManageCalendar ? `<label class="checkbox-line tournament-calendar-switch">
      <input type="checkbox" role="switch" name="showInCalendar" ${tournament.showInCalendar !== false ? "checked" : ""}>
      <span>${adminLabel("Показывать в календаре", "Show in calendar")}</span>
    </label>` : ""}
  </div>
  ${zones.length ? `<div class="field" data-venue-zone ${irl ? "" : "hidden"}>
    <label for="tournament-setup-zone">${adminLabel("Часовой пояс площадки", "Venue time zone")}</label>
    <select id="tournament-setup-zone" name="calendarTimeZone" ${disabledAttrs}>${zones.map(name =>
      `<option ${name === zone ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}</select>
  </div>` : ""}`;
}

function adminTournamentTimeHint(irl, zone) {
  return (irl ? adminLabel("Время площадки", "Venue time") : adminLabel("Ваше местное время", "Your local time")) + " · " + zone;
}

function updateTournamentStart(form) {
  const start = form.elements.startsAt;
  const venue = form.elements.venueMode?.value || "tts";
  const irl = venue === "irl";
  const selector = form.elements.calendarTimeZone;
  if (selector) selector.closest("[data-venue-zone]").hidden = !irl;
  const zone = irl ? start.dataset.calendarZone || selector.value : Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (start.dataset.venue !== venue && start.value && start.validity.valid) {
    const instant = adminTournamentSchedule(start.value, start.dataset.displayZone, start.dataset.original);
    start.value = adminTournamentWallTime(instant, zone);
  }
  start.dataset.venue = venue;
  start.dataset.displayZone = zone;
  const hint = form.querySelector("#tournament-setup-timezone");
  hint.textContent = adminTournamentTimeHint(irl, zone);
  start.setCustomValidity("");
  try {
    const instant = adminTournamentSchedule(start.value, zone, start.dataset.original);
    const deadline = form.elements.factionDeadline;
    if (deadline?.dataset.atStart === "1" && !deadline.disabled) {
      deadline.value = datetimeLocalValue(instant);
    }
  } catch (error) {
    start.setCustomValidity(error.message);
    hint.textContent += " · " + error.message;
  }
}

function adminTournamentBodyFromForm(form, options = {}) {
  const { includeSlug = false, calendarSource = null } = options;
  if (form.dataset.logoLoading === "1") throw new Error(t("tournaments.logo.loading"));
  if (form.dataset.rulesFileLoading === "1") {
    throw new Error(t("admin.tournament.rulesFile.stillLoading"));
  }
  const body = {};
  const visibility = form.elements.showInCalendar;
  if (visibility && !visibility.disabled) body.showInCalendar = visibility.checked;
  if (form.dataset.setupLocked !== undefined) {
    setFormValue(body, form, "seasonId");
    return body;
  }
  if (form.elements.logoData?.dataset.changed === "1") body.logoData = form.elements.logoData.value || null;
  const registrationFields = form.elements.registrationFields;
  if (registrationFields && !registrationFields.disabled) body.registrationFields = JSON.parse(registrationFields.value);
  setFormValue(body, form, "name");
  setFormValue(body, form, "gameSystem");
  setFormValue(body, form, "startsAt");
  if (form.elements.customAllowed && !form.elements.customAllowed.disabled) body.customAllowed = form.elements.customAllowed.checked;
  if (form.elements.classifiedOnly && !form.elements.classifiedOnly.disabled) body.classifiedOnly = form.elements.classifiedOnly.checked;
  if (form.elements.factionCount && !form.elements.factionCount.disabled) body.factionCount = Number(form.elements.factionCount.value);
  setFormValue(body, form, "factionRevealMode");
  if (body.factionRevealMode === "manual") body.factionsRevealed = form.elements.factionsRevealed.checked;
  for (const key of ["lockFactions", "proxyMatch", "fifthTurn"]) {
    const field = form.elements[key];
    if (field && !field.disabled) body[key] = field.checked;
  }
  const close = form.elements.registrationDeadline;
  if (close && !close.disabled) {
    body.registrationDeadline = close.value === close.defaultValue && close.dataset.original
      ? close.dataset.original : datetimeLocalToIso(close.value) || null;
  }
  const tbd = form.elements.tbdEnabled;
  if (tbd && !tbd.disabled && form.elements.participantMode?.value !== "team") {
    const deadline = form.elements.factionDeadline;
    body.tbdAtStart = tbd.checked && (!deadline.value || deadline.dataset.atStart === "1");
    body.factionDeadline = !tbd.checked || body.tbdAtStart ? null
      : deadline.value === deadline.defaultValue && deadline.dataset.original
        ? deadline.dataset.original : datetimeLocalToIso(deadline.value);
  }
  const swapEnabled = form.elements.swapEnabled;
  if (swapEnabled && !swapEnabled.disabled) {
    body.swapLimit = swapEnabled.checked ? Number(form.elements.swapLimit.value) : 0;
    if (swapEnabled.checked) body.swapRequiredLosses = Number(form.elements.swapRequiredLosses.value);
  }
  if (form.elements.registrationLimit && !form.elements.registrationLimit.disabled) {
    body.registrationLimit = form.elements.registrationLimit.value.trim() === "" ? null : Number(form.elements.registrationLimit.value);
    const waitlist = form.elements.waitlistEnabled;
    if (waitlist && !waitlist.dataset.locked) body.waitlistEnabled = Boolean(body.registrationLimit && waitlist.checked);
  }
  if (Object.hasOwn(body, "startsAt")) {
    const start = form.elements.startsAt.dataset;
    body.startsAt = adminTournamentSchedule(body.startsAt, start.displayZone, start.original);
    body.calendarTimeZone = start.calendarZone || start.displayZone;
  }
  const fee = form.elements.entryFee;
  if (fee && !fee.disabled) {
    const value = fee.value === "" ? null : Number(fee.value);
    if (!calendarSource || value !== calendarSource.event.entryFee) body.entryFee = value;
  }
  const participantMode = form.elements.participantMode?.value === "team" ? "team" : "individual";
  if (!form.elements.participantMode?.disabled) {
    body.participantMode = participantMode;
    if (participantMode === "team") {
      body.format = "swiss";
      body.pairingType = form.elements.pairingType?.value || "shield_sword";
      body.teamSize = ["doubles","wtc_doubles"].includes(body.pairingType) ? 2 : 3;
    } else {
      setFormValue(body, form, "format");
    }
  }
  setFormValue(body, form, "ratingPolicy");
  const confirmation = form.elements.requireResultConfirmation;
  if (confirmation && !confirmation.disabled) body.requireResultConfirmation = confirmation.checked;
  const checkIn = form.elements.checkInEnabled;
  if (checkIn && !checkIn.disabled) body.checkInEnabled = checkIn.checked;
  const matchTiebreakers = form.elements.requireMatchTiebreakers;
  if (matchTiebreakers && !matchTiebreakers.disabled) body.requireMatchTiebreakers = matchTiebreakers.checked;
  if (form.elements.tacOpChoice && !form.elements.tacOpChoice.disabled) body.tacOpChoice = form.elements.tacOpChoice.checked;
  setFormValue(body, form, "challengeCreditPolicy");
  setFormValue(body, form, "seasonId");
  setFormValue(body, form, "approvedOpsId");
  setFormValue(body, form, "pairingMode");
  setFormValue(body, form, "venueMode");
  setFormValue(body, form, "venueAddress");
  if (includeSlug) setFormValue(body, form, "slug");

  const tournamentRulesField = form.elements.tournamentRules;
  if (tournamentRulesField && !tournamentRulesField.disabled) {
    body.tournamentRules = tournamentRulesField.value;
  } else {
    setFormValue(body, form, "description");
    setFormValue(body, form, "rulesSummary");
  }

  const swissRoundField = form.elements.swissRoundCount;
  // The format select is locked after start, so its value is not part of the body.
  if (swissRoundField && !swissRoundField.disabled && (body.format ?? form.elements.format?.value) === "swiss") {
    body.swissRoundCount = Number(swissRoundField.value || 0);
  }
  const singleEliminationSizeField = form.elements.singleEliminationSize;
  if (singleEliminationSizeField && !singleEliminationSizeField.disabled && body.format === "single_elimination") {
    body.singleEliminationSize = Number(singleEliminationSizeField.value || 0);
  }

  const rulesFileData = form.elements.rulesFileData?.value || "";
  const rulesLinkField = form.elements.rulesLink;
  if (rulesFileData) {
    body.rulesLink = rulesFileData;
  } else if (rulesLinkField && !rulesLinkField.disabled) {
    const rulesLink = String(rulesLinkField.value || "").trim();
    if (rulesLink || form.dataset.existingRulesLinkType !== "pdf") {
      body.rulesLink = rulesLink;
    }
  }

  const tiebreakerSelects = Array.from(form.querySelectorAll("[data-tournament-tiebreaker-select]"))
    .filter((select) => !select.disabled);
  if (participantMode !== 'team' && form.elements.customIndividualTiebreakers && !form.elements.customIndividualTiebreakers.disabled && !form.elements.customIndividualTiebreakers.checked) {
    body.tiebreakerOrder = [];
  } else if (participantMode !== "team" && tiebreakerSelects.length) {
    const selected = [];
    const seen = new Set();
    for (const select of tiebreakerSelects) {
      const value = select.value;
      if (!value || seen.has(value)) continue;
      seen.add(value);
      selected.push(value);
    }
    body.tiebreakerOrder = selected.slice(0, 4);
  }
  if (participantMode === "team" && form.elements.pairingType?.value === "wtc_doubles") {
    if (!form.elements.pairingType.disabled) body.factionCount = 1;
    body.teamTiebreakerOrder = null;
  } else if (participantMode === "team" && form.elements.pairingType?.value === "doubles") {
    body.captainPairingEnabled = false;
  } else if (participantMode === "team" && form.elements.captainPairingEnabled && !form.elements.captainPairingEnabled.disabled) {
    body.captainPairingEnabled = form.elements.captainPairingEnabled.checked;
  }
  if (participantMode === 'team' && form.elements.customTeamTiebreakers && !form.elements.customTeamTiebreakers.disabled) {
    body.teamTiebreakerOrder = form.elements.customTeamTiebreakers.checked
      ? Array.from(form.querySelectorAll('select[name^="teamTiebreaker-"]'), select => select.value).filter(Boolean) : null;
  }
  return body;
}

function showRoundDeadlineDialog(tournament, round, starting) {
  const title = t(starting ? "admin.tournament.action.start" : "admin.round.editDeadline");
  const dialog = administrationDialog(title, `<form class="admin-dialog-form">
    ${starting ? `<p>${t("dialog.admin.startTournament")}</p>` : ""}
    ${roundDeadlineField(round)}
    <div class="row-actions"><button type="submit" class="primary-button">${starting ? title : t("common.save")}</button></div>
  </form>`);
  dialog.querySelector("form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const body = roundDeadlinePayload(form);
      const path = starting ? "start" : `rounds/${round.id}/deadline`;
      if (!starting) body.expectedEndsAt = round.metadata?.endsAt ?? null;
      await api(`/api/admin/tournaments/${tournament.id}/${path}`, { method: starting ? "POST" : "PATCH", body });
      dialog.close();
      state.tournamentInfoTab = "matches";
      await loadTournamentAdmin();
      renderTournaments();
    } catch (error) {
      if (dialog.open) dialog.querySelector("[data-dialog-error]").textContent = error.message;
      else setMessage(error.message, true);
    } finally { submit.disabled = false; }
  });
}

async function runAdminTournamentAction(action) {
  const tournament = state.adminTournamentDetail?.tournament;
  if (!tournament) return;
  try {
    if (action === "export-excel") {
      await downloadTournamentExcel(tournament);
      return;
    } else if (action === "publish-open") {
      await api(`/api/admin/tournaments/${tournament.id}/publish`, {
        method: "POST",
        body: { status: "registration_open" }
      });
    } else if (action === "publish-closed") {
      await api(`/api/admin/tournaments/${tournament.id}/publish`, {
        method: "POST",
        body: { status: "registration_closed" }
      });
    } else if (action === "close-registration") {
      await api(`/api/admin/tournaments/${tournament.id}/registration/close`, { method: "POST" });
    } else if (action === "reopen-registration") {
      const first = preparedFirstRound(state.adminTournamentDetail);
      if (first && !await confirmAction({
        message: t("admin.workflow.reopenQuestion"), confirmLabel: t("admin.workflow.resetAndReopen"),
        cancelLabel: t("admin.workflow.keepPairs"), danger: true
      })) return;
      await api(`/api/admin/tournaments/${tournament.id}/registration/reopen`, {
        method: "POST", body: { expectedFirstRoundId: first?.id ?? null }
      });
    } else if (action === "edit-round-deadline") {
      const round = tournamentPreviewRound(state.adminTournamentDetail.rounds);
      if (round) showRoundDeadlineDialog(tournament, round, false);
      return;
    } else if (action === "start") {
      if (tournament.venueMode === "tts") {
        const round = preparedFirstRound(state.adminTournamentDetail);
        if (round) showRoundDeadlineDialog(tournament, round, true);
        return;
      }
      if (!await confirmAction({ message: t("dialog.admin.startTournament"), confirmLabel: t("admin.tournament.action.start"), danger: false })) return;
      await api(`/api/admin/tournaments/${tournament.id}/start`, { method: "POST" });
      state.tournamentInfoTab = "matches";
    } else if (action === "generate-next-round") {
      await openNextRoundSetupModal(tournament.id);
      return;
    } else if (action === "recalculate-standings") {
      if (state.adminStandingsRecalculating) return;
      state.adminStandingsRecalculating = true;
      try {
        const standingsRevision = state.adminTournamentDetail?.standingsRevision;
        const replacePublished = tournament.status === "completed" || Boolean(tournament.finalResults?.length);
        if (!await confirmAction({
          message: t(replacePublished ? "dialog.admin.recalculatePublishedStandings" : "dialog.admin.recalculateStandings"),
          confirmLabel: t("admin.tournament.action.recalculateStandings"), danger: replacePublished
        })) return;
        const data = await api(`/api/admin/tournaments/${tournament.id}/standings/recalculate`, {
          method: "POST", body: { replacePublished, ...(replacePublished ? { standingsRevision } : {}) }
        });
        state.adminTournamentDetail = data;
        state.tournamentInfoTab = "standings";
        renderTournaments();
        setMessage(t("admin.tournament.standingsRecalculated", { count: data.recalculation.repairedMatches }));
      } catch (err) {
        if (err.status !== 409) throw err;
        state.tournamentInfoTab = "standings";
        await loadTournamentAdmin();
        renderTournaments();
        setMessage(err.message, true);
      } finally {
        state.adminStandingsRecalculating = false;
      }
      return;
    } else if (action === "close-tournament") {
      if (state.adminTournamentClosing) return;
      state.adminTournamentClosing = true;
      try {
        const detail = state.adminTournamentDetail || {};
        if (!await confirmAction({ message: t("dialog.admin.closeTournament"), confirmLabel: t("admin.tournament.action.closeTournament"), danger: false })) return;
        const participantIds = (detail.standings || []).map((row) => row.participantId);
        try {
          await api(`/api/admin/tournaments/${tournament.id}/standings/publish`, { method: "POST", body: { participantIds, standingsRevision: detail.standingsRevision } });
        } catch (err) {
          if (err.status !== 409) throw err;
          // Results changed after the table loaded: show the current standings first.
          state.tournamentInfoTab = "standings";
          await loadTournamentAdmin();
          renderTournaments();
          setMessage(err.message, true);
          return;
        }
        state.tournamentInfoTab = "results";
        if (isCurrentPublicTournamentRoute(tournament.slug)) pushAppLocation(tournamentPublicPath(tournament.slug), { replace: true });
        await loadTournamentAdmin();
        renderTournaments();
      } finally {
        state.adminTournamentClosing = false;
      }
      return;
    } else if (action === "edit-active-pairings") {
      const rounds = state.adminTournamentDetail?.rounds;
      const round = rounds?.[rounds.length - 1];
      if (!round) return;
      const preview = await api(`/api/admin/tournaments/${tournament.id}/rounds/${round.id}/pairings`);
      renderRoundSetupModal(preview);
      return;
    } else if (action === "edit-round-tables") {
      const rounds = state.adminTournamentDetail?.rounds;
      const round = rounds?.[rounds.length - 1];
      if (!round) return;
      const preview = await api(`/api/admin/tournaments/${tournament.id}/rounds/${round.id}/tables`);
      renderRoundSetupModal({ ...preview, teamRound: true, tableOnly: true });
      return;
    } else if (action === "rollback-latest-round") {
      const rollbackState = rollbackRoundActionState(state.adminTournamentDetail || {});
      if (!await confirmAction({ message: t("dialog.admin.rollbackLatestRound", { number: rollbackState.roundNumber || "" }), confirmLabel: t("admin.tournament.action.rollbackLatestRound") })) return;
      await api(`/api/admin/tournaments/${tournament.id}/rounds/latest`, { method: "DELETE", body: { roundId: rollbackState.roundId } });
      await loadTournamentAdmin();
      renderTournaments();
      await openNextRoundSetupModal(tournament.id);
      return;
    } else if (action === "delete") {
      if (!await confirmDelete(t("dialog.admin.deleteTournament", { name: tournament.name || t("tournaments.list.untitled") }))) return;
      await api(`/api/admin/tournaments/${tournament.id}`, { method: "DELETE" });
      await openAdminTournamentList();
      return;
    }
    await loadTournamentAdmin();
    renderTournaments();
  } catch (err) {
    if (action === "reopen-registration" && err.status === 409) {
      await refreshAdminTournamentDetailView();
      setMessage(t("admin.workflow.preparationChanged"), true);
      return;
    }
    setMessage(err.message, true);
  }
}

async function downloadTournamentExcel(tournament) {
  const button = document.querySelector('[data-admin-tournament-action="export-excel"]');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    const response = await fetch(`/api/admin/tournaments/${tournament.id}/export.xlsx`, { credentials: "same-origin" });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.error || t("admin.tournament.exportFailed"));
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = `${tournament.name || "tournament"}-results.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}

async function refreshAdminTournamentDetailView() {
  await loadTournamentAdmin();
  renderTournaments();
}

async function mutateAdminTournamentTable(tournament, mutate, { keepTablePanel = false } = {}) {
  if (tournament.venueMode !== "irl" || tournament.participantMode === "team") {
    await mutate();
    return refreshAdminTournamentDetailView();
  }

  // Apply each mutation and its detail refresh in order.
  const write = adminSoloTableWrites.then(async () => {
    await mutate();
    const isCurrent = () => state.view === "tournaments" && state.tournamentsTab === "admin" &&
      state.adminTournamentDetail?.tournament?.id === tournament.id;
    if (!isCurrent()) return;
    const detail = await api(`/api/admin/tournaments/${tournament.id}`);
    if (!isCurrent()) return;
    const statusChanged = state.adminTournamentDetail.tournament.status !== detail.tournament.status;
    state.adminTournamentDetail = detail;
    const panel = document.querySelector("[data-admin-solo-tables]");
    if (!panel) renderTournaments();
    else if (!keepTablePanel || statusChanged) {
      panel.outerHTML = adminTournamentTablesContent(detail);
      wireTournamentTableAdminControls();
    }
  });
  adminSoloTableWrites = write.catch(() => {});
  await write;
}

async function submitAdminTournamentTable(form) {
  const tournament = state.adminTournamentDetail?.tournament;
  if (!tournament) return;
  const body = tablePayloadFromForm(form);
  try {
    await mutateAdminTournamentTable(tournament, async () => {
      await api(`/api/admin/tournaments/${tournament.id}/tables`, { method: "POST", body });
      form.reset();
    });
  } catch (err) {
    setMessage(err.message, true);
  }
}

async function saveAdminTournamentTable(tableId) {
  const tournament = state.adminTournamentDetail?.tournament;
  if (!tournament) return;
  const killzone = document.querySelector(`[name="table-killzone-${tableId}"]`)?.value || "";
  const deployment = document.querySelector(`[name="table-deployment-${tableId}"]`)?.value || "";
  const rowSelector = `[data-admin-solo-table="${tableId}"]`;
  const row = document.querySelector(rowSelector);
  if (row) {
    if (!adminSoloTableDrafts.has(tableId) || adminSoloTableSaves.has(tableId)) return;
    adminSoloTableSaves.add(tableId);
    syncAdminSoloTableRow(row);
  }
  try {
    await mutateAdminTournamentTable(tournament, async () => {
      const { table } = await api(`/api/admin/tournaments/${tournament.id}/tables/${tableId}`, {
        method: "PATCH",
        body: { killzone, deployment }
      });
      if (!row) return;
      adminSoloTableDrafts.delete(tableId);
      const detail = state.adminTournamentDetail;
      if (detail?.tournament?.id === tournament.id) {
        detail.tables = detail.tables.map(item => item.id === tableId ? table : item);
      }
    }, { keepTablePanel: true });
  } catch (err) {
    setMessage(err.message, true);
  } finally {
    if (row) {
      adminSoloTableSaves.delete(tableId);
      syncAdminSoloTableRow(document.querySelector(rowSelector));
    }
  }
}

async function deleteAdminTournamentTable(tableId) {
  const tournament = state.adminTournamentDetail?.tournament;
  if (!tournament) return;
  const table = (state.adminTournamentDetail?.tables || []).find((item) => item.id === tableId);
  if (!await confirmDelete(t("dialog.admin.deleteTable", { number: table?.tableNumber || "" }))) return;
  try {
    await mutateAdminTournamentTable(tournament, async () => {
      await api(`/api/admin/tournaments/${tournament.id}/tables/${tableId}`, { method: "DELETE" });
      adminSoloTableDrafts.delete(tableId);
    });
  } catch (err) {
    setMessage(err.message, true);
  }
}

function participantAddFeedback(text, isError = false) {
  const feedback = document.querySelector("[data-participant-add-feedback]");
  if (!feedback) return;
  feedback.textContent = text;
  feedback.classList.toggle("error", isError);
  feedback.classList.toggle("success", !isError);
  feedback.hidden = false;
}

async function submitAdminTournamentParticipant(form) {
  const detail = currentTournamentDetail();
  const tournament = detail?.tournament;
  if (!tournament) return;
  const formData = new FormData(form);
  const body = {
    displayName: formData.get("displayName") || "",
    registrationAnswers: tournamentRegistrationAnswersFromForm(form),
    faction: formData.get("faction") || "",
    factions: factionsFromForm(form, "faction")
  };
  const userId = Number(formData.get("userId") || 0);
  if (userId) body.userId = userId;
  try {
    const { participant } = await api(`/api/admin/tournaments/${tournament.id}/participants`, { method: "POST", body });
    form.reset();
    await refreshTournamentParticipantView(tournament);
    if (participant.status === "pending_placement") {
      participantAddFeedback(t("admin.tournament.participants.waiting", { player: participant.displayName }));
    } else if (participant.status === "active") {
      const round = tournamentPreviewRound(currentTournamentDetail()?.rounds);
      const match = round?.matches?.find(m => m.participantAId === participant.id || m.participantBId === participant.id);
      if (match?.participantA && match.participantB) {
        participantAddFeedback(t("admin.tournament.participants.paired", {
          number: round.roundNumber, first: match.participantA.displayName, second: match.participantB.displayName
        }));
      }
    }
  } catch (err) {
    participantAddFeedback(err.message, true);
  }
}

async function submitAdminTournamentBulk(form) {
  const detail = currentTournamentDetail();
  const tournament = detail?.tournament;
  if (!tournament) return;
  const names = new FormData(form).get("names") || "";
  try {
    await api(`/api/admin/tournaments/${tournament.id}/participants/bulk`, {
      method: "POST",
      body: { names }
    });
    form.reset();
    await refreshTournamentParticipantView(tournament);
  } catch (err) {
    setMessage(err.message, true);
  }
}

async function saveAdminTournamentSeeds() {
  const detail = currentTournamentDetail();
  const tournament = detail?.tournament;
  if (!tournament) return;
  const participantIds = (detail.participants || [])
    .filter((participant) => ["joined", "active"].includes(participant.status))
    .map((participant) => ({
      id: participant.id,
      seed: Number(document.querySelector(`[data-participant-seed="${participant.id}"]`)?.value || participant.seed || 9999)
    }))
    .sort((a, b) => a.seed - b.seed || a.id - b.id)
    .map((participant) => participant.id);
  try {
    await api(`/api/admin/tournaments/${tournament.id}/seeds`, {
      method: "POST",
      body: { participantIds }
    });
    await refreshTournamentParticipantView(tournament);
  } catch (err) {
    setMessage(err.message, true);
  }
}

async function regenerateAdminTournamentSeeds() {
  const detail = currentTournamentDetail();
  const tournament = detail?.tournament;
  if (!tournament) return;
  if (!await confirmAction({ message: t("dialog.admin.regenerateSeeds"), danger: false })) return;
  try {
    await api(`/api/admin/tournaments/${tournament.id}/seeds/regenerate`, { method: "POST" });
    await refreshTournamentParticipantView(tournament);
  } catch (err) {
    setMessage(err.message, true);
  }
}

async function removeAdminTournamentParticipant(participantId) {
  const detail = currentTournamentDetail();
  const tournament = detail?.tournament;
  if (!tournament) return;
  const participant = (detail.participants || []).find((item) => item.id === participantId);
  if (!participant) return;
  const owner = participant.isProxy && detail.removedParticipants?.find(p => p.proxySeatId === participantId);
  const active = tournament.status === "in_progress" && participant?.status === "active";
  const second = active && detail.rounds?.at(-1)?.matches.some(m => m.status === "not_ready" &&
    [m.participantAId, m.participantBId].includes(participantId) && [m.participantA, m.participantB].some(p => p?.status === "removed"));
  const prompt = participant.isProxy ? "dialog.admin.removeParticipant" : second ? "dialog.admin.removeBoth" :
    active ? "dialog.admin.removeStartedParticipant" : "dialog.admin.removeParticipant";
  const message = t(prompt, { name: participant.displayName });
  const confirmLabel = t(participant.isProxy ? "admin.players.deleteProxy" : "admin.tournament.participants.remove");
  const note = owner ? t(second ? "admin.players.deleteProxyBoth" : "admin.players.deleteProxyNote", { name: owner.displayName }) :
    active && !participant.isProxy ? t("dialog.admin.restoreHint") : "";
  const confirmed = note
    ? await confirmAction({ message, confirmLabel, note })
    : await confirmDelete(message, confirmLabel);
  if (!confirmed) return;
  try {
    const result = await api(`/api/admin/tournaments/${tournament.id}/participants/${participantId}`, { method: "DELETE", body: {
      expectedIdentity: { userId: participant.userId, displayName: participant.displayName, isProxy: Boolean(participant.isProxy) }
    } });
    await refreshTournamentParticipantView(tournament);
    if (result.doubleForfeit) setMessage(t("tournaments.match.doubleForfeit"));
    else if (participant.isProxy) setMessage(t("admin.players.proxyDeleted"));
    else if (active) setMessage(t("admin.round.participantRemoved"));
  } catch (err) {
    setMessage(err.message, true);
  }
}

async function restoreAdminTournamentParticipant(participantId) {
  const detail = currentTournamentDetail();
  const player = detail?.removedParticipants?.find(item => item.id === participantId);
  if (!player) return;
  const match = detail.rounds?.at(-1)?.matches.find(m => [m.participantAId, m.participantBId].includes(participantId));
  const note = player.proxySeatId ? "admin.players.restoreProxyNote" : match?.doubleForfeit && !match.judgeDoubleForfeit ? "dialog.admin.undoDoubleForfeit" :
    match?.status === "not_ready" ? "dialog.admin.restorePairing" : "dialog.admin.restoreNext";
  if (!await confirmAction({ message: t("dialog.admin.restoreParticipant", { name: player.displayName }),
    note: t(note), confirmLabel: t("admin.round.restore"), danger: false })) return;
  try {
    await api(`/api/admin/tournaments/${detail.tournament.id}/participants/${participantId}/restore`,
      { method: "POST", body: { expectedRemovedAt: player.removedAt } });
    await refreshTournamentParticipantView(detail.tournament);
    setMessage(t("admin.round.restored", { name: player.displayName }));
  } catch (err) {
    setMessage(err.message, true);
  }
}

async function saveParticipantChanges(dialog, tournament, participantId, body) {
  await api(`/api/admin/tournaments/${tournament.id}/participants/${participantId}`, { method: "PATCH", body });
  dialog.close();
  await refreshTournamentParticipantView(tournament);
}

async function changeParticipantAccount(dialog, tournament, participant, userId) {
  const owner = participant.isProxy && currentTournamentDetail()?.removedParticipants?.find(p => p.proxySeatId === participant.id);
  const returning = owner && owner.userId === userId;
  const message = returning ? t("dialog.admin.restoreParticipant", { name: owner.displayName }) :
    owner ? t("admin.players.replaceProxyConfirm", { name: owner.displayName }) :
    userId ? t("admin.tournament.participants.replaceConfirm") :
      t("admin.tournament.participants.proxyConfirm", { name: participant.displayName });
  const note = returning ? t("admin.players.restoreProxyNote") : !userId ? t("admin.players.proxyNote") : "";
  const confirmLabel = t(returning ? "admin.round.restore" : "admin.tournament.participants.replace");
  if (!await confirmAction({ message, confirmLabel, note, danger: !returning })) return;
  await saveParticipantChanges(dialog, tournament, participant.id, {
    ...(userId ? { userId } : { proxy: true }),
    expectedIdentity: { userId: participant.userId, displayName: participant.displayName, isProxy: Boolean(participant.isProxy) }
  });
}

async function adminPatch(id, body) {
  try {
    await api(`/api/admin/users/${id}`, { method: "PATCH", body });
    await refresh();
    await loadAdminUsers();
    await loadTop();
    renderShell();
  } catch (err) {
    setMessage(err.message, true);
  }
}

function wireAdminTeamRosterControls(data) {
  wireAdminRegistrationAnswers(data);
  onLive(document.querySelector("[data-admin-team-roster-reserve]"), "click", () => openReservedRosterCreator(data));
  wireRegistrationPayments(data);
  onLive(document.querySelector("[data-admin-team-roster-add]"), "click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await openAdminTeamRosterCreator(data);
    } catch (err) {
      setMessage(err.message, true);
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  });
  document.querySelectorAll("[data-admin-team-roster-edit]").forEach((button) => {
    onLive(button, "click", async () => {
      const roster = (data.rosters || []).find((item) => item.id === Number(button.dataset.adminTeamRosterEdit));
      try { if (roster) await openAdminTeamRosterEditor(data, roster); } catch (error) { setMessage(error.message, true); }
    });
  });
  onLive(document.querySelector("[data-admin-team-roster-save-seeds]"), "click", async () => {
    const inputs = Array.from(document.querySelectorAll("[data-team-roster-seed]"));
    const rosterIds = inputs
      .map((input) => ({ id: Number(input.dataset.teamRosterSeed), seed: Number(input.value) }))
      .sort((a, b) => a.seed - b.seed || a.id - b.id)
      .map((item) => item.id);
    try {
      await api(`/api/admin/tournaments/${data.tournament.id}/rosters/seeds`, { method: "POST", body: { rosterIds } });
      await refreshTeamTournamentUi(data, { admin: true });
    } catch (err) { setMessage(err.message, true); }
  });
  document.querySelectorAll("[data-admin-team-roster-withdraw]").forEach((button) => {
    onLive(button, "click", async () => {
      if (!await confirmAction({ message: t("teams.tournament.withdrawConfirm"), confirmLabel: t("teams.tournament.withdraw") })) return;
      try {
        await api(`/api/tournaments/${data.tournament.id}/rosters/${button.dataset.adminTeamRosterWithdraw}/withdraw`, { method: "POST" });
        await refreshTeamTournamentUi(data, { admin: true });
      } catch (err) { setMessage(err.message, true); }
    });
  });
  document.querySelectorAll("[data-admin-team-roster-delete]").forEach((button) => {
    onLive(button, "click", async () => {
      const roster = (data.rosters || []).find((item) => item.id === Number(button.dataset.adminTeamRosterDelete));
      const started = Boolean(data.tournament.startedAt) || ["in_progress", "completed"].includes(data.tournament.status);
      if (!await confirmDelete(t(started ? (data.tournament.pairingType === "doubles" ? "doubles.removeAfterStartConfirm" : data.tournament.pairingType === "sword_shield_classic" ? "classic.removeAfterStartConfirm" : "teams.tournament.removeAfterStartConfirm") : "teams.tournament.deleteConfirm", { name: roster?.name || roster?.teamNameSnapshot || "" }))) return;
      try {
        await api(`/api/tournaments/${data.tournament.id}/rosters/${button.dataset.adminTeamRosterDelete}`, { method: "DELETE" });
        await refreshTeamTournamentUi(data, { admin: true });
      } catch (err) { setMessage(err.message, true); }
    });
  });
}

window.TGTV_ADMIN = {
  adminTournamentActionButtons,
  adminTournamentWorkflow,
  adminTournamentMenu,
  runAdminTournamentAction,
  adminActiveGamesPanel,
  adminChallengeActions,
  adminChallengeCredit,
  adminDeleteGame,
  adminForceConfirmGame,
  adminRecalculateGameRating,
  adminPendingGamesCard,
  adminPlayerToolsCard,
  adminTeamPairingOverrideForm,
  adminTeamsPanel,
  adminTournamentAdminView,
  adminTournamentParticipantsContent,
  adminTournamentRoundsPanel,
  adminTournamentSettingsContent,
  adminRegistrationAnswerDetails,
  wireAdminRegistrationAnswers,
  adminTournamentTablesContent,
  adminUsersPanel,
  loadAdminGames,
  loadAdminTeams,
  loadAdminTournamentDetail,
  loadAdminTournaments,
  loadAdminUsers,
  loadAdminSpecialUsers,
  loadTournamentAdmin,
  refreshAdminTournamentDetailView,
  wireAdminGameButtons,
  wireAdminPendingGameButtons,
  wireAdminPlayerTools,
  wireAdminTeamRosterControls,
  wireAdminTeams,
  wireAdminTournamentControls,
  wireAdminUserControls,
  wireFeedbackAdminActions,
  wireTournamentParticipantAdminControls,
  wireTournamentTableAdminControls
};

async function loadAdminSpecialUsers() {
  if (!state.me?.isAdmin) return;
  const sequence=loadAdminSpecialUsers.sequence=(loadAdminSpecialUsers.sequence||0)+1;
  const data=await api(`/api/admin/users?access=special&page=${state.adminSpecialUsersPage||1}&q=${encodeURIComponent(state.adminSpecialUsersQuery||'')}`);
  if(sequence!==loadAdminSpecialUsers.sequence)return;
  state.adminSpecialUsers=data.users||[];state.adminSpecialUsersPagination=data.pagination;
}

function adminUserRoleLabels(user) {
  const roles=[];
  if(user.isSuperAdmin)roles.push(adminLabel('Суперадминистратор','Super administrator'));
  else if(user.isAdmin)roles.push(adminLabel('Администратор','Administrator'));
  if(user.canCreateTournaments)roles.push(adminLabel('Создание турниров и событий','Create tournaments and events'));
  if(user.isFAQModerator)roles.push(adminLabel('Модератор FAQ','FAQ moderator'));
  // Personal tournament ownership is shown only in the per-tournament roles section.
  if(user.hasOwnedOrganizations)roles.push(adminLabel('Руководитель организации','Organization head'));
  if(user.hasJudgeAssignments)roles.push(adminLabel('Судья турниров','Tournament judge'));
  return roles.join(' · ')||adminLabel('Игрок','Player');
}

function adminSpecialUsersPanel() {
  if(!state.me?.isAdmin)return '';
  return `<section class="card panel"><div class="panel-header"><div><h2>${adminLabel('Администраторы','Administrators')}</h2><p class="muted">${adminLabel('Пользователи со специальными правами и назначениями в турнирах','Users with special permissions and tournament assignments')}</p></div></div><div class="filter-row"><div class="field compact-field"><label for="admin-special-users-search">${t('leaderboard.users.searchLabel')}</label><input id="admin-special-users-search" type="search" value="${escapeHtml(state.adminSpecialUsersQuery||'')}" placeholder="${t('leaderboard.users.searchPlaceholderTelegram')}" autocomplete="off" data-admin-special-users-search></div></div><div data-admin-special-users-results>${adminUsersResultsMarkup(state.adminSpecialUsers||[],{special:true})}</div><div class="message" data-message></div></section>`;
}

function wireAdminSpecialUserControls() {
  wireRemoteAdminSearch('[data-admin-special-users-search]','adminSpecialUsersQuery','adminSpecialUsersPage',loadAdminSpecialUsers,()=>{
    const results=document.querySelector('[data-admin-special-users-results]');if(!results)return;
    results.innerHTML=adminUsersResultsMarkup(state.adminSpecialUsers||[],{special:true});
    wirePaginationControls(); wireRoleUserButtons(); wireLeaderboardProfiles();
  });
  wireRoleUserButtons();
  wireLeaderboardProfiles();
}

function adminPeoplePanel() {
  const selected=['players','teams','administrators'].includes(state.adminPeopleTab)?state.adminPeopleTab:'players';
  const tabs=[['players',adminLabel('Игроки','Players')],['teams',t('nav.playerTeams')],['administrators',adminLabel('Администраторы','Administrators')]];
  return `<nav class="tabs administration-people-tabs" aria-label="${adminLabel('Игроки и команды','Players and teams')}">${tabs.map(([id,label])=>`<button type="button" class="tab ${selected===id?'active':''}" aria-pressed="${selected===id}" data-admin-people="${id}">${label}</button>`).join('')}</nav>${selected==='teams'?adminTeamsPanel():selected==='administrators'?adminSpecialUsersPanel():adminUsersPanel()}`;
}

function adminPermissionFields(actor,user) {
  if(!actor?.isAdmin&&!actor?.isSuperAdmin)return '';
  const protectedAdmin=user.isSuperAdmin||(user.isAdmin&&!actor.isSuperAdmin);
  return `<label class="checkbox-line admin-permission-option"><input type="checkbox" name="isAdmin" ${user.isAdmin?'checked':''} ${protectedAdmin?'disabled':''}><span><strong>${adminLabel('Администратор платформы','Platform administrator')}</strong><small>${adminLabel('Снимать права администратора может только суперадминистратор','Only the super administrator can remove administrator rights')}</small></span></label>
    <label class="checkbox-line admin-permission-option"><input type="checkbox" name="canCreateTournaments" ${user.canCreateTournaments?'checked':''}><span><strong>${adminLabel('Создание турниров и событий','Create tournaments and events')}</strong><small>${adminLabel('Отдельное право создавать турниры и события Календаря','Separate permission to create tournaments and Calendar events')}</small></span></label>
    <label class="checkbox-line admin-permission-option"><input type="checkbox" name="isFAQModerator" ${user.isFAQModerator?'checked':''}><span><strong>${adminLabel('Модератор FAQ','FAQ moderator')}</strong><small>${adminLabel('Модерация FAQ без статуса администратора','Moderate FAQ without administrator status')}</small></span></label>`;
}

function adminPermissionsPayload(form,user,actor) {
  return {isAdmin:Boolean(user.isSuperAdmin||(user.isAdmin&&!actor.isSuperAdmin)||form.has('isAdmin')),
    canCreateTournaments:form.has('canCreateTournaments'),isFAQModerator:form.has('isFAQModerator'),reason:form.get('reason')};
}

function adminTournamentRolesMarkup(roles) {
  return `<section class="card panel admin-user-section"><header class="admin-user-section-heading"><h4>${adminLabel('Роли в турнирах','Tournament roles')}</h4></header>${roles.length?`<div class="list">${roles.map(role=>`<div class="row-card"><div class="row-main"><strong>${escapeHtml(role.name||'#'+role.tournamentId)}</strong><div class="row-meta">${role.role==='organizer'?adminLabel('Организатор','Organizer'):adminLabel('Судья','Judge')}${role.expiresAt?' · '+escapeHtml(fmtDate(role.expiresAt)):''}</div></div><a class="small-button" href="/tournament#/administration/tournaments/admin/${role.tournamentId}" data-role-tournament>${adminLabel('Управлять','Manage')}</a></div>`).join('')}</div>`:`<p class="empty">${adminLabel('Нет отдельных назначений в турнирах','No individual tournament assignments')}</p>`}</section>`;
}

async function loadAdministration() {
  if (!canOpenAdministration()) return;
  const allowed = state.me.isAdmin ? ["overview", "tournaments", "people", "content"] : ["overview", "tournaments"];
  if (!allowed.includes(state.adminHubTab)) state.adminHubTab = "overview";
  await loadAdminTournaments();
  if (state.adminHubTab === "people") {
    if(state.adminPeopleTab==='administrators')await loadAdminSpecialUsers();
    else if(state.adminPeopleTab==='teams')await loadAdminTeams();
    else await loadAdminUsers();
  }
}

function adminAnalyticsPanel() {
  if (!state.me?.isAdmin) return '';
  const dashboards = [
    ['f8143cad-241f-414c-9ddb-0d9835add073', adminLabel('Куда заходят посетители', 'Where visitors go'), adminLabel('Популярность разделов и динамика посещаемости', 'Section popularity and traffic trends')],
    ['c3e8344e-46b4-4ada-a66b-23315355538a', adminLabel('Разделы подробно', 'Section details'), adminLabel('Популярные страницы каждого сервиса', 'Popular pages within each service')],
    ['7d3e2b05-7e8b-4ab8-94af-50a8e20a4465', adminLabel('Источники и устройства', 'Sources and devices'), adminLabel('Откуда приходят посетители и какие устройства используют', 'Where visitors come from and which devices they use')]
  ];
  return `<section class="card panel" data-admin-analytics><h3>${adminLabel('Посещаемость сайта', 'Website analytics')}</h3><p class="muted">${adminLabel('Панели Umami открываются в новой вкладке. Для просмотра войдите в Umami.', 'Umami dashboards open in a new tab. Sign in to Umami to view reports.')}</p><div class="administration-tiles">${dashboards.map(([id, title, hint]) => `<a href="https://stats.ktcompanion.ru/boards/${id}" target="_blank" rel="noopener noreferrer" class="card panel administration-tile"><h3>${title}</h3><p class="muted">${hint}</p></a>`).join('')}</div></section>`;
}

function renderAdministration() {
  const content = document.querySelector('[data-content]');
  if (!content || !canOpenAdministration()) return;
  const tab = state.adminHubTab || 'overview';
  const tabs = [['overview', adminLabel('Обзор', 'Overview')], ['tournaments', t('nav.tournaments')],
    ...(state.me.isAdmin ? [['people', adminLabel('Игроки и команды', 'Players and teams')], ['content', adminLabel('Контент', 'Content')]] : [])];
  const tile = (href, title, hint) => `<a href="/tournament#/${href}" data-app-link data-app-route class="card panel administration-tile"><h3>${title}</h3><p class="muted">${hint}</p></a>`;
  let body = '';
  if (tab === 'tournaments') body = adminTournamentsPanel();
  else if (tab === 'people' && state.me.isAdmin) body = adminPeoplePanel();
  else if (tab === 'content' && state.me.isAdmin) body = `<div class="administration-tiles">${tile('administration/documentation', adminLabel('Документация', 'Documentation'), adminLabel('Редактирование инструкций и страниц помощи', 'Edit instructions and help pages'))}${tile('administration/achievements', t('achievements.title'), adminLabel('Достижения, награды и зал славы', 'Achievements, awards and hall of fame'))}${tile('administration/people', adminLabel('Kill Team Challenge', 'Kill Team Challenge'), adminLabel('Выберите игрока и откройте его прогресс Challenge', 'Choose a player and open their Challenge progress'))}</div>`;
  else {
    const events = state.adminTournaments || [];
    body = `<div class="administration-tiles">${tile('administration/tournaments', `${state.adminTournamentsPagination?.total ?? events.length} · ${t('nav.tournaments')}`, adminLabel('Доступные турниры, участники, раунды и судьи', 'Available tournaments, participants, rounds and judges'))}${state.me.isAdmin ? tile('administration/people', adminLabel('Игроки и команды', 'Players and teams'), adminLabel('Аккаунты, доступы, блокировки и команды', 'Accounts, permissions, suspensions and teams')) + tile('administration/feedback', adminLabel('Обращения', 'Feedback'), adminLabel('Сообщения игроков и статусы обработки', 'Player messages and resolution status')) + tile('administration/games/sessions', adminLabel('Игровые сессии', 'Game sessions'), adminLabel('Подтверждение результатов и разбор спорных игр', 'Review results and disputed games')) : ''}</div><section class="card panel"><h3>${adminLabel('Ваш доступ', 'Your access')}</h3><p>${state.me.isSuperAdmin ? adminLabel('Супер-администратор платформы. Управление глобальными ролями и всеми турнирами.', 'Platform super administrator. Manage global roles and every tournament.') : state.me.isAdmin ? adminLabel('Администратор платформы. Вы автоматически судья каждого турнира. Вы можете управлять правами пользователей и назначениями в турнирах.', 'Platform administrator. You automatically judge every tournament. You can manage user permissions and tournament assignments.') : adminLabel('Доступ ограничен вашими турнирами и турнирами, где вы назначены судьёй.', 'Access is limited to tournaments you own or judge.')}</p></section>`;
  }
  content.innerHTML = `<section class="card panel administration-navigation"><div class="panel-header administration-heading"><div><h2>${adminLabel('Администрирование', 'Administration')}</h2><p class="muted">${adminLabel('Управление турнирной платформой', 'Tournament platform management')}</p></div>${state.me.isAdmin ? `<button type="button" class="small-button" data-admin-audit>${adminLabel('История действий', 'Activity log')}</button>` : ''}</div><nav class="tabs administration-tabs" aria-label="${adminLabel('Разделы администрирования', 'Administration sections')}">${tabs.map(([id,label]) => `<button type="button" class="tab ${id===tab?'active':''}" aria-pressed="${id===tab}" data-admin-hub="${id}">${label}</button>`).join('')}</nav></section>${body}${tab === 'overview' ? adminAnalyticsPanel() : ''}<div class="message" data-message></div>`;
  document.querySelectorAll('[data-admin-hub]').forEach(button => button.onclick = async () => {
    try { state.adminHubTab=button.dataset.adminHub; await loadAdministration(); syncAppHash(); renderAdministration(); } catch(err) {setMessage(err.message,true);}
  });
  document.querySelectorAll('[data-admin-people]').forEach(button => button.onclick = async () => {try{state.adminPeopleTab=button.dataset.adminPeople;await loadAdministration();syncAppHash();renderAdministration();}catch(err){setMessage(err.message,true);}});
  document.querySelector('[data-admin-audit]')?.addEventListener('click', showAdministrativeAudit);
  if(tab==='tournaments') { wireAdminTournamentControls(); wirePaginationControls(); }
  if(tab==='people') {if(state.adminPeopleTab==='administrators')wireAdminSpecialUserControls();else if(state.adminPeopleTab==='teams')wireAdminTeams();else wireAdminUserControls();wirePaginationControls();}
}

function administrationDialog(title, body) {
  document.querySelector('[data-administration-dialog]')?.remove();
  const dialog = document.createElement('dialog');
  dialog.className='administration-dialog'; dialog.dataset.administrationDialog='';
  dialog.setAttribute('aria-labelledby', 'administration-dialog-title');
  dialog.innerHTML=`<header class="administration-dialog-heading"><h3 id="administration-dialog-title">${escapeHtml(title)}</h3></header><div class="administration-dialog-body">${body}</div><p data-dialog-error role="alert"></p><div class="row-actions administration-dialog-actions" data-dialog-actions><button type="button" class="small-button" data-dialog-close>${adminLabel('Закрыть', 'Close')}</button></div>`;
  document.body.appendChild(dialog);
  dialog.querySelector('[data-dialog-close]').onclick=()=>dialog.close();
  dialog.addEventListener('click', event => {
    if (event.target.closest('a[data-app-route]')) dialog.close();
  });
  dialog.addEventListener('close',()=>dialog.remove());
  wireRemoteUserPickers(dialog);
  dialog.showModal();
  return dialog;
}

function adminTournamentStaffContent(data) {
  const roster = data.staff;
  if(!roster) return '';
  const organizationTournament = data.tournament?.providerId != null;
  const help = organizationTournament
    ? adminLabel('Руководитель организации и администраторы управляют назначениями судей на этот турнир.', 'The organization head and platform administrators manage judge assignments for this tournament.')
    : adminLabel('Организатор турнира и администраторы платформы назначают судей. Судьи управляют проведением турнира. Администраторы платформы получают судейский доступ автоматически.', 'The tournament organizer and platform administrators appoint judges. Judges manage the tournament. Platform administrators receive judge access automatically.');
  const staffRows = roster.staff.filter(person => person.active).map(person => {
    const role = person.role === 'organizer' ? adminLabel('Организатор', 'Organizer')
      : person.role === 'super_admin' ? adminLabel('Супер-администратор', 'Super administrator')
        : adminLabel('Судья', 'Judge');
    const access = [role];
    if (organizationTournament && person.providerRole) access.push(adminLabel('Членство в организации', 'Organization membership'));
    if (organizationTournament && person.hasPlatformAccess) access.push(adminLabel('Доступ через роль платформы', 'Platform role access'));
    if (person.assigned) {
      if (organizationTournament) access.push(adminLabel('Назначение судьёй турнира', 'Tournament judge assignment'));
      if (person.expiresAt) access.push(fmtDate(person.expiresAt));
    }
    return `<div class="row-card">
      <div class="row-main"><strong>${KTEntityLinks.player(person)}</strong><div class="row-meta">${escapeHtml(access.join(' · '))}</div></div>
      ${person.canRevoke ? `<button type="button" class="danger-button" data-judge-revoke="${person.userId}">${adminLabel('Отозвать назначение', 'Revoke judge assignment')}</button>` : ''}
    </div>`;
  }).join('');
  return `<details class="admin-settings-section">
    <summary>${adminLabel('Организатор и судьи', 'Organizer and judges')}</summary>
    <p class="muted">${help}</p>
    <div class="list">${staffRows}</div>
    ${roster.canManageJudges ? `<button type="button" class="small-button" data-judge-assign>${adminLabel('Назначить судью', 'Assign judge')}</button>` : ''}
    ${!organizationTournament && (state.me?.isAdmin || state.me?.isSuperAdmin) ? `<button type="button" class="small-button" data-transfer-owner>${adminLabel('Передать организатору', 'Transfer ownership')}</button>` : ''}
  </details>`;
}

function wireAdminTournamentStaff() {
  const data=state.adminTournamentDetail; if(!data?.tournament) return;
  document.querySelector('[data-judge-assign]')?.addEventListener('click',async()=> {
    try { await loadAdminUsers(); } catch (err) { setMessage(err.message,true); return; }
    const organizationTournament = data.tournament.providerId != null;
    const assigned = new Set(data.staff.staff
      .filter(person => organizationTournament ? person.assigned : person.active)
      .map(person => person.userId));
    const candidates = state.adminUsers.filter(user => !assigned.has(user.id));
    const dialog = administrationDialog(adminLabel('Назначить судью', 'Assign judge'), `
      <form data-judge-form>
        <p class="muted">${adminLabel('Назначение даёт судейский доступ к этому турниру.', 'This assignment grants judge access for this tournament.')}</p>
        <div class="field">
          <label for="tournament-judge-picker">${adminLabel('Игрок', 'Player')}</label>
          <select id="tournament-judge-picker" name="userId" data-user-search data-user-search-remote data-user-search-exclude="${escapeHtml([...assigned].join(','))}" required>
            <option value="">${adminLabel('Выберите игрока', 'Choose a player')}</option>
            ${candidates.map(user => `<option value="${user.id}">${escapeHtml(user.name)}</option>`).join('')}
          </select>
        </div>
        <label>${adminLabel('Доступ до (необязательно)', 'Access until (optional)')}<input type="datetime-local" name="expiresAt"></label>
        <button class="primary-button">${adminLabel('Назначить', 'Assign')}</button>
      </form>`);
    wireComboFields(dialog);

    dialog.querySelector('form').onsubmit=async event=>{event.preventDefault();try{const form=new FormData(event.currentTarget);await api(`/api/admin/tournaments/${data.tournament.id}/judges`,{method:'POST',body:{userId:Number(form.get('userId')),expiresAt:form.get('expiresAt')?new Date(form.get('expiresAt')).toISOString():null}});await loadAdminTournamentDetail(data.tournament.id);dialog.close();renderTournaments();}catch(err){dialog.querySelector('[data-dialog-error]').textContent=err.message;}};
  });
  document.querySelectorAll('[data-judge-revoke]').forEach(button=>button.onclick=async()=>{if(!await confirmAction({message:adminLabel('Отозвать назначение судьи на этот турнир?', 'Revoke the judge assignment for this tournament?'),confirmLabel:adminLabel('Отозвать', 'Revoke')}))return;try{await api(`/api/admin/tournaments/${data.tournament.id}/judges/${button.dataset.judgeRevoke}`,{method:'DELETE'});await loadAdminTournamentDetail(data.tournament.id);renderTournaments();}catch(err){setMessage(err.message,true);}});
  document.querySelector('[data-transfer-owner]')?.addEventListener('click',()=> {
    const dialog=administrationDialog(adminLabel('Передать турнир', 'Transfer tournament'),`<form><p>${adminLabel('Новый организатор получит право назначать судей. Предыдущий потеряет права организатора.', 'The new organizer can appoint judges. The previous owner loses organizer access.')}</p><label>${adminLabel('Новый организатор', 'New organizer')}<select name="userId" data-remote-users>${state.adminUsers.filter(user=>user.id!==data.tournament.ownerUserId).map(user=>`<option value="${user.id}">${escapeHtml(user.name)}</option>`).join('')}</select></label><label>${adminLabel('Причина', 'Reason')}<input name="reason" required maxlength="1000"></label><button class="danger-button">${adminLabel('Подтвердить передачу', 'Confirm transfer')}</button></form>`);
    dialog.querySelector('form').onsubmit=async event=>{event.preventDefault();try{const form=new FormData(event.currentTarget);await api(`/api/admin/tournaments/${data.tournament.id}/owner`,{method:'PATCH',body:{userId:Number(form.get('userId')),reason:form.get('reason')}});await loadAdminTournamentDetail(data.tournament.id);dialog.close();renderTournaments();}catch(err){dialog.querySelector('[data-dialog-error]').textContent=err.message;}};
  });
}

function wireRoleUserButtons() {
  document.querySelectorAll('[data-role-user]').forEach(button=>button.onclick=()=>showRoleUser(Number(button.dataset.roleUser)));
}

async function showRoleUser(id) {
  if(!state.me?.isAdmin&&!state.me?.isSuperAdmin)return;
  let details;try{details=await api(`/api/admin/users/${id}/tournament-roles`);}catch(err){setMessage(err.message,true);return;}
  const user=details.user;
  const canManage=state.me.isSuperAdmin || (!user.isAdmin&&!user.isSuperAdmin);
  const roleForm = state.me.isAdmin || state.me.isSuperAdmin ? `<section class="card panel admin-user-section admin-user-permissions" aria-labelledby="admin-user-permissions-title"><header class="admin-user-section-heading"><h4 id="admin-user-permissions-title">${adminLabel('Доступы', 'Permissions')}</h4><p class="muted">${adminLabel('Роли и права пользователя на платформе', 'User roles and platform permissions')}</p></header><form class="admin-dialog-form" data-user-permissions>
    <div class="admin-permission-options">${adminPermissionFields(state.me,user)}</div>
    <label>${adminLabel('Причина изменения', 'Reason for change')}<input name="reason" required maxlength="1000"></label>
    <div class="row-actions"><button type="submit" class="primary-button">${t('common.save')}</button></div>
  </form></section>` : '';
  const contacts = [user.telegramContact, user.registerNickname].filter(Boolean).map(escapeHtml).join(' · ');
  const dialog = administrationDialog(user.name, `${contacts ? `<p class="admin-user-meta">${contacts}</p>` : ''}${user.isSuperAdmin ? `<p class="admin-user-notice">${adminLabel('Владелец платформы. Супер-администратора нельзя удалить или понизить.', 'Platform owner. The super administrator cannot be deleted or demoted.')}</p>` : ''}<div class="admin-user-sections">${roleForm}${adminTournamentRolesMarkup(details.tournamentRoles||[])}
    ${canManage && id !== state.me.id ? `<section class="card panel admin-user-section" aria-labelledby="admin-user-security-title"><header class="admin-user-section-heading"><h4 id="admin-user-security-title">${adminLabel('Безопасность аккаунта', 'Account security')}</h4><p class="muted">${adminLabel('Восстановление доступа и блокировка аккаунта', 'Account recovery and suspension')}</p></header>
      <div class="admin-dialog-form"><div class="row-actions"><button type="button" class="small-button" data-role-reset>${t('profile.admin.resetPassword')}</button></div><p class="admin-user-notice" data-role-password></p>
      <form class="admin-dialog-form" data-user-suspension><label>${adminLabel('Заблокировать до', 'Suspend until')}<input name="until" type="datetime-local" required></label><label>${adminLabel('Причина', 'Reason')}<input name="reason" required maxlength="1000"></label><div class="row-actions"><button type="button" class="small-button" data-role-restore>${adminLabel('Снять блокировку', 'Restore account')}</button><button type="submit" class="danger-button">${adminLabel('Заблокировать', 'Suspend')}</button></div></form></div>
    </section>` : ''}
    ${state.me.isSuperAdmin ? `<section class="card panel admin-user-section" aria-labelledby="admin-user-rating-title"><header class="admin-user-section-heading"><h4 id="admin-user-rating-title">${adminLabel('Коррекция рейтинга', 'Rating correction')}</h4><p class="muted">${adminLabel('Общий рейтинг и рейтинги по формату игры', 'Combined rating and ratings by game format')}</p></header><form class="admin-dialog-form" data-user-rating><div class="admin-rating-fields">${['Combined', 'Tts', 'Irl'].map(mode => `<label>${mode === 'Combined' ? t('venue.combined') : mode.toUpperCase()}<input type="number" min="0" max="5000" name="rating${mode}" value="${playerRating(user, mode.toLowerCase())}" required></label>`).join('')}</div><label>${adminLabel('Причина', 'Reason')}<input name="reason" required maxlength="1000"></label><div class="row-actions"><button type="submit" class="danger-button">${adminLabel('Подтвердить коррекцию', 'Confirm correction')}</button></div></form></section>` : ''}</div>`);
  dialog.classList.add('admin-user-dialog');
  dialog.querySelector('#administration-dialog-title').innerHTML = KTEntityLinks.player({ userId: user.id, name: user.name });
  scopeAdministrationLinks(dialog);
  if (state.me.isSuperAdmin) {
    const quotas = document.createElement('button');
    quotas.type = 'button'; quotas.className = 'small-button';
    quotas.textContent = adminLabel('Квоты', 'Quotas');
    quotas.onclick = () => { dialog.close(); showResourceQuotas(id); };
    dialog.querySelector('[data-dialog-actions]').prepend(quotas);
  }
  const run=async action=>{try{await action();await refresh();await loadAdminUsers();if(state.adminPeopleTab==='administrators')await loadAdminSpecialUsers();renderShell();}catch(err){dialog.querySelector('[data-dialog-error]').textContent=err.message;}};
  dialog.querySelectorAll('[data-role-tournament]').forEach(link=>link.addEventListener('click',()=>dialog.close()));
  dialog.querySelector('[data-user-permissions]')?.addEventListener('submit',event=>{event.preventDefault();const form=new FormData(event.currentTarget);run(async()=>{await api(`/api/admin/users/${id}/permissions`,{method:'PATCH',body:adminPermissionsPayload(form,user,state.me)});dialog.close();});});
  dialog.querySelector('[data-role-reset]')?.addEventListener('click',async()=>{if(!await confirmAction({message:t('dialog.admin.resetPassword'),confirmLabel:t('profile.admin.resetPassword')}))return;run(async()=>{const result=await api(`/api/admin/users/${id}/reset-password`,{method:'POST'});dialog.querySelector('[data-role-password]').textContent=result.password || adminLabel('Запрос на восстановление принят. Проверьте подтверждённую почту.', 'Recovery requested. Check the confirmed email.');});});
  dialog.querySelector('[data-user-suspension]')?.addEventListener('submit',event=>{event.preventDefault();const form=new FormData(event.currentTarget);run(async()=>{await api(`/api/admin/users/${id}/suspension`,{method:'PATCH',body:{until:new Date(form.get('until')).toISOString(),reason:form.get('reason')}});dialog.close();});});
  dialog.querySelector('[data-role-restore]')?.addEventListener('click',()=>run(async()=>{await api(`/api/admin/users/${id}/suspension`,{method:'PATCH',body:{until:null,reason:'Restored by administrator'}});dialog.close();}));
  dialog.querySelector('[data-user-rating]')?.addEventListener('submit',event=>{event.preventDefault();const form=new FormData(event.currentTarget);run(async()=>{await api(`/api/admin/users/${id}`,{method:'PATCH',body:{ratingCombined:Number(form.get('ratingCombined')),ratingTts:Number(form.get('ratingTts')),ratingIrl:Number(form.get('ratingIrl')),reason:form.get('reason')}});dialog.close();});});
}

async function showAdministrativeAudit() {
  try {
    const {events}=await api('/api/admin/audit');
    showAuditEvents(events);
  } catch(err){setMessage(err.message,true);}
}

function showAuditEvents(events,pagination=null,endpoint=null) {
  const normalize = events => events.map(event => ({
    userId: event.actor_user_id ?? event.actorUserId,
    actor: event.actor_name || event.metadata?.actorName || `#${event.actorUserId || '—'}`,
    type: event.event_type || event.eventType,
    entity: event.entity_id || event.entityId,
    date: event.created_at || event.createdAt,
    before: event.before, after: event.after,
    reason: event.reason || event.metadata?.reason || ''
  }));
  let normalized=normalize(events);
  const dialog = administrationDialog(adminLabel('История действий', 'Activity log'), `
    <label>${adminLabel('Поиск по сотруднику, действию или объекту', 'Search actor, action or entity')}
      <input type="search" data-audit-search>
    </label><div class="list" data-audit-entries></div>`);
  const render = () => {
    const query = dialog.querySelector('[data-audit-search]').value.trim().toLowerCase();
    dialog.querySelector('[data-audit-entries]').innerHTML = normalized
      .filter(event => `${event.actor} ${event.type} ${event.entity} ${event.reason}`.toLowerCase().includes(query))
      .map(event => `<div class="row-card"><div class="row-main">
        <strong>${KTEntityLinks.player(event, event.actor)}</strong><div>${escapeHtml(event.type)} · #${event.entity || '—'}</div>
        <p class="muted">${fmtDate(event.date)} · ${escapeHtml(event.reason)}</p>
        <details><summary>${adminLabel('Изменения', 'Changes')}</summary>
          <pre>${escapeHtml(JSON.stringify({before:event.before, after:event.after}, null, 2))}</pre>
        </details></div></div>`).join('') || adminLabel('Нет записей', 'No entries');
    scopeAdministrationLinks(dialog);
  };
  dialog.querySelector('[data-audit-search]').addEventListener('input', render);
  render();
  if(endpoint)inlinePages(dialog.querySelector('.administration-dialog-body'),pagination,async page=>{
    const data=await api(endpoint+'?page='+page);normalized=normalize(data.events);render();return data.pagination;
  });
}

Object.assign(window.TGTV_ADMIN, {loadAdministration,renderAdministration});
