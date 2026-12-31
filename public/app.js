
function scopeAdministrationLinks(root) {
  const tournament = state.publicTournamentDetail;
  const managingTournament = tournament?.management && state.me && canManageTournamentUi(tournament.tournament) &&
    tournamentSlugFromLocation() === tournament.tournament.slug;
  if ((!state.administrationContext && !managingTournament) || !root) return;
  for (const link of root.querySelectorAll('a[href]:not([data-personal-game])')) {
    const href = link.getAttribute('href');
    if (/^\/tournament#\/(games|players|challenge|team-matches|rosters|teams|achievements)(?:\/|$)/.test(href)) {
      link.setAttribute('href', href.replace('/tournament#/', '/tournament#/administration/'));
    } else if (/^\/teams\/[^/]+$/.test(href)) {
      link.setAttribute('href', href.replace('/teams/', '/tournament#/administration/teams/'));
    }
  }
}
function canOpenAdministration() {
  return Boolean(state.me?.isAdmin || state.me?.capabilities?.canOpenAdministration);
}
function canManageTournamentUi(value) {
  const tournament = value?.tournament || value;
  const id = Number(tournament?.id || value);
  return Boolean(state.me?.isAdmin || value?.viewer?.canAdmin || state.me?.managedTournamentIds?.includes(id));
}
function canManageGameUi(game) {
  return Boolean(state.me?.isAdmin || canManageTournamentUi(game?.tournament?.id || game?.teamTournamentGame?.tournamentId));
}
// An organizer who also plays opens the player's form of their own match.
function canRecordTechnicalWin(game) {
  return ["tournament_match", "team_match_game"].includes(game?.sourceType) && canManageGameUi(game);
}
function adminLabel(ru, en) {
  return i18n.getLocale() === 'ru' ? ru : en;
}
const app = document.querySelector("#app");

const state = {
  me: null,
  myStats: null,
  hasAdmin: false,
  view: "play",
  administrationContext: false,
  achievementCategory: "achievement",
  selectedAchievementId: null,
  documentationPage: "",
  authMode: "login",
  users: [],
  allGames: [],
  // Null until the first answer, so an empty table never stands in for a loading one.
  statisticsGames: null,
  statisticsError: "",
  gamesPageItems: [],
  gamesPage: 1,
  gamesPagination: null,
  gamesTotalCompleted: 0,
  gamesPlayerSuggestions: [],
  gamesSuggestionsQuery: "",
  gamesLoading: false,
  gamesError: "",
  selectedGameId: null,
  gameDetailMode: "",
  tournaments: [],
  myTournaments: [],
  myTournamentsPage: 1,
  myTournamentsPagination: null,
  tournamentListExpanded: {},
  tournamentsError: "",
  teamsDashboard: null,
  teamProfile: null,
  rosterProfile: null,
  selectedRosterId: null,
  profileTab: "activity",
  profileTabUserId: null,
  profileStatistics: null,
  teamProfileTab: "team",
  teamProfileTabTeamId: null,
  teamPairings: [],
  teamPairingDetail: null,
  selectedTeamMatchId: null,
  teamsError: "",
  teamsQuery: "",
  teamsScope: "",
  teamsTab: "mine",
  teamsArchiveId: "",
  adminTeams: [],
  adminTeamsQuery: "",
  adminTeamsPage: 1,
  teamLeaderboard: [],
  teamLeaderboardPage: 1,
  teamLeaderboardQuery: "",
  challengeProgress: [],
  challengeError: "",
  selectedChallengeUserId: null,
  challengeOpenedFromProfile: false,
  challengeTab: "classified",
  statisticsTab: "killTeamWinrates",
  statisticsTeamQuery: "",
  statisticsVenue: "combined",
  selectedStatisticsTeam: null,
  selectedSeasonId: "",
  statisticsApprovedOpsId: "",
  statisticsFilters: { classification: "all", team: "" },
  statisticsSort: { key: "winRate", dir: "desc" },
  statisticsSorts: {},
  statisticsTableViews: {},
  gameFilters: { playerQuery: "", playerId: "", team: "", rating: "" },
  leaderboardTab: "leaderboard",
  leaderboardVenue: "combined",
  leaderboardSeason: "",
  leaderboardPage: 1,
  leaderboardQuery: "",
  adminUsersPage: 1,
  adminUsersQuery: "",
  adminSpecialUsers: [], adminSpecialUsersPage: 1, adminSpecialUsersQuery: "",
  gamesTab: "history",
  gameLog: null,
  gameLogAdd: false,
  tournamentsTab: "public",
  leagueSlug: "",
  leagueTrack: null,
  tournamentArchive: null,
  providerSlug: "",
  providerInvitationId: "",
  searchResults: [],
  adminUsers: [],
  adminGames: [],
  adminTournaments: [],
  adminTournamentMode: "list",
  selectedTournamentId: null,
  adminTournamentDetail: null,
  publicTournamentDetail: null,
  tournamentInfoTab: "",
  tournamentMatchViews: {},
  tournamentTableViews: {},
  teamTournamentStandingsTabs: {},
  adminPasswordReset: null,
  playerProfile: null,
  feedback: [],
  feedbackError: "",
  feedbackMode: "form",
  sharedChallengeTokenHandled: "",
  notifications: [],
  notificationsUnreadCount: 0,
  notificationsOpen: false,
  notificationsLoading: false,
  notificationsMarkingRead: false,
  notificationsReadError: false,
  notificationsError: "",
  notificationsGeneratedAt: null,
  focusChallengeId: null,
  focusInvitationId: null
};

let searchDebounce = null;
let searchRequestId = 0;
let leaderboardSearchDebounce = null;
let leaderboardSearchRequestId = 0;
let gamesRequestId = 0;
let gamesFilterDebounce = null;
let publicTournamentRequestId = 0;
const tournamentRoundSelections = new Map();
let teamPairingRequestId = 0;
let teamPairingMutationPending = false;
let notificationPollTimer = null;
let notificationRequestId = 0;
let documentationRequestId = 0;
let documentationLoadPromise = null;

const LEADERBOARD_PAGE_SIZE = 50;
const THEME_STORAGE_KEY = "tgtv-theme";
const NOTIFICATION_POLL_INTERVAL_MS = 30000;
const liveRefresh = window.TGTV_LIVE.createController({
  target: liveRefreshTarget,
  fetch: fetchLiveRefresh,
  apply: applyLiveRefresh,
  blocked: (target) => window.TGTV_LIVE.blocked(target.root, document) || (target.kind !== 'profileAchievements' && (teamPairingSubmissionPending() || tournamentLiveEditing())),
  window,
  document
});

function onLive(element, type, handler) {
  window.TGTV_LIVE.on(element, type, handler);
}

function setLiveContent(element, html, live = false) {
  window.TGTV_LIVE.content(element, html, live);
}

function liveTournamentInterval(data, tab) {
  if (tab === "my-registration" || (data?.tournament?.viewer?.waitlistOpen &&
      (tab === "waitlist" || (tab === "preview" && data.tournament.viewer.waitlistId)))) return 10000;
  if (tab === "participants" && data?.tournament?.checkInEnabled && data.tournament.viewer?.canAdmin &&
      ["registration_closed", "in_progress"].includes(data.tournament.status)) return 5000;
  if (data?.tournament?.status !== "in_progress") return 0;
  return tab === "matches" || tab === "stats" ? 5000 : tab === "standings" || tab === "preview" ? 15000 : 0;
}

function liveRefreshTarget() {
  const root = document.querySelector("[data-content]") || app;
  const make = (kind, id, interval, url, snapshot, project = (data) => data) => {
    const anchor = root.querySelector(`[data-live-view="${kind}"]`);
    return interval && anchor ? { kind, id, key: `${kind}:${id}:${state.tournamentInfoTab}`, interval, url, snapshot, project, root, anchor } : null;
  };
  const slug = tournamentSlugFromLocation();
  if (slug) {
    const data = state.publicTournamentDetail;
    const management = data?.management && state.me && canManageTournamentUi(data.tournament);
    return make("tournament", slug, liveTournamentInterval(data, state.tournamentInfoTab),
      management ? `/api/admin/tournaments/${data.tournament.id}` : `/api/tournaments/${encodeURIComponent(slug)}`, data);
  }
  if (playerTeamSlugFromLocation()) return null;
  if (state.view === "teamPairing") {
    const data = state.teamPairingDetail;
    const match = data?.teamMatch;
    const interval = data?.tournament?.status === "in_progress" && match && match.phase !== "completed"
      ? match.phase === "in_progress" ? 10000 : 5000 : 0;
    return make("pairing", state.selectedTeamMatchId, interval, `/api/team-matches/${state.selectedTeamMatchId}`, data);
  }
  if (state.view === 'profile' || state.view === 'player') {
    const anchor = root.querySelector('[data-achievement-profile][data-training-user]');
    const userId = Number(anchor?.dataset?.trainingUser);
    if (!userId) return null;
    return { kind: 'profileAchievements', id: userId, key: `profileAchievements:${userId}:${state.me?.id}`,
      interval: 20000, url: `/api/achievements?userId=${userId}`, snapshot: anchor.trainingSnapshot,
      project: data => data, root: anchor, anchor };
  }
  if (state.view === "play" && state.me) {
    const project = (data) => ({ challenges: data.challenges || [], games: data.games || [], teamPairings: data.teamPairings || [] });
    return make("play", state.me?.id, 15000, "/api/me", project(state), project);
  }
  if (state.view === "gameDetail") {
    const game = getKnownGame(state.selectedGameId);
    const matchId = tournamentMatchIdFromGameId(state.selectedGameId);
    const path = matchId ? `tournament-match/${matchId}` : state.selectedGameId;
    const ownChallenge = game?.sourceType === "challenge" && game.status === "completed" && game.playerIds?.includes(state.me?.id);
    const interval = ownChallenge ? 15000 : game && ["open", "pending_confirmation"].includes(game.status) &&
      (!game.tournament?.status || game.tournament.status === "in_progress") ? 10000 : 0;
    return make("game", state.selectedGameId, interval, `/api/games/${path}`, game, (data) => data.game);
  }
  if (state.me?.isAdmin && state.view === "games" && state.gamesTab === "sessions") {
    return make("sessions", "all", 15000, "/api/admin/games", state.adminGames, (data) => data.games || []);
  }
  if (canOpenAdministration() && state.view === "tournaments" && state.tournamentsTab === "admin" && state.adminTournamentMode === "detail") {
    return make("adminTournament", state.selectedTournamentId, liveTournamentInterval(state.adminTournamentDetail, state.tournamentInfoTab),
      `/api/admin/tournaments/${state.selectedTournamentId}`, state.adminTournamentDetail);
  }
  return null;
}

function applyLiveRefresh(target, data) {
  if (target.kind === 'profileAchievements') {
    target.anchor.trainingSnapshot = data;
    setLiveContent(target.anchor, profileAchievementMarkup(data, true), true);
    return;
  }
  if (state.me && typeof data._liveRole === "boolean") state.me.isAdmin = data._liveRole;
  if (state.me && data._livePermissions) {
    const { isAdmin, isSuperAdmin, managedTournamentIds, providerMemberships, capabilities } = data._livePermissions;
    Object.assign(state.me, { isAdmin, isSuperAdmin, managedTournamentIds, providerMemberships, capabilities });
  }
  // Keep the player's draft while the registration is still editable. Saving checks the form version.
  if (target.kind === "tournament" && state.tournamentInfoTab === "my-registration" && canOpenMyRegistration(data)
      && data.tournament.viewer?.waitlistId === state.publicTournamentDetail?.tournament?.viewer?.waitlistId
      && ((!data.tournament.startedAt && !state.publicTournamentDetail?.tournament?.startedAt)
        || target.root.querySelector("[data-swap-editing]"))) return;
  const restore = preserveTeamPairingDrafts();
  if (target.kind === "tournament") renderPublicTournament(data, true);
  else if (target.kind === "pairing") {
    state.teamPairingDetail = data;
    renderTeamPairing(true);
  } else if (target.kind === "play") {
    Object.assign(state, target.project(data));
    if (data.stats) state.myStats = data.stats;
    renderPlay(true);
  } else if (target.kind === "game" && data.game) {
    cacheGame(data.game);
    renderGameDetail(true);
  } else if (target.kind === "sessions") {
    state.adminGames = data.games || [];
    renderGames(true);
  } else if (target.kind === "adminTournament") {
    state.adminTournamentDetail = data;
    state.adminTournamentPreview = null;
    renderTournaments(true);
  }
  restore();
}

const standingsTiebreakerOptions = [
  {
    key: "strength_of_schedule",
    labelKey: "tiebreaker.strengthOfSchedule.label",
    descriptionKey: "tiebreaker.strengthOfSchedule.description"
  },
  {
    key: "buchholz",
    labelKey: "tiebreaker.buchholz.label",
    descriptionKey: "tiebreaker.buchholz.description"
  },
  {
    key: "head_to_head",
    labelKey: "tiebreaker.headToHead.label",
    descriptionKey: "tiebreaker.headToHead.description"
  },
  {
    key: "total_vp",
    labelKey: "tiebreaker.totalVp.label",
    descriptionKey: "tiebreaker.totalVp.description"
  },
  {
    key: "total_primary",
    labelKey: "tiebreaker.totalPrimary.label",
    descriptionKey: "tiebreaker.totalPrimary.description"
  },
  {
    key: "vp_diff",
    labelKey: "tiebreaker.vpDiff.label",
    descriptionKey: "tiebreaker.vpDiff.description"
  }
];

const singleEliminationSizes = [8, 16, 32, 64];
const MAX_TOURNAMENT_RULES_PDF_SIZE = 2 * 1024 * 1024;
const TOURNAMENT_AUTOSAVE_TEXT_DELAY_MS = 900;
const TOURNAMENT_AUTOSAVE_CHANGE_DELAY_MS = 180;

const opLabels = {
  crit: "op.crit",
  kill: "op.kill",
  tac: "op.tac"
};

const { killTeamOptions, killTeamAliases, statKey, canonicalKillTeamName, validKillTeamName, statisticsHash } = window.KTEntityLinks;

let tournamentRefreshEpoch = 0;
let tournamentWritesPending = 0;

async function api(path, options = {}) {
  if ((!options.method || options.method === "GET") && /^\/api\/(?:admin\/)?tournaments\/[^/?]+$/.test(path) && !path.endsWith("/revision")) path += "?compact=1";
  const writing = options.method && !["GET", "HEAD"].includes(options.method);
  if (writing) { tournamentWritesPending += 1; tournamentRefreshEpoch += 1; }
  const mutation = (options.method || "GET").toUpperCase() !== "GET" && path !== "/api/notifications/read";
  if (mutation) liveRefresh.startWrite();
  try {
    const res = await fetch(path, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json",
        ...(writing && state.me?.id ? { "X-KT-Account": String(state.me.id) } : {}), ...(options.headers || {}) },
      ...options,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 413) throw new Error(t("common.requestTooLarge"));
    if (!res.ok) {
      const error = new Error(data.accountChanged ? t("common.accountChanged") : data.message || data.error || t("common.requestFailed"));
      error.status = res.status;
      if (data.accountChanged) error.accountChanged = true;
      error.requestPath = path.split("?")[0];
      if (Array.isArray(data.issues)) error.issues = data.issues;
      if (data.pairingWarningReview) error.pairingWarningReview = data.pairingWarningReview;
      throw error;
    }
    if (data.compactTeamTournament) {
      const rosters = new Map((data.rosters || []).map(roster => [roster.id, roster]));
      for (const match of data.teamMatches || []) {
        match.rosterA ??= rosters.get(match.rosterAId) || null;
        match.rosterB ??= rosters.get(match.rosterBId) || null;
      }
      for (const round of data.rounds || []) round.matches = data.teamMatches.filter(match => match.roundId === round.id);
    }
    return data;
  } finally {
    if (writing) { tournamentWritesPending -= 1; tournamentRefreshEpoch += 1; }
    if (mutation) liveRefresh.endWrite();
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#039;");
}

function markdownToHtml(value) {
  const lines = String(value || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const fence = line.match(/^\s*```(\w+)?\s*$/);
    if (fence) {
      const code = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        code.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length + 2;
      blocks.push(`<h${level}>${markdownInlineToHtml(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    if (/^\s*([-*+])\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*([-*+])\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*[-*+]\s+/, ""));
        index += 1;
      }
      blocks.push(`<ul>${items.map((item) => `<li>${markdownInlineToHtml(item)}</li>`).join("")}</ul>`);
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+[.)]\s+/, ""));
        index += 1;
      }
      blocks.push(`<ol>${items.map((item) => `<li>${markdownInlineToHtml(item)}</li>`).join("")}</ol>`);
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quote = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push(`<blockquote>${quote.map(markdownInlineToHtml).join("<br>")}</blockquote>`);
      continue;
    }

    if (/^\s*---+\s*$/.test(line)) {
      blocks.push("<hr>");
      index += 1;
      continue;
    }

    const paragraph = [];
    while (index < lines.length && lines[index].trim() && !isMarkdownBlockStart(lines[index])) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push(`<p>${paragraph.map(markdownInlineToHtml).join("<br>")}</p>`);
  }

  return blocks.join("");
}

function isMarkdownBlockStart(line) {
  return /^\s*```/.test(line) ||
    /^(#{1,4})\s+/.test(line) ||
    /^\s*([-*+])\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line) ||
    /^\s*>\s?/.test(line) ||
    /^\s*---+\s*$/.test(line);
}

function markdownInlineToHtml(value) {
  const tokens = [];
  const token = (html) => {
    const key = `\uE000${tokens.length}\uE001`;
    tokens.push(html);
    return key;
  };
  let text = String(value || "");

  text = text.replace(/`([^`\n]+)`/g, (_, code) => token(`<code>${escapeHtml(code)}</code>`));
  text = text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (match, label, href) => {
    const safeUrl = safeMarkdownUrl(href);
    if (!safeUrl) return match;
    return token(`<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`);
  });
  text = text.replace(/(^|[\s(])(https?:\/\/[^\s<>"')]+)/g, (match, prefix, href) => {
    const safeUrl = safeMarkdownUrl(href);
    if (!safeUrl) return match;
    return `${prefix}${token(`<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(href)}</a>`)}`;
  });

  text = escapeHtml(text)
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
    .replace(/~~([^~\n]+)~~/g, "<del>$1</del>")
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/(^|[\s(])_([^_\n]+)_/g, "$1<em>$2</em>");

  tokens.forEach((html, itemIndex) => {
    text = text.replaceAll(`\uE000${itemIndex}\uE001`, html);
  });
  return text;
}

function safeMarkdownUrl(value) {
  const text = String(value || "").trim();
  if (!/^(https?:\/\/|mailto:)/i.test(text)) return "";
  return text;
}

const MARKDOWN_TOOLBAR_ACTIONS = [
  { action: "bold", label: "B", titleKey: "markdown.tool.bold", wrap: "**" },
  { action: "italic", label: "I", titleKey: "markdown.tool.italic", wrap: "*" },
  { action: "heading", label: "H", titleKey: "markdown.tool.heading", prefix: "## " },
  { action: "ul", label: "•", titleKey: "markdown.tool.bulletList", prefix: "- " },
  { action: "ol", label: "1.", titleKey: "markdown.tool.numberList", prefix: "1. ", prefixPattern: /^\d+[.)]\s/ },
  { action: "quote", label: "❝", titleKey: "markdown.tool.quote", prefix: "> " },
  { action: "code", label: "</>", titleKey: "markdown.tool.code", wrap: "`" },
  { action: "link", label: "🔗", titleKey: "markdown.tool.link", link: true }
];

function markdownEditorField(options = {}) {
  const {
    name,
    value = "",
    label = "",
    maxlength = 6000,
    rows = 14,
    placeholder = "",
    disabledAttrs = "",
    fieldClass = "",
    helpText = t("markdown.editor.help")
  } = options;
  const editorId = `markdown-editor-${name}-${(markdownEditorField.counter = (markdownEditorField.counter || 0) + 1)}`;
  const tools = MARKDOWN_TOOLBAR_ACTIONS.map((tool) => `
    <button type="button" class="markdown-tool" data-markdown-action="${tool.action}" title="${escapeHtml(t(tool.titleKey))}" aria-label="${escapeHtml(t(tool.titleKey))}" ${disabledAttrs}>${escapeHtml(tool.label)}</button>
  `).join("");
  return `
    <div class="field markdown-field ${fieldClass}" data-markdown-editor>
      <div class="markdown-field-head">
        <label for="${editorId}">${label}</label>
        <div class="markdown-view-tabs" role="group">
          <button type="button" class="markdown-view-tab is-active" data-markdown-view="edit">${escapeHtml(t("markdown.editor.write"))}</button>
          <button type="button" class="markdown-view-tab" data-markdown-view="preview">${escapeHtml(t("markdown.editor.preview"))}</button>
        </div>
      </div>
      <div class="markdown-toolbar">${tools}</div>
      <textarea id="${editorId}" name="${name}" rows="${rows}" maxlength="${maxlength}" placeholder="${escapeHtml(placeholder)}" data-markdown-input spellcheck="true" ${disabledAttrs}>${escapeHtml(value)}</textarea>
      <div class="markdown-preview markdown-content" data-markdown-preview hidden></div>
      <p class="field-help">${escapeHtml(helpText)}</p>
    </div>
  `;
}

function applyMarkdownTool(textarea, tool) {
  const value = textarea.value;
  const start = textarea.selectionStart ?? value.length;
  const end = textarea.selectionEnd ?? start;
  const selected = value.slice(start, end);

  if (tool.wrap) {
    const marker = tool.wrap;
    const before = value.slice(start - marker.length, start);
    const after = value.slice(end, end + marker.length);
    if (selected && before === marker && after === marker) {
      // Toggle off when the selection is already wrapped.
      textarea.value = value.slice(0, start - marker.length) + selected + value.slice(end + marker.length);
      textarea.setSelectionRange(start - marker.length, end - marker.length);
    } else {
      const body = selected || t("markdown.editor.sampleText");
      textarea.value = `${value.slice(0, start)}${marker}${body}${marker}${value.slice(end)}`;
      textarea.setSelectionRange(start + marker.length, start + marker.length + body.length);
    }
    return;
  }

  if (tool.link) {
    const text = selected || t("markdown.editor.sampleLinkText");
    const snippet = `[${text}](https://)`;
    textarea.value = `${value.slice(0, start)}${snippet}${value.slice(end)}`;
    const urlStart = start + text.length + 3;
    textarea.setSelectionRange(urlStart, urlStart + 8);
    return;
  }

  if (tool.prefix) {
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    const lineEndIndex = value.indexOf("\n", end);
    const lineEnd = lineEndIndex === -1 ? value.length : lineEndIndex;
    const block = value.slice(lineStart, lineEnd);
    const lines = block.split("\n");
    // Numbered lists renumber as they go, so matching them needs a pattern, not the literal prefix.
    const matches = (line) => (tool.prefixPattern ? tool.prefixPattern.test(line) : line.startsWith(tool.prefix));
    const allPrefixed = lines.every(matches);
    const next = lines
      .map((line, lineIndex) => {
        if (allPrefixed) {
          return tool.prefixPattern ? line.replace(tool.prefixPattern, "") : line.slice(tool.prefix.length);
        }
        const prefix = tool.action === "ol" ? `${lineIndex + 1}. ` : tool.prefix;
        return `${prefix}${line}`;
      })
      .join("\n");
    textarea.value = value.slice(0, lineStart) + next + value.slice(lineEnd);
    textarea.setSelectionRange(lineStart, lineStart + next.length);
  }
}

function setMarkdownEditorView(editor, view) {
  const textarea = editor.querySelector("[data-markdown-input]");
  const preview = editor.querySelector("[data-markdown-preview]");
  const toolbar = editor.querySelector(".markdown-toolbar");
  if (!textarea || !preview) return;
  const showPreview = view === "preview";
  if (showPreview) {
    const rendered = markdownToHtml(textarea.value);
    preview.innerHTML = rendered || `<p class="muted">${escapeHtml(t("markdown.editor.previewEmpty"))}</p>`;
    preview.style.minHeight = `${textarea.offsetHeight}px`;
  }
  textarea.hidden = showPreview;
  preview.hidden = !showPreview;
  if (toolbar) toolbar.hidden = showPreview;
  editor.querySelectorAll("[data-markdown-view]").forEach((tab) => {
    tab.classList.toggle("is-active", tab.dataset.markdownView === view);
  });
}

function wireMarkdownEditors(root = document) {
  root.querySelectorAll("[data-markdown-editor]").forEach((editor) => {
    if (editor.dataset.markdownWired === "1") return;
    editor.dataset.markdownWired = "1";
    const textarea = editor.querySelector("[data-markdown-input]");
    if (!textarea) return;

    editor.querySelectorAll("[data-markdown-view]").forEach((tab) => {
      tab.addEventListener("click", () => setMarkdownEditorView(editor, tab.dataset.markdownView));
    });

    editor.querySelectorAll("[data-markdown-action]").forEach((button) => {
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", () => {
        if (textarea.disabled || textarea.readOnly) return;
        const tool = MARKDOWN_TOOLBAR_ACTIONS.find((item) => item.action === button.dataset.markdownAction);
        if (!tool) return;
        applyMarkdownTool(textarea, tool);
        textarea.focus();
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      });
    });

    textarea.addEventListener("keydown", (event) => {
      if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      textarea.value = `${textarea.value.slice(0, start)}  ${textarea.value.slice(end)}`;
      textarea.setSelectionRange(start + 2, start + 2);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
  });
}

function fmtDate(value) {
  if (!value) return "";
  return window.KTUI.date(value, { time: true });
}

function approvedTotal(score) {
  return KTMatchRules.operationsScore(score).total;
}

function setMessage(text, isError = false) {
  const el = document.querySelector("[data-message]");
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("error", Boolean(isError));
}

function setProfileMessage(text, isError = false) {
  const el = document.querySelector("[data-profile-message]");
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("error", Boolean(isError));
}

function setPlayerProfileMessage(text, isError = false) {
  const el = document.querySelector("[data-player-profile-message]");
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("error", Boolean(isError));
}

// Destructive actions never fire straight from a click: every one of them goes
// through this modal first. window.confirm() is easy to dismiss by reflex, is
// suppressible by the browser, and cannot show a per-locale danger label, so
// deletes get a real dialog with the cancel button focused by default.
function confirmAction(options = {}) {
  const {
    message = "",
    title = t("dialog.confirm.title"),
    note = "",
    confirmLabel = t("common.confirm"),
    cancelLabel = t("common.cancel"),
    danger = true
  } = options;
  const dialog = document.createElement("dialog");
  if (typeof dialog.showModal !== "function") {
    return Promise.resolve(window.confirm(note ? `${message} ${note}` : message));
  }
  dialog.className = "tiebreaker-help-dialog confirm-dialog";
  dialog.innerHTML = `<div class="tiebreaker-help-content">
    <div class="tiebreaker-help-header">
      <div><h3>${escapeHtml(title)}</h3></div>
      <button class="dialog-close-button" type="button" data-confirm-cancel aria-label="${t("common.close")}">&times;</button>
    </div>
    <p class="confirm-dialog-message">${escapeHtml(message)}</p>
    ${note ? `<p class="confirm-dialog-note">${escapeHtml(note)}</p>` : ""}
    <div class="row-actions confirm-dialog-actions">
      <button class="small-button" type="button" data-confirm-cancel>${escapeHtml(cancelLabel)}</button>
      <button class="${danger ? "danger-button" : "primary-button"}" type="button" data-confirm-accept>${escapeHtml(confirmLabel)}</button>
    </div>
  </div>`;
  document.body.appendChild(dialog);
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); settle(false); });
    // A click on the backdrop reports the dialog itself as the target.
    dialog.addEventListener("click", (event) => { if (event.target === dialog) settle(false); });
    dialog.querySelectorAll("[data-confirm-cancel]").forEach((button) => {
      button.addEventListener("click", () => settle(false));
    });
    dialog.querySelector("[data-confirm-accept]")?.addEventListener("click", () => settle(true));
    dialog.showModal();
    dialog.querySelector(".confirm-dialog-actions [data-confirm-cancel]")?.focus();
  });
}

function confirmDelete(message, confirmLabel) {
  return confirmAction({
    title: t("dialog.confirm.deleteTitle"),
    message,
    note: t("dialog.confirm.irreversible"),
    confirmLabel: confirmLabel || t("common.delete"),
    danger: true
  });
}

function pairingWarningText(warning) {
  return t(`pairing.warning.${warning.kind}`, {
    names: warning.names.join(" / "), rounds: warning.rounds.join(", "), number: warning.tableNumber || "—"
  });
}

function pairingWarningsMarkup(warnings = []) {
  return warnings.length ? `<div class="pairing-warnings" role="status"><strong>⚠ ${t("pairing.warning.title")}</strong><ul>${warnings.map(warning =>
    `<li>${escapeHtml(pairingWarningText(warning))}</li>`).join("")}</ul></div>` : "";
}

async function apiWithPairingWarnings(path, options = {}) {
  let body = { ...(options.body || {}), reviewPairingWarnings: true };
  while (true) {
    try { return await api(path, { ...options, body }); }
    catch (error) {
      const review = error.pairingWarningReview;
      if (!review?.warnings?.length || !review.warningKey) throw error;
      if (!await confirmAction({ title: t("pairing.warning.title"),
        message: review.warnings.map(pairingWarningText).join("\n"),
        confirmLabel: t("pairing.warning.reviewed"), danger: false })) return null;
      if (!await confirmAction({ title: t("pairing.warning.confirmTitle"), message: t("pairing.warning.confirm"),
        confirmLabel: t("pairing.warning.proceed"), danger: false })) return null;
      body = { ...body, pairingWarningAcknowledgement: review.warningKey };
    }
  }
}

function tournamentPairingHistory(data) {
  return data?.pairingHistory || TGTVPairingWarnings.history(data || {});
}

function individualPairingWarnings(match, data) {
  return TGTVPairingWarnings.warnings(TGTVPairingWarnings.individual(match, data?.participants, data?.tables),
    tournamentPairingHistory(data).players, data?.tournament?.venueMode);
}

function teamPairingWarnings(match, slot = null) {
  const data = [state.teamPairingDetail, state.adminTournamentDetail, state.publicTournamentDetail]
    .find(item => item?.tournament?.id === match.tournamentId);
  if (!data) return [];
  const history = tournamentPairingHistory(data);
  const proposed = slot === null ? TGTVPairingWarnings.team(match, data.rosters)
    : TGTVPairingWarnings.teamGames(match, data.rosters, data.tables).find(game => game.slot === slot);
  return proposed ? TGTVPairingWarnings.warnings(proposed,
    slot === null ? history.teams : history.players, data.tournament.venueMode) : [];
}

function userInitials(user) {
  const name = String(user?.name || "KT").trim();
  return name.split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase() || "KT";
}

// Players carry avatarUrl -- a cacheable /api/users/:id/avatar link, versioned
// by content -- instead of an inline base64 image. Team logos are still stored
// as data URLs and pass avatarData; both render the same way.
function avatarMarkup(user, { lazy = false } = {}) {
  const src = user?.avatarUrl || user?.avatarData;
  if (src) {
    return `<img src="${escapeHtml(src)}" decoding="async"${lazy ? ' loading="lazy"' : ""} alt="">`;
  }
  return `<span>${escapeHtml(userInitials(user))}</span>`;
}

function profileInfoMarkup(user) {
  const rows = [
    [t("auth.field.registerNickname"), user?.registerNickname],
    [t("tournaments.field.telegram"), user?.telegramContact]
  ].filter(([, value]) => String(value || "").trim());

  if (!rows.length) return "";
  return `
    <div class="profile-info-list">
      ${rows.map(([label, value]) => `
        <span class="profile-info-item">
          <small>${escapeHtml(label)}</small>
          <strong>${escapeHtml(value)}</strong>
        </span>
      `).join("")}
    </div>
  `;
}

function notificationIcon(type) {
  if (type === "studio_comment") return "☏";
  if (type === "studio_review") return "★";
  if (type === "tournament_started") return "▶";
  if (["game_challenge", "table_game"].includes(type)) return "⚔";
  if (["team_invitation", "tournament_provider_invitation"].includes(type)) return "+";
  if (type === "team_tournament_pairing") return "3";
  return "1";
}

function notificationTitle(item) {
  if (item.type === "tournament_provider_invitation") {
    return t("providers.invitations.notification", { name: escapeHtml(item.provider?.name || item.payload?.providerName || "") });
  }
  if (item.title) return escapeHtml(item.title);
  const team = item.publicationId && item.teamName
    ? KTEntityLinks.team(KTCustomKillTeams.encode(item.publicationId, item.teamName), item.teamName)
    : escapeHtml(item.teamName || "");
  if (item.type === "studio_comment") return (document.documentElement.lang === "en" ? (item.isReply ? "New reply: " : "New question: ") : (item.isReply ? "Новый ответ: " : "Новый вопрос: ")) + team;
  if (item.type === "studio_review") return (document.documentElement.lang === "en" ? "New review: " : "Новый обзор: ") + team;
  if (item.type === "tournament_started") return t("notifications.tournamentStarted.title", { tournament: escapeHtml(item.tournament?.name || "") });
  if (item.type === "table_game") return item.state === "removed"
    ? document.documentElement.lang === "en" ? "Your opponent removed the game from the TTS table" : "Соперник удалил игру со стола TTS"
    : document.documentElement.lang === "en" ? "The game from the TTS table is saved" : "Игра со стола TTS сохранена";
  const actor = KTEntityLinks.player({ userId: item.actor?.id }, item.actor?.name || t("notifications.unknownPlayer"));
  if (item.type === "result_change") {
    return t(item.action === "annul" ? "games.change.annulBy" : "games.change.correctBy", { name: actor });
  }
  if (item.type === "game_challenge") {
    return t("notifications.challenge.title", { name: actor });
  }
  if (item.type === "team_invitation") {
    return t("notifications.teamInvitation.title", {
      name: actor,
      team: escapeHtml(item.team?.name || "")
    });
  }
  if (item.type === "team_tournament_pairing") {
    return t("notifications.teamTournamentPairing.title", { tournament: escapeHtml(item.tournament?.name || "") });
  }
  return t("notifications.tournamentPairing.title", { tournament: escapeHtml(item.tournament?.name || "") });
}

function notificationMetadata(item) {
  if (item.type === "game_challenge" && item.venueMode) return escapeHtml(challengeFormat(item));
  if (['faq_submission','faq_reply','knowthykt_session'].includes(item.type)) return escapeHtml(item.excerpt || '');
  if (item.type === "studio_comment" || item.type === "studio_review") {
    const author = KTEntityLinks.player({ userId: item.authorId }, item.authorName || "");
    return [author, escapeHtml(item.excerpt || "")].filter(Boolean).join(" · ");
  }
  const parts = [];
  if (item.opponent?.name) parts.push(t("notifications.opponent", { name: KTEntityLinks.player({ userId: item.opponent.id }, item.opponent.name) }));
  if (item.opponentTeam?.name) parts.push(t("notifications.opponentTeam", { name: escapeHtml(item.opponentTeam.name) }));
  if (item.roundNumber) parts.push(t("notifications.round", { number: escapeHtml(item.roundNumber) }));
  const mission = item.mission?.critOp || item.mission?.name || (typeof item.mission === "string" ? item.mission : "");
  if (mission) parts.push(t("notifications.mission", { name: escapeHtml(mission) }));
  if (item.table?.number) parts.push(t("notifications.table", { number: escapeHtml(item.table.number) }));
  return parts.join(" · ");
}

function notificationItemMarkup(item, index) {
  const meta = notificationMetadata(item);
  return `
    <div class="notification-item ${item.unread ? "is-unread" : ""}">
      <button class="notification-item-icon" type="button" data-notification-item="${escapeHtml(item.id)}" aria-labelledby="notification-title-${index}">${notificationIcon(item.type)}</button>
      <span class="notification-item-copy">
        <span class="notification-item-title" id="notification-title-${index}">${notificationTitle(item)}</span>
        ${meta ? `<span class="notification-item-meta">${meta}</span>` : ""}
        <span class="notification-item-time">${escapeHtml(fmtDate(item.createdAt))} · ${t(item.unread ? "notifications.unread" : "notifications.read")}</span>
      </span>
    </div>`;
}

function renderNotificationControl() {
  const control = document.querySelector("[data-notification-control]");
  const button = document.querySelector("[data-notification-toggle]");
  const badge = document.querySelector("[data-notification-badge]");
  const panel = document.querySelector("[data-notification-panel]");
  if (!control || !button || !badge || !panel) return;

  control.hidden = !state.me;
  if (!state.me) {
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
    return;
  }

  const count = Math.max(0, Number(state.notificationsUnreadCount || 0));
  const label = count
    ? t("notifications.button.unread", { count })
    : t("notifications.button.label");
  button.setAttribute("aria-label", label);
  button.setAttribute("title", label);
  button.setAttribute("aria-expanded", String(state.notificationsOpen));
  badge.hidden = count === 0;
  badge.textContent = count > 99 ? "99+" : String(count);
  panel.hidden = !state.notificationsOpen;
  if (!state.notificationsOpen) return;

  let body;
  if (state.notificationsLoading && !state.notifications.length) {
    body = `<div class="notification-loading">${t("notifications.loading")}</div>`;
  } else if (state.notificationsError && !state.notifications.length) {
    body = `<div class="notification-error">${t("notifications.loadError")}<br><button class="small-button notification-retry" type="button" data-notification-retry>${t("notifications.retry")}</button></div>`;
  } else if (!state.notifications.length) {
    body = `<div class="notification-empty">${t("notifications.empty")}</div>`;
  } else {
    const errorNotice = state.notificationsError
      ? `<div class="notification-error">${t("notifications.loadError")}<br><button class="small-button notification-retry" type="button" data-notification-retry>${t("notifications.retry")}</button></div>`
      : "";
    body = `${errorNotice}<div class="notification-list">${state.notifications.slice(0, 5).map(notificationItemMarkup).join("")}</div>`;
  }
  panel.setAttribute("aria-label", t("notifications.title"));
  if (window.TGTV_LIVE.blocked(panel, document)) return;
  const markAllDisabled = state.notificationsMarkingRead || !count || !state.notificationsGeneratedAt;
  const readError = state.notificationsReadError
    ? `<div class="notification-error" role="alert">${t("notifications.readError")}</div>` : "";
  setLiveContent(panel, `<div class="notification-panel-header"><h2>${t("notifications.title")}</h2><button class="dialog-close-button notification-close" type="button" data-notification-close aria-label="${t("common.close")}">&times;</button><span class="field-help">${t("notifications.latestFive")}</span><button class="small-button notification-mark-all" type="button" data-notification-mark-all ${markAllDisabled ? "disabled" : ""} aria-busy="${Boolean(state.notificationsMarkingRead)}">${t(state.notificationsMarkingRead ? "notifications.markingRead" : "notifications.markAllRead")}</button></div>${readError}${body}`, true);
}

function resetNotifications() {
  notificationRequestId += 1;
  state.notifications = [];
  state.notificationsUnreadCount = 0;
  state.notificationsOpen = false;
  state.notificationsLoading = false;
  state.notificationsMarkingRead = false;
  state.notificationsReadError = false;
  state.notificationsError = "";
  state.notificationsGeneratedAt = null;
  if (notificationPollTimer) window.clearTimeout(notificationPollTimer);
  notificationPollTimer = null;
  renderNotificationControl();
}

function scheduleNotificationPoll() {
  if (notificationPollTimer) window.clearTimeout(notificationPollTimer);
  notificationPollTimer = null;
  if (!state.me || document.visibilityState === "hidden") return;
  notificationPollTimer = window.setTimeout(async () => {
    await loadNotifications();
  }, NOTIFICATION_POLL_INTERVAL_MS);
}

async function loadNotifications() {
  if (!state.me) {
    resetNotifications();
    return;
  }
  if (notificationPollTimer) window.clearTimeout(notificationPollTimer);
  notificationPollTimer = null;
  const requestId = ++notificationRequestId;
  state.notificationsLoading = true;
  state.notificationsError = "";
  renderNotificationControl();
  try {
    const data = await api("/api/notifications");
    if (requestId !== notificationRequestId) return;
    state.notifications = (data.items || []).slice(0, 5);
    state.notificationsUnreadCount = Number(data.unreadCount || 0);
    state.notificationsGeneratedAt = data.generatedAt || null;
  } catch (err) {
    if (requestId !== notificationRequestId) return;
    state.notificationsError = err.message;
  } finally {
    if (requestId === notificationRequestId) {
      state.notificationsLoading = false;
      renderNotificationControl();
      scheduleNotificationPoll();
    }
  }
}

function focusNotificationTarget(selector) {
  window.requestAnimationFrame(() => {
    const target = document.querySelector(selector);
    if (!target) return;
    target.classList.add("notification-target-highlight");
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.focus({ preventScroll: true });
    window.setTimeout(() => target.classList.remove("notification-target-highlight"), 2200);
  });
}

async function markAllNotificationsRead() {
  const viewerId = state.me?.id;
  const through = state.notificationsGeneratedAt;
  if (!viewerId || !through || state.notificationsMarkingRead || !state.notificationsUnreadCount) return;
  state.notificationsMarkingRead = true;
  state.notificationsReadError = false;
  renderNotificationControl();
  try {
    const result = await api("/api/notifications/read", { method: "POST", body: { through, expectedAccountId: viewerId } });
    if (state.me?.id !== viewerId) return;
    notificationRequestId += 1;
    state.notifications = state.notifications.map((item) => item.unread &&
      new Date(item.createdAt).getTime() <= new Date(result.lastSeenAt).getTime()
      ? { ...item, unread: false, readAt: result.lastSeenAt } : item);
    state.notificationsUnreadCount = state.notifications.filter((item) => item.unread).length;
    renderNotificationControl();
    await loadNotifications();
  } catch (err) {
    if (state.me?.id === viewerId) state.notificationsReadError = true;
  } finally {
    if (state.me?.id === viewerId) {
      state.notificationsMarkingRead = false;
      renderNotificationControl();
    }
  }
}

async function markNotificationRead(item) {
  const viewerId = state.me?.id;
  if (!viewerId) return false;
  const result = await api("/api/notifications/read", { method: "POST", body: { id: item.id, expectedAccountId: viewerId } });
  if (state.me?.id !== viewerId) return false;
  notificationRequestId += 1;
  state.notifications = state.notifications.map((candidate) => candidate.id === item.id
    ? { ...candidate, unread: false, readAt: result.readAt } : candidate);
  state.notificationsUnreadCount = state.notifications.filter((candidate) => candidate.unread).length;
  renderNotificationControl();
  await loadNotifications();
  return state.me?.id === viewerId;
}

function providerInvitationDestination(item) {
  const slug = item.provider?.slug || item.payload?.providerSlug;
  const id = item.sourceId ?? item.payload?.invitationId;
  if (!slug && typeof item.href === "string" &&
      /^(?:\/tournament)?#\/tournaments\/organizations\/[a-z0-9-]+(?:\?invitation=\d+)?$/i.test(item.href)) {
    return item.href.startsWith("#") ? "/tournament" + item.href : item.href;
  }
  const path = slug ? `/${encodeURIComponent(slug)}` : "";
  const query = /^\d+$/.test(String(id)) ? `?invitation=${id}` : "";
  return `/tournament#/tournaments/organizations${path}${query}`;
}

async function openNotificationItem(item) {
  if (item.unread && !await markNotificationRead(item)) return;
  state.notificationsOpen = false;
  renderNotificationControl();
  if (['faq_submission','faq_reply','knowthykt_session'].includes(item.type) && /^\/(?:faq|knowthykt)(?:[#?]|$)/.test(item.href || '')) {
    location.assign(item.href); return;
  }
  if (item.type === "studio_comment" && /^\/studio#\/library\/[0-9a-f-]{36}\/discussion\?comment=[0-9a-f-]{36}$/.test(item.href || "")) {
    location.href = item.href;
    return;
  }
  if (item.type === "studio_review" && /^\/studio#\/library\/[0-9a-f-]{36}\/reviews\?review=[0-9a-f-]{36}$/.test(item.href || "")) {
    location.href = item.href;
    return;
  }
  if (item.type === "tournament_provider_invitation") {
    pushAppLocation(providerInvitationDestination(item));
    await handleHashNavigation();
    return;
  }
  if (item.type === "table_game") {
    state.view = "games";
    state.gamesTab = "history";
    await loadGamesSection();
    syncAppHash();
    renderShell();
    return;
  }
  if (item.type === "tournament_started") {
    navigateToPublicTournament(item.tournament.slug, { tab: "matches", force: true });
    return;
  }
  if (item.type === "game_challenge") {
    await refresh();
    state.focusChallengeId = Number(item.sourceId);
    state.focusInvitationId = null;
    state.view = "play";
    state.teamProfile = null;
    syncAppHash();
    renderShell();
    const active = state.challenges.some((challenge) => challenge.id === state.focusChallengeId && challenge.status === "pending");
    if (!active) setMessage(t("notifications.unavailable"), true);
    return;
  }
  if (item.type === "team_invitation") {
    await loadTeamsDashboard();
    state.teamsTab = "mine";
    state.focusChallengeId = null;
    state.focusInvitationId = Number(item.sourceId);
    state.teamProfile = null;
    state.view = "teams";
    syncAppHash();
    renderShell();
    const active = (state.teamsDashboard?.incomingInvitations || []).some((invitation) => invitation.id === state.focusInvitationId);
    if (!active) setMessage(t("notifications.unavailable"), true);
    return;
  }

  const gameId = item.type === "tournament_pairing"
    ? `tournament-match-${item.sourceId}`
    : Number(item.gameId);
  const game = await loadGame(gameId);
  if (game === undefined) return;
  if (!game || !["open", "pending_confirmation", "completed"].includes(game.status)) {
    state.view = "games";
    state.gamesTab = "history";
    await loadGamesSection();
    syncAppHash();
    renderShell();
    setMessage(t("notifications.unavailable"), true);
    return;
  }
  if (item.type === "tournament_pairing") {
    state.selectedGameId = gameId;
    state.view = "gameDetail";
    state.focusChallengeId = null;
    state.focusInvitationId = null;
    syncAppHash();
    renderShell();
    return;
  }
  await openGameDetail(game.id);
}

function closeNotifications({ restoreFocus = false } = {}) {
  state.notificationsOpen = false;
  renderNotificationControl();
  if (restoreFocus) document.querySelector("[data-notification-toggle]")?.focus();
}

function wireNotificationControl() {
  document.querySelector("[data-notification-toggle]")?.addEventListener("click", async () => {
    state.notificationsOpen = !state.notificationsOpen;
    renderNotificationControl();
    if (state.notificationsOpen) await loadNotifications();
  });
  document.querySelector("[data-notification-backdrop]")?.addEventListener("click", () => closeNotifications());
  const panel = document.querySelector("[data-notification-panel]");
  if (panel) window.KTCompanion?.swipeToClose?.(panel, () => closeNotifications({ restoreFocus: true }));
  panel?.addEventListener("click", async (event) => {
    if (event.target.closest("[data-notification-close]")) {
      closeNotifications({ restoreFocus: true });
      return;
    }
    if (event.target.closest("[data-notification-mark-all]")) {
      await markAllNotificationsRead();
      return;
    }
    const retry = event.target.closest("[data-notification-retry]");
    if (retry) {
      await loadNotifications();
      return;
    }
    if (event.target.closest("a.entity-link")) return closeNotifications();
    const button = event.target.closest("[data-notification-item]");
    if (!button) return;
    const item = state.notifications.find((candidate) => candidate.id === button.dataset.notificationItem);
    if (!item) return;
    try {
      await openNotificationItem(item);
    } catch (err) {
      state.notificationsOpen = true;
      state.notificationsError = err.message;
      renderNotificationControl();
    }
  });
  document.addEventListener("click", (event) => {
    const control = document.querySelector("[data-notification-control]");
    if (!state.notificationsOpen || control?.contains(event.target)) return;
    closeNotifications();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !state.notificationsOpen) return;
    closeNotifications({ restoreFocus: true });
  });
  // Returning to the tab fires visibilitychange and focus together; one request answers both.
  let resumedAt = 0;
  const resume = () => {
    if (!state.me || Date.now() - resumedAt < 1000) return;
    resumedAt = Date.now();
    loadNotifications();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.me) resume();
    else scheduleNotificationPoll();
  });
  window.addEventListener("focus", resume);
  document.addEventListener("selectionchange", () => {
    if (state.notificationsOpen) renderNotificationControl();
  });
}


async function refresh({ awaitNotifications = true } = {}) {
  const data = await api("/api/me");
  state.me = data.user;
  window.KTCompanion?.setUser(state.me);
  state.hasAdmin = data.hasAdmin;
  // Before anything renders: every admin panel below is built synchronously and
  // expects the module to be there by then.
  if (canOpenAdministration()) await loadAdminUi();
  state.challenges = data.challenges || [];
  state.games = data.games || [];
  state.myStats = data.stats || null;
  state.teamPairings = data.teamPairings || [];
  if (!state.me) resetNotifications();
  else if (awaitNotifications) await loadNotifications();
  // The bell draws its own loading state and result, so the first screen does not wait for it.
  else loadNotifications().catch((err) => console.error(err));
}

// True while the first route is applied right after boot loaded the account.
let accountJustLoaded = false;

async function boot() {
  try {
    await refresh({ awaitNotifications: false });
    if (state.me && window.KTCompanion?.returnAfterLogin()) return;
    // state.users feeds the leaderboard and the invite list of a team page. Only
    // those first screens wait for it: a leaderboard route loads the page it shows,
    // and every other route receives the list in the background.
    const route = appRouteFromHash();
    const ownPage = route?.view === "top" && !["users", "teams"].includes(route.leaderboardTab);
    if (!tournamentSlugFromLocation() && (!route || playerTeamSlugFromLocation() || route.view === "teams")) await loadTop();
    else if (!ownPage) loadTop().catch(() => {});
    accountJustLoaded = true;
    try { await handleHashNavigation(); } finally { accountJustLoaded = false; }
  } catch (err) {
    const error = `<div class="loading" role="alert">${escapeHtml(err.message)}</div>`;
    const placeholder = app.querySelector(".app-skeleton");
    if (placeholder) placeholder.outerHTML = error;
    else app.innerHTML = error;
  }
}

function publicAppRoute(route) {
  if (!route || route.administrationContext || route.profileHistory) return false;
  if (route.view === "gameDetail") return !route.gameDetailMode;
  if (route.view === "games") return route.gamesTab !== "analytics" && !route.gameLogAdd;
  if (route.view === "challenge") return Number(route.selectedChallengeUserId) > 0;
  return ["top", "player", "games", "tournaments", "calendar", "teams", "statistics", "achievements", "documentation", "roster", "teamPairing"].includes(route.view);
}

function guestNeedsLogin(route = appRouteFromHash()) {
  return !state.me && (Boolean(route && !publicAppRoute(route)) ||
    ["login", "register"].includes(hashSegments()[0]) || Boolean(sharedChallengeTokenFromHash()));
}

function render() {
  renderNotificationControl();
  const tournamentSlug = tournamentSlugFromLocation();
  if (tournamentSlug) {
    renderPublicTournamentRoute(tournamentSlug);
    return;
  }
  leavePublicTournamentRoute();
  const playerTeamSlug = playerTeamSlugFromLocation();
  if (playerTeamSlug) {
    renderPlayerTeamRoute(playerTeamSlug);
    return;
  }
  if (appRouteFromHash()?.view === "roster") {
    openRosterProfile(appRouteFromHash().selectedRosterId, { navigate: false });
    return;
  }
  if (guestNeedsLogin()) { renderAuth(); return; }
  if (!state.me && !publicAppRoute({ view: state.view, selectedChallengeUserId: state.selectedChallengeUserId })) state.view = "top";
  renderShell();
  handleSharedChallengeHash();
}

wireStatisticsOrderEvents();
// A history step or a fragment change reports the same address twice, as popstate
// and then as hashchange. The route is loaded for the first of the pair.
let locationHandled = "", locationHandledAt = 0;
function handleLocationEvent(event) {
  const href = window.location.href, now = Date.now();
  if (event.type === "hashchange" && href === locationHandled && now - locationHandledAt < 100) return;
  locationHandled = href; locationHandledAt = now;
  handleHashNavigation();
}
window.addEventListener("hashchange", handleLocationEvent);
window.addEventListener("popstate", syncPublicCanonical);
window.addEventListener("popstate", handleLocationEvent);
document.addEventListener("click", rememberNavigationContext, true);
document.addEventListener("click", (event) => {
  const link = event.target.closest('a[href^="/tournament#/achievements/"], a[href^="/tournament#/administration/achievements/"]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || link.target || link.hasAttribute("download")) return;
  event.preventDefault();
  pushAppLocation(link.getAttribute("href"));
  handleHashNavigation();
});
window.addEventListener("pagehide", rememberNavigationContext);

let navigationRequestId = 0;

async function handleHashNavigation() {
  const requestId = ++navigationRequestId;
  try {
    const route = appRouteFromHash();
    // Keep existing bookmarks, but share the same path as the server and sitemap.
    if (window.location.pathname === "/tournament" && route?.view === "tournaments" && !route.administrationContext) {
      if (route.tournamentsTab === "leagues") {
        pushAppLocation(leaguePageUrl(route.leagueSlug, route.leagueTrack), { replace: true });
      } else if (route.tournamentsTab === "public") {
        pushAppLocation("/tournaments", { replace: true });
      }
    }
    state.administrationContext = Boolean(route?.administrationContext);
    if (state.administrationContext && !canOpenAdministration()) {
      if (!state.me) { renderAuth(); return; }
      throw new Error(adminLabel("Нет доступа к администрированию", "Administration access required"));
    }
    const context = currentNavigationEntry()?.context;
    restoreNavigationContext(context);
    const tournamentSlug = tournamentSlugFromLocation();
    const teamSlug = playerTeamSlugFromLocation();
    const initial = Boolean(app.querySelector(".app-skeleton"));
    if (tournamentSlug) {
      state.administrationContext = false;
      await renderPublicTournamentRoute(tournamentSlug, { force: true, initial });
    } else if (teamSlug) {
      state.administrationContext = false;
      leavePublicTournamentRoute();
      await renderPlayerTeamRoute(teamSlug, { force: true, initial });
    } else if (appRouteFromHash()?.view === "roster") {
      await openRosterProfile(appRouteFromHash().selectedRosterId, { navigate: false });
    } else if (guestNeedsLogin(route)) {
      renderAuth();
    } else {
      const routed = await applyAppRouteFromHash();
      if (!routed && !state.me) state.view = "top";
      if (requestId !== navigationRequestId) return;
      restoreNavigationContext(context);
      if (routed) renderShell();
      else render();
    }
    if (requestId === navigationRequestId && Number.isFinite(context?.scrollY)) {
      window.requestAnimationFrame(() => {
        if (requestId === navigationRequestId) window.scrollTo(0, context.scrollY);
      });
    } else if (requestId === navigationRequestId && (route?.selectedStatisticsTeam || route?.view === "player")) {
      window.scrollTo(0, 0);
    }
  } catch (err) {
    if (app.querySelector(".app-skeleton")) throw err;
    setMessage(err.message, true);
  }
}

function hashSegments() {
  const raw = String(window.location.hash || "").split("?")[0].replace(/^#\/?/, "").replace(/\/+$/, "");
  if (!raw) return [];
  return raw.split("/").filter(Boolean).map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return "";
    }
  });
}

function appRouteFromHash(routeSegments = null) {
  if (tournamentSlugFromLocation() || sharedChallengeTokenFromHash()) return null;
  const segments = routeSegments || hashSegments();
  if (!segments.length && !routeSegments && typeof window !== "undefined") {
    const [section, slug, extra] = pathSegments();
    if (section === "tournaments" && !slug) {
      const page = Number(new URLSearchParams(window.location.search).get("page"));
      return { view: "tournaments", tournamentsTab: "public", page: Number.isSafeInteger(page) && page > 0 ? page : 1 };
    }
    if (section === "history" && !slug) return { view: "tournaments", tournamentsTab: "archive" };
    if (section === "leagues" && !extra) {
      const track = new URLSearchParams(window.location.search).get("track");
      return { view: "tournaments", tournamentsTab: "leagues", leagueSlug: slug || "",
        leagueTrack: slug && ["solo", "org"].includes(track) ? track : null };
    }
  }
  if (!segments.length) return null;
  const [section, subroute, id] = segments;
  if (section === "administration") {
    if(subroute==="people" && segments.length===3 && ["players","teams","administrators"].includes(id))return {view:"administration",adminHubTab:"people",adminPeopleTab:id,administrationContext:true};
    if (segments.length <= 2 && [undefined, "overview", "tournaments", "people", "content"].includes(subroute)) {
      return { view: "administration", adminHubTab: subroute || "overview", ...(subroute === "people" ? {adminPeopleTab:"players"} : {}), administrationContext: true };
    }
    const nested = appRouteFromHash(segments.slice(1));
    return nested ? { ...nested, administrationContext: true } : null;
  }
  if ((section === "leaderboard" || section === "top") && subroute === "users") return { view: "administration", adminHubTab: "people", adminPeopleTab: "players", administrationContext: true };
  if (section === "teams" && subroute === "admin") return { view: "administration", adminHubTab: "people", adminPeopleTab: "teams", administrationContext: true };
  if (section === "achievements") return { view: "achievements", achievementCategory: subroute === "hall-of-fame" ? "title" : "achievement", selectedAchievementId: /^\d+$/.test(subroute || "") ? Number(subroute) : null };
  if (section === "rosters") {
    const rosterId = Number(subroute);
    return { view: "roster", selectedRosterId: Number.isSafeInteger(rosterId) && rosterId > 0 ? rosterId : null };
  }
  if (section === "documentation") return { view: "documentation", documentationPage: subroute || "" };
  if (section === 'calendar') return { view: 'calendar' };
  if (section === "mygames" || section === "matchmaking" || section === "play") {
    const challengeId = subroute === "challenge" ? Number(id) : null;
    return {
      view: "play",
      focusChallengeId: Number.isSafeInteger(challengeId) && challengeId > 0 ? challengeId : null
    };
  }
  if (section === "team-matches") {
    const matchId = Number(subroute);
    return {
      view: "teamPairing",
      selectedTeamMatchId: Number.isSafeInteger(matchId) && matchId > 0 ? matchId : null
    };
  }
  if (section === "leaderboard" || section === "top") {
    const venue = subroute === "teams" ? id : subroute;
    return {
      view: "top",
      leaderboardTab: ["users", "teams"].includes(subroute) ? subroute : "leaderboard",
      leaderboardVenue: ["tts", "irl"].includes(venue) ? venue : "combined",
      ...(segments.at(-2) === "season" && ratingSeasons.some(s => s.id === segments.at(-1) && s.startsAt &&
          !isPreviousEdition(s.startsAt) && (Date.parse(s.startsAt) < Date.parse(currentRatingSeason().startsAt) ||
            (subroute === "teams" && s.id === currentRatingSeason().id)))
        ? { leaderboardSeason: segments.at(-1) } : {})
    };
  }
  if (section === "games") {
    if (subroute === "game") return {
      view: "gameDetail", selectedGameId: Number(id),
      ...(segments[3] === "edit" ? { administrationContext: true } : {}),
      gameDetailMode: ["result", "edit", "review"].includes(segments[3]) ? segments[3] : ""
    };
    if (subroute === "tournament-match") {
      const matchId = Number(id);
      return {
        view: "gameDetail",
        selectedGameId: Number.isSafeInteger(matchId) && matchId > 0 ? `tournament-match-${matchId}` : null
      };
    }
    return { view: "games", gamesTab: ["sessions", "analytics", "all"].includes(subroute) ? subroute : "history",
      ...(subroute === "add" ? { gameLogAdd: true } : {}), ...(subroute === "sessions" ? { administrationContext: true } : {}) };
  }
  if (section === "tournaments") {
    if (subroute === "leagues") {
      const track = new URLSearchParams(String(window.location.hash || "").split("?")[1]).get("track");
      return { view: "tournaments", tournamentsTab: "leagues", leagueSlug: id || "",
        leagueTrack: id && ["solo", "org"].includes(track) ? track : null };
    }
    if (subroute === "organizations") {
      const invitation = new URLSearchParams(String(window.location.hash || "").split("?")[1]).get("invitation");
      return {
        view: "tournaments", tournamentsTab: "organizations", providerSlug: id || "",
        providerInvitationId: /^\d+$/.test(invitation || "") ? invitation : ""
      };
    }
    if (subroute === "admin") {
      if (!id) return { view: "administration", adminHubTab: "tournaments", administrationContext: true };
      return {
        administrationContext: true,
        view: "tournaments",
        tournamentsTab: "admin",
        adminTournamentMode: id === "create" ? "create" : id ? "detail" : "list",
        selectedTournamentId: id && id !== "create" ? Number(id) : null
      };
    }
    return { view: "tournaments", tournamentsTab: "public" };
  }
  if (section === "teams") {
    if (subroute === "archive") return { view: "teams", teamsTab: "archive", teamsArchiveId: id || "" };
    const invitationId = subroute === "invitation" ? Number(id) : null;
    return {
      view: "teams",
      teamsTab: subroute === "admin" ? "admin" : "mine",
      teamSlug: ["invitation", "admin"].includes(subroute) ? "" : subroute || "",
      focusInvitationId: Number.isSafeInteger(invitationId) && invitationId > 0 ? invitationId : null
    };
  }
  if (section === "stats" || section === "statistics") {
    const venue = ["tts", "irl"].includes(subroute) ? subroute : "combined";
    const [resource, team] = segments.slice(venue === "combined" ? 1 : 2);
    return {
      view: "statistics",
      statisticsVenue: venue,
      ...(resource === "team" && team ? { selectedStatisticsTeam: team } : {})
    };
  }
  if (section === "profile") return { view: "profile", ...(subroute === "history" && { profileHistory: true }) };
  if (section === "players") return { view: "player", selectedPlayerId: Number(subroute), ...(id === "history" && { profileHistory: true }) };
  if (section === "challenge") {
    const selectedChallengeUserId = Number(subroute);
    return {
      view: "challenge",
      selectedChallengeUserId: Number.isSafeInteger(selectedChallengeUserId) && selectedChallengeUserId > 0
        ? selectedChallengeUserId
        : null
    };
  }
  if (section === "feedback") return { view: "feedback" };
  return null;
}

async function applyAppRouteFromHash() {
  const route = appRouteFromHash();
  if (!route) return false;
  await applyAppRoute(route);
  if (state.administrationContext) syncAppHash({ replace: true });
  return true;
}

async function applyAppRoute(route) {
  state.administrationContext = Boolean(route.administrationContext);
  if (state.administrationContext) {
    if (!canOpenAdministration()) throw new Error(adminLabel("Нет доступа к администрированию", "Administration access required"));
    await loadAdminUi();
  }
  if (route.adminPeopleTab) state.adminPeopleTab = route.adminPeopleTab;
  state.adminPasswordReset = null;
  state.view = route.view;
  if (route.profileHistory) {
    state.profileTabUserId = route.selectedPlayerId || state.me?.id;
    state.profileTab = "history";
  } else if (["player", "profile"].includes(route.view) && state.profileTab === "history") state.profileTab = "activity";
  if (route.view === "achievements") { state.achievementCategory = route.achievementCategory; state.selectedAchievementId = route.selectedAchievementId; }
  if (route.view === "documentation") state.documentationPage = route.documentationPage || "";
  state.playerProfile = null;
  state.selectedGameId = null;
  state.gameDetailMode = route.view === "gameDetail" ? route.gameDetailMode || "" : "";
  state.selectedTeamMatchId = route.view === "teamPairing" ? Number(route.selectedTeamMatchId) : null;
  if (route.view !== "teamPairing") state.teamPairingDetail = null;
  state.focusChallengeId = route.view === "play" ? route.focusChallengeId || null : null;
  state.focusInvitationId = route.view === "teams" ? route.focusInvitationId || null : null;
  if (route.view !== "tournaments") {
    state.adminTournamentMode = "list";
    state.selectedTournamentId = null;
    state.adminTournamentDetail = null;
  }
  if (route.view === "challenge") {
    const selectedChallengeUserId = Number(route.selectedChallengeUserId);
    state.selectedChallengeUserId = Number.isSafeInteger(selectedChallengeUserId) && selectedChallengeUserId > 0
      ? selectedChallengeUserId
      : state.me?.id;
    state.challengeOpenedFromProfile = state.selectedChallengeUserId !== state.me?.id;
  } else {
    state.selectedChallengeUserId = null;
    state.challengeOpenedFromProfile = false;
  }
  if (route.view === "feedback") { state.feedbackMode = state.administrationContext ? "inbox" : "form"; if (state.administrationContext) await loadFeedback(); }
  if (route.view === "administration") {
    if (!canOpenAdministration()) throw new Error(adminLabel("Нет доступа к администрированию", "Administration access required"));
    state.adminHubTab = route.adminHubTab;
    await loadAdminUi();
    await adminUi().loadAdministration();
  } else if (route.view === "play") {
    // Returning from a result form must not wait for the next account refresh.
    renderShell();
    if (accountJustLoaded) accountJustLoaded = false;
    else await refresh();
  } else if (route.view === "teamPairing") {
    if (!state.selectedTeamMatchId) throw new Error(t("teams.pairing.notFound"));
    await loadTeamPairing(state.selectedTeamMatchId, { force: true });
  } else if (route.view === "top") {
    state.leaderboardTab = route.leaderboardTab === "users" && !state.me?.isAdmin ? "leaderboard" : route.leaderboardTab || "leaderboard";
    state.leaderboardVenue = route.leaderboardVenue || "combined";
    state.leaderboardSeason = route.leaderboardSeason || "";
    if (state.leaderboardSeason) return;
    if (state.leaderboardTab === "users") await adminUi().loadAdminUsers();
    else if (state.leaderboardTab === "teams") await loadTeamLeaderboard();
    else await loadTop();
  } else if (route.view === "games") {
    state.gamesTab = route.gamesTab === "sessions" && !state.me?.isAdmin ? "history" : route.gamesTab || "history";
    state.gameLogAdd = Boolean(route.gameLogAdd);
    await loadGamesSection();
    if (state.gameLogAdd) syncAppHash({ replace: true });
  } else if (route.view === "gameDetail") {
    state.selectedGameId = normalizedGameDetailId(route.selectedGameId);
    let game = getKnownGame(state.selectedGameId);
    // The live tournament preview can receive a score before the account's game list does.
    const scoreLink = ["result", "review"].includes(state.gameDetailMode);
    const ownChallenge = game?.sourceType === "challenge" && game.playerIds?.includes(state.me?.id);
    if (state.selectedGameId && (!game || ownChallenge || (scoreLink && !accountJustLoaded))) {
      const requestedId = state.selectedGameId;
      game = await loadGame(requestedId);
      if (game === undefined || state.view !== "gameDetail" || state.selectedGameId !== requestedId) return;
      state.selectedGameId = game?.id || state.selectedGameId;
    }
    if (scoreLink && (!game || (!state.administrationContext && game.sourceType === "tournament_match" &&
        KTMatchRules.currentTournamentMatch([game], state.me?.id)?.mode !== state.gameDetailMode))) {
      state.gameDetailMode = "";
    }
  } else if (route.view === "tournaments") {
    state.tournamentsTab = activeTournamentTab(route.tournamentsTab, canOpenAdministration());
    state.leagueSlug = route.leagueSlug || "";
    state.leagueTrack = route.leagueTrack || null;
    state.providerSlug = route.providerSlug || "";
    state.providerInvitationId = route.providerInvitationId || "";
    if (state.tournamentsTab === "admin") {
      state.tournamentSetupTab = "tournament";
      state.adminTournamentMode = route.adminTournamentMode || "list";
      state.selectedTournamentId = Number.isInteger(route.selectedTournamentId) && route.selectedTournamentId > 0
        ? route.selectedTournamentId
        : null;
      if (state.adminTournamentMode === "detail" && state.selectedTournamentId) state.tournamentInfoTab = "settings";
      state.adminTournamentDetail = null;
      await adminUi().loadTournamentAdmin();
    } else {
      state.adminTournamentMode = "list";
      state.selectedTournamentId = null;
      state.adminTournamentDetail = null;
      if (state.tournamentsTab === "public") {
        state.tournamentsPage = route.page || 1;
        await loadTournaments();
      } else if (state.tournamentsTab === "archive") await loadTournamentArchive();
    }
  } else if (route.view === "teams") {
    state.teamsTab = route.teamsTab === "archive" ? "archive" : state.me?.isAdmin ? route.teamsTab || "mine" : "mine";
    state.teamsArchiveId = route.teamsArchiveId || "";
    state.teamProfile = null;
    if (state.teamsTab === "archive" && state.teamsArchiveId) return;
    state.teamsScope = state.teamsTab === "archive" ? "archive" : "";
    state.teamsQuery = "";
    if (route.teamSlug) await loadPlayerTeam(route.teamSlug);
    else if (state.teamsTab === "admin") await adminUi().loadAdminTeams();
    else await loadTeamsDashboard();
  } else if (route.view === "statistics") {
    state.statisticsVenue = route.statisticsVenue || "combined";
    const team = route.selectedStatisticsTeam;
    const custom = KTCustomKillTeams.parse(team);
    state.selectedStatisticsTeam = custom ? team : validKillTeamName(team) || null;
    if (state.selectedStatisticsTeam) state.statisticsTab = custom ? "customTeams" : "teams";
    await loadStatisticsGames();
  } else if (route.view === "profile") {
    await loadChallengeProgress(state.me?.id);
  } else if (route.view === "player") {
    const selectedPlayerId = Number.isInteger(route.selectedPlayerId) && route.selectedPlayerId > 0 ? route.selectedPlayerId : state.me?.id;
    if (selectedPlayerId === state.me?.id) {
      state.view = "profile";
      state.playerProfile = null;
      await loadChallengeProgress(state.me?.id);
    } else {
      await loadPlayerProfile(selectedPlayerId);
    }
  } else if (route.view === "challenge") {
    const userId = state.selectedChallengeUserId || state.me?.id;
    if (!getKnownChallengeProgress(userId)) await loadChallengeProgress(userId);
  }
}

function appHashForState() {
  const screenHash = () => {
    if (state.view === 'calendar') return '#/calendar';
    if (state.view === "administration") return `#/administration/${state.adminHubTab || "overview"}${state.adminHubTab === "people" && ["teams","administrators"].includes(state.adminPeopleTab) ? "/"+state.adminPeopleTab : ""}`;
    if (state.view === "achievements") return state.selectedAchievementId ? `#/achievements/${state.selectedAchievementId}` : state.achievementCategory === "title" ? "#/achievements/hall-of-fame" : "#/achievements";
    if (state.view === "roster" && state.selectedRosterId) return `#/rosters/${state.selectedRosterId}`;
    if (state.view === "play") {
      return state.focusChallengeId
        ? `#/mygames/challenge/${encodeURIComponent(state.focusChallengeId)}`
        : "#/mygames";
    }
    if (state.view === "teamPairing" && state.selectedTeamMatchId) {
      return `#/team-matches/${encodeURIComponent(state.selectedTeamMatchId)}`;
    }
    if (state.view === "top") {
      if (state.leaderboardTab === "users") return "#/leaderboard/users";
      const tab = state.leaderboardTab === "teams" ? "/teams" : "";
      const venue = state.leaderboardVenue === "combined" ? "" : "/" + state.leaderboardVenue;
      const period = state.leaderboardSeason ? "/season/" + state.leaderboardSeason : "";
      return "#/leaderboard" + tab + venue + period;
    }
    if (state.view === "games") return state.gamesTab === "history" || !state.me && state.gamesTab !== "sessions" ? "#/games" : `#/games/${state.gamesTab}`;
    if (state.view === "gameDetail" && state.selectedGameId) {
      const tournamentMatchId = tournamentMatchIdFromGameId(state.selectedGameId);
      return tournamentMatchId
        ? `#/games/tournament-match/${encodeURIComponent(tournamentMatchId)}`
        : `#/games/game/${encodeURIComponent(state.selectedGameId)}${state.gameDetailMode ? `/${state.gameDetailMode}` : ""}`;
    }
    if (state.view === "tournaments") {
      if (state.tournamentsTab === "archive") return "#/tournaments/archive";
      if (state.tournamentsTab === "leagues") return leagueHash(state.leagueSlug, state.leagueTrack);
      if (state.tournamentsTab === "organizations") {
        const path = state.providerSlug ? `/${encodeURIComponent(state.providerSlug)}` : "";
        const query = state.providerInvitationId ? `?invitation=${encodeURIComponent(state.providerInvitationId)}` : "";
        return `#/tournaments/organizations${path}${query}`;
      }
      if (state.tournamentsTab === "admin") {
        if (state.adminTournamentMode === "create") return "#/tournaments/admin/create";
        if (state.selectedTournamentId) return `#/tournaments/admin/${encodeURIComponent(state.selectedTournamentId)}`;
        return "#/tournaments/admin";
      }
      return "#/tournaments";
    }
    if (state.view === "teams") {
      if (!state.teamProfile?.team && state.teamsTab === "archive") return "#/teams/archive" + (state.teamsArchiveId ? "/" + encodeURIComponent(state.teamsArchiveId) : "");
      if (state.focusInvitationId) return `#/teams/invitation/${encodeURIComponent(state.focusInvitationId)}`;
      return state.teamProfile?.team?.slug
        ? `#/teams/${encodeURIComponent(state.teamProfile.team.slug)}`
        : state.teamsTab === "admin" && state.me?.isAdmin ? "#/teams/admin" : "#/teams";
    }
    if (state.view === "statistics") {
      return statisticsHash(state.statisticsVenue, state.selectedStatisticsTeam);
    }
    const historySuffix = id => state.profileTab === "history" && state.profileTabUserId === id ? "/history" : "";
    if (state.view === "profile") return "#/profile" + historySuffix(state.me?.id);
    if (state.view === "player" && state.playerProfile?.user?.id) return `#/players/${encodeURIComponent(state.playerProfile.user.id)}` + historySuffix(state.playerProfile.user.id);
    if (state.view === "challenge") {
      return state.selectedChallengeUserId && state.selectedChallengeUserId !== state.me?.id
        ? `#/challenge/${encodeURIComponent(state.selectedChallengeUserId)}`
        : "#/challenge";
    }
    if (state.view === "feedback") return "#/feedback";
    if (state.view === "documentation") return state.documentationPage
      ? `#/documentation/${encodeURIComponent(state.documentationPage)}` : "#/documentation";
    return "";
  };
  const hash = screenHash();
  return state.administrationContext && state.view !== "administration" && hash
    ? hash.replace("#/", "#/administration/") : hash;
}

function syncAppHash(options = {}) {
  if (state.view === "tournaments" && state.adminTournamentMode === "detail" &&
      tournamentSlugFromPath() === state.adminTournamentDetail?.tournament?.slug) return;
  const hash = appHashForState();
  if (!hash) return;
  if (hash === "#/tournaments") return pushAppLocation(catalogPageUrl(state.tournamentsPage), options);
  if (hash.startsWith("#/tournaments/leagues")) return pushAppLocation(leaguePageUrl(state.leagueSlug, state.leagueTrack), options);
  if (hash === "#/tournaments/archive") return pushAppLocation("/history/" + (state.tournamentArchive?.search || ""), options);
  const fromPublicPage = /^\/(?:tournaments|teams|leagues|history)(?:\/|$)/.test(window.location.pathname);
  const url = fromPublicPage ? "/tournament" + hash : window.location.pathname + window.location.search + hash;
  pushAppLocation(url, options);
}

function navigationUrl() {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function currentNavigationEntry() {
  const entry = window.history.state?.tgtvNavigation;
  return entry?.url === navigationUrl() ? entry : null;
}

function navigationContextKeys() {
  return ["tournamentInfoTab", "tournamentSetupTab", "tournamentTableViews", "tournamentMatchViews", "teamTournamentStandingsTabs", "teamProfileTab", "teamProfileTabTeamId", "profileTab", "profileTabUserId", "profileStatistics", "statisticsTab",
    "teamsScope", "teamsQuery", "selectedStatisticsTeam", "selectedSeasonId", "statisticsApprovedOpsId", "statisticsTeamQuery", "statisticsFilters", "statisticsSort", "statisticsSorts", "statisticsTableViews",
    "gameFilters", "gameLog", "profileLog", "leaderboardPage", "teamLeaderboardPage", "adminUsersPage",
    "adminUsersQuery", "adminTeamsPage", "adminTeamsQuery", "teamsQuery", "challengeTab"];
}

function rememberNavigationContext() {
  const entry = currentNavigationEntry() || { url: navigationUrl(), previous: null };
  const context = Object.fromEntries(navigationContextKeys().map((key) => [key, state[key]]));
  const round = document.querySelector('[data-tournament-round-tab][aria-selected="true"]');
  context.tournamentRound = round?.dataset.tournamentRoundTab || entry.context?.tournamentRound || null;
  context.scrollY = window.scrollY;
  window.history.replaceState({ ...window.history.state, tgtvNavigation: { ...entry, context } }, "");
}

function restoreNavigationContext(context) {
  if (!context) return;
  for (const key of navigationContextKeys()) {
    if (Object.hasOwn(context, key)) state[key] = context[key];
  }
}

function syncPublicCanonical() {
  const link = document.querySelector('link[rel="canonical"]');
  if (!link) return;
  const { pathname, search } = window.location;
  const params = new URLSearchParams(search);
  const page = Number(params.get("page"));
  const event = pathname === "/history/" && params.get("event");
  const path = event ? "/history/?event=" + encodeURIComponent(event)
    : pathname === "/tournaments" && Number.isSafeInteger(page) ? catalogPageUrl(page) : pathname;
  const href = new URL(path, link.href).href;
  link.href = href;
  const og = document.querySelector('meta[property="og:url"]');
  if (og) og.content = href;
}

function pushAppLocation(url, options = {}) {
  const target = new URL(url, window.location.href);
  if (target.origin !== window.location.origin) return;
  const targetUrl = `${target.pathname}${target.search}${target.hash}`;
  if (targetUrl === navigationUrl()) return;
  const current = currentNavigationEntry() || { url: navigationUrl(), previous: null, context: {} };
  // Click capture saves the old screen before its handler changes application state.
  window.history.replaceState({ ...window.history.state, tgtvNavigation: current }, "");
  const entry = { url: targetUrl, previous: options.replace ? current.previous : current.url, context: {} };
  if (options.replace) window.history.replaceState({ tgtvNavigation: entry }, "", targetUrl);
  else window.history.pushState({ tgtvNavigation: entry }, "", targetUrl);
  syncPublicCanonical();
}

function navigateBack(fallback = "/tournament#/mygames", options = {}) {
  const replaceDestination = (url) => {
    if (options.tournamentTab) state.tournamentInfoTab = options.tournamentTab;
    pushAppLocation(url, { replace: true });
    const entry = currentNavigationEntry();
    if (entry && entry.previous === entry.url) {
      window.history.replaceState({ ...window.history.state, tgtvNavigation: { ...entry, previous: null } }, "");
    }
    return handleHashNavigation();
  };
  const current = currentNavigationEntry();
  if (current?.previous && current.previous !== current.url) {
    const from = navigationUrl();
    window.history.back();
    // Restored or duplicate browser entries can leave Back on the same URL.
    window.setTimeout(() => {
      if (navigationUrl() === from) replaceDestination(current.previous);
    }, 250);
    return;
  }
  return replaceDestination(fallback);
}

function gameBackFallback(game) {
  const teamMatchId = gameTeamMatchId(game);
  if (state.administrationContext) {
    if (teamMatchId) return `/tournament#/administration/team-matches/${teamMatchId}`;
    if (game.tournament?.id) return `/tournament#/administration/tournaments/admin/${game.tournament.id}`;
    return "/tournament#/administration/games/sessions";
  }
  if (teamMatchId) return `/tournament#/team-matches/${teamMatchId}`;
  if (game.tournament?.slug) return tournamentPublicPath(game.tournament.slug);
  return "/tournament#/games";
}

function gameTeamMatchId(game) {
  return game.teamMatch?.id || game.teamTournamentGame?.teamMatchId ||
    (game.sourceType === "team_match_game" ? game.sourceId : null);
}

function pathSegments() {
  const raw = String(window.location.pathname || "/").replace(/^\/+|\/+$/g, "");
  if (!raw) return [];
  return raw.split("/").filter(Boolean).map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return "";
    }
  });
}

function sharedChallengeTokenFromHash() {
  const match = String(window.location.hash || "").match(/^#challenge\/([^/?#]+)/);
  if (!match) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return "";
  }
}

function tournamentSlugFromHash() {
  const segments = hashSegments();
  if (segments.length !== 2 || segments[0] !== "tournaments" || ["admin", "leagues", "organizations"].includes(segments[1])) return "";
  return segments[1] || "";
}

function tournamentSlugFromPath() {
  const segments = pathSegments();
  if (segments.length !== 2 || segments[0] !== "tournaments" || segments[1] === "admin") return "";
  return segments[1] || "";
}

function tournamentPublicPath(slug) {
  return `/tournaments/${encodeURIComponent(slug || "")}`;
}

function tournamentSlugFromLocation() {
  const pathSlug = tournamentSlugFromPath();
  if (pathSlug) return pathSlug;
  const hashSlug = tournamentSlugFromHash();
  if (hashSlug) {
    pushAppLocation(`${tournamentPublicPath(hashSlug)}${window.location.search}`, { replace: true });
    return hashSlug;
  }
  return "";
}

function playerTeamSlugFromPath() {
  const segments = pathSegments();
  return segments.length === 2 && segments[0] === "teams" ? segments[1] || "" : "";
}

function playerTeamSlugFromLocation() {
  return playerTeamSlugFromPath();
}

function playerTeamPublicPath(slug) {
  return `/teams/${encodeURIComponent(slug || "")}`;
}

function leavePublicTournamentRoute() {
  publicTournamentRequestId += 1;
  liveRefresh.invalidate();
}

function stopTeamPairingPoll() {
  liveRefresh.invalidate();
}

function isCurrentPublicTournamentRoute(slug) {
  return tournamentSlugFromLocation() === String(slug || "");
}

function teamPairingSubmissionPending() {
  return teamPairingMutationPending || Boolean(document.querySelector('[data-team-pairing-form] [type="submit"]:disabled, [data-team-pairing-form] [data-combo].open, [data-team-pair-action="roll"]:disabled, [data-team-match-undo]:disabled, [data-team-match-reset]:disabled, [data-team-pairings-override] [type="submit"]:disabled, [data-team-pairings-override] [data-combo].open'));
}

function preserveTeamPairingDrafts() {
  const logPositions = [...document.querySelectorAll("[data-team-pairing-log-list]")].map(list => ({ top: list.scrollTop, height: list.scrollHeight }));
  const expandedDetails = new Set([...document.querySelectorAll("[data-team-pairing-details][open]")]
    .map((details) => details.dataset.teamPairingDetails));
  const key = (form) => `${form.dataset.teamMatchId || form.dataset.teamPairingsOverride}:${form.dataset.teamPairingForm || "override"}:${form.dataset.kind || ""}:${form.dataset.side || ""}:${form.dataset.step || form.dataset.rollRound || form.dataset.pairingPhase || ""}`;
  const drafts = new Map([...document.querySelectorAll("[data-team-pairing-form], [data-team-pairings-override]")].map((form) =>
    [key(form), [...form.querySelectorAll("select[name], input[name]")].map((input) => [input.name, input.value])]));
  return () => {
    document.querySelectorAll("[data-team-pairing-log-list]").forEach((list, index) => {
      const saved = logPositions[index];
      if (saved) list.scrollTop = saved.top > 0 ? saved.top + list.scrollHeight - saved.height : 0;
    });
    document.querySelectorAll("[data-team-pairing-details]").forEach((details) => {
      details.open = expandedDetails.has(details.dataset.teamPairingDetails);
    });
    document.querySelectorAll("[data-team-pairing-form], [data-team-pairings-override]").forEach((form) => {
      for (const [name, value] of drafts.get(key(form)) || []) {
        const select = form.elements.namedItem(name);
        if (select && (!select.options || [...select.options].some((option) => option.value === value))) {
          select.value = value;
          if (select.options) syncUserSelect(select, true);
        }
      }
      if (form.dataset.teamPairingForm === "manual" || form.dataset.wtcDoubles) syncCaptainMatchupChoices(form);
    });
  };
}

function isCurrentTeamPairingRoute(matchId) {
  const rawSegments = hashSegments();
  const segments = rawSegments[0] === "administration" ? rawSegments.slice(1) : rawSegments;
  return segments[0] === "team-matches" && Number(segments[1]) === Number(matchId) &&
    state.view === "teamPairing" && Number(state.selectedTeamMatchId) === Number(matchId);
}

async function loadTeamPairing(matchId, options = {}) {
  const id = Number(matchId);
  if (!options.force && state.teamPairingDetail?.teamMatch?.id === id) return state.teamPairingDetail;
  const requestId = ++teamPairingRequestId;
  const data = await api(`/api/team-matches/${encodeURIComponent(id)}`);
  if (requestId !== teamPairingRequestId) return null;
  state.teamPairingDetail = data;
  state.selectedTeamMatchId = id;
  return data;
}

async function openTeamPairing(matchId) {
  const id = Number(matchId);
  if (!Number.isSafeInteger(id) || id < 1) return;
  if (state.publicTournamentDetail?.management && state.me && canManageTournamentUi(state.publicTournamentDetail.tournament) &&
      tournamentSlugFromLocation() === state.publicTournamentDetail.tournament.slug) state.administrationContext = true;
  state.view = "teamPairing";
  state.selectedTeamMatchId = id;
  state.teamPairingDetail = null;
  state.focusChallengeId = null;
  syncAppHash();
  renderShell();
  try {
    await loadTeamPairing(id, { force: true });
    if (isCurrentTeamPairingRoute(id)) {
      renderShell();
    }
  } catch (err) {
    if (isCurrentTeamPairingRoute(id)) setMessage(err.message, true);
  }
}

function navigateToPlayerTeam(slug) {
  if (!slug) return;
  if (state.administrationContext) {
    pushAppLocation('/tournament#/administration/teams/' + encodeURIComponent(slug));
    return handleHashNavigation();
  }
  pushAppLocation(playerTeamPublicPath(slug));
  leavePublicTournamentRoute();
  renderPlayerTeamRoute(slug, { force: true });
}

function clearPlayerTeamRoute() {
  if (playerTeamSlugFromLocation()) window.history.replaceState(null, "", `/tournament${window.location.search}`);
}

function navigateToPublicTournament(slug, options = {}) {
  if (!slug) return;
  state.administrationContext = false;
  state.tournamentInfoTab = options.tab || "";
  pushAppLocation(tournamentPublicPath(slug));
  renderPublicTournamentRoute(slug, options);
}

function clearSharedChallengeHash() {
  if (!String(window.location.hash || "").startsWith("#challenge/")) return;
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
}

function getKnownPublicTournament(slug) {
  const data = state.publicTournamentDetail;
  if (data?.tournament?.slug !== String(slug || "")) return null;
  return Boolean(data.management) === Boolean(state.me && data.tournament.viewer?.canAdmin !== false && canManageTournamentUi(data.tournament)) ? data : null;
}

async function loadPublicTournament(slug, options = {}) {
  const { force = false } = options;
  if (!force) {
    const cached = getKnownPublicTournament(slug);
    if (cached) return cached;
  }
  const data = await api(`/api/tournaments/${encodeURIComponent(slug)}`);
  if (!state.me || data.tournament?.viewer?.canAdmin === false || !canManageTournamentUi(data.tournament)) return data;
  if (!await loadAdminUi()) throw new Error(t("common.requestFailed"));
  return { ...await api(`/api/admin/tournaments/${data.tournament.id}`), management: true };
}

async function renderPublicTournamentRoute(slug, options = {}) {
  if (!isCurrentPublicTournamentRoute(slug)) return;
  const { force = false } = options;
  const requestId = ++publicTournamentRequestId;
  const cached = force ? null : getKnownPublicTournament(slug);
  try {
    if (!cached && !options.initial) publicTournamentContainer().innerHTML = `<div class="loading">${t("tournaments.loading")}</div>`;
    const data = cached || await loadPublicTournament(slug, { force });
    if (requestId !== publicTournamentRequestId || !isCurrentPublicTournamentRoute(slug)) return;
    if (data.management) {
      if (window.location.hash === "#settings" || window.location.hash === "#registration-fields") {
        state.tournamentInfoTab = "settings";
        if (window.location.hash === "#registration-fields") state.tournamentSetupTab = "registration";
      } else if (window.location.hash === "#participants") {
        state.tournamentInfoTab = "participants";
      }
    }
    if (window.location.hash === "#my-registration") state.tournamentInfoTab = "my-registration";
    if (window.location.hash === "#waitlist") state.tournamentInfoTab = "waitlist";
    if (window.location.hash === "#matches") state.tournamentInfoTab = "matches";
    renderPublicTournament(data);
  } catch (err) {
    if (requestId !== publicTournamentRequestId || !isCurrentPublicTournamentRoute(slug)) return;
    state.publicTournamentDetail = null;
    const missing = err.status === 404 && err.requestPath === `/api/tournaments/${encodeURIComponent(slug)}`;
    if (!missing) console.error("Could not display tournament", err);
    publicTournamentContainer().innerHTML = `
      <div class="public-tournament-layout ${state.me ? "embedded-public-tournament" : ""}">
        <section class="card panel public-tournament-shell">
          <div class="panel-header">
            <div>
              <h2>${t(missing ? "tournaments.notFound.title" : "tournaments.loadError")}</h2>
              ${missing ? "" : `<p class="muted">${t("tournaments.reloadHint")}</p>`}
            </div>
            ${state.me ? "" : `
              <div class="row-actions">
                <button class="small-button" data-public-login>${t("auth.tab.signIn")}</button>
              </div>
            `}
          </div>
        </section>
      </div>
    `;
    wirePublicTournamentNav();
  }
}

function publicTournamentContainer(data = null) {
  const admin = Boolean(data?.management && state.me && canManageTournamentUi(data.tournament));
  const shouldRenderShell = state.view !== "tournaments" || !document.querySelector("[data-content]");
  state.view = "tournaments";
  state.administrationContext = false;
  state.tournamentsTab = admin ? "admin" : "public";
  state.adminTournamentMode = admin ? "detail" : "list";
  state.selectedTournamentId = admin ? data.tournament.id : null;
  state.adminTournamentDetail = admin ? data : null;
  if (shouldRenderShell) renderShell();
  return document.querySelector("[data-content]");
}

function leagueHash(slug, track) {
  const path = slug ? `/${encodeURIComponent(slug)}` : "";
  const query = slug && ["solo", "org"].includes(track) ? `?track=${track}` : "";
  return `#/tournaments/leagues${path}${query}`;
}

function catalogPageUrl(page) {
  return page > 1 ? `/tournaments?page=${page}` : "/tournaments";
}

function leaguePageUrl(slug, track) {
  if (!slug) return "/leagues";
  const query = ["solo", "org"].includes(track) ? `?track=${track}` : "";
  return `/leagues/${encodeURIComponent(slug)}${query}`;
}

function leagueResultsActions(leagues = []) {
  if (!leagues.length) return "";
  const label = adminLabel("Итоги лиги", "League standings");
  const link = (league, title) => `<a class="small-button" data-app-link data-app-route href="${escapeHtml(leaguePageUrl(league.slug, league.track))}">${escapeHtml(title)}</a>`;
  if (leagues.length === 1) return link(leagues[0], label);
  return `<details class="league-results-menu"><summary class="small-button">${label}</summary><div>${leagues.map(league => link(league, league.name)).join("")}</div></details>`;
}

function renderPublicTournament(data, live = false, registrationSaved = false) {
  const tournament = data.tournament || {};
  const admin = Boolean(data.management && state.me && canManageTournamentUi(tournament));
  state.publicTournamentDetail = data;
  const container = publicTournamentContainer(data);
  const workflow = admin ? adminUi().adminTournamentWorkflow(data) : "";
  const registration = tournament.participantMode !== "team" && tournament.viewer?.participantId && canOpenMyRegistration(data) && !tournament.startedAt;
  const editButton = (registration ? "" : tournamentCheckInButton(tournament)) +
    (state.tournamentInfoTab === "settings" ? "" : tournamentEditButton(tournament, !workflow));
  setLiveContent(container, `
    <div data-live-view="tournament" class="public-tournament-layout ${state.me ? "embedded-public-tournament" : ""}">
      ${tournamentInfoPanel(data, { publicRoute: true, admin, showBack: true, workflow,
        actions: leagueResultsActions(tournament.leagues) + (admin ? adminUi().adminTournamentMenu(data, editButton) : editButton),
        tabActions: admin ? (tab) => adminUi().adminTournamentActionButtons(data, tab) : null,
        extraActions: state.me ? publicTournamentViewerActions(data) : `
          <button class="small-button" data-public-login>${t("auth.tab.signIn")}</button>
          <button class="primary-button" data-public-register>${t("auth.action.register")}</button>`
      })}
    </div>
  `, live);
  wirePublicTournamentNav(data, { admin });
  const registrationPanel = container.querySelector("[data-my-registration]");
  if (registrationPanel) wireMyRegistration(registrationPanel, data.tournament, registrationSaved);
  scopeAdministrationLinks(document.querySelector("[data-content]"));
  liveRefresh.schedule();
}

function publicTournamentViewerActions(data) {
  const tournament = data.tournament || {};
  const viewer = tournament.viewer || {};
  const limit = tournamentParticipantLimit(tournament);
  const full = limit > 0 && tournamentRegistrationCount(data) >= limit;
  const canJoin = tournament.status === "registration_open" && !(Date.parse(tournament.registrationDeadline) <= Date.now());
  const queue = tournament.waitlistEnabled && tournament.registrationLimit && (full || data.waitlist?.length);
  if (!state.me) return "";
  if (viewer.waitlistId) {
    const open = viewer.waitlistOpen;
    return `<section class="registration-summary">
      <strong role="status">${open ? t("tournaments.waitlist.position", { position: viewer.waitlistPosition }) : t("tournaments.waitlist.ended")}</strong>
      ${open ? `<div class="row-actions">
        ${canOpenMyRegistration(data) && state.tournamentInfoTab !== "my-registration" ? `<button type="button" class="small-button" data-tournament-info-tab="my-registration" data-focus-registration>${t("tournaments.registration.manage")}</button>` : ""}
        ${viewer.canWithdrawWaitlist ? `<button type="button" class="danger-button" data-waitlist-remove="${viewer.waitlistId}">${t("tournaments.waitlist.leave")}</button>` : ""}
      </div>` : ""}
    </section>`;
  }
  if (tournament.participantMode === "team") {
    const mine = (data.rosters || []).filter((item) =>
      (item.members || []).some((member) => !member.endedAt && member.userId === state.me?.id));
    const roster = mine.find((item) => item.status !== "withdrawn");
    // A withdrawn roster still owns its players: the tournament allows a player
    // one active roster slot, so re-registering means deleting the old one first.
    const withdrawn = mine.find((item) => item.status === "withdrawn");
    const preStart = ["draft", "registration_open", "registration_closed"].includes(tournament.status);
    const canManage = (item) => {
      const team = (data.viewerTeams || []).find((candidate) => candidate.id === item.teamId);
      const membership = (team?.members || []).find((candidate) => candidate.userId === state.me?.id && !candidate.endedAt);
      return item.captainUserId === state.me?.id || membership?.role === "leader";
    };
    if (!roster) {
      const clear = withdrawn && preStart && canManage(withdrawn)
        ? `<button class="danger-button" data-public-team-roster-delete="${withdrawn.id}">${t("teams.tournament.delete")}</button>`
        : "";
      const join = canJoin
        ? `<button class="primary-button" data-public-tournament-join="${tournament.id}" ${full && !queue ? "disabled" : ""}>${t(queue ? "tournaments.waitlist.join" : full ? "tournaments.registration.full" : "teams.tournament.register")}</button>`
        : "";
      return `${join}${clear}`;
    }
    if (preStart && canManage(roster)) {
      return `<button class="small-button" data-public-team-roster-edit="${roster.id}">${t("teams.tournament.edit")}</button><button class="danger-button" data-public-team-roster-withdraw="${roster.id}">${t("teams.tournament.withdraw")}</button><button class="danger-button" data-public-team-roster-delete="${roster.id}">${t("teams.tournament.delete")}</button>`;
    }
    return "";
  }
  if (!viewer.participantId && canJoin) {
    return `<button class="primary-button" data-public-tournament-join="${tournament.id}" ${full && !queue ? "disabled" : ""}>${t(queue ? "tournaments.waitlist.join" : full ? "tournaments.registration.full" : "tournaments.action.join")}</button>`;
  }
  if (viewer.participantId && ["draft", "registration_open", "registration_closed"].includes(tournament.status)) {
    const participant = data.participants?.find(player => player.id === viewer.participantId);
    const faction = participant && !participant.factionHidden ? tournamentFactionsMarkup(participant) : "";
    const checkIn = tournamentCheckInButton(tournament);
    return `<section class="registration-summary">
      <strong role="status">${t("tournaments.registration.joined")}${faction ? " · " + faction : ""}</strong>
      ${checkIn ? `<p data-arrival-hint ${tournament.myCheckIn ? "hidden" : ""}>${t(tournament.venueMode === "irl" ? "tournaments.registration.onArrival" : "tournaments.registration.online")}</p>` : ""}
      <div class="row-actions">
        ${checkIn}
        ${state.tournamentInfoTab !== "my-registration" ? `<button type="button" class="small-button" data-tournament-info-tab="my-registration" data-focus-registration>${t("tournaments.registration.manage")}</button>` : ""}
        <button type="button" class="danger-button" data-public-tournament-withdraw="${tournament.id}">${t("tournaments.action.withdraw")}</button>
      </div>
    </section>`;
  }
  return "";
}

function tournamentCheckInButton(tournament) {
  if (!tournament?.checkInEnabled || typeof tournament.myCheckIn !== "boolean" ||
      !["registration_closed", "in_progress"].includes(tournament.status)) return "";
  const checked = tournament.myCheckIn;
  return `<button type="button" class="small-button tournament-check-in" data-my-check-in="${tournament.id}"
    aria-pressed="${checked}" title="${t(checked ? "tournaments.undoCheckIn" : "tournaments.checkIn")}">${t(checked ? "tournaments.checkedIn" : "tournaments.checkIn")}</button>`;
}

function tournamentCheckInPlayers(data) {
  if (!["registration_closed", "in_progress", "completed"].includes(data.tournament.status)) return [];
  const entries = data.tournament.participantMode === "team"
    ? (data.rosters || []).flatMap(activeRosterMembersForUi) : data.participants || [];
  return entries.filter(player => typeof player.checkedIn === "boolean");
}

function tournamentCheckInCount(players) {
  return t("admin.players.checkedInCount", { count: players.filter(p => p.checkedIn).length, total: players.length });
}

function wireTournamentCheckIns(root, data) {
  const players = data ? tournamentCheckInPlayers(data) : [];
  const controls = new Map(players.map(p => [p.id, p]));
  async function save(id, checkedIn, player) {
    const mine = !player || player.userId === state.me.id;
    const member = player || players.find(p => p.userId === state.me.id);
    const section = data?.tournament.participantMode === "team" ? "roster-members" : "participants";
    const path = player ? `/api/admin/tournaments/${id}/${section}/${player.id}/check-in` : `/api/tournaments/${id}/check-in`;
    const boxes = member ? root.querySelectorAll(`[data-check-in-entry="${member.id}"]`) : [];
    const buttons = mine ? root.querySelectorAll(`[data-my-check-in="${id}"]`) : [];
    const pending = [...boxes, ...buttons];
    for (const control of pending) control.disabled = true;
    try {
      const body = player ? { checkedIn, expectedUserId: player.userId ?? null } : { checkedIn };
      const result = await api(path, { method: "PATCH", body });
      if (member && result.id === member.id) {
        member.checkedIn = result.checkedIn;
        for (const count of root.querySelectorAll("[data-check-in-count]")) count.textContent = tournamentCheckInCount(players);
      }
      if (mine) {
        // A tournament can appear both in My tournaments and the main list.
        if (data) data.tournament.myCheckIn = result.checkedIn;
        else if (state.publicTournamentDetail?.tournament?.id === id) state.publicTournamentDetail = null;
        for (const list of [state.tournaments, state.myTournaments, state.adminTournaments]) {
          const event = list?.find(item => item.id === id);
          if (event) event.myCheckIn = result.checkedIn;
        }
        for (const button of buttons) {
          button.setAttribute("aria-pressed", String(result.checkedIn));
          const hint = button.closest(".registration-summary")?.querySelector("[data-arrival-hint]");
          if (hint) hint.hidden = result.checkedIn;
          button.title = t(result.checkedIn ? "tournaments.undoCheckIn" : "tournaments.checkIn");
          button.textContent = t(result.checkedIn ? "tournaments.checkedIn" : "tournaments.checkIn");
        }
      }
    } catch (err) {
      window.alert(err.message);
    } finally {
      for (const box of boxes) {
        box.checked = member.checkedIn;
        box.closest("[data-participant-list]")?.dispatchEvent(new Event("attendance-updated"));
      }
      for (const control of pending) control.disabled = false;
    }
  }
  root.querySelectorAll("[data-my-check-in]").forEach(button => {
    onLive(button, "click", () => save(Number(button.dataset.myCheckIn), button.getAttribute("aria-pressed") !== "true"));
  });
  root.querySelectorAll("[data-check-in-entry]").forEach(input => {
    const player = controls.get(Number(input.dataset.checkInEntry));
    if (!player) return;
    input.checked = player.checkedIn;
    onLive(input, "change", () => save(data.tournament.id, input.checked, player));
  });
}

function tournamentEditButton(tournament, primary = false) {
  const id = Number(tournament?.id);
  if (tournament?.viewer?.canAdmin === false || !canManageTournamentUi(id) || !Number.isSafeInteger(id) || id < 1) return "";
  const href = tournament.slug ? `${tournamentPublicPath(tournament.slug)}#settings` : `/tournament#/tournaments/admin/${id}`;
  return `<a href="${href}" data-app-link class="${primary ? "primary-button" : "small-button"}" data-tournament-edit="${id}">${t("admin.workflow.settings")}</a>`;
}

async function openTournamentEditor(tournamentId) {
  const id = Number(tournamentId);
  if (!canManageTournamentUi(id) || !Number.isSafeInteger(id) || id < 1) return;
  const origin = navigationUrl();
  if (!await loadAdminUi()) throw new Error(t("common.requestFailed"));
  const data = await api(`/api/admin/tournaments/${id}`);
  if (origin !== navigationUrl()) return;
  leavePublicTournamentRoute();
  Object.assign(state, {
    view: "tournaments",
    tournamentsTab: "admin",
    adminTournamentMode: "detail",
    administrationContext: false,
    selectedTournamentId: id,
    adminTournamentDetail: data,
    tournamentInfoTab: "settings",
    tournamentSetupTab: "tournament"
  });
  if (tournamentSlugFromLocation() !== data.tournament.slug) pushAppLocation(tournamentPublicPath(data.tournament.slug));
  renderPublicTournament({ ...data, management: true });
  rememberNavigationContext();
  window.scrollTo(0, 0);
}

function wireTournamentEditButtons(root = document) {
  root.querySelectorAll("[data-tournament-edit]").forEach((button) => {
    onLive(button, "click", async () => {
      button.disabled = true;
      try {
        await openTournamentEditor(button.dataset.tournamentEdit);
      } catch (err) {
        setMessage(err.message, true);
      } finally {
        if (button.isConnected) button.disabled = false;
      }
    });
  });
}

function tournamentRegistrationFieldsHtml(tournament, answers = {}, readOnly = false) {
  return (tournament.registrationFields || []).filter(field => field.visible).map(field => {
    const value = answers[field.id];
    const key = escapeHtml(field.id);
    const id = `tournament-registration-answer-${key}`;
    const hintId = `tournament-registration-hint-${key}`;
    const hint = field.hint ? `<p class="field-help" id="${hintId}">${escapeHtml(field.hint)}</p>` : "";
    const attributes = `id="${id}" name="${id}" data-registration-answer="${key}"`
      + (readOnly ? " disabled" : "")
      + (field.required ? " required" : "")
      + (hint ? ` aria-describedby="${hintId}"` : "");
    const title = escapeHtml(field.title) + (field.required ? ` <small>(${t("tournaments.registration.required")})</small>` : "");
    if (field.type === "checkbox") {
      return `<div class="field"><label class="checkbox-line" for="${id}"><input type="checkbox" ${attributes} ${value === true ? "checked" : ""}><span>${title}</span></label>${hint}</div>`;
    }
    let control;
    if (field.type === "select") {
      const options = field.choices.map(choice => `<option value="${escapeHtml(choice)}" ${choice === value ? "selected" : ""}>${escapeHtml(choice)}</option>`).join("");
      control = `<select ${attributes}><option value="">${t("common.chooseFromList")}</option>${options}</select>`;
    } else if (field.type === "textarea") {
      control = `<textarea ${attributes} rows="3" maxlength="4000">${escapeHtml(value ?? "")}</textarea>`;
    } else {
      control = `<input type="text" ${attributes} maxlength="500" value="${escapeHtml(value ?? "")}">`;
    }
    return `<div class="field"><label for="${id}">${title}</label>${control}${hint}</div>`;
  }).join("");
}

function myRegistrationTitle() {
  return adminLabel("Моя регистрация", "My registration");
}

function canOpenMyRegistration(data) {
  const tournament = data.tournament;
  if (!state.me) return false;
  const live = tournament.status === "in_progress" && tournament.swapLimit > 0;
  if (!live && (tournament.startedAt || !["draft", "registration_open", "registration_closed"].includes(tournament.status))) return false;
  if (!live && tournament.viewer?.waitlistId) return true;
  if (tournament.participantMode !== "team") {
    const id = tournament.viewer?.participantId;
    return Boolean(id) && (!live || data.participants?.some(p => p.id === id && ["active", "joined", "pending_placement"].includes(p.status)));
  }
  return (data.rosters || []).some(roster => !["withdrawn", "finished"].includes(roster.status)
    && (!live || (roster.status === "active" && !roster.isReserve))
    && roster.members?.some(member => member.userId === state.me.id && !member.endedAt));
}

async function wireMyRegistration(panel, tournament, saved = false) {
  const path = `/api/tournaments/${tournament.id}/my-registration`;
  try {
    const model = await api(path);
    if (!panel.isConnected) return;
    const pending = (model.tbdAtStart || model.factionDeadline) && !model.factions.length;
    const deadlineHint = model.factionsLocked
      ? t(pending ? "tournaments.registration.tbdExpired" : "tournaments.registration.factionLocked")
      : !pending ? "" : model.factionDeadline ? t("tournaments.registration.tbdPending", { deadline: fmtDate(model.factionDeadline) })
        : t("tournaments.registration.tbdBeforeDraw");
    panel.innerHTML = `<form class="tournament-registration-form">
      ${deadlineHint ? `<p class="field-help">${escapeHtml(deadlineHint)}</p>` : ""}
      ${tournamentFactionFields(tournament, "faction", model, { disabled: Boolean(model.swap || model.factionsLocked), allowTbd: pending && !model.factionsLocked })}
      ${tournamentRegistrationFieldsHtml({ registrationFields: model.fields }, model.answers, Boolean(model.swap))}
      ${model.swap ? '<div class="row-actions" data-swap-actions></div>' : model.factionsLocked && !model.fields.length ? "" : `<button class="primary-button" type="submit">${t("common.save")}</button>`}
      <p role="status" aria-live="polite">${saved ? adminLabel("Изменения сохранены", "Changes saved") : ""}</p>
    </form>`;
    const form = panel.querySelector("form");
    if (pending && !model.factionsLocked) wireDeferredFaction(form, model.factionDeadline);
    if (model.swap) {
      wireRegistrationSwap(form, path, model, () => wireMyRegistration(panel, tournament));
      return;
    }
    if (model.factionsLocked && !model.fields.length) return;
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        await api(path, { method: "PATCH", body: {
          version: model.version, factions: model.factionsLocked ? model.factions : factionsFromForm(form, "faction"),
          ...(model.canEditAnswers ? { registrationAnswers: tournamentRegistrationAnswersFromForm(form) } : {})
        } });
        if (!panel.isConnected) return;
        const fresh = await loadPublicTournament(tournament.slug, { force: true });
        if (!panel.isConnected) return;
        renderPublicTournament(fresh, false, true);
      } catch (error) {
        if (!panel.isConnected) return;
        form.querySelector('[role="status"]').textContent = error.message;
        if ([403, 409].includes(error.status)) {
          button.disabled = true;
          const reload = document.createElement("button");
          reload.type = "button";
          reload.className = "small-button";
          reload.textContent = adminLabel("Обновить заявку", "Reload registration");
          reload.onclick = () => renderPublicTournamentRoute(tournament.slug, { force: true });
          form.append(reload);
        } else button.disabled = false;
      }
    });
  } catch (error) {
    if (panel.isConnected) panel.textContent = error.message;
  }
}

function wireRegistrationSwap(form, path, model, reload) {
  const { swap } = model;
  const useLabel = adminLabel("Использовать Swap", "Use Swap");
  const actions = form.querySelector("[data-swap-actions]");
  const status = form.querySelector('[role="status"]');
  const selectors = Array.from(form.querySelectorAll("team-picker select"));
  const remaining = adminLabel(`Осталось ${swap.remaining} из ${swap.limit}`, `${swap.remaining} of ${swap.limit} left`);
  actions.innerHTML = `<button type="button" class="primary-button" data-use-swap aria-describedby="swap-balance" ${swap.canUse ? "" : "disabled"}>${useLabel}</button>
    <span class="field-help" id="swap-balance">${escapeHtml(remaining)}</span>`;
  if (swap.pending) {
    const teams = tournamentFactionsLabel(model);
    status.textContent = adminLabel(`С тура ${swap.effectiveRound} — ${teams}.`, `From round ${swap.effectiveRound}: ${teams}.`);
  } else if (swap.effectiveRound == null) {
    status.textContent = adminLabel("Следующего тура нет.", "There is no upcoming round.");
  } else if (swap.remaining > 0 && swap.losses < swap.requiredLosses) {
    status.textContent = swap.requiredLosses === 1
      ? adminLabel("Swap откроется после первого поражения.", "Swap unlocks after your first loss.")
      : adminLabel("Swap откроется после двух поражений.", "Swap unlocks after two losses.");
  }

  const use = actions.querySelector("[data-use-swap]");
  use.onclick = async () => {
    if (!swap.canUse || use.disabled) return;
    use.disabled = true;
    form.dataset.swapEditing = "";
    const accepted = await confirmAction({ title: useLabel,
      message: adminLabel(`Выбрать другую команду на тур ${swap.effectiveRound}?`, `Choose a different team for round ${swap.effectiveRound}?`),
      confirmLabel: adminLabel("Выбрать команду", "Choose team"), danger: false });
    if (!form.isConnected) return;
    if (!accepted) { delete form.dataset.swapEditing; use.disabled = false; use.focus(); return; }
    selectors.forEach((select, i) => { select.disabled = !model.factions[i]; });
    actions.innerHTML = `<button class="primary-button" type="submit" disabled>${t("common.save")}</button>
      <button class="small-button" type="button" data-cancel-swap>${t("common.cancel")}</button>
      <span class="field-help">${escapeHtml(remaining)}</span>`;
    actions.querySelector("[data-cancel-swap]").onclick = reload;
    const submit = actions.querySelector('[type="submit"]');
    const changedSlots = () => model.factions.map((value, i) => selectors[i].value !== value ? i : -1).filter(i => i >= 0);
    form.onchange = () => {
      const changed = changedSlots();
      submit.disabled = changed.length !== 1 || !selectors[changed[0]].value || new Set(factionsFromForm(form, "faction")).size !== model.factions.length;
      selectors.forEach((select, i) => { select.disabled = !model.factions[i] || (changed.length === 1 && i !== changed[0]); });
    };
    status.textContent = "";
    queueMicrotask(() => form.querySelector('team-picker input:not(:disabled)')?.focus());
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled || changedSlots().length !== 1) return;
      submit.disabled = true;
      const factions = factionsFromForm(form, "faction");
      const slot = changedSlots()[0];
      const team = KTCustomKillTeams.display(factions[slot]);
      const previous = KTCustomKillTeams.display(model.factions[slot]);
      const confirmed = await confirmAction({ title: adminLabel("Подтвердить Swap?", "Confirm Swap?"),
        message: adminLabel(`С тура ${swap.effectiveRound}: ${previous} → ${team}.`, `From round ${swap.effectiveRound}: ${previous} → ${team}.`),
        note: adminLabel(`Будет использован 1 Swap. Останется ${swap.remaining - 1} из ${swap.limit}.`, `This uses 1 Swap. ${swap.remaining - 1} of ${swap.limit} will remain.`),
        confirmLabel: adminLabel("Подтвердить Swap", "Confirm Swap"), danger: false });
      if (!form.isConnected) return;
      if (!confirmed) { submit.disabled = false; submit.focus(); return; }
      const cancel = actions.querySelector("[data-cancel-swap]");
      cancel.disabled = true;
      selectors.forEach(select => { select.disabled = true; });
      try {
        await api(path + "/swap", { method: "POST", body: { version: model.version, factions } });
        if (form.isConnected) await reload();
      } catch (error) {
        if (!form.isConnected) return;
        status.textContent = error.message;
        cancel.textContent = adminLabel("Обновить заявку", "Reload registration");
        cancel.disabled = false;
      }
    };
  };
  form.onsubmit = event => event.preventDefault();
}

function tournamentRegistrationAnswersFromForm(form) {
  const controls = form.querySelectorAll("[data-registration-answer]");
  return Object.fromEntries(Array.from(controls, control => [
    control.dataset.registrationAnswer, control.type === "checkbox" ? control.checked : control.value.trim()
  ]));
}

function renderTournamentJoinForm(data) {
  const tournament = data.tournament || {};
  if (tournament.participantMode === "team") {
    renderTeamRosterRegistration(data);
    return;
  }
  const queue = tournament.waitlistEnabled && tournamentRegistrationQueues(data);
  const registrationUserId = state.me?.id;
  const telegramContact = state.me?.telegramContact || "";
  const undated = tournament.tbdAtStart && !tournament.factionDeadline;
  const canDefer = undated || Date.parse(tournament.factionDeadline) > Date.now();
  const hint = undated ? t("tournaments.registration.tbdBeforeDraw")
    : canDefer ? t("tournaments.registration.tbdHint", { deadline: fmtDate(tournament.factionDeadline) })
    : t(tournament.factionDeadline ? "tournaments.registration.tbdClosed" : "tournaments.registration.hint");
  publicTournamentContainer().innerHTML = `
    <div class="public-tournament-layout ${state.me ? "embedded-public-tournament" : ""}">
      <section class="card panel public-tournament-shell tournament-registration-shell">
        <div class="panel-header public-tournament-header">
          <div>
            <p class="profile-label">${t("tournaments.registration.title")}</p>
            <h2>${t("tournaments.registration.heading", { name: escapeHtml(tournament.name || t("tournaments.fallbackName")) })}</h2>
            <p class="muted">${escapeHtml(hint)}</p>
            ${queue ? `<p>${t("tournaments.waitlist.info")}</p>` : ""}
          </div>
          <div class="row-actions">
            <button class="small-button" type="button" data-tournament-registration-cancel>${t("common.cancel")}</button>
          </div>
        </div>
        <form class="tournament-registration-form" data-public-tournament-registration>
          <div class="field">
            <label for="tournament-telegram-contact">${t("tournaments.registration.contactForOrganizer")}</label>
            <input
              id="tournament-telegram-contact"
              name="telegramContact"
              value="${escapeHtml(telegramContact)}"
              placeholder="${t("tournaments.registration.telegramPlaceholder")}"
              maxlength="80"
              required
            >
            <label class="checkbox-line"><input type="checkbox" name="saveContact">
              <span>${t("tournaments.registration.saveContact")}</span>
            </label>
          </div>
          ${tournamentFactionFields(tournament, "faction", {}, { allowTbd: canDefer })}
          ${tournamentRegistrationFieldsHtml(tournament)}
          <button class="primary-button" type="submit">${t(queue ? "tournaments.waitlist.join" : "tournaments.registration.submit")}</button>
          <div class="message" data-message></div>
        </form>
      </section>
    </div>
  `;

  wireComboFields();
  if (canDefer) wireDeferredFaction(document.querySelector("[data-public-tournament-registration]"), tournament.factionDeadline);
  document.querySelector("[data-tournament-registration-cancel]")?.addEventListener("click", () => {
    renderPublicTournament(data);
  });
  document.querySelector("[data-public-tournament-registration]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const telegram = String(formData.get("telegramContact") || "").trim();
    const faction = String(formData.get("faction") || "").trim();
    if (!telegram) {
      setMessage(t("tournaments.registration.telegramRequired"), true);
      return;
    }
    const tbd = faction === "TBD";
    if (tbd && Date.parse(tournament.factionDeadline) <= Date.now()) {
      setMessage(t("tournaments.registration.tbdClosed"), true);
      return;
    }
    if (!faction) {
      setMessage(t("tournaments.registration.factionRequired"), true);
      return;
    }

    const submit = form.querySelector('button[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      await api(`/api/tournaments/${tournament.id}/join`, {
        method: "POST",
        body: { registrationContact: telegram, factions: factionsFromForm(form, "faction"),
          registrationAnswers: tournamentRegistrationAnswersFromForm(form) }
      });
    } catch (err) {
      // The last seat may already be ours if the POST committed but the
      // response was lost. Reconcile against the authenticated registration.
      const fresh = (!err.status || err.status === 409 || err.status >= 500)
        ? await api(`/api/tournaments/${encodeURIComponent(tournament.slug)}`, { cache: "no-store" }).catch(() => null)
        : null;
      if (form.isConnected === false) return;
      const seat = fresh?.participants?.find(p => p.id === fresh.tournament?.viewer?.participantId);
      const waiting = fresh?.waitlist?.find(p => p.id === fresh.tournament?.viewer?.waitlistId);
      if (!registrationUserId || fresh?.tournament?.id !== tournament.id || (seat?.userId !== registrationUserId && waiting?.userId !== registrationUserId)) {
        submit.disabled = false;
        setMessage(err.message, true);
        return;
      }
    }
    if (formData.has("saveContact") && telegram !== telegramContact) {
      try {
        const profile = await api("/api/me", { method: "PATCH", body: { telegramContact: telegram, expectedProfile: { telegramContact } } });
        state.me = profile.user || state.me;
      } catch {
        window.alert(t("tournaments.registration.profileSaveFailed"));
      }
    }
    if (tbd) state.tournamentInfoTab = "my-registration";
    await renderPublicTournamentRoute(tournament.slug, { force: true });
  });
}

function teamSizeFor(value) {
  return ["doubles", "wtc_doubles"].includes(value?.pairingType) ? 2 : 3;
}

function usesIndividualTeamPoints(value) {
  return ["sword_shield_classic", "doubles"].includes(value?.pairingType);
}

function tournamentRegisteredFactions(participant = {}) {
  const factions = participant.factions?.length ? participant.factions : [participant.faction || participant.factionSnapshot || ""];
  return factions.map(faction => String(faction || "").trim()).filter(Boolean);
}

function tournamentFactionsLabel(participant = {}) {
  return participant.factionHidden ? t("tournaments.participant.factionHidden")
    : participant.tbd ? "TBD"
    : tournamentRegisteredFactions(participant).map(globalThis.KTCustomKillTeams?.display || String).join(" / ") || t("tournaments.participant.factionMissing");
}

function tournamentFactionsMarkup(participant = {}) {
  if (participant.factionHidden || participant.tbd) return escapeHtml(tournamentFactionsLabel(participant));
  return tournamentRegisteredFactions(participant).map(team => KTEntityLinks.team(team)).join(" / ")
    || escapeHtml(t("tournaments.participant.factionMissing"));
}

function factionPicker(label, name, choices, selected, placeholder, { optional = false, disabled = false, customAllowed = false, allowTbd = false, classifiedOnly = false } = {}) {
  if (classifiedOnly) {
    choices = choices.filter(KTEntityLinks.isClassified);
    customAllowed = false;
  }
  const current = choices.includes(selected) ? selected : validKillTeamName(selected);
  const labels = KTCustomKillTeams.pickerLabels(choices);
  const aliases = new Map();
  for (const [alias, team] of killTeamAliases) {
    if (!aliases.has(team)) aliases.set(team, []);
    aliases.get(team).push(alias);
  }
  return `<div class="field"><div><label>${escapeHtml(label)}</label>${classifiedOnly ? " " + KTEntityLinks.classifiedBadge(i18n.getLocale()) : ""}</div><team-picker${customAllowed ? " data-approved-studio-teams" : ""}>
    <select name="${escapeHtml(name)}" aria-label="${escapeHtml(label)}" ${optional ? "" : "required"} ${disabled ? "disabled" : ""}>
      <option value="">${escapeHtml(placeholder)}</option>
      ${allowTbd ? `<option value="TBD" data-pinned data-aliases="tbd" ${selected === "TBD" ? "selected" : ""}>${escapeHtml(t("tournaments.registration.tbd"))}</option>` : ""}
      ${choices.map(team => `<option value="${escapeHtml(team)}" data-aliases="${escapeHtml((aliases.get(team) || []).join("|"))}" ${team === current ? "selected" : ""}>${escapeHtml(labels.get(team))}</option>`).join("")}
    </select></team-picker></div>`;
}

function tournamentFactionFields(tournament = {}, name, participant = {}, { optional = false, disabled = false, allowTbd = false } = {}) {
  const count = tournament.factionCount || 1;
  const factions = tournamentRegisteredFactions(participant);
  return Array.from({ length: count }, (_, index) => {
    const fieldName = index ? `${name}-extra-${index + 1}` : name;
    const label = count > 1 ? t("tournaments.factions.number", { number: index + 1 }) : t("tournaments.field.faction");
    const isOptional = optional || index > 0;
    const deferred = allowTbd && index === 0;
    const selected = deferred && (participant.tbdAtStart || participant.factionDeadline) && !factions.length ? "TBD" : factions[index];
    const choices = tournament.customAllowed && KTCustomKillTeams.parse(selected) ? [...killTeamOptions, selected] : killTeamOptions;
    return factionPicker(label, fieldName, choices, selected,
      t(isOptional ? "tournaments.factions.optional" : "tournaments.registration.factionPlaceholder"),
      { optional: isOptional, disabled, customAllowed: tournament.customAllowed, classifiedOnly: tournament.classifiedOnly, allowTbd: deferred });
  }).join("") + (count > 1 ? `<p class="field-help">${t("tournaments.factions.hint", { count })}</p>` : "");
}

function wireDeferredFaction(form, deadline) {
  const primary = form.elements.faction;
  const syncExtras = () => {
    const deferred = primary.value === "TBD";
    for (const select of form.querySelectorAll('select[name^="faction-extra-"]')) {
      select.disabled = deferred;
      select.closest(".field").hidden = deferred;
    }
  };
  primary.addEventListener("change", syncExtras);
  primary.closest("team-picker").addEventListener("focus", () => {
    if (!deadline || Date.now() < Date.parse(deadline)) return;
    primary.querySelector('[value="TBD"]')?.remove();
    syncExtras();
  }, true);
  syncExtras();
}

function factionsFromForm(form, name) {
  if (form.querySelector(`[name="${name}"]`)?.value === "TBD") return [];
  return [name, `${name}-extra-2`, `${name}-extra-3`]
    .map(field => form.querySelector(`[name="${field}"]`)?.value?.trim() || "").filter(Boolean);
}

function teamRosterMemberFields(team, roster = null, { allowProxies = false, teamSize = 3, tournament = {} } = {}) {
  const members = [...(team?.members || [])].filter((member) => member.userId && !member.endedAt);
  members.sort((a, b) => (b.userId === state.me?.id) - (a.userId === state.me?.id));
  const options = (selectedId) => members.map((member) => `
    <option value="${member.userId}" ${member.userId === Number(selectedId) ? "selected" : ""}>${escapeHtml(member.user?.name || member.displayNameSnapshot)}</option>
  `).join("");
  const rosterMembers = activeRosterMembersForUi(roster || {}).sort((a, b) => a.slot - b.slot);
  const slots = Array.from({ length: teamSize }, (_, index) => rosterMembers.find(member => member.slot === index + 1));
  const defaults = slots.map((member, index) => member?.isProxy ? "proxy" : member?.userId || members[index]?.userId || (allowProxies ? "proxy" : ""));
  return `
    <div class="team-roster-member-grid">
      ${slots.map((_, index) => `
        <div class="team-roster-player-row">
          <div class="field">
            <label>${t("teams.tournament.player", { number: index + 1 })}</label>
            <select name="member-${index + 1}" data-user-search required>${options(defaults[index])}${allowProxies || slots[index]?.isProxy ? `<option value="proxy" ${defaults[index] === "proxy" ? "selected" : ""}>${escapeHtml(slots[index]?.isProxy ? slots[index].displayNameSnapshot : t("teams.tournament.emptyProxy"))}</option>` : ""}</select>
          </div>
          <div>${tournamentFactionFields(tournament, `faction-${index + 1}`, slots[index] || {}, { optional: defaults[index] === "proxy" })}</div>
        </div>
      `).join("")}
    </div>
    ${allowProxies ? `<p class="muted small-note">${t("teams.tournament.proxyHint")}</p>` : ""}
    <div class="field">
      <label>${t("teams.tournament.captain")}</label>
      <select name="captainUserId" data-user-search required>${options(roster?.captainUserId || defaults.find((value) => value !== "proxy"))}</select>
    </div>
  `;
}

function teamRosterMembersFromForm(form) {
  return [1, 2, 3].filter(slot => form.elements[`member-${slot}`]).map((slot) => {
    const value = form.elements[`member-${slot}`].value;
    return { userId: value === "proxy" ? null : Number(value),
      ...(value === "proxy" ? { proxy: true } : {}), faction: form.elements[`faction-${slot}`].value,
      factions: factionsFromForm(form, `faction-${slot}`) };
  });
}

function rosterEditPatch(roster, values) {
  const members = activeRosterMembersForUi(roster).sort((a, b) => a.slot - b.slot);
  const expectedRoster = { name: roster.name, captainUserId: roster.captainUserId,
    members: members.map(member => ({ id: member.id, factions: tournamentRegisteredFactions(member) })) };
  const patch = { expectedRoster };
  if (values.name !== undefined && values.name !== roster.name) patch.name = values.name;
  if (values.captainUserId !== undefined && values.captainUserId !== roster.captainUserId) patch.captainUserId = values.captainUserId;
  if (values.members && (members.length !== values.members.length || values.members.some((m, i) =>
    m.userId !== members[i].userId || Boolean(m.proxy) !== Boolean(members[i].isProxy) ||
    JSON.stringify(m.factions) !== JSON.stringify(expectedRoster.members[i].factions)))) patch.members = values.members;
  if (values.memberFactions) {
    const changed = values.memberFactions.filter(m => JSON.stringify(m.factions) !==
      JSON.stringify(expectedRoster.members.find(entry => entry.id === m.memberId)?.factions));
    if (changed.length) patch.memberFactions = changed;
  }
  return patch;
}

function teamRosterPlayersAreUnique(members) {
  const users = members.filter((member) => !member.proxy).map((member) => member.userId);
  return new Set(users).size === users.length;
}

function wireTeamRosterMemberSelection(form) {
  const selects = [1, 2, 3].map((slot) => form.elements[`member-${slot}`]).filter(Boolean);
  const captain = form.elements.captainUserId;
  if (!captain) return;
  const refreshCaptain = () => {
    const previous = Number(captain.value);
    const choices = selects.map((select) => ({
      id: Number(select.value),
      label: select.selectedOptions[0]?.textContent || ""
    })).filter((choice, index, all) => choice.id && all.findIndex((item) => item.id === choice.id) === index);
    captain.innerHTML = choices.length ? choices.map((choice) => `<option value="${choice.id}" ${choice.id === previous ? "selected" : ""}>${escapeHtml(choice.label)}</option>`).join("") : `<option value="">${t("teams.tournament.noCaptain")}</option>`;
    captain.required = choices.length > 0;
    captain.disabled = choices.length === 0;
    if (!choices.some((choice) => choice.id === previous) && choices[0]) captain.value = String(choices[0].id);
    selects.forEach((select, index) => { form.elements[`faction-${index + 1}`].required = select.value !== "proxy"; });
    syncUserSelect(captain, true);
    const captainInput = captain.closest("[data-combo]")?.querySelector("[data-combo-input]");
    if (captainInput) captainInput.placeholder = t(choices.length ? "leaderboard.users.searchPlaceholder" : "teams.tournament.noCaptain");
  };
  selects.forEach((select) => select.addEventListener("change", refreshCaptain));
  refreshCaptain();
  wireComboFields(form);
  refreshCaptain();
}

function suggestedRosterName(team, rosters = []) {
  if (!team) return "";
  if (team.defaultRosterName) return team.defaultRosterName;
  let number = rosters.filter((roster) => roster.teamId === team.id).length + 1;
  const used = new Set(rosters.map((roster) => String(roster.name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US")));
  while (true) {
    const suffix = ` ${number}`;
    const name = `${String(team.name || "").trim().replace(/\s+/g, " ").slice(0, 80 - suffix.length).trimEnd()}${suffix}`;
    if (!used.has(name.toLocaleLowerCase("en-US"))) return name;
    number += 1;
  }
}

function rosterNameFromForm(form, editing = false) {
  const value = form.elements.name.value.trim();
  return !editing && value === form.elements.name.dataset.defaultName ? undefined : value;
}

function updateRosterNameDefault(form, team, rosters) {
  const input = form.elements.name;
  const previous = input.dataset.defaultName;
  const next = suggestedRosterName(team, rosters);
  if (!input.value.trim() || input.value === previous) input.value = next;
  input.dataset.defaultName = next;
}

function renderTeamRosterRegistration(data, editingRoster = null) {
  const queue = !editingRoster && data.tournament?.waitlistEnabled && tournamentRegistrationQueues(data);
  const tournament = data.tournament || {};
  const allowProxies = canManageTournamentUi(tournament);
  const teams = (data.viewerTeams || []).filter((team) => !team.archivedAt && (allowProxies || team.id === editingRoster?.teamId || (team.members || []).length >= teamSizeFor(tournament)));
  const firstTeam = editingRoster
    ? teams.find((team) => team.id === editingRoster.teamId)
    : teams[0];
  publicTournamentContainer().innerHTML = `
    <div class="public-tournament-layout ${state.me ? "embedded-public-tournament" : ""}">
      <section class="card panel public-tournament-shell tournament-registration-shell">
        <div class="panel-header public-tournament-header">
          <div><p class="profile-label">${t(editingRoster ? "teams.tournament.editTitle" : "teams.tournament.registrationTitle")}</p><h2>${escapeHtml(tournament.name || t("tournaments.fallbackName"))}</h2><p class="muted">${t("teams.tournament.registrationHint")}</p>${queue ? `<p>${t("tournaments.waitlist.info")}</p>` : ""}</div>
          <button class="small-button" type="button" data-tournament-registration-cancel>${t("common.cancel")}</button>
        </div>
        ${teams.length ? `
          <form class="tournament-registration-form" data-public-team-roster-registration>
            <div class="grid-2">
              <div class="field"><label>${t("teams.tournament.team")}</label><team-picker><select name="teamId" required ${editingRoster ? "disabled" : ""}>${teams.map((team) => `<option value="${team.id}" ${team.id === firstTeam?.id ? "selected" : ""}>${escapeHtml(team.name)}</option>`).join("")}</select></team-picker></div>
              <div class="field"><label>${t("teams.tournament.rosterName")}</label><input name="name" minlength="2" maxlength="80" data-default-name="${escapeHtml(suggestedRosterName(firstTeam, data.rosters))}" value="${escapeHtml(editingRoster?.name || suggestedRosterName(firstTeam, data.rosters))}" ${editingRoster ? "required" : ""}></div>
            </div>
            <div data-team-roster-member-fields>${teamRosterMemberFields(firstTeam, editingRoster, { allowProxies, teamSize: teamSizeFor(tournament), tournament })}</div>
            ${editingRoster ? "" : tournamentRegistrationFieldsHtml(tournament)}
            <button class="primary-button" type="submit">${t(editingRoster ? "common.save" : queue ? "tournaments.waitlist.join" : "teams.tournament.registerSubmit")}</button>
            <div class="message" data-message></div>
          </form>
        ` : `<div class="empty">${t("teams.tournament.noEligibleTeam")}</div>`}
      </section>
    </div>`;
  document.querySelector("[data-tournament-registration-cancel]")?.addEventListener("click", () => renderPublicTournament(data));
  const form = document.querySelector("[data-public-team-roster-registration]");
  if (form) wireTeamRosterMemberSelection(form);
  form?.elements.teamId?.addEventListener("change", () => {
    const team = teams.find((item) => item.id === Number(form.elements.teamId.value));
    const fields = form.querySelector("[data-team-roster-member-fields]");
    if (fields) fields.innerHTML = teamRosterMemberFields(team, null, { allowProxies, teamSize: teamSizeFor(tournament), tournament });
    updateRosterNameDefault(form, team, data.rosters);
    wireTeamRosterMemberSelection(form);
  });
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const selected = teamRosterMembersFromForm(form);
    if (!teamRosterPlayersAreUnique(selected)) {
      setMessage(t("teams.tournament.uniquePlayersRequired"), true);
      return;
    }
    if (!editingRoster && !allowProxies && !selected.some((member) => member.userId === state.me?.id)) {
      setMessage(t("teams.tournament.selfRequired"), true);
      return;
    }
    try {
      const values = {
        name: rosterNameFromForm(form, Boolean(editingRoster)),
        captainUserId: form.elements.captainUserId.value ? Number(form.elements.captainUserId.value) : null,
        members: selected
      };
      const path = `/api/tournaments/${tournament.id}/rosters`;
      if (editingRoster) {
        await api(`${path}/${editingRoster.id}`, { method: "PATCH", body: rosterEditPatch(editingRoster, values) });
      } else {
        await api(path, { method: "POST", body: { ...values, teamId: Number(form.elements.teamId.value),
          registrationAnswers: tournamentRegistrationAnswersFromForm(form) } });
      }
      await renderPublicTournamentRoute(tournament.slug, { force: true });
    } catch (err) {
      setMessage(err.message, true);
    }
  });
}

function wirePublicTournamentNav(data, options = {}) {
  document.querySelectorAll("[data-public-admin-action]").forEach(button => button.addEventListener("click", async () => {
    try { await openTournamentEditor(data.tournament.id); await adminUi().runAdminTournamentAction(button.dataset.publicAdminAction); }
    catch (error) { setMessage(error.message, true); }
  }));
  const tournament = data?.tournament || {};
  wireTournamentEditButtons();
  if (options.admin) adminUi().wireAdminTournamentControls({ publicRoute: true });
  else wireTournamentInfoControls(data, { publicRoute: true });
  onLive(document.querySelector("[data-public-login]"), "click", () => {
    window.location.assign(window.KTCompanion.loginUrl());
  });
  onLive(document.querySelector("[data-public-register]"), "click", () => {
    const destination = new URL(window.KTCompanion.loginUrl());
    destination.searchParams.set("mode", "register");
    window.location.assign(destination.href);
  });
  onLive(document.querySelector("[data-public-back]"), "click", () => {
    navigateBack("/tournaments");
  });
  onLive(document.querySelector("[data-public-tournament-join]"), "click", async () => {
    renderTournamentJoinForm(data);
  });
  onLive(document.querySelector("[data-public-tournament-withdraw]"), "click", async () => {
    if (!await confirmAction({ message: t("dialog.tournaments.withdraw"), confirmLabel: t("tournaments.action.withdraw") })) return;
    try {
      await api(`/api/tournaments/${tournament.id}/withdraw`, { method: "POST" });
      await renderPublicTournamentRoute(tournament.slug, { force: true });
    } catch (err) {
      window.alert(err.message);
    }
  });
  onLive(document.querySelector("[data-public-team-roster-edit]"), "click", (event) => {
    const roster = (data.rosters || []).find((item) => item.id === Number(event.currentTarget.dataset.publicTeamRosterEdit));
    if (roster) renderTeamRosterRegistration(data, roster);
  });
  onLive(document.querySelector("[data-public-team-roster-withdraw]"), "click", async (event) => {
    if (!await confirmAction({ message: t("teams.tournament.withdrawConfirm"), confirmLabel: t("teams.tournament.withdraw") })) return;
    try {
      await api(`/api/tournaments/${tournament.id}/rosters/${event.currentTarget.dataset.publicTeamRosterWithdraw}/withdraw`, { method: "POST" });
      await renderPublicTournamentRoute(tournament.slug, { force: true });
    } catch (err) {
      window.alert(err.message);
    }
  });
  onLive(document.querySelector("[data-public-team-roster-delete]"), "click", async (event) => {
    const rosterId = event.currentTarget.dataset.publicTeamRosterDelete;
    const roster = (data.rosters || []).find((item) => item.id === Number(rosterId));
    if (!await confirmDelete(t("teams.tournament.deleteConfirm", { name: roster?.name || roster?.teamNameSnapshot || "" }))) return;
    try {
      await api(`/api/tournaments/${tournament.id}/rosters/${rosterId}`, { method: "DELETE" });
      await renderPublicTournamentRoute(tournament.slug, { force: true });
    } catch (err) {
      window.alert(err.message);
    }
  });
  document.querySelectorAll("[data-public-tournament-result]").forEach((button) => {
    onLive(button, "click", () => {
      const match = findTournamentMatch(data, Number(button.dataset.publicTournamentResult));
      const admin = button.dataset.publicTournamentAdminResult === "1";
      if (match) renderTournamentResultForm(data, match, { admin, publicRoute: true });
    });
  });
  document.querySelectorAll("[data-public-tournament-review]").forEach((button) => {
    onLive(button, "click", () => {
      const match = findTournamentMatch(data, Number(button.dataset.publicTournamentReview));
      if (match) renderTournamentResultReview(data, match, { publicRoute: true });
    });
  });
}

function tournamentStatusLabel(status) {
  const labels = {
    draft: "tournaments.status.draft",
    registration_open: "tournaments.status.registrationOpen",
    registration_closed: "tournaments.status.registrationClosed",
    in_progress: "tournaments.status.inProgress",
    completed: "tournaments.status.completed",
    cancelled: "tournaments.status.cancelled"
  };
  return labels[status] ? t(labels[status]) : status || "";
}

function formatLabel(format) {
  return t(format === "swiss" ? "tournaments.format.swiss" : "tournaments.format.singleElimination");
}

function tournamentFactionPolicy(tournament) {
  const policy = tournament.classifiedOnly ? t("tournaments.factions.classifiedLabel")
    : tournament.customAllowed ? t("tournaments.factions.customAllowedBadge") : "";
  if (!policy || tournament.historyKey) return "";
  return `<div class="tournament-card-policy">
    <dt aria-label="${escapeHtml(t("tournaments.stats.killTeamsCount"))}"></dt>
    <dd>${escapeHtml(policy)}</dd>
  </div>`;
}

function tournamentFormatLabel(tournament) {
  if (tournament?.historyKey) return tournament.rulesSummary || adminLabel("Архив", "Archive");
  const format = tournament?.participantMode === "team"
    ? t("tournaments.participantMode.team")
    : formatLabel(tournament?.format);
  return tournament?.customAllowed ? `${format} · ${t("tournaments.factions.customAllowedBadge")}` : format;
}

function tournamentMatchStatusLabel(status, tournament, roundNumber) {
  if (status === "not_ready" && tournament?.status === "registration_closed" && roundNumber === 1) {
    return t("admin.roundSetup.awaitingStart");
  }
  const labels = {
    not_ready: "tournaments.status.notReady",
    active: "tournaments.status.active",
    pending_confirmation: "tournaments.status.pendingConfirmation",
    completed: "tournaments.status.completed"
  };
  return labels[status] ? t(labels[status]) : status || "";
}

function tournamentParticipantStatusLabel(status) {
  const labels = {
    joined: "tournaments.participant.status.joined",
    active: "tournaments.status.active",
    pending_placement: "tournaments.participant.status.pendingPlacement",
    withdrawn: "tournaments.participant.status.withdrawn",
    removed: "tournaments.participant.status.removed",
    eliminated: "tournaments.participant.status.eliminated",
    finished: "tournaments.participant.status.finished"
  };
  return labels[status] ? t(labels[status]) : status || "";
}

function approvedOpsOptionsHtml(selected) {
  return Object.values(approvedOpsPacks).map(pack =>
    `<option value="${pack.id}" ${pack.id === selected ? "selected" : ""}>${pack.name}</option>`).join("");
}

function challengeOptions() {
  return `
    <label class="field challenge-pack-field"><span>${t("games.field.approvedOpsPack")}</span>
      <select name="challengeApprovedOps">${approvedOpsOptionsHtml(DEFAULT_APPROVED_OPS)}</select>
    </label>
    <label class="field challenge-pack-field"><span>${t("play.newChallenge.venue")}</span>
      <select name="challengeVenue"><option value="tts">TTS</option><option value="irl">IRL</option></select>
    </label>
    <label class="field challenge-pack-field"><span>${t("admin.tournament.field.ratingPolicy")}</span>
      <select name="challengeRating">
        <option value="ranked">${t("tournaments.card.ranked")}</option>
        <option value="unranked">${t("tournaments.card.unranked")}</option>
      </select>
    </label>`;
}

function challengeFormat(game) {
  return [game.venueMode === "irl" ? "IRL" : "TTS",
    t(game.ratingPolicy === "unranked" ? "tournaments.card.unranked" : "tournaments.card.ranked"),
    approvedOpsPacks[game.approvedOpsId]?.name].filter(Boolean).join(" · ");
}

function latestSeason() {
  return currentSeason();
}

function newTournamentDefaultSeason() {
  return latestSeason();
}

function seasonLabel(seasonId) {
  return seasons.find((season) => season.id === seasonId)?.name || seasonId || latestSeason().name;
}

function venueModeLabel(mode) {
  return t(venueModeOptions.find((item) => item.key === mode)?.labelKey || "venue.tts");
}

function tournamentDateLabel(tournament = {}) {
  return tournament.startsAt ? window.KTUI.tournamentDate(tournament) : t("tournaments.date.none");
}

function tournamentRoundsLabel(tournament = {}, data = {}) {
  if (tournament.format === "single_elimination") {
    return String(Math.round(Math.log2(Number(tournament.singleEliminationSize || 8))));
  }
  return String(tournament.swissRoundCount || (data.rounds || []).length || 0);
}

function standingsSubtitle(tournament) {
  const tiebreakers = tournament.tiebreakerOrder || [];
  return tiebreakers.length
    ? t("tournaments.standings.tiebreakersLabel", { list: tiebreakers.map(tiebreakerLabelForStandings).join(", ") })
    : t("tournaments.standings.noTiebreakers");
}

function tournamentRulesLinkMarkup(tournament) {
  const link = tournament?.rulesLink || "";
  if (!link) return "";
  // An uploaded PDF now arrives as a same-origin URL served by the API, so the
  // markup asks the server for it on click instead of carrying the file itself.
  const isPdf = isTournamentRulesPdf(tournament);
  const label = t(isPdf ? "tournaments.rules.openPdf" : "tournaments.rules.open");
  const attrs = isPdf
    ? ` download="${escapeHtml(`${tournament?.slug || "tournament"}-rules.pdf`)}"`
    : ` target="_blank" rel="noopener"`;
  return `
    <p class="tournament-rules-link">
      <a href="${escapeHtml(link)}"${attrs}>${label}</a>
    </p>
  `;
}

function isTournamentRulesPdf(tournament) {
  return tournament?.rulesLinkType === "pdf";
}

function tiebreakerLabelForStandings(key) {
  const option = standingsTiebreakerOptions.find((item) => item.key === key);
  return option ? t(option.labelKey) : key;
}

function participantStatusSummary(participants) {
  const listed = listedTournamentParticipants(participants);
  const active = listed.filter((item) => ["joined", "active"].includes(item.status)).length;
  const pending = listed.filter((item) => item.status === "pending_placement").length;
  return pending
    ? plural("tournaments.participants.summaryWithPending", active, { pending })
    : plural("tournaments.participants.summaryActiveOnly", active);
}

function isListedTournamentParticipant(participant) {
  return !["withdrawn", "removed"].includes(participant?.status);
}

function listedTournamentParticipants(participants) {
  return (participants || []).filter(isListedTournamentParticipant);
}

function canManageTournamentParticipants(data) {
  const tournament = data?.tournament || {};
  return Boolean(canManageTournamentUi(tournament) && tournament.id);
}

function tournamentPreviewRound(rounds = []) {
  const ordered = [...rounds].sort((a, b) => Number(a.roundNumber) - Number(b.roundNumber));
  return ordered.filter(round => round.status === "active").pop()
    || ordered.filter(round => round.status === "completed").pop()
    || ordered[0] || null;
}

function roundDeadlineField(round = {}) {
  return `<div class="field round-deadline-field">
    <label for="round-ends-at">${t("admin.roundSetup.deadline")}</label>
    <input id="round-ends-at" name="roundEndsAt" type="datetime-local" value="${escapeHtml(datetimeLocalValue(round.endsAt || round.metadata?.endsAt))}" aria-describedby="round-deadline-hint">
    <span class="field-help" id="round-deadline-hint">${escapeHtml(t("admin.roundSetup.deadlineHint", { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }))}</span>
  </div>`;
}

function tournamentRoundDeadlineMarkup(round) {
  const endsAt = round?.endsAt || round?.metadata?.endsAt;
  if (!endsAt || !Number.isFinite(Date.parse(endsAt))) return `<span class="muted">${t("tournaments.round.noDeadline")}</span>`;
  const label = i18n.formatDate(new Date(endsAt), {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short"
  });
  return `<time datetime="${escapeHtml(endsAt)}">${escapeHtml(label)}</time>`;
}

function tournamentCompactHeaderMarkup(data, options = {}) {
  const tournament = data.tournament || {};
  const isTeam = tournament.participantMode === "team";
  const pairingTypeLabels = {
    doubles: "doubles.name",
    wtc_doubles: "wtcDoubles.name",
    sword_shield_classic: "classic.name",
    shield_sword: "tournaments.pairingType.shieldSword"
  };
  const formatDetails = [
    [t("tournaments.field.participantMode"), t(isTeam ? "tournaments.type.team" : "tournaments.participantMode.individual")],
    ...(isTeam ? [
      [t("tournaments.field.teamSize"), tournament.teamSize || teamSizeFor(tournament)],
      [t("admin.tournament.field.pairingType"), pairingTypeLabels[tournament.pairingType] ? t(pairingTypeLabels[tournament.pairingType]) : tournament.pairingType || "—"]
    ] : []),
    ...(tournament.format === "swiss" ? [[t("admin.tournament.field.pairingMode"), tournament.pairingMode === "by_tp" ? "By TP" : "Backet Random"]] : []),
    ...(tournament.requireMatchTiebreakers ? [[t("admin.tournament.field.requireMatchTiebreakers"), t("admin.tournament.field.enabled")]] : []),
    ...(tournament.registrationDeadline && !tournament.startedAt ? [[t("tournaments.registration.deadline"), fmtDate(tournament.registrationDeadline)]] : []),
    ...(tournament.proxyMatch ? [[t("tournaments.registration.odd"), t("admin.tournament.field.proxyMatch")]] : []),
    ...(tournament.fifthTurn ? [[t("admin.tournament.field.fifthTurn"), t("admin.tournament.field.enabled")]] : []),
    ...((tournament.tbdAtStart || tournament.factionDeadline) && !tournament.startedAt ? [[t("tournaments.registration.factionDeadline"),
      tournament.factionDeadline ? fmtDate(tournament.factionDeadline) : t("tournaments.registration.atStart")]] : [])
  ];
  const count = isTeam ? (data.rosters || []).filter(roster => roster.status !== "withdrawn").length
    : listedTournamentParticipants(data.participants || []).length;
  const hasLogo = tournament.logoData || (tournament.provider && providerLogoUrl(tournament.provider));
  return `<header class="tournament-compact-header">
    ${options.showBack ? `<button type="button" class="tournament-back" ${options.publicRoute ? "data-public-back" : "data-admin-tournament-close"}>
      <svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m11 6-6 6 6 6M5 12h15"/></svg>${t("common.back")}
    </button>` : ""}
    <div class="tournament-heading-row">
      <div class="tournament-preview-hero ${hasLogo ? "has-logo" : ""}">
        ${hasLogo ? `<div class="tournament-preview-logo">${tournamentLogoMarkup(tournament)}</div>` : ""}
        <div class="tournament-preview-heading">
          <h2>${escapeHtml(tournament.name || t("tournaments.fallbackName"))}</h2>
          ${tournament.provider ? eventProviderLink(tournament.provider) : ""}
          ${options.workflow || `<p class="tournament-compact-status">
            <span class="status-dot ${tournamentStatusClass(tournament.status)}" aria-hidden="true"></span>
            ${escapeHtml(tournamentStatusLabel(tournament.status))}
          </p>`}
        </div>
      </div>
      ${tournament.historyKey ? historyTournamentLink(tournament) : options.actions || ""}
    </div>
    <dl class="kt-metric-strip tournament-metrics kt-metric-strip--text">
      ${metricCard(t("tournaments.field.date"), tournamentDateLabel(tournament), true)}
      ${tournament.entryFee != null ? metricCard(t("calendar.entryFee"), window.KTUI.entryFee(tournament.entryFee))
        : tournament.venueMode === "irl" && tournament.calendarTimeZone ? metricCard(t("calendar.entryFee"), t("calendar.feePending")) : ""}
      ${metricCard(t(isTeam ? "teams.tournament.rosters" : "tournaments.field.participants"), tournamentParticipantCountLabel({ ...tournament, participantCount: count }))}
      ${metricCard(t("tournaments.field.venue"), venueModeLabel(tournament.venueMode))}
      ${tournamentFactionPolicy(tournament)}
    </dl>
    ${tournament.venueMode === "irl" && tournament.venueAddress ? `<p class="muted tournament-compact-address">${escapeHtml(tournament.venueAddress)}</p>` : ""}
    ${options.extraActions ? `<div class="row-actions tournament-extra-actions">${options.extraActions}</div>` : ""}
    <dl class="tournament-format-details">
      ${metricCard(t("tournaments.field.format"), tournament.historyKey ? tournamentFormatLabel(tournament) : formatLabel(tournament.format))}
      ${metricCard(t("tournaments.field.rounds"), tournamentRoundsLabel(tournament, data))}
      ${metricCard(t("tournaments.field.season"), seasonLabel(tournament.seasonId))}
      ${metricCard(t("games.field.approvedOpsPack"), opsForGame(tournament).name)}
      ${(tournament.historyKey ? formatDetails.slice(0, isTeam ? 2 : 1) : formatDetails).map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}
    </dl>
  </header>`;
}

function roundPairingsText(round) {
  function playerLabel(player) {
    if (!player) return t("admin.roundSetup.emptySlot");
    const contact = String(player.user?.telegramContact || "").trim();
    const handle = contact.match(/^(?:@|(?:https?:\/\/)?(?:t\.me|telegram\.me)\/)?([a-z][a-z0-9_]{0,31})\/?$/i);
    const name = handle ? "@" + handle[1] : player.displayName;
    return `${name} (${tournamentFactionsLabel(player)})`;
  }
  return round.matches.filter(match => match.participantA || match.participantB).map(match => {
    if (match.isBye) return `${playerLabel(match.participantA || match.participantB)} vs ${t("tournaments.match.byeUpper")}`;
    if (match.isProxyMatch) return `${playerLabel(match.participantA)} vs ${t("tournaments.match.proxy")}`;
    const pair = `${playerLabel(match.participantA)} vs ${playerLabel(match.participantB)}`;
    return match.doubleForfeit ? `${pair} — ${t("tournaments.match.doubleForfeit")}` : pair;
  }).join("\n");
}

function tournamentPreviewCurrentMatch({ tournament, rounds = [] }) {
  const games = [];
  for (const round of rounds) {
    if (round.status !== "active") continue;
    for (const match of round.matches || []) {
      if (tournament.participantMode === "team") {
        for (const link of match.games || []) {
          if (link.game) games.push({ ...link.game, tournament, teamMatch: match, teamTournamentGame: link });
        }
      } else if (match.gameId) {
        games.push({
          id: match.gameId, sourceType: "tournament_match", tournament, tournamentMatch: match,
          status: match.status === "active" ? "open" : match.status, pendingResult: match.pendingResult,
          players: [match.participantA, match.participantB]
        });
      }
    }
  }
  return KTMatchRules.currentTournamentMatch(games, state.me.id);
}

function currentMatchMarkup(match) {
  if (!match) return "";
  const setup = [
    match.roundNumber && t("tournaments.round.title", { number: match.roundNumber }),
    match.tableNumber && t("tournaments.match.table", { number: match.tableNumber }),
    match.killzone, match.mission
  ].filter(Boolean).join(" · ");
  const label = match.mode === "review" ? "play.action.reviewResult" : match.pending ? "play.action.editResult"
    : match.preMatch ? "play.action.preMatchAndScore" : "play.action.enterResult";
  const target = `/tournament#/games/game/${match.gameId}`;
  const opponent = KTEntityLinks.player({ userId: match.opponentUserId }, match.opponent || t("tournaments.player.fallback"));
  return `<section class="row-card current-match" data-live-key="current-match">
    <div class="row-main">
      <div class="row-title">${t("play.currentMatch.title")}</div>
      <strong>${t("play.currentMatch.opponent", { name: opponent })}</strong>
      ${setup ? `<div class="row-meta">${escapeHtml(setup)}</div>` : ""}
      ${match.pending ? `<div class="row-meta">${escapeHtml(t("tournaments.status.pendingConfirmation"))}</div>` : ""}
    </div>
    <div class="row-actions">
      ${match.mode ? `<a class="primary-button" href="${target}/${match.mode}" data-app-link data-app-route data-personal-game>${t(label)}</a>` : ""}
      <a class="small-button" href="${target}" data-app-link data-app-route data-personal-game>${t("play.action.details")}</a>
    </div>
  </section>`;
}

function tournamentPreviewMarkup(data) {
  const tournament = data.tournament || {};
  const isTeam = tournament.participantMode === "team";
  const round = tournamentPreviewRound(data.rounds);
  const mission = round?.metadata?.mission || round?.mission || round?.matches?.find(match => !match.isBye)?.mission || {};
  const tables = round ? (isTeam ? round.tables || round.metadata?.tables || [] : [mission]) : [];
  const missions = isTeam ? round?.metadata?.missions || round?.missions || [] : [];
  return `<div class="tournament-preview">
    ${tournament.status === "in_progress" && state.me?.id ? currentMatchMarkup(tournamentPreviewCurrentMatch(data)) : ""}
    <section class="tournament-preview-round">
      <div class="public-round-title">
        <h3>${t("tournaments.preview.currentRound")}${round ? ` · ${t("tournaments.round.title", { number: round.roundNumber })}` : ""}</h3>
        ${round ? `<span class="status ${round.status === "completed" ? "completed" : "pending"}">${escapeHtml(tournamentMatchStatusLabel(round.status, tournament, round.roundNumber))}</span>` : ""}
      </div>
      ${round ? `<p class="tournament-round-deadline"><strong>${t("tournaments.round.deadline")}:</strong> ${tournamentRoundDeadlineMarkup(round)}</p>
        ${tournamentRoundProgressMarkup(round, tournament)}
        ${missions.length ? `<p class="muted">${t("op.crit")}: ${escapeHtml(missions.map(item => item.critOp || item).join(" · "))}</p>` : ""}
        <div class="tournament-preview-maps ${isTeam ? "" : "is-individual"}">
          ${tables.map(table => `<article class="tournament-preview-map">
            ${isTeam ? `<h4>${t("tournaments.match.table", { number: table.tableNumber })}</h4>` : ""}
            <strong>${escapeHtml(table.killzone || t("tournaments.preview.mapNotSet"))}</strong>
            ${table.deployment || table.layout ? `<p class="muted">${escapeHtml(t("tournaments.mission.layout", { layout: mapLayoutLabel(table) }))}</p>` : ""}
            ${!isTeam ? `<p class="muted">${t("op.crit")}: ${escapeHtml(table.critOp || t("tournaments.preview.missionNotSet"))}</p>` : ""}
            ${teamTableImageMarkup(table)}
          </article>`).join("")}
        </div>
        ${!tables.length ? `<p class="muted">${t("tournaments.preview.mapNotSet")}</p>` : ""}`
        : `<p class="empty">${t("tournaments.preview.noRound")}</p>`}
    </section>
    ${!isTeam && round?.matches?.some(match => match.participantA || match.participantB) ? `<div class="field">
      <div class="row-actions"><button type="button" class="small-button" data-round-pairings-text>${t("tournaments.round.generateText")}</button></div>
      <textarea data-round-pairings-output aria-label="${t("tournaments.round.generateText")}" rows="8" readonly hidden></textarea>
      <span class="field-help" data-round-pairings-status role="status"></span>
    </div>` : ""}
    ${tournament.description ? `<div class="public-tournament-description markdown-content">${markdownToHtml(tournament.description)}</div>` : ""}
    ${tournamentRulesLinkMarkup(tournament)}
  </div>`;
}

function tournamentInfoPanel(data, options = {}) {
  const tournament = data.tournament || {};
  const isTeamTournament = tournament.participantMode === "team";
  const canManage = Boolean(options.admin && canManageTournamentParticipants(data));
  const activeTab = tournamentInfoActiveTab(data, options);
  const wrapperTag = options.admin ? "section" : "div";
  const wrapperClass = options.admin && !options.publicRoute ? "tournament-info-panel wide-panel tournament-compact-page" : "card panel wide-panel tournament-compact-page";
  const tabActions = options.tabActions?.(activeTab);
  const titleByTab = {
    "my-registration": myRegistrationTitle(),
    waitlist: t("tournaments.waitlist.title"),
    results: t("results.title"),
    standings: t("tournaments.tab.standings"),
    matches: t("tournaments.tab.matches"),
    stats: t("tournaments.tab.stats"),
    participants: t(isTeamTournament ? "teams.tournament.rosters" : "tournaments.field.participants"),
    tables: t("tournaments.tab.tables")
  };
  const subtitleByTab = {
    standings: options.admin && tournament.pairingType === "doubles" ? "" : isTeamTournament ? (tournament.pairingType === "wtc_doubles" ? t("wtcDoubles.standingsHint") : tournament.pairingType === "doubles" ? doublesStandingsHint()
      : t(tournament.pairingType === "sword_shield_classic" ? "classic.standingsHint" : "teams.tournament.standingsHint")) : standingsSubtitle(tournament),
    matches: options.admin ? "" : t("tournaments.info.matchesSubtitle"),
    stats: t("tournaments.info.statsSubtitle", { name: tournament.name || t("tournaments.fallbackName") }),
    participants: isTeamTournament
      ? t("teams.tournament.rosterCount", { count: (data.rosters || []).filter((roster) => roster.status !== "withdrawn").length })
      : participantStatusSummary(data.participants || []),
    tables: t(isTeamTournament ? "teams.tournament.tablesHint" : "tournaments.info.tablesSubtitle")
  };
  return `
    <${wrapperTag} class="${wrapperClass}">
      ${tournament.status === "completed" && ["results", "standings"].includes(activeTab)
        ? `<details class="finished-tournament-info"><summary>${escapeHtml(tournament.name)} · ${adminLabel("О турнире", "Tournament details")}</summary>${tournamentCompactHeaderMarkup(data, options)}</details>`
        : tournamentCompactHeaderMarkup(data, options)}
      ${tournamentInfoTabs(activeTab, data, options)}
      ${!["preview", "settings", "results"].includes(activeTab) ? `<div class="panel-header tournament-tab-heading">
        <div>
          <h3 tabindex="-1">${titleByTab[activeTab]}</h3>
          ${subtitleByTab[activeTab] ? `<p class="muted">${escapeHtml(subtitleByTab[activeTab])}</p>` : ""}
        </div>
      </div>` : ""}
      ${tabActions ? `<div class="row-actions tournament-admin-tab-actions${activeTab === "matches" ? " tournament-round-actions" : ""}">${tabActions}</div>` : ""}
      ${tournamentCompletionBannerMarkup(data, options)}
      ${["results", "standings"].includes(activeTab) ? personalStandingMarkup(data, activeTab) : ""}
      ${tournamentInfoTabContent(activeTab, data, options)}
      ${canManage ? `<div class="message" data-message></div>` : ""}
    </${wrapperTag}>
  `;
}

function tournamentInfoTabDefinitions(data, options = {}) {
  const resultTabs = data?.tournament?.status === "completed" && (data.tournament.finalResults || data.finalResults)?.length
    ? [{ id: "results", label: t("results.tab") }] : [];
  const tabs = [
    ...resultTabs,
    { id: "preview", label: t("tournaments.tab.preview") },
    { id: "standings", label: t("tournaments.tab.standings") },
    { id: "matches", label: t("tournaments.tab.matches") },
    { id: "stats", label: t("tournaments.tab.stats") }
  ];
  if (options.publicRoute && canOpenMyRegistration(data)) tabs.splice(resultTabs.length + 1, 0, { id: "my-registration", label: myRegistrationTitle() });
  if (data?.tournament?.participantMode === "team") {
    tabs.push({ id: "participants", label: t("teams.tournament.rosters") });
  }
  if (data?.waitlist?.length || (data?.tournament?.waitlistEnabled && !data.tournament.startedAt)) {
    tabs.push({ id: "waitlist", label: t("tournaments.waitlist.title") + " (" + (data.waitlist?.length || 0) + ")" });
  }
  if (options.admin && canManageTournamentParticipants(data)) {
    if (data?.tournament?.participantMode !== "team") tabs.push({ id: "participants", label: t("tournaments.field.participants") });
    if (data?.tournament?.venueMode === "irl" || data?.tournament?.participantMode === "team") tabs.push({ id: "tables", label: t("tournaments.tab.tables") });
    tabs.push({ id: "settings", label: t("tournaments.tab.settings") });
  }
  return tabs;
}

function tournamentInfoActiveTab(data, options = {}) {
  const tabs = tournamentInfoTabDefinitions(data, options);
  const fallbackTab = tabs[0]?.id || "preview";
  const activeTab = tabs.some((tab) => tab.id === state.tournamentInfoTab) ? state.tournamentInfoTab : fallbackTab;
  state.tournamentInfoTab = activeTab;
  return activeTab;
}

function tournamentInfoTabs(activeTab, data, options = {}) {
  const tabs = tournamentInfoTabDefinitions(data, options);
  return `
    <div class="tabs tournament-info-tabs">
      ${tabs.map((tab) => `
        <button class="tab ${activeTab === tab.id ? "active" : ""}" data-tournament-info-tab="${tab.id}">${escapeHtml(tab.label)}</button>
      `).join("")}
    </div>
  `;
}

function tournamentInfoTabContent(activeTab, data, options = {}) {
  if (activeTab === "my-registration") return '<div data-my-registration><p class="muted">' + t("tournaments.loading") + '</p></div>';
  if (activeTab === "waitlist") return waitlistMarkup(data, options);
  if (activeTab === "results") return tournamentResultsMarkup(data);
  if (activeTab === "preview") return tournamentPreviewMarkup(data);
  if (activeTab === "settings" && options.admin) return adminUi().adminTournamentSettingsContent(data);
  if (activeTab === "participants") {
    if (options.admin && canManageTournamentParticipants(data)) return adminUi().adminTournamentParticipantsContent(data);
    return data?.tournament?.participantMode === "team"
      ? publicTeamRostersList(data.rosters || [], data)
      : publicParticipantsList(listedTournamentParticipants(data.participants || []));
  }
  if (activeTab === "tables") return adminUi().adminTournamentTablesContent(data);
  if (activeTab === "stats") return tournamentStatsContent(data);
  if (activeTab === "matches") return tournamentMatchesContent(data, options);
  return data?.tournament?.participantMode === "team" ? teamTournamentStandingsContent(data) : publicStandingsTable(data);
}

function waitlistMarkup({ tournament, waitlist = [], rounds }, options) {
  const manage = options.admin && tournament.viewer?.canManageWaitlist;
  const open = tournament.viewer?.waitlistOpen;
  const canAdmit = open && (!tournament.startedAt || (!tournament.roundDraft && rounds?.at(-1)?.status === "active"));
  const player = person => KTEntityLinks.player(person, person.name) +
    (person.factions?.length ? " · " + tournamentFactionsMarkup(person) : "");
  const rows = waitlist.map((entry, i) => `
    <article class="row-card waitlist-entry">
      <div>
        <div class="row-title"><span class="muted">${i + 1}.</span> ${entry.members ? escapeHtml(entry.name) : player(entry)}</div>
        ${(entry.members || []).map(m => `<div class="row-meta">${player(m)}</div>`).join("")}
        ${manage && entry.registrationContact ? `<div class="row-meta">${escapeHtml(entry.registrationContact)}</div>` : ""}
        ${manage ? adminUi().adminRegistrationAnswerDetails(entry, "waitlist", tournament) : ""}
      </div>
      ${manage && open ? `<div class="row-actions">
        ${canAdmit ? `<button type="button" class="primary-button" data-waitlist-promote="${entry.id}">${t("tournaments.waitlist.admit")}</button>` : ""}
        <button type="button" class="small-button" data-waitlist-remove="${entry.id}">${t("tournaments.waitlist.remove")}</button>
      </div>` : ""}
    </article>`).join("");
  return `<div class="tournament-participant-admin" data-waitlist>
    ${open ? `<p class="muted">${t(tournament.waitlistEnabled ? "tournaments.waitlist.info" : "tournaments.waitlist.paused")}</p>` : ""}
    ${rows || `<div class="empty">${t("tournaments.waitlist.empty")}</div>`}
    <div data-waitlist-error role="alert"></div>
  </div>`;
}

function tournamentMatchesContent(data, options = {}) {
  if (options.admin && data.tournament?.status === "registration_closed" && !data.rounds?.length) {
    return adminUi().adminTournamentWorkflow(data, true);
  }
  if (data?.tournament?.participantMode === "team") {
    return teamTournamentRoundsMarkup(data, options);
  }
  if (options.admin) {
    return adminUi().adminTournamentRoundsPanel(data);
  }
  return publicRoundsMarkup(data.rounds || [], data.tournament || {});
}

function displayedStandings(data) {
  const finalResults = data.tournament?.finalResults;
  return Array.isArray(finalResults) && finalResults.length ? finalResults : data.standings || [];
}

function viewerStanding(data, individual = false) {
  if (!state.me) return null;
  if (individual) return data.individualStandings?.find(row => !row.isProxy && row.userId === state.me.id);
  const tournament = data.tournament;
  const rows = displayedStandings(data);
  if (tournament.participantMode === "team") {
    const roster = data.rosters?.find(r => r.status !== "withdrawn" &&
      activeRosterMembersForUi(r).some(m => m.userId === state.me.id));
    return roster && rows.find(r => (r.rosterId ?? r.roster?.id) === roster.id);
  }
  const id = tournament.viewer?.participantId || data.participants?.find(p => p.userId === state.me.id)?.id;
  return id && rows.find(r => r.participantId === id);
}

function personalStandingMarkup(data, tab) {
  const individual = tab === "standings" && data.tournament.participantMode === "team" &&
    state.teamTournamentStandingsTabs?.[data.tournament.id] === "individual";
  const row = viewerStanding(data, individual);
  if (!row?.rank) return "";
  return `<dl class="kt-metric-strip personal-standing">
    ${metricCard(adminLabel("Ваше место", "Your rank"), row.rank)}
    ${metricCard(t("tournaments.standings.column.tp"), row.teamTournamentPoints ?? row.matchPoints ?? 0)}
    ${metricCard(t("results.wdl"), [row.wins, row.draws, row.losses].map(n => n ?? 0).join(" / "))}
  </dl>`;
}

function publicStandingsTable(data) {
  const standings = displayedStandings(data);
  const participants = TGTVTournamentResults.standingsParticipants(data);
  const tiebreakerColumns = (data.tournament?.tiebreakerOrder || [])
    .filter((key, index, order) => order.indexOf(key) === index)
    .map((key) => {
      if (key === "strength_of_schedule") {
        return { label: t("tiebreaker.strengthOfSchedule.label"), value: (row) => row.strengthOfSchedule ?? 0 };
      }
      if (key === "buchholz") return { label: t("tiebreaker.buchholz.label"), value: (row) => row.buchholz ?? 0 };
      if (key === "head_to_head") return { label: t("tiebreaker.headToHead.label"), value: (row) => row.headToHeadWins ?? 0 };
      if (key === "total_vp") return { label: t("tiebreaker.totalVp.label"), value: (row) => row.totalVp ?? 0 };
      if (key === "total_primary") return { label: t("tiebreaker.totalPrimary.label"), value: (row) => row.totalPrimary ?? 0 };
      if (key === "vp_diff") return { label: t("tiebreaker.vpDiff.label"), value: (row) => row.vpDiff ?? 0 };
      return null;
    })
    .filter(Boolean);
  if (!standings.length) return `<div class="empty">${t("tournaments.standings.empty")}</div>`;
  return `
    <div class="table-wrap">
      <table data-statistics-table="tournament-standings" class="data-table individual-standings-table" style="--table-metric-count:${2 + tiebreakerColumns.length}">
        <colgroup><col class="table-col-rank"><col><col class="table-col-text"><col span="${2 + tiebreakerColumns.length}" class="table-col-number"></colgroup>
        <thead>
          <tr>
            <th class="rank">#</th>
            <th>${t("tournaments.player.fallback")}</th>
            <th>${t("games.filter.teamLabel")}</th>
            <th>${t("tournaments.standings.column.tp")}</th>
            <th>${t("tournaments.standings.column.wdl")}</th>
            ${tiebreakerColumns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join("")}
          </tr>
        </thead>
        <tbody>
          ${standings.map((row) => {
            const participant = participants.get(row.participantId);
            const name = tournamentParticipantProfileLink(participant, t("tournaments.player.fallback"));
            return `
              <tr>
                <td class="rank">${row.rank}</td>
                <td>${participant?.status === "removed" ? `<s title="${escapeHtml(tournamentParticipantStatusLabel("removed"))}">${name}</s>` : name}</td>
                <td>${tournamentFactionsMarkup(participant || {})}</td>
                <td>${row.matchPoints}</td>
                <td>${row.wins}-${row.draws}-${row.losses}</td>
                ${tiebreakerColumns.map((column) => `<td>${column.value(row)}</td>`).join("")}
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function publicParticipantsList(participants) {
  if (!participants.length) return `<div class="empty">${t("tournaments.participants.empty")}</div>`;
  return `
    <div class="list">
      ${participants.map((participant) => `
        <div class="row-card compact-row-card">
          <div class="row-main">
            <div class="row-title">${tournamentParticipantProfileLink(participant)}</div>
            <div class="row-meta">${tournamentFactionsMarkup(participant)}</div>
          </div>
          <span class="status ${participant.status === "active" ? "completed" : participant.status === "pending_placement" ? "pending" : ""}">${escapeHtml(tournamentParticipantStatusLabel(participant.status))}</span>
        </div>
      `).join("")}
    </div>
  `;
}

function publicRoundsMarkup(rounds, tournament = {}) {
  if (!rounds.length) return `<div class="empty">${t("tournaments.matches.empty")}</div>`;
  // One history for the whole render: building it per match is quadratic in the number of matches.
  const data = { tournament, rounds };
  data.pairingHistory = tournamentPairingHistory(data);
  return tournamentRoundsTabbedMarkup(rounds, (match) => publicMatchMarkup({ ...match,
    pairingWarnings: individualPairingWarnings(match, data) }, tournament), tournament.id, tournament);
}

function defaultTournamentRoundNumber(rounds = [], tournament = {}) {
  const ordered = [...rounds].sort((a, b) => Number(a.roundNumber) - Number(b.roundNumber));
  if (tournament.status === "registration_closed") return ordered[0]?.roundNumber || 0;
  const active = ordered.filter((round) => round.status === "active");
  return Number((active[active.length - 1] || ordered[ordered.length - 1])?.roundNumber || 0);
}

function tournamentRoundMatchCounts(round, tournament = {}) {
  const counts = { total: 0, completed: 0, pending: 0, unplayed: 0 };
  const countStatus = (status) => {
    counts.total += 1;
    counts[status === "completed" ? "completed" : status === "pending_confirmation" ? "pending" : "unplayed"] += 1;
  };
  for (const match of round.matches || []) {
    if (match.isBye || match.resolution === "bye" || match.status === "cancelled") continue;
    if (tournament.participantMode !== "team") {
      countStatus(match.status);
      continue;
    }
    const games = new Map((match.games || []).map((link) => [Number(link.slot), link.game]));
    for (let slot = 1; slot <= (tournament.teamSize || 3); slot += 1) {
      const game = games.get(slot);
      const completed = game?.status === "completed" && game.result;
      // A forfeit keeps played results but does not leave unplayed games to finish.
      if (match.resolution && !completed) continue;
      countStatus(completed ? "completed" : game?.status === "pending_confirmation" ? "pending_confirmation" : "open");
    }
  }
  return counts;
}

function tournamentRoundMissionMarkup(round, tournament) {
  const team = tournament.participantMode === "team";
  const mission = round.metadata?.mission || round.mission || {};
  const assignments = team || (mission.killzone && mission.critOp) ? [] : (round.matches || [])
    .filter(match => !match.isBye && match.status !== "cancelled")
    .map(matchPreviewMission);
  const tables = team ? round.tables || round.metadata?.tables || [] : assignments;
  const missions = team ? round.metadata?.missions || round.missions || [] : assignments;
  const distinct = values => [...new Set(values.filter(Boolean))].join(", ") || "—";
  const killzone = mission.killzone || distinct(tables.map(table => table.killzone));
  const critOp = mission.critOp || distinct(missions.map(item => typeof item === "string" ? item : item.critOp));
  return `<div class="round-setup-tools tournament-round-mission">
    <span><b class="muted">${t("games.result.killzoneLabel")}:</b> ${escapeHtml(killzone)}</span>
    <span><b class="muted">${t(team ? "teams.pairing.pool" : "op.crit")}:</b> ${escapeHtml(critOp)}</span>
  </div>`;
}

function tournamentRoundProgressMarkup(round, tournament = {}) {
  const counts = tournamentRoundMatchCounts(round, tournament);
  return `<p class="round-match-summary" aria-live="polite" aria-atomic="true">${escapeHtml(plural("tournaments.round.matchCount", counts.total))} (<span class="match-result-state" data-result-state="completed">${escapeHtml(t("tournaments.round.playedCount", { count: counts.completed }))}</span>, <span class="match-result-state" data-result-state="pending">${escapeHtml(t("tournaments.round.pendingCount", { count: counts.pending }))}</span>, <span class="match-result-state" data-result-state="unplayed">${escapeHtml(t("tournaments.round.unplayedCount", { count: counts.unplayed }))}</span>)</p>`;
}

function normalizeTournamentMatchSearch(value) {
  return String(value || "").normalize("NFKC").toLocaleLowerCase()
    .replace(/(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\//g, "").replace(/@/g, "")
    .replace(/\s+/g, " ").trim();
}

function tournamentMatchSearchText(match) {
  const fields = [];
  const person = entry => {
    if (!entry) return;
    fields.push(entry.displayName, entry.displayNameSnapshot, entry.name, entry.user?.name,
      entry.registerNickname, entry.user?.registerNickname, entry.telegramContact, entry.user?.telegramContact);
    if (!entry.factionHidden) fields.push(entry.faction, entry.factionSnapshot, ...(entry.factions || []));
  };
  for (const roster of [match.rosterA, match.rosterB]) {
    if (!roster) continue;
    fields.push(roster.name, roster.teamNameSnapshot, roster.team?.name);
    (roster.members || []).forEach(person);
  }
  [match.participantA, match.participantB].forEach(person);
  return normalizeTournamentMatchSearch(fields.filter(Boolean).join(" "));
}

function tournamentRoundsTabbedMarkup(rounds, matchMarkup, selectionKey = "", tournament = {}) {
  const ordered = [...rounds].sort((a, b) => Number(a.roundNumber) - Number(b.roundNumber));
  const saved = selectionKey ? tournamentRoundSelections.get(String(selectionKey)) : null;
  const selectedRoundNumber = ordered.some((round) => Number(round.roundNumber) === saved) ? saved : defaultTournamentRoundNumber(ordered, tournament);
  return `
    <div class="tournament-round-switcher" data-tournament-round-switcher data-round-selection-key="${escapeHtml(selectionKey)}">
      <div class="tabs tournament-round-tabs" role="tablist" aria-label="${t("tournaments.round.tabsAria")}">
        ${ordered.map((round) => `
          <button
            class="tab ${Number(round.roundNumber) === selectedRoundNumber ? "active" : ""}"
            type="button"
            role="tab"
            aria-selected="${Number(round.roundNumber) === selectedRoundNumber ? "true" : "false"}"
            data-tournament-round-tab="${round.roundNumber}"
          >${t("tournaments.round.title", { number: round.roundNumber })}</button>
        `).join("")}
      </div>
      <div class="public-rounds">
        ${ordered.map((round) => `
        <section class="public-round" data-tournament-round-panel="${round.roundNumber}" ${Number(round.roundNumber) === selectedRoundNumber ? "" : "hidden"}>
          <div class="public-round-title">
            <strong>${t("tournaments.round.title", { number: round.roundNumber })}</strong>
            <span class="status ${round.status === "active" ? "pending" : round.status === "completed" ? "completed" : ""}">${escapeHtml(tournamentMatchStatusLabel(round.status, tournament, round.roundNumber))}</span>
          </div>
          <p class="tournament-round-deadline"><strong>${t("tournaments.round.deadline")}:</strong> ${tournamentRoundDeadlineMarkup(round)}</p>
          ${tournamentRoundMissionMarkup(round, tournament)}
          ${tournamentRoundProgressMarkup(round, tournament)}
          <div class="tournament-round-search">
            <div class="field">
              <label for="round-search-${escapeHtml(selectionKey)}-${round.roundNumber}">${t("tournaments.round.search")}</label>
              <input id="round-search-${escapeHtml(selectionKey)}-${round.roundNumber}" type="search" data-round-match-search placeholder="${t("tournaments.round.searchPlaceholder")}" value="${escapeHtml(state.tournamentMatchViews?.[selectionKey]?.queries?.[round.roundNumber] || "")}">
            </div>
            <button type="button" class="small-button" data-round-search-reset>${t("tournaments.table.reset")}</button>
          </div>

          <p class="field-help" data-round-search-count aria-live="polite" aria-atomic="true"></p>
          <div class="list tournament-round-matches">
            ${(round.matches || []).map(match => `<div data-round-match="${match.id}" data-live-key="round-match-${match.id}" data-round-search-text="${escapeHtml(tournamentMatchSearchText(match))}">${matchMarkup(match)}</div>`).join("")}
          </div>
          <p class="empty" data-round-search-empty hidden>${t("tournaments.round.searchEmpty")}</p>
        </section>
        `).join("")}
      </div>
    </div>
  `;
}

function tournamentGameDetailsLink(gameId) {
  if (!Number.isSafeInteger(gameId) || gameId <= 0) return "";
  return `<a class="small-button" href="/tournament#/games/game/${gameId}" data-app-link data-app-route>${t("play.action.details")}</a>`;
}

function publicMatchMarkup(match, tournament = {}, actions = publicMatchActions(match, tournament)) {
  const score = publicMatchScore(match, tournament);
  const mission = matchPreviewMission(match);
  const meta = matchSetupMeta(match, mission);
  const name = player => {
    const link = tournamentParticipantProfileLink(player);
    const nick = player?.status === "removed" ? `<s>${link}</s>` : link;
    if (!player || player.factionHidden) return nick;
    const result = match.result || match.pendingResult?.result;
    const playerScore = result?.scoresByParticipantId?.[player.id] ?? result?.scores?.[player.resultKey ?? player.userId ?? -player.id];
    const played = !result?.technical && playerScore?.faction;
    const faction = played ? KTEntityLinks.team(played)
      : player.factions?.length || player.faction ? tournamentFactionsMarkup(player) : "";
    return faction ? `${nick} <small class="muted">(${faction})</small>` : nick;
  };
  return `
    <details class="row-card tournament-match-disclosure" data-match-disclosure="${match.id}" ${state.tournamentMatchViews?.[tournament.id]?.expanded?.[match.id] ? "open" : ""}>
      <summary>
        <div class="row-main">
          <div class="row-title">${name(match.participantA)} vs ${match.isBye ? t("tournaments.match.byeUpper") : name(match.participantB)}</div>
          ${score ? `<div class="row-meta">${escapeHtml(score)}</div>` : ""}
        </div>
        <span class="status ${match.status === "active" || match.status === "pending_confirmation" ? "pending" : match.status === "completed" ? "completed" : ""}">${escapeHtml(tournamentMatchStatusLabel(match.status, tournament, match.roundNumber))}</span>
      </summary>
      <div class="tournament-match-content">
        ${match.isProxyMatch && match.status === "active" ? `<p class="row-meta">${t("tournaments.match.proxyHint")}</p>` : ""}
        ${meta ? `<div class="row-meta">${escapeHtml(meta)}</div>` : ""}
        ${match.isBye ? "" : teamTableImageMarkup(match.table?.imageId ? match.table : mission)}
        ${pairingWarningsMarkup(match.pairingWarnings)}
        <div class="row-actions">
          ${match.isBye ? "" : tournamentGameDetailsLink(match.gameId)}
          ${actions}
        </div>
      </div>
    </details>
  `;
}

function publicMatchActions(match, tournament = {}) {
  const userId = state.me?.id;
  if (!userId || match.isBye) return "";
  // The server checks the player recorded for this match, which survives a
  // replacement in the same seat, so the seat id alone is not enough.
  if (![match.participantA?.userId, match.participantB?.userId].includes(userId)) return "";
  if (tournament.status && tournament.status !== "in_progress") return "";
  if (match.status === "active") {
    return `<button class="small-button" data-public-tournament-result="${match.id}">${t("play.action.enterResult")}</button>`;
  }
  if (match.status === "pending_confirmation" && match.pendingResult?.result) {
    if (match.pendingResult.submittedBy === state.me?.id) {
      return `<button class="small-button" data-public-tournament-result="${match.id}">${t("play.action.editResult")}</button>`;
    }
    return `<button class="primary-button" data-public-tournament-review="${match.id}">${t("tournaments.action.review")}</button>`;
  }
  return "";
}

function publicMatchScore(match, tournament) {
  if (match.isBye) return t("tournaments.match.bye");
  if (match.doubleForfeit) return t("tournaments.match.doubleForfeit");
  if (match.status === "not_ready" && [match.participantA, match.participantB].some(p => p?.status === "removed")) {
    return t("tournaments.match.playerRemoved");
  }
  if (match.status === "not_ready" && tournament?.status === "registration_closed") return "";
  const result = match.result || match.pendingResult?.result;
  const a = match.participantA;
  const b = match.participantB;
  if (!result || !a || !b) return t("tournaments.match.waitingForResult");
  const scoreA = result.scoresByParticipantId?.[a.id] ?? result.scores?.[a.resultKey ?? a.userId ?? -a.id] ?? {};
  const scoreB = result.scoresByParticipantId?.[b.id] ?? result.scores?.[b.resultKey ?? b.userId ?? -b.id] ?? {};
  const totalA = Number(scoreA.total || 0);
  const totalB = Number(scoreB.total || 0);
  const winnerParticipantId = match.result ? match.winnerParticipantId : match.pendingResult?.winnerParticipantId;
  const winner = [a, b].find((participant) => participant.id === winnerParticipantId);
  const suffix = result.technical ? ` (${t("games.result.technical.label")})` : "";
  return winner
    ? `${t("tournaments.match.wonSuffix", { score: `${totalA}-${totalB}`, name: winner.displayName })}${suffix}`
    : `${totalA}-${totalB}`;
}

function matchPreviewMission(match) {
  const mission = match.mission || {};
  const table = match.table;
  const recorded = match.result?.killzone || match.pendingResult?.result?.killzone;
  if (mission.layout) return mission;
  const assignedLayout = table?.deployment || table?.layout;
  if (assignedLayout && (!mission.killzone || table.killzone === mission.killzone)) {
    return { ...mission, killzone: table.killzone || mission.killzone, layout: assignedLayout };
  }
  if (mission.killzone && recorded?.killzone && mission.killzone !== recorded.killzone &&
      !TGTVMapCatalog.mapsFor(mission.killzone).some(map => map.set === TGTVMapCatalog.editionName(recorded.killzone))) {
    return mission;
  }
  return {
    killzone: (recorded?.layout && recorded.killzone) || mission.killzone || table?.killzone || recorded?.killzone,
    layout: recorded?.layout,
    critOp: mission.critOp || recorded?.critOp
  };
}

function matchSetupMeta(match, mission) {
  const parts = [];
  if (match.table?.tableNumber) parts.push(t("tournaments.match.table", { number: match.table.tableNumber }));
  if (mission.killzone) parts.push(t("tournaments.mission.killzone", { name: mission.killzone }));
  if (mission.critOp) parts.push(t("tournaments.mission.critOp", { name: mission.critOp }));
  if (mission.layout) parts.push(t("tournaments.mission.layout", { layout: mapLayoutLabel(mission) }));
  return parts.join(" / ");
}

async function loadTournaments() {
  try {
    const [data, mine] = await Promise.all([
      api(`/api/tournaments?page=${state.tournamentsPage || 1}`),
      state.me ? api(`/api/tournaments?scope=mine&page=${state.myTournamentsPage || 1}`) : null
    ]);
    state.tournaments = data.tournaments || []; state.tournamentsPagination = data.pagination;
    state.myTournaments = mine?.tournaments || [];
    state.myTournamentsPagination = mine?.pagination || null;
    state.tournamentsError = "";
  } catch (err) {
    state.tournaments = [];
    state.myTournaments = [];
    state.myTournamentsPagination = null;
    state.tournamentsError = err.message;
  }
}

function pageTabs(section, tabs, active, { publicTabs = false } = {}) {
  if (!state.me?.isAdmin && !publicTabs) return "";
  return `
    <div class="tabs page-tabs">
      ${tabs.map((tab) => `
        <button class="tab ${active === tab.id ? "active" : ""}" data-page-tab="${section}" data-page-tab-value="${tab.id}">
          ${escapeHtml(tab.label)}
        </button>
      `).join("")}
    </div>
  `;
}

function venueTabs(scope, activeVenue) {
  return `
    <div class="tabs page-tabs venue-tabs" aria-label="${t("venue.tabsAria")}">
      <button class="tab ${activeVenue === "tts" ? "active" : ""}" data-venue-tab="${scope}" data-venue="tts">TTS</button>
      <button class="tab ${activeVenue === "irl" ? "active" : ""}" data-venue-tab="${scope}" data-venue="irl">${t("venue.irl")}</button>
      <button class="tab ${activeVenue === "combined" ? "active" : ""}" data-venue-tab="${scope}" data-venue="combined">${t("venue.combined")}</button>
    </div>
  `;
}

function wireVenueTabs() {
  document.querySelectorAll("[data-venue-tab]").forEach((button) => {
    button.addEventListener("click", async () => {
      const venue = ["combined", "irl"].includes(button.dataset.venue) ? button.dataset.venue : "tts";
      if (button.dataset.venueTab === "leaderboard") {
        state.leaderboardVenue = venue;
        state.leaderboardPage = 1;
        state.teamLeaderboardPage = 1;
        if (!state.leaderboardSeason) {
          if (state.leaderboardTab === "teams") await loadTeamLeaderboard();
          else await loadTop();
        }
      } else {
        state.statisticsVenue = venue;
        state.selectedStatisticsTeam = null;
      }
      syncAppHash();
      // The header and the menu stay as they are, so the switch does not look like a page reload.
      renderContent();
      document.querySelector(`[data-venue-tab="${button.dataset.venueTab}"][data-venue="${venue}"]`)?.focus({ preventScroll: true });
    });
  });
}

function wirePageTabs() {
  document.querySelectorAll("[data-page-tab]").forEach((button) => {
    onLive(button, "click", async () => {
      const section = button.dataset.pageTab;
      const value = button.dataset.pageTabValue;
      try {
        if (section === "achievements") {
          state.achievementCategory = value === "title" ? "title" : "achievement";
          state.selectedAchievementId = null;
        } else if (section === "leaderboard") {
          state.leaderboardTab = value;
          if (value !== "teams" && state.leaderboardSeason === currentRatingSeason().id) state.leaderboardSeason = "";
          if (value === "users") await adminUi().loadAdminUsers();
          else if (!state.leaderboardSeason) {
            if (value === "teams") await loadTeamLeaderboard();
            else await loadTop();
          }
        } else if (section === "teams") {
          state.teamsTab = value === "archive" ? "archive" : value === "admin" && state.me?.isAdmin ? "admin" : "mine";
          state.teamsArchiveId = "";
          state.focusInvitationId = null;
          state.teamProfile = null;
          if (state.teamsTab === "admin") await adminUi().loadAdminTeams();
          else if (state.teamsTab === "mine") await loadTeamsDashboard();
        } else if (section === "games") {
          state.gamesTab = value;
          await loadGamesSection();
        } else if (section === "tournaments") {
          state.tournamentsTab = value;
          if (value === "admin") {
            if (!state.selectedTournamentId && state.adminTournamentMode !== "create") state.adminTournamentMode = "list";
            await adminUi().loadTournamentAdmin();
          } else {
            state.adminTournamentMode = "list";
            state.selectedTournamentId = null;
            state.adminTournamentDetail = null;
            await loadTournaments();
          }
        }
        syncAppHash();
        renderShell();
      } catch (err) {
        setMessage(err.message, true);
      }
    });
  });
}

function activeTournamentTab(tab, canAdmin) {
  return ["leagues", "organizations", "archive"].includes(tab) || (tab === "admin" && canAdmin) ? tab : "public";
}

function tournamentPublicTabs(active) {
  return `<nav class="tabs page-tabs" aria-label="${t("nav.tournaments")}">
    ${[["public", "/tournaments", t("providers.tournamentTab")],
      ["leagues", leaguePageUrl(), adminLabel("Лиги", "Leagues")],
      ["organizations", "/tournament#/tournaments/organizations", t("providers.title")],
      ["archive", "/history/", adminLabel("Архив", "Archive")]].map(([id, href, label]) =>
      `<a href="${href}" data-app-link data-app-route class="tab${active === id ? " active" : ""}"${active === id ? ' aria-current="page"' : ""}>${label}</a>`
    ).join("")}
  </nav>`;
}

function renderTournaments(live = false) {
  if (state.view !== "tournaments") return;
  const detail = state.adminTournamentDetail;
  const slug = tournamentSlugFromLocation();
  if (slug) {
    const data = detail?.tournament?.slug === slug && state.tournamentsTab === "admin"
      ? { ...detail, management: true }
      : state.publicTournamentDetail?.tournament?.slug === slug ? state.publicTournamentDetail : null;
    if (data) renderPublicTournament(data, live);
    return;
  }
  if (!slug && state.tournamentsTab === "admin" && state.adminTournamentMode === "detail" && detail?.tournament?.slug) {
    state.administrationContext = false;
    pushAppLocation(tournamentPublicPath(detail.tournament.slug), { replace: true });
    renderPublicTournament({ ...detail, management: true }, live);
    return;
  }
  const content = document.querySelector("[data-content]");
  const tournaments = state.tournaments || [];
  const activeTab = activeTournamentTab(state.tournamentsTab, canOpenAdministration());
  state.tournamentsTab = activeTab;
  if (activeTab === "leagues") {
    if (!content.querySelector("[data-tournament-leagues]")) {
      content.innerHTML = `${tournamentPublicTabs(activeTab)}<div data-tournament-leagues></div>`;
      void mountTournamentLeagues(content.querySelector("[data-tournament-leagues]"), {
        api, t, locale: i18n.getLocale(), me: state.me,
        canCreate: Boolean(state.me?.capabilities?.canCreateTournaments || state.me?.isAdmin || state.me?.isSuperAdmin),
        slug: state.leagueSlug, track: state.leagueTrack,
        navigate: async (slug, track) => {
          pushAppLocation(leaguePageUrl(slug, track));
          await handleHashNavigation();
        }
      });
    }
    return;
  }
  if (activeTab === "organizations") {
    if (!content.querySelector("[data-tournament-providers]")) {
      content.innerHTML = `${tournamentPublicTabs(activeTab)}<div data-tournament-providers></div>`;
      void mountTournamentProviders(content.querySelector("[data-tournament-providers]"));
    }
    return;
  }
  if (activeTab === "archive") {
    if (!content.querySelector("[data-tournament-archive]")) {
      content.innerHTML = `${tournamentPublicTabs(activeTab)}<div data-tournament-archive></div>`;
      mountTournamentArchive(content.querySelector("[data-tournament-archive]"));
    }
    return;
  }
  setLiveContent(content, `
    ${activeTab === "public" ? tournamentPublicTabs(activeTab) : ""}
    ${activeTab === "admin" ? `<a href="/tournament#/administration/tournaments" data-app-link data-app-route class="text-link-button">← ${adminLabel("Администрирование / Турниры", "Administration / Tournaments")}</a>` : ""}
    ${activeTab === "admin" ? adminUi().adminTournamentAdminView() : `
      <section class="card panel">
      <div class="panel-header">
        <div>
          <h2>${t("nav.tournaments")}</h2>
          <p class="muted">${t("tournaments.page.hint")}</p>
        </div>
        ${canCreateTournamentUi() ? `<a class="primary-button" data-app-link data-app-route href="/tournament#/administration/tournaments/admin/create">${t("admin.tournament.list.create")}</a>` : ""}
      </div>
      ${state.tournamentsError ? `<div class="empty">${escapeHtml(state.tournamentsError)}</div>` : `
        ${tournamentListSections(tournaments, { mine: state.me ? state.myTournaments : null, minePagination: state.myTournamentsPagination })}
        ${state.tournamentsPagination ? paginationMarkup("tournaments",state.tournamentsPagination,"tournaments.pagination.items") : ""}
      `}
      </section>
    `}
  `, live);
  wirePageTabs();
  wirePaginationControls();
  if (activeTab === "admin") {
    adminUi().wireAdminTournamentControls();
    liveRefresh.schedule();
    return;
  }
  wireTournamentListSections();
  wireTournamentCards(content);
  liveRefresh.schedule();
}

function wireTournamentCards(container) {
  wireTournamentCheckIns(container);
  container.querySelectorAll("[data-tournament-open]").forEach(button => {
    onLive(button, "click", () => navigateToPublicTournament(button.dataset.tournamentOpen));
  });
  wireTournamentEditButtons(container);
}

function wireTournamentListSections() {
  document.querySelectorAll("[data-tournament-list-section]").forEach(details => {
    onLive(details, "toggle", () => {
      state.tournamentListExpanded[details.dataset.tournamentListSection] = details.open;
    });
  });
}

function tournamentListSections(tournaments, { admin = false, renderCard = publicTournamentCard, mine = null, minePagination = null, expanded = state.tournamentListExpanded } = {}) {
  if (!tournaments.length && (admin || mine === null)) return `<div class="empty">${t(admin ? "admin.tournament.list.empty" : "tournaments.list.empty")}</div>`;
  const sections = [
    ...(!admin && mine !== null ? [{ id: "mine", title: t("tournaments.section.mine"), items: mine, pagination: minePagination }] : []),
    { id: "ongoing", title: t("tournaments.section.ongoing"), items: tournaments.filter((tournament) => tournament.status === "in_progress") },
    {
      id: "future",
      title: t("tournaments.section.future"),
      items: tournaments.filter((tournament) =>
        ["registration_open", "registration_closed"].includes(tournament.status) || (admin && tournament.status === "draft")
      )
    },
    {
      id: "ended",
      title: t("tournaments.section.ended"),
      items: tournaments.filter((tournament) => ["completed", "cancelled"].includes(tournament.status))
    }
  ];
  return `
    <div class="tournament-sections">
      ${sections.map((section) => `
        <details class="tournament-list-section" data-tournament-list-section="${admin ? "admin" : "public"}-${section.id}" ${(expanded[`${admin ? "admin" : "public"}-${section.id}`] ?? section.id !== "ended") ? "open" : ""}>
          <summary class="tournament-list-heading">
            <h3>${escapeHtml(section.title)}</h3>
            <span>${section.pagination?.total ?? section.items.length}</span>
          </summary>
          <div class="tournament-list-body">
          <div class="list ${admin ? "admin-tournament-list" : "tournament-card-list"}">
            ${section.items.length ? section.items.map(renderCard).join("") : `<div class="empty compact-empty">${t("tournaments.section.empty")}</div>`}
          </div>
          ${section.pagination ? paginationMarkup("my-tournaments", section.pagination, "tournaments.pagination.items") : ""}
          </div>
        </details>
      `).join("")}
    </div>
  `;
}

function historyTournamentLink(tournament) {
  return `<a class="primary-button" data-app-link data-app-route href="/history/?event=${encodeURIComponent(tournament.historyKey)}">${adminLabel("Протокол турнира", "Tournament archive")}</a>`;
}

function publicTournamentCard(tournament) {
  return `
    <div class="row-card tournament-card">
      <div class="row-main tournament-card-main">
        <div class="tournament-card-heading">
          ${tournament.logoData || tournament.provider ? tournamentLogoMarkup(tournament) : ""}
          <div>
          <div class="row-title">${escapeHtml(tournament.name || t("tournaments.list.untitled"))}</div>
          ${tournament.provider ? eventProviderLink(tournament.provider) : ""}
          <div class="row-meta">${escapeHtml(tournamentFormatLabel(tournament))} / ${escapeHtml(tournamentStatusLabel(tournament.status))}</div>
          ${tournament.viewer?.waitlistId ? `<span class="tag">${t("tournaments.waitlist.title")}</span>` : ""}
          </div>
        </div>
        <dl class="tournament-card-facts">
          ${tournamentCardFact(t(tournament.participantMode === "team" ? "teams.tournament.rosters" : "tournaments.field.participants"), tournamentParticipantCountLabel(tournament))}
          ${tournamentCardFact(t("tournaments.card.rating"), tournament.ratingPolicy === "ranked" ? t("tournaments.card.ranked") : t("tournaments.card.unranked"))}
          ${tournamentCardFact(t("tournaments.field.venue"), venueModeLabel(tournament.venueMode))}
          ${tournamentCardFact(t("tournaments.card.starts"), tournamentDateLabel(tournament))}
          ${tournamentCardFact(t("tournaments.field.rounds"), tournamentRoundCountLabel(tournament))}
          ${tournament.classifiedOnly ? tournamentFactionPolicy(tournament) : ""}
          ${tournament.venueMode === "irl" && tournament.venueAddress ? `
            <div class="tournament-card-address">
              <dt>${t("tournaments.field.venueAddress")}</dt>
              <dd>${escapeHtml(tournament.venueAddress)}</dd>
            </div>
          ` : ""}
        </dl>
      </div>
      <div class="tournament-card-actions">
        <span class="status ${tournamentStatusClass(tournament.status)}">${escapeHtml(tournamentStatusLabel(tournament.status))}</span>
        <div class="tournament-card-buttons">
          ${tournament.historyKey ? historyTournamentLink(tournament) : `
            <a href="/tournaments/${escapeHtml(tournament.slug)}" data-app-link class="primary-button" data-tournament-open="${escapeHtml(tournament.slug)}">${t("tournaments.card.open")}</a>
            ${tournamentCheckInButton(tournament)}${tournamentEditButton(tournament)}`}
        </div>
      </div>
    </div>
  `;
}

function tournamentCardFact(label, value) {
  return `
    <div>
      <dt>${escapeHtml(label)}</dt>
      <dd>${escapeHtml(value)}</dd>
    </div>
  `;
}

function tournamentParticipantCountLabel(tournament) {
  const count = Number(tournament.participantCount || 0);
  const limit = tournamentParticipantLimit(tournament);
  return limit ? `${count}/${limit}` : String(count);
}

function tournamentParticipantLimit(tournament) {
  if (tournament.registrationLimit) return Number(tournament.registrationLimit);
  if (tournament.format !== "single_elimination") return 0;
  return Number(tournament.singleEliminationSize || 0);
}

function tournamentRegistrationQueues(data) {
  return data.tournament.registrationLimit && (data.waitlist?.length || tournamentRegistrationCount(data) >= data.tournament.registrationLimit);
}

function tournamentRegistrationCount(data) {
  const entries = data.tournament?.participantMode === "team" ? data.rosters : data.participants;
  return (entries || []).filter((entry) => !["withdrawn", "removed"].includes(entry.status)).length;
}

function tournamentRoundCountLabel(tournament) {
  if (tournament.format === "swiss") {
    return String(tournament.swissRoundCount || tournament.roundCount || 0);
  }
  const size = Number(tournament.singleEliminationSize || 0);
  if (size > 1) return String(Math.ceil(Math.log2(size)));
  return String(tournament.roundCount || 0);
}

async function handleSharedChallengeHash() {
  const token = sharedChallengeTokenFromHash();
  if (!token || state.sharedChallengeTokenHandled === token) return;
  state.sharedChallengeTokenHandled = token;
  try {
    const data = await api(`/api/challenges/share/${encodeURIComponent(token)}`);
    const challenge = data.challenge;
    if (!challenge || challenge.status !== "pending") {
      throw new Error(t("play.share.alreadyHandled"));
    }
    if (challenge.toUserId !== state.me?.id) {
      throw new Error(t("play.share.wrongRecipient"));
    }
    const opponentName = challenge.from?.name || t("games.review.opponentFallback");
    if (!await confirmAction({ message: t("dialog.play.acceptChallenge", { name: opponentName, format: challengeFormat(challenge) }), confirmLabel: t("play.action.accept"), danger: false })) {
      clearSharedChallengeHash();
      state.sharedChallengeTokenHandled = "";
      return;
    }
    await api(`/api/challenges/share/${encodeURIComponent(token)}/accept`, { method: "POST" });
    clearSharedChallengeHash();
    state.sharedChallengeTokenHandled = "";
    await refresh();
    state.view = "play";
    renderShell();
  } catch (err) {
    window.alert(err.message);
  }
}

function emailRegistrationField() {
  return '<div class="field" data-email-registration hidden><label for="register-email">' + adminLabel("Почта", "Email") + '</label><input id="register-email" name="email" type="email" autocomplete="email" maxlength="254" disabled><p class="muted small-note">' + adminLabel("После регистрации подтвердите адрес по ссылке из письма.", "After registering, confirm your address using the emailed link.") + "</p></div>";
}
function wireEmailRegistration() {
  const wrapper = document.querySelector("[data-email-registration]");
  if (!wrapper) return;
  fetch("/api/auth/email-config").then(r => { if (!r.ok) throw Error(); return r.json(); }).then(config => {
    if (!wrapper.isConnected) return;
    wrapper.hidden = !config.enabled;
    wrapper.querySelector("input").disabled = !config.enabled;
    wrapper.querySelector("input").required = config.enabled;
  }).catch(() => {});
}
function emailProfileMarkup() {
  const email = state.me.emailAccount;
  const details = email?.pendingEmail ? adminLabel("Ожидает подтверждения: ", "Awaiting confirmation: ") + email.pendingEmail :
    email?.email ? adminLabel("Подтверждена: ", "Confirmed: ") + email.email : adminLabel("Добавьте почту для восстановления доступа.", "Add an email to recover access.");
  return '<div class="settings-block profile-dashboard-card"><h3>' + adminLabel("Почта и доступ", "Email & access") + '</h3><p class="muted">' + escapeHtml(details) +
    '</p><a class="small-button" href="/account-email.html">' + adminLabel("Настроить почту", "Email settings") + "</a></div>";
}

function renderAuth() {
  const setupOpen = false;
  const title = state.authMode === "setup"
    ? t("auth.title.setup")
    : state.authMode === "register"
      ? t("auth.title.register")
      : t("auth.title.login");
  const subtitle = state.authMode === "setup"
    ? t("auth.subtitle.setup")
    : state.authMode === "register"
      ? t("auth.subtitle.register")
      : t("auth.subtitle.login");
  const action = state.authMode === "setup" ? t("auth.action.setup") : state.authMode === "register" ? t("auth.action.register") : t("auth.action.login");
  const profileFields = state.authMode !== "login" ? `
    ${emailRegistrationField()}
    <div class="field">
      <label for="telegram-contact">${t("auth.field.telegramContact")}</label>
      <input id="telegram-contact" name="telegramContact" maxlength="80" placeholder="${t("auth.field.telegramContactPlaceholder")}" required>
    </div>
  ` : "";
  const passwordMinLength = state.authMode === "login" ? 1 : 6;
  const confirmPasswordField = state.authMode !== "login"
    ? passwordFieldMarkup(t("auth.field.confirmPassword"), "confirmPassword", "confirm-password", "new-password", 6)
    : "";

  app.innerHTML = `
    <main class="auth-layout">
      <section class="brand-panel">
        <div>
          <img class="brand-logo" data-companion-logo="mark" src="${window.KTCompanion.brandLogoUrl()}" width="190" height="126" alt="KT Companion">
          <h1>${t("auth.brand.title")}</h1>
          <p>${t("auth.brand.tagline")}</p>
        </div>
      </section>
      <section class="auth-stack">
        <div class="card auth-card">
          <div class="tabs">
            <button class="tab ${state.authMode === "login" ? "active" : ""}" data-auth-tab="login">${t("auth.tab.signIn")}</button>
            <button class="tab ${state.authMode === "register" ? "active" : ""}" data-auth-tab="register">${t("auth.tab.register")}</button>
            ${setupOpen ? `<button class="tab ${state.authMode === "setup" ? "active" : ""}" data-auth-tab="setup">${t("auth.tab.admin")}</button>` : ""}
          </div>
          <h2 class="section-title">${title}</h2>
          <p class="section-subtitle">${subtitle}</p>
          <form data-auth-form>
            <div class="field">
              <label for="name">${t(state.authMode === "login" ? "auth.field.login" : "auth.field.name")}</label>
              <input id="name" name="name" autocomplete="username" autocapitalize="none" spellcheck="false" required minlength="${state.authMode === "login" ? 1 : 2}" maxlength="${state.authMode === "login" ? 254 : 24}">
            </div>
            ${passwordFieldMarkup(t("auth.field.password"), "password", "password", state.authMode === "login" ? "current-password" : "new-password", passwordMinLength)}
            ${confirmPasswordField}
            ${profileFields}
            <button class="primary-button" type="submit">${action}</button>
            <div class="message" data-message></div>
          </form>
          <a class="documentation-auth-link" href="/account-email.html#forgot">${adminLabel("Забыли пароль?", "Forgot password?")}</a>
          <a class="documentation-auth-link" href="/tournament#/documentation">${t("nav.documentation")}</a>
        </div>
      </section>
    </main>
  `;

  document.querySelectorAll("[data-auth-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      state.authMode = button.dataset.authTab;
      renderAuth();
    });
  });
  document.querySelector("[data-auth-form]").addEventListener("submit", submitAuth);
  wireEmailRegistration();
  wirePasswordToggles();
}

function passwordFieldMarkup(label, name, id, autocomplete, minLength = 6) {
  return `
    <div class="field">
      <label for="${id}">${label}</label>
      <div class="password-control">
        <input id="${id}" name="${name}" type="password" autocomplete="${autocomplete}" required minlength="${minLength}">
        <button class="password-toggle" type="button" data-password-toggle="${id}" aria-label="${t("auth.password.show")}" aria-pressed="false">
          ${eyeIcon()}
        </button>
      </div>
    </div>
  `;
}

function eyeIcon() {
  return `
    <svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
      <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/>
    </svg>
  `;
}

function wirePasswordToggles() {
  document.querySelectorAll("[data-password-toggle]").forEach((button) => {
    button.addEventListener("click", () => {
      const input = document.getElementById(button.dataset.passwordToggle);
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      button.setAttribute("aria-label", show ? t("auth.password.hide") : t("auth.password.show"));
      button.setAttribute("aria-pressed", String(show));
    });
  });
}

async function submitAuth(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const body = { name: form.get("name"), password: form.get("password") };
  if (state.authMode !== "login") {
    body.confirmPassword = form.get("confirmPassword");
    if (body.password !== body.confirmPassword) {
      setMessage(t("message.auth.passwordMismatch"), true);
      return;
    }
    body.telegramContact = form.get("telegramContact");
    body.email = form.get("email");
    body.locale = i18n.getLocale();
  }
  const path = state.authMode === "setup" ? "/api/setup-admin" : state.authMode === "register" ? "/api/register" : "/api/login";
  try {
    await api(path, { method: "POST", body });
    await refresh();
    window.KTCompanion?.changed();
    if (window.KTCompanion?.returnAfterLogin()) return;
    await loadTop();
    const routed = await applyAppRouteFromHash();
    if (!routed && !tournamentSlugFromLocation()) {
      state.view = state.authMode === "register" && state.me?.emailAccount?.pendingEmail ? "profile" : "play";
      syncAppHash({ replace: true });
    }
    render();
  } catch (err) {
    setMessage(err.message, true);
  }
}

function renderShell() {
  window.TGTV_CALENDAR?.unmount?.();
  cleanupTournamentProviders?.();
  cleanupTournamentProviders = null;
  if (!tournamentSlugFromLocation()) leavePublicTournamentRoute();
  renderNotificationControl();
  setSidebarOpen(false);
  app.innerHTML = `
    <header class="topbar">
      <div class="topbar-title">
        <div class="app-brand">
          <img class="app-logo" data-companion-logo="mark" src="${window.KTCompanion.brandLogoUrl()}" width="64" height="42" alt="KT Companion">
          <div>
            <div class="app-brand-name">${t("nav.brand.name")}</div>
            <div class="app-brand-subtitle">${t("nav.brand.subtitle")}</div>
          </div>
        </div>
        <button class="menu-toggle" type="button" data-sidebar-toggle aria-label="${t("nav.openNavigation")}" aria-expanded="false" aria-controls="tournament-navigation">
          <span></span>
          <span></span>
          <span></span>
        </button>
        ${state.me ? `<a href="/tournament#/profile" data-app-link class="tournament-header-profile" data-header-profile title="${t("nav.openProfile")}">
          <span class="mark avatar-button">${avatarMarkup(state.me)}</span>
          <span class="tournament-header-identity">
            <span class="tournament-header-name" data-ui-skip>${escapeHtml(state.me.name)}</span>
            <span class="rating-pill inline-rating">${t("profile.rating.mmr")} ${playerRating(state.me, "combined")}</span>
          </span>
        </a>` : ""}
      </div>
    </header>
    <button class="sidebar-backdrop" data-sidebar-close tabindex="-1" aria-label="${t("nav.closeNavigation")}"></button>
    <main class="layout">
      <aside class="card sidebar" id="tournament-navigation" aria-label="${t("nav.openNavigation")}">
        <button class="nav-button sidebar-close" type="button" data-sidebar-dismiss>${t("nav.closeNavigation")}</button>
        ${navButton("top", t("nav.leaderboard"))}
        ${state.me ? navButton("play", t("nav.myGames")) : ""}
        ${navButton("games", t("nav.games"))}
        ${navButton("tournaments", t("nav.tournaments"))}
        ${navButton('calendar', t('calendar.title'))}
        ${navButton("teams", t("nav.playerTeams"))}
        ${navButton("statistics", t("nav.stats"))}
        ${state.me ? navButton("profile", t("nav.profile")) : ""}
        ${state.me ? navButton("challenge", t("nav.challenge")) : ""}
        ${navButton("achievements", t("achievements.title"))}
        ${navButton("documentation", t("nav.documentation"))}
        ${state.me ? navButton("feedback", t("nav.feedback")) : ""}
        ${canOpenAdministration() ? navButton("administration", adminLabel("Администрирование", "Administration")) : ""}
        ${state.me ? `<button class="nav-button sidebar-logout" data-logout>${t("nav.signOut")}</button>` : `<a class="nav-button sidebar-login" href="${escapeHtml(window.KTCompanion.loginUrl())}">${t("auth.tab.signIn")}</a>`}
      </aside>
      <div class="content">
        ${state.administrationContext && !["administration", "tournaments"].includes(state.view) ? `<nav class="administration-breadcrumb"><a href="/tournament#/administration/overview" data-app-link data-app-route class="text-link-button">← ${adminLabel("Администрирование", "Administration")}</a></nav>` : ""}
        <section class="content" data-content></section>
      </div>
    </main>
  `;

  const header = app.querySelector(".topbar");
  if (window.KTCompanion?.setTournamentHeader?.(header.querySelector("[data-header-profile]"), header.querySelector("[data-sidebar-toggle]"))) header.remove();
  document.querySelector("[data-sidebar-toggle]").addEventListener("click", () => {
    setSidebarOpen(!document.body.classList.contains("sidebar-open"));
  });
  document.querySelector("[data-sidebar-close]").addEventListener("click", () => setSidebarOpen(false));
  document.querySelector("[data-sidebar-dismiss]").addEventListener("click", () => setSidebarOpen(false));
  setSidebarOpen(false);
  document.querySelector("[data-logout]")?.addEventListener("click", logout);
  document.querySelector("[data-header-profile]")?.addEventListener("click", async () => {
    setSidebarOpen(false);
    state.adminPasswordReset = null;
    state.administrationContext = false;
    state.view = "profile";
    state.playerProfile = null;
    state.selectedChallengeUserId = state.me?.id;
    syncAppHash();
    renderShell();
    await loadChallengeProgress(state.me?.id);
    if (state.view === "profile") renderShell();
  });
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", async () => {
      setSidebarOpen(false);
      const targetView = button.dataset.view;
      state.administrationContext = targetView === "administration";
      state.adminPasswordReset = null;
      state.view = targetView;
      if (targetView === "achievements") state.selectedAchievementId = null;
      state.playerProfile = null;
      state.selectedGameId = null;
      state.selectedTeamMatchId = null;
      state.teamPairingDetail = null;
      state.focusChallengeId = null;
      state.focusInvitationId = null;
      if (targetView === "challenge") {
        state.challengeOpenedFromProfile = false;
        state.selectedChallengeUserId = state.me?.id;
      } else {
        state.selectedChallengeUserId = null;
        state.challengeOpenedFromProfile = false;
      }
      if (targetView === "feedback") state.feedbackMode = "form";
      if (targetView === "documentation") state.documentationPage = "";
      if (targetView === "top") { state.leaderboardTab = "leaderboard"; state.leaderboardSeason = ""; }
      if (targetView === "games") state.gamesTab = "history";
      if (targetView === "tournaments") {
        state.tournamentsPage = 1;
        state.tournamentsTab = "public";
        state.providerSlug = "";
        state.providerInvitationId = "";
        state.adminTournamentMode = "list";
        state.selectedTournamentId = null;
        state.adminTournamentDetail = null;
      }
      if (targetView === "teams") {
        state.teamProfile = null;
        state.teamsTab = "mine";
        state.teamsScope = state.teamsQuery = state.teamsArchiveId = "";
      }
      syncAppHash();
      renderShell();
      window.scrollTo(0, 0);
      try {
        if (targetView === "administration") { await loadAdminUi(); await adminUi().loadAdministration(); }
        if (targetView === "play") await refresh();
        if (targetView === "games") await loadGamesSection();
        if (targetView === "tournaments") await loadTournaments();
        if (targetView === "teams") await loadTeamsDashboard();
        if (targetView === "statistics") await loadStatisticsGames();
        if (targetView === "profile") await loadChallengeProgress(state.me?.id);
        if (targetView === "challenge") await loadChallengeProgress(state.selectedChallengeUserId || state.me?.id);
        if (targetView === "top") await loadTop();
      } finally {
        if (state.view === targetView) renderShell();
      }
    });
  });

  renderContent();
}

// The open section without the header and the menu around it.
function renderContent() {
  if (state.view === "administration") adminUi().renderAdministration();
  else if (state.view === "profile") renderProfile();
  else if (state.view === "achievements") renderAchievements();
  else if (state.view === "player") renderPlayerProfile();
  else if (state.view === "games") renderGames();
  else if (state.view === "tournaments") renderTournaments();
  else if (state.view === 'calendar') renderCalendar();
  else if (state.view === "teams") renderTeams();
  else if (state.view === "gameDetail") {
    if (state.gameDetailMode === "review") renderResultReview(state.selectedGameId);
    else if (["result", "edit"].includes(state.gameDetailMode)) renderResultForm(state.selectedGameId, { adminEdit: state.administrationContext && state.gameDetailMode === "edit" && canManageGameUi(getKnownGame(state.selectedGameId)) });
    else renderGameDetail();
  }
  else if (state.view === "teamPairing") renderTeamPairing();
  else if (state.view === "roster") renderRosterProfile();
  else if (state.view === "statistics") renderStatistics();
  else if (state.view === "challenge") renderChallenge();
  else if (state.view === "feedback") renderFeedback();
  else if (state.view === "documentation") renderDocumentation();
  else if (state.view === "top") renderTop();
  else renderPlay();
  scopeAdministrationLinks(document.querySelector("[data-content]"));
  liveRefresh.schedule();
}

// The stylesheet travels with the script: both are needed by exactly the
// readers who open Documentation, and by nobody else. Injected without waiting
// on it, so a slow stylesheet cannot hold up the page it belongs to -- it lands
// before the article does in practice, and the tokens it relies on are already
// in styles.css.
// The administration UI lives in its own file. It is a fifth of the client
// bundle and runs for nobody else, so it is fetched once /api/me confirms the
// visitor is an administrator -- before the first render, which is what lets
// the synchronous markup builders below keep calling it directly.
let adminUiPromise = null;
let tournamentProvidersUiPromise = null;
let cleanupTournamentProviders = null;
let providerIdentityRequest = null;

function canCreateTournamentUi() {
  return Boolean(state.me?.capabilities?.canCreateTournaments || state.me?.capabilities?.canCreateProviderEvents || state.me?.isAdmin || state.me?.isSuperAdmin);
}

function providerLogoUrl(provider) {
  return /^\/api\/tournament-provider-logos\/\d+(?:\?v=[a-f0-9]+)?$/i.test(provider?.logoUrl || "") ? provider.logoUrl : "";
}

function eventProviderLink(provider, { inline = false } = {}) {
  if (!provider?.slug) return "";
  const href = `/tournament#/tournaments/organizations/${encodeURIComponent(provider.slug)}`;
  const link = `<a class="text-link-button" href="${href}" data-app-link data-app-route>${escapeHtml(provider.name)}</a>`;
  return inline ? link : `<div class="row-meta">${link}</div>`;
}

async function refreshProviderIdentity() {
  if (!state.me) return;
  if (!providerIdentityRequest) {
    const reviewing = state.me;
    providerIdentityRequest = api("/api/me").then(data => {
      if (state.me !== reviewing) return;
      state.me = data.user;
      window.KTCompanion?.setUser(state.me);
    }).finally(() => { providerIdentityRequest = null; });
  }
  return providerIdentityRequest;
}

async function loadCreationProviders(user) {
  if (user.isAdmin || user.isSuperAdmin) {
    const providers = [];
    let totalPages = 1;
    for (let page = 1; page <= totalPages; page++) {
      const data = await api(`/api/tournament-providers?page=${page}`);
      providers.push(...data.providers);
      totalPages = data.pagination.totalPages;
    }
    return providers;
  }
  if (!user.capabilities?.canCreateProviderEvents) return [];
  return (await api("/api/tournament-providers/dashboard")).providers;
}

async function loadEventProviderOptions(preferredSlug = "", fixed = null) {
  const user = state.me;
  if (!user) return { options: [] };
  const [ui, provider, available] = await Promise.all([
    loadTournamentProvidersUi(),
    fixed ? fixed.provider : preferredSlug
      ? api(`/api/tournament-providers/${encodeURIComponent(preferredSlug)}`).then(data => data.provider) : null,
    fixed ? [] : loadCreationProviders(user)
  ]);
  if (!state.me || state.me.id !== user.id) return { options: [] };
  const providers = provider ? [provider, ...available] : available;
  const lostPlatformAccess = (user.isAdmin || user.isSuperAdmin) && !(state.me.isAdmin || state.me.isSuperAdmin);
  const permitted = lostPlatformAccess && !fixed ? providers.filter(item => item.viewer?.isMember) : providers;
  const options = ui.eventCreationOptions(state.me, permitted, fixed?.id ?? null);
  const requested = fixed?.id ?? provider?.id;
  const selectedValue = requested == null ? options[0]?.value : String(requested);
  if (requested != null && !options.some(option => option.value === selectedValue)) return { options: [] };
  return { options, selectedValue, fixed: Boolean(fixed) };
}

function providerEventField(data, id, personalKey) {
  if (!data?.options.length) return "";
  return window.TGTV_TOURNAMENT_PROVIDERS.eventProviderField({
    ...data, t: key => t(key === "providers.event.personal" ? personalKey : key), escapeHtml, id
  });
}

function loadTournamentProvidersUi() {
  tournamentProvidersUiPromise ??= loadTournamentAssets(["tournament-providers.css", "tournament-providers.js"],
    "tournaments-1.10.80", "TGTV_TOURNAMENT_PROVIDERS", t("providers.loadError")).catch(error => {
    tournamentProvidersUiPromise = null;
    throw error;
  });
  return tournamentProvidersUiPromise;
}

function loadTournamentAssets(filenames, version, globalName, errorMessage) {
  const assets = filenames.map(filename => {
    const element = document.createElement(filename.endsWith(".css") ? "link" : "script");
    const url = `/${filename}?v=${version}`;
    if (element.tagName === "LINK") {
      element.rel = "stylesheet";
      element.href = url;
    } else {
      element.async = false;
      element.src = url;
    }
    return element;
  });
  return Promise.all(assets.map(element => new Promise((resolve, reject) => {
    element.onload = resolve;
    element.onerror = () => reject(new Error(errorMessage));
    document.head.append(element);
  }))).then(() => {
    if (!window[globalName]) throw new Error(errorMessage);
    return window[globalName];
  }).catch(error => {
    assets.forEach(element => element.remove());
    throw error;
  });
}

let tournamentLeaguesUiPromise;
async function mountTournamentLeagues(container, options) {
  container.innerHTML = `<section class="card panel" role="status">${t("common.loading")}</section>`;
  try {
    tournamentLeaguesUiPromise ??= loadTournamentAssets(
      ["tournament-leagues.css", "tournament-leagues-editor.js", "tournament-leagues.js"], "tournaments-1.10.80",
      "KTLeagues", adminLabel("Не удалось загрузить лиги", "Could not load leagues")
    ).catch(error => { tournamentLeaguesUiPromise = null; throw error; });
    const ui = await tournamentLeaguesUiPromise;
    if (container.isConnected) await ui.mount(container, options);
  } catch (error) {
    if (!container.isConnected) return;
    container.innerHTML = `<section class="card panel"><p role="alert">${escapeHtml(error.message)}</p><button type="button" class="small-button">${t("providers.retry")}</button></section>`;
    container.querySelector("button").onclick = () => mountTournamentLeagues(container, options);
  }
}

let tournamentArchiveUiPromise;
// Loaded before the render, like the tournament list, so Back returns to the same place in it.
async function loadTournamentArchive() {
  const { pathname, search } = window.location;
  const archive = { search };
  state.tournamentArchive = null;
  try {
    tournamentArchiveUiPromise ??= loadTournamentAssets(
      ["history/history.css", "history/history.js"], "tournaments-1.10.80",
      "KTArchive", adminLabel("Не удалось загрузить архив", "Could not load the archive")
    ).catch(error => { tournamentArchiveUiPromise = null; throw error; });
    archive.ui = await tournamentArchiveUiPromise;
    archive.content = await archive.ui.load(search, api);
  } catch (error) { archive.error = error.status === 404 ? adminLabel("Турнир не найден", "Tournament not found") : error.message; }
  if (pathname !== window.location.pathname || search !== window.location.search) return;
  if (archive.content?.redirect) {
    pushAppLocation(archive.content.redirect, { replace: true });
    return handleHashNavigation();
  }
  state.tournamentArchive = archive;
  // A record opened from the middle of the list starts at its top; Back restores the saved position.
  if (!Number.isFinite(currentNavigationEntry()?.context?.scrollY)) window.scrollTo(0, 0);
}

function mountTournamentArchive(container) {
  const archive = state.tournamentArchive;
  if (!archive) {
    container.innerHTML = `<section class="card panel" role="status">${t("common.loading")}</section>`;
  } else if (archive.error) {
    container.innerHTML = `<section class="card panel"><p role="alert">${escapeHtml(archive.error)}</p><button type="button" class="small-button">${t("providers.retry")}</button></section>`;
    container.querySelector("button").onclick = handleHashNavigation;
  } else archive.ui.mount(container, archive.content, {
    api, confirmAction,
    search: archive.search,
    replaceUrl: url => {
      pushAppLocation(url, { replace: true });
      archive.search = window.location.search;
    }
  });
}

async function mountTournamentProviders(container) {
  const isCurrent = () => state.view === "tournaments" && state.tournamentsTab === "organizations" && container.isConnected;
  container.innerHTML = `<section class="card panel" role="status">${t("common.loading")}</section>`;
  try {
    const ui = await loadTournamentProvidersUi();
    if (!isCurrent()) return;
    cleanupTournamentProviders = ui.mount(container, {
      api, t, plural, escapeHtml, avatarMarkup, logoUrl: providerLogoUrl, confirmAction, markdownToHtml, markdownEditorField,
      wireMarkdownEditors, wireComboFields, resizeLogo: resizeTournamentLogo, tournamentCard: publicTournamentCard,
      wireTournamentCards, isCurrent, user: () => state.me, refreshIdentity: refreshProviderIdentity, locale: () => i18n.getLocale(),
      slug: state.providerSlug, invitationId: state.providerInvitationId,
      navigate: async href => { pushAppLocation(href); await handleHashNavigation(); }
    });
  } catch (error) {
    if (!isCurrent()) return;
    container.innerHTML = `<section class="card panel"><p role="alert">${escapeHtml(error.message)}</p><button class="small-button" type="button" data-provider-load-retry>${t("providers.retry")}</button></section>`;
    container.querySelector("[data-provider-load-retry]").onclick = () => mountTournamentProviders(container);
  }
}

let calendarUiPromise = null;

async function renderCalendar() {
  const container = document.querySelector('[data-content]');
  if (!container) return;
  container.innerHTML = `<section class="card panel" role="status">${t('common.loading')}</section>`;
  try {
    if (!calendarUiPromise) {
      if (!calendarUiPromise) calendarUiPromise = new Promise((resolve, reject) => {
        const stylesheet = document.createElement('link');
        stylesheet.rel = 'stylesheet'; stylesheet.href = '/calendar.css?v=1.10.80';
        const script = document.createElement('script'); script.src = '/calendar.js?v=1.10.80';
        const failed=()=>{stylesheet.remove();script.remove();reject(new Error(t('calendar.loadError')));};
        const stylesReady = new Promise((done, fail) => { stylesheet.onload=done; stylesheet.onerror=()=>{failed();fail(new Error(t('calendar.loadError')));}; });
        const scriptReady = window.TGTV_CALENDAR ? Promise.resolve() : new Promise((done, fail)=>{script.onload=done;script.onerror=()=>{failed();fail(new Error(t('calendar.loadError')));};});
        Promise.all([stylesReady,scriptReady]).then(resolve,failed);
        document.head.append(stylesheet);
        if(!window.TGTV_CALENDAR)document.head.append(script);
      }).catch(error => { calendarUiPromise=null; throw error; });
    }
    await calendarUiPromise;
    if (state.view !== 'calendar' || !container.isConnected) return;
    await window.TGTV_CALENDAR.mount(container, {
      api, t, escapeHtml, comboField, wireComboFields, confirmAction, confirmDelete, setMessage, user: state.me, locale: () => i18n.getLocale(),
      eventProviderLink, providerLogoUrl, providerEventField,
      eventProviderOptions: preferred => loadEventProviderOptions(preferred),
      refreshIdentity: refreshProviderIdentity,
      clearPreferredProvider: () => {
        const url = new URL(window.location.href);
        url.searchParams.delete("provider");
        pushAppLocation(url.href, { replace: true });
      },
      isCurrent: () => state.view === 'calendar' && container.isConnected
    });
  } catch (error) {
    if (container.isConnected) container.innerHTML=`<section class="card panel"><p role="alert">${escapeHtml(error?.message || t('calendar.loadError'))}</p><button type="button" class="small-button" data-calendar-load-retry>${t('calendar.retry')}</button></section>`;
    container.querySelector('[data-calendar-load-retry]')?.addEventListener('click', renderCalendar);
  }
}

function loadAdminUi() {
  if (window.TGTV_ADMIN) return Promise.resolve(window.TGTV_ADMIN);
  if (adminUiPromise) return adminUiPromise;
  adminUiPromise = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "/admin.js?v=tournaments-1.10.80";
    // Resolves either way: a failed load leaves the placeholder below in
    // charge, so the rest of the page still renders for the administrator.
    script.onload = () => resolve(window.TGTV_ADMIN || null);
    script.onerror = () => { adminUiPromise = null; script.remove(); resolve(null); };
    document.head.appendChild(script);
  });
  return adminUiPromise;
}

// What the admin entry points do before that file arrives, and for every
// player who never loads it: panels render as nothing, actions do nothing.
// A non-admin path that reaches one of these can therefore never throw.
const ADMIN_UI_MARKUP = [
  "adminTournamentActionButtons", "adminTournamentWorkflow", "adminTournamentMenu", "adminActiveGamesPanel", "adminChallengeActions", "adminPendingGamesCard",
  "adminPlayerToolsCard", "adminTeamPairingOverrideForm", "adminTeamsPanel",
  "adminTournamentAdminView", "adminTournamentParticipantsContent",
  "adminTournamentRoundsPanel", "adminTournamentSettingsContent", "adminTournamentTablesContent",
  "adminUsersPanel"
];

const ADMIN_UI_ACTIONS = [
  "runAdminTournamentAction", "adminChallengeCredit", "adminDeleteGame", "adminForceConfirmGame",
  "loadAdminGames", "loadAdminTeams", "loadAdminTournamentDetail",
  "loadAdminUsers", "loadTournamentAdmin", "refreshAdminTournamentDetailView",
  "wireAdminGameButtons", "wireAdminPendingGameButtons", "wireAdminPlayerTools",
  "wireAdminTeamRosterControls", "wireAdminTeams", "wireAdminTournamentControls",
  "wireAdminUserControls", "wireFeedbackAdminActions", "wireTournamentParticipantAdminControls",
  "wireTournamentTableAdminControls", "loadAdministration", "renderAdministration"
];

const ADMIN_UI_ABSENT = Object.freeze(Object.fromEntries([
  ...ADMIN_UI_MARKUP.map((name) => [name, () => ""]),
  ...ADMIN_UI_ACTIONS.map((name) => [name, () => Promise.resolve()])
]));

function adminUi() {
  return window.TGTV_ADMIN || ADMIN_UI_ABSENT;
}
function loadDocumentationStyles(query) {
  if (document.querySelector('link[data-documentation-styles]')) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `/documentation.css${query}`;
  link.dataset.documentationStyles = "1";
  document.head.appendChild(link);
}

function loadDocumentation() {
  if (window.TGTV_DOCUMENTATION) return Promise.resolve(window.TGTV_DOCUMENTATION);
  if (documentationLoadPromise) return documentationLoadPromise;
  const boot = document.querySelector('script[src*="theme-boot.js"]');
  const query = boot && boot.src.includes("?") ? boot.src.slice(boot.src.indexOf("?")) : "";
  loadDocumentationStyles(query);
  documentationLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `/documentation.js${query}`;
    script.onload = () => {
      if (window.TGTV_DOCUMENTATION) resolve(window.TGTV_DOCUMENTATION);
      else {
        documentationLoadPromise = null;
        script.remove();
        reject(new Error(t("documentation.loadError")));
      }
    };
    script.onerror = () => {
      documentationLoadPromise = null;
      script.remove();
      reject(new Error(t("documentation.loadError")));
    };
    document.head.appendChild(script);
  });
  return documentationLoadPromise;
}

async function renderDocumentation() {
  const requestId = ++documentationRequestId;
  const page = state.documentationPage || "";
  const locale = i18n.getLocale();
  const container = document.querySelector("[data-content]") || app;
  if (!container) return;
  const target = container;
  target.innerHTML = `<section class="card panel" role="status">${t("common.loading")}</section>`;
  const current = () => requestId === documentationRequestId && target.isConnected &&
    state.view === "documentation" && (state.documentationPage || "") === page && i18n.getLocale() === locale &&
    appRouteFromHash()?.view === "documentation";
  try {
    const documentation = await loadDocumentation();
    if (!current()) return;
    const data = await documentation.load(locale, page, api);
    if (!current()) return;
    target.innerHTML = documentation.render(locale, page, !state.me, data, Boolean(state.administrationContext && state.me?.isAdmin));
    if (state.administrationContext) target.querySelectorAll('a[href*="#/documentation"]').forEach(link => { link.href = link.href.replace("#/documentation", "#/administration/documentation"); });
    documentation.mount(target, { api, locale, page: data.page, userId: state.administrationContext && state.me?.isAdmin ? state.me?.id : null, rerender: renderDocumentation });
  } catch (err) {
    if (!current()) return;
    target.innerHTML = `<section class="card panel"><h2>${t("nav.documentation")}</h2><p role="alert">${escapeHtml(err.message)}</p><button class="small-button" data-documentation-retry>${t("documentation.retry")}</button></section>`;
    target.querySelector("[data-documentation-retry]").addEventListener("click", renderDocumentation);
  }
}

function setSidebarOpen(isOpen) {
  const mobile = window.matchMedia('(max-width: 900px)').matches;
  const open = Boolean(isOpen) && mobile;
  const wasOpen = document.body.classList.contains('sidebar-open');
  const sidebar = document.querySelector('.sidebar');
  const toggle = document.querySelector('[data-sidebar-toggle]');
  document.body.classList.toggle('sidebar-open', open);
  toggle?.setAttribute('aria-expanded', String(open));
  if (sidebar) sidebar.inert = mobile && !open;
  for (const element of document.querySelectorAll('.layout > .content, .companion-utility')) element.inert = open;
  if (open && !wasOpen) sidebar?.querySelector('button, a[href]')?.focus();
  else if (wasOpen && !open && mobile) toggle?.focus();
}

if (!window.__tgtvSidebarEscapeBound) {
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setSidebarOpen(false);
    if (event.key === 'Tab' && document.body.classList.contains('sidebar-open')) {
      const items = [...document.querySelectorAll('.companion-rail a[href], .sidebar button:not(:disabled), .sidebar a[href]')].filter(element => element.getClientRects().length);
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  });
  window.matchMedia('(max-width: 900px)').addEventListener('change', () => setSidebarOpen(false));
  window.__tgtvSidebarEscapeBound = true;
}

if (!window.__tgtvSharedChallengeHashBound) {
  window.addEventListener("hashchange", () => {
    if (state.me) handleSharedChallengeHash();
  });
  window.__tgtvSharedChallengeHashBound = true;
}

function navButton(id, label) {
  const active = state.administrationContext ? id === "administration" : state.view === id ||
    (id === "top" && state.view === "player") ||
    (id === "games" && state.view === "gameDetail") ||
    (id === "play" && state.view === "teamPairing") ||
    (id === "tournaments" && state.view === "roster");
  const href = id === "tournaments" ? "/tournaments" : `/tournament#/${({ play: "mygames", top: "leaderboard", statistics: "stats" })[id] || id}`;
  return `<a href="${href}" data-app-link class="nav-button ${active ? "active" : ""}" data-view="${id}">${label}</a>`;
}

async function logout() {
  await api("/api/logout", { method: "POST" });
  window.KTCompanion?.setUser(null);
  window.KTCompanion?.changed();
  state.me = null;
  state.myStats = null;
  state.view = "play";
  state.sharedChallengeTokenHandled = "";
  state.adminPasswordReset = null;
  state.teamPairings = [];
  state.teamPairingDetail = null;
  state.selectedTeamMatchId = null;
  resetNotifications();
  render();
}

function activeGameCards(games) {
  const review = [], enter = [], waiting = [];
  for (const game of games) {
    if (game.status !== "open" && game.status !== "pending_confirmation") continue;
    const action = gameCardAction(game);
    const group = action === "review" ? review : action === "enter" ? enter : waiting;
    group.push(gameCard(game, { active: true, action }));
  }
  return [...review, ...enter, ...waiting];
}

function renderPlay(live = false) {
  const content = document.querySelector("[data-content]");
  const teamPairings = state.teamPairings || [];
  const incoming = state.challenges.filter((item) => item.status === "pending" && item.toUserId === state.me?.id);
  const outgoing = state.challenges.filter((item) => item.status === "pending" && item.fromUserId === state.me?.id);
  const activeCards = activeGameCards(state.games);
  const changes = state.games.filter(game => game.resultChange);
  const completedGames = state.games.filter(game => game.status === "completed" && !game.resultChange).slice(0, 8);

  setLiveContent(content, `
    <div data-captain-pairings${teamPairings.length ? "" : " hidden"}>${teamPairingsPanelMarkup(teamPairings)}</div>
    <section class="card panel" data-live-key="play-search" data-live-view="play" data-live-preserve>
      <div class="panel-header">
        <div>
          <h2>${t("play.newChallenge.title")}</h2>
          <p class="muted">${t("play.newChallenge.hint")}</p>
        </div>
      </div>
      <div class="search-row">
        <div class="field" style="margin:0">
          <input data-search-input placeholder="${t("play.newChallenge.searchPlaceholder")}">
        </div>
        <button class="primary-button" data-search>${t("play.newChallenge.searchAction")}</button>
      </div>
      <div class="list search-results" data-search-results style="margin-top:14px"></div>
    </section>

    ${changes.length ? `<section class="card panel">
      <div class="panel-header"><h2>${t("games.change.title")}</h2></div>
      <div class="list">${changes.map(gameCard).join("")}</div>
    </section>` : ""}

    <section class="grid-2">
      <div class="card panel">
        <div class="panel-header"><h3>${t("play.incoming.title")}</h3></div>
        <div class="list">${incoming.length ? incoming.map(challengeCard).join("") : `<div class="empty">${t("play.incoming.empty")}</div>`}</div>
      </div>
      <div class="card panel">
        <div class="panel-header"><h3>${t("play.outgoing.title")}</h3></div>
        <div class="list">${outgoing.length ? outgoing.map(challengeCard).join("") : `<div class="empty">${t("play.outgoing.empty")}</div>`}</div>
      </div>
    </section>

    <section class="card panel play-active-games" data-live-key="play-active">
      <div class="panel-header"><h2>${t("play.active.title")}</h2></div>

      <div class="list">${activeCards.length ? activeCards.join("") : `<div class="empty">${t("play.active.empty")}</div>`}</div>
    </section>

    <section class="card panel">
      <div class="panel-header"><h2>${t("play.recent.title")}</h2></div>

      <div class="list">${completedGames.length ? completedGames.map(gameCard).join("") : `<div class="empty">${t("play.recent.empty")}</div>`}</div>
    </section>
    <div class="message" data-message></div>
  `, live);

  const searchInput = document.querySelector("[data-search-input]");
  onLive(document.querySelector("[data-search]"), "click", () => searchUsers({ allowEmpty: true }));
  onLive(searchInput, "input", handleSearchInput);
  onLive(searchInput, "keydown", (event) => {
    if (event.key === "Enter") searchUsers();
  });
  wireChallengeButtons();
  wireGameButtons();
  wireMyGamesPairings();
  if (!live && state.focusChallengeId) {
    focusNotificationTarget(`[data-challenge-card="${state.focusChallengeId}"]`);
  }
  liveRefresh.schedule();
}

function teamPairingsPanelMarkup(pairings) {
  if (!pairings.length) return "";
  return `<section class="card panel captain-pairings-panel">
    <div class="panel-header"><div><h2>${t("play.teamPairings.title")}</h2><p class="muted">${t("play.teamPairings.hint")}</p></div></div>

    <div class="list">${pairings.map(teamPairingCard).join("")}</div>
  </section>`;
}

function wireMyGamesPairings() {
  wireRosterLinks();
  document.querySelectorAll("[data-captain-pairings] [data-team-pairing-open]").forEach((button) => {
    onLive(button, "click", () => openTeamPairing(button.dataset.teamPairingOpen));
  });
}

function teamPairingCard(pairing) {
  const own = pairing.captainSide === "a" ? pairing.rosterA : pairing.rosterB;
  const opponent = pairing.captainSide === "a" ? pairing.rosterB : pairing.rosterA;
  const progress = pairing.progress || { completed: 0, total: 3, gpA: 0, gpB: 0 };
  const status = pairing.phase === "in_progress" ? t(pairing.pairingType === "doubles" ? "doubles.progress" : pairing.pairingType === "sword_shield_classic" ? "classic.progress" : "teams.results.progress", {
    count: progress.completed, total: progress.total,
    a: pairing.pairingType === "sword_shield_classic" ? (pairing.captainSide === "a" ? progress.winsA : progress.winsB) : pairing.captainSide === "a" ? progress.gpA : progress.gpB,
    b: pairing.pairingType === "sword_shield_classic" ? (pairing.captainSide === "a" ? progress.winsB : progress.winsA) : pairing.captainSide === "a" ? progress.gpB : progress.gpA
  }) : teamPairingPhaseLabel(pairing);
  return `<article class="row-card captain-pairing-card">
    <div class="row-main">
      <div class="row-title">${teamRosterLabel(own)} vs ${teamRosterLabel(opponent)}</div>
      <div class="row-meta">${escapeHtml(pairing.tournament?.name || "")} · ${t("notifications.round", { number: pairing.roundNumber })}</div>
      <div class="captain-pairing-progress">${escapeHtml(status)}</div>
    </div>
    <div class="row-actions"><a href="/tournament#/team-matches/${pairing.id}" data-app-link class="primary-button" data-team-pairing-open="${pairing.id}">${t("play.teamPairings.open")}</a></div>
  </article>`;
}

function challengeTitleMarkup(challenge) {
  const outgoing = challenge.fromUserId === state.me?.id;
  const other = outgoing ? challenge.to : challenge.from;
  const name = KTEntityLinks.player({ userId: other?.id }, other?.name || t("feedback.inbox.deletedPlayer"));
  return t(outgoing ? "profile.matchmaking.youChallenged" : "profile.matchmaking.challengeFrom", { name });
}

function challengeCard(challenge) {
  const other = challenge.fromUserId === state.me?.id ? challenge.to : challenge.from;
  const shareUrl = challengeShareUrl(challenge);
  const shareAction = shareUrl
    ? `<button class="small-button" data-challenge-share="${escapeHtml(shareUrl)}">${t("admin.tournament.detail.copyLink")}</button>`
    : "";
  const actions = challenge.toUserId === state.me?.id
    ? `<button class="small-button" data-challenge-action="accept" data-id="${challenge.id}">${t("play.action.accept")}</button>
       <button class="small-button" data-challenge-action="decline" data-id="${challenge.id}">${t("play.action.decline")}</button>`
    : `${shareAction}<button class="small-button" data-challenge-action="cancel" data-id="${challenge.id}">${t("common.cancel")}</button>`;
  const focused = Number(state.focusChallengeId) === Number(challenge.id);
  return `
    <div class="row-card ${focused ? "notification-target-highlight" : ""}" data-challenge-card="${challenge.id}" tabindex="-1">
      <div class="row-main">
        <div class="row-title">${challengeTitleMarkup(challenge)}</div>
        <div class="row-meta">${escapeHtml(challengeFormat(challenge))}</div>
        <div class="row-meta">${escapeHtml(t("profile.matchmaking.ratingElo", { rating: other?.ratings?.[challenge.venueMode] ?? other?.rating ?? "-" }))} &middot; ${fmtDate(challenge.createdAt)}</div>
      </div>
      <div class="row-actions">${actions}</div>
    </div>
  `;
}

function challengeShareUrl(challenge) {
  if (!challenge?.shareToken || challenge.fromUserId !== state.me?.id || challenge.status !== "pending") return "";
  return `${window.location.origin}${window.location.pathname}#challenge/${encodeURIComponent(challenge.shareToken)}`;
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const input = document.createElement("textarea");
  input.value = text;
  input.setAttribute("readonly", "");
  input.style.position = "fixed";
  input.style.top = "-9999px";
  document.body.appendChild(input);
  input.select();
  document.execCommand("copy");
  input.remove();
}

function teamGameResultPermissions(game) {
  if (game.resultPermissions && (state.administrationContext || !canManageGameUi(game))) return game.resultPermissions;
  const manager = canManageGameUi(game);
  const permissions = KTMatchRules.teamGamePermissions(game, game.teamMatch?.rosterA, game.teamMatch?.rosterB, state.me?.id,
    Boolean(state.administrationContext && manager));
  return {
    ...permissions,
    canFinalizeAsCaptain: game.resultPermissions?.canFinalizeAsCaptain ?? Boolean(permissions.captainRosterId && manager)
  };
}

function teamGamePendingMessage(game) {
  const key = teamGameResultPermissions(game).requiresCaptainReview ? "teams.results.awaitingCaptain" : "teams.results.awaitingOpponentOrCaptain";
  const rosters = [game.teamMatch?.rosterA, game.teamMatch?.rosterB];
  const pending = game.pendingResult;
  const playerIds = game.playerUserIds || (game.players?.length
    ? game.players.map((player) => "userId" in player ? player.userId : player.id)
    : game.playerIds || []);
  const submittedRoster = pending?.submittedBy && (
    rosters[playerIds.indexOf(pending.submittedBy)] ||
    rosters.find((roster) => roster && roster.id === pending.submittedRosterId) ||
    rosters.find((roster) => roster?.captainUserId === pending.submittedBy)
  );
  const confirmingRoster = submittedRoster && rosters.find((roster) => roster && roster.id !== submittedRoster.id);
  const team = confirmingRoster?.teamName || confirmingRoster?.teamNameSnapshot || confirmingRoster?.name;
  return team ? t(`${key}ForTeam`, { team }) : t(key);
}

function gameResultFormHint(game, adminEdit = false) {
  if (adminEdit) return t("games.result.hint");
  const needsReview = game.status === "pending_confirmation" || game.tournament?.requireResultConfirmation === true;
  if (game.sourceType === "tournament_match") {
    if (game.tournamentMatch?.isProxyMatch) {
      return t("tournaments.match.proxyHint") + (needsReview ? " " + t("tournaments.match.proxyReview") : "");
    }
    return t(needsReview ? "games.result.opponentConfirmationHint" : "games.result.immediateHint");
  }
  if (game.sourceType !== "team_match_game") return t("games.result.hint");
  if (!needsReview) return t("games.result.immediateHint");
  const permissions = teamGameResultPermissions(game);
  if (game.status === "pending_confirmation") return t(permissions.submitsAsCaptain ? "teams.results.captainHint" : "teams.results.playerHint");
  if (permissions.canFinalizeAsCaptain) return t("teams.results.adminCaptainHint");
  if (permissions.submitsAsCaptain) return t("teams.results.captainHint");
  return t((game.venueMode || game.tournament?.venueMode) === "irl" ? "teams.results.playerIrlHint" : "teams.results.playerHint");
}

function gameResultSubmissionMessage(game) {
  if (game.status === "completed") return t("message.games.matchResultSaved");
  if (game.tournamentMatch?.isProxyMatch) return t("tournaments.match.proxyPending");
  if (game.sourceType === "team_match_game") return teamGamePendingMessage(game);
  return t("message.games.resultSubmittedPending");
}

function resultEntryLabel(game) {
  if (game.status === "open" && opsForGame(game).id === "approved-ops-2026" && game.tournament?.tacOpChoice === true) {
    return t("play.action.preMatchAndScore");
  }
  return t(game.status === "pending_confirmation" ? "play.action.editResult" : "play.action.enterResult");
}

function teamGameResultAction(game, permissions = teamGameResultPermissions(game)) {
  if (permissions.canSubmit) return `<button class="primary-button" data-game-result="${game.id}">${resultEntryLabel(game)}</button>`;
  if (permissions.canReview) return `<button class="primary-button" data-game-review="${game.id}">${t("play.action.reviewResult")}</button>`;
  return "";
}

function gameCardPlayerId(player) {
  return Number(player.userId || (player.hasProfile === false ? 0 : player.id));
}

function gameCardAction(game) {
  if (game.status !== "open" && game.status !== "pending_confirmation") return "";
  if (game.status === "pending_confirmation" && (!game.pendingResult?.result || !game.pendingResult.submittedBy)) return "";
  if (game.sourceType === "team_match_game") {
    const permissions = teamGameResultPermissions(game);
    if (permissions.canSubmit) return game.status === "open" ? "enter" : "edit";
    return permissions.canReview ? "review" : "";
  }
  if (!game.players?.some(player => gameCardPlayerId(player) === state.me?.id)) return "";
  if (game.status === "open") return "enter";
  return game.pendingResult?.submittedBy === state.me.id ? "edit" : "review";
}

function activeTournamentInfo(game) {
  const tournament = game.tournament;
  const name = escapeHtml(tournament.name || t("tournaments.fallbackName"));
  const link = tournament.slug
    ? `<a class="text-link-button" href="/tournaments/${encodeURIComponent(tournament.slug)}" data-app-link data-tournament-game-open="${escapeHtml(tournament.slug)}">${name}</a>`
    : name;
  const match = game.teamMatch || game.tournamentMatch;
  const assignment = game.teamTournamentGame || match;
  const mission = assignment?.mission;
  const setup = [
    match?.roundNumber && t("tournaments.round.title", { number: match.roundNumber }),
    match?.bracketPosition && t("tournaments.match.numberLabel", { number: match.bracketPosition }),
    assignment?.table?.tableNumber && t("tournaments.match.table", { number: assignment.table.tableNumber }),
    mission?.killzone || assignment?.table?.killzone,
    mission?.critOp || game.pendingResult?.result?.killzone?.critOp
  ].filter(Boolean).join(" · ");
  return `<div class="row-meta">${link}</div>${setup ? `<div class="row-meta">${escapeHtml(setup)}</div>` : ""}`;
}

function gameCard(game, { active = false, action = gameCardAction(game) } = {}) {
  const players = game.players || [];
  const isTournamentGame = game.sourceType === "tournament_match";
  const title = players.map((player) => playerProfileLink({
    ...player,
    name: gameCardPlayerId(player) === state.me?.id ? t("play.game.you") : player.name
  })).join(" vs ");
  const isParticipant = players.some((player) => gameCardPlayerId(player) === state.me?.id);
  const isPending = game.status === "pending_confirmation";
  const status = game.status === "completed" ? "completed" : isPending ? "pending" : "open";
  const result = game.status === "completed"
    ? resultSummary(game)
    : isPending
      ? pendingResultSummary(game, { links: true })
      : t("play.game.waitingForResult");
  const mainAction = action === "review"
    ? `<button class="primary-button" data-game-review="${game.id}">${t("play.action.reviewResult")}</button>`
    : action ? `<button class="${action === "edit" ? "small-button" : "primary-button"}" data-game-result="${game.id}">${resultEntryLabel(game)}</button>` : "";
  const adminResultAction = state.administrationContext && canManageGameUi(game) && !isParticipant && game.status !== "completed"
    ? `<button class="primary-button" data-game-admin-result="${game.id}">${t("play.action.enterResult")}</button>`
    : "";
  const canExit = !["tournament_match", "team_match_game"].includes(game.sourceType) && isParticipant && (game.status === "open" || (isPending && game.pendingResult?.submittedBy === state.me?.id));
  const exitAction = canExit
    ? `<button class="danger-button" data-game-exit="${game.id}">${isPending ? t("play.action.deletePending") : t("play.action.exitGame")}</button>`
    : "";
  const detailsAction = `<a href="/tournament#/games/${String(game.id).replace(/^tournament-match-/, "tournament-match/").replace(/^(\d+)$/, "game/$1")}" data-app-link class="small-button" data-game-open="${game.id}">${t("play.action.details")}</a>`;
  const tournamentInfo = active && game.tournament ? activeTournamentInfo(game) : "";
  const tournamentAction = !tournamentInfo && isTournamentGame && game.tournament?.slug
    ? `<a href="/tournaments/${escapeHtml(game.tournament.slug)}" data-app-link class="small-button" data-tournament-game-open="${escapeHtml(game.tournament.slug)}">${t("play.tournamentMatch.openAction")}</a>`
    : "";
  const meta = isTournamentGame && !tournamentInfo
    ? t("play.tournamentMatch.meta", { label: escapeHtml(tournamentMatchLabel(game)), result })
    : result;
  const teams = game.status === "completed" && !game.result?.technical ? players.map(player => {
    const score = game.result?.scores?.[player.id];
    return player.factionHidden ? "" : KTEntityLinks.team(score?.faction || score?.killTeam || score?.team);
  }) : [];
  return `
    <div class="row-card"${active ? ` data-live-key="active-game-${game.id}"` : ""}>
      <div class="row-main">
        <div class="row-title">${title}</div>
        ${teams.some(Boolean) ? `<div class="row-meta">${teams.map(team => team || "—").join(" vs ")}</div>` : ""}
        ${tournamentInfo}
        ${game.sourceType === "challenge" ? `<div class="row-meta">${escapeHtml(challengeFormat(game))}</div>` : ""}
        ${game.resultChange ? `<strong>${t(game.resultChange.requestedBy === state.me?.id ? "games.change.waiting" : "games.change.review")}</strong>` : ""}
        ${active && !isPending ? "" : `<div class="row-meta">${meta}</div>`}
      </div>
      <div class="row-actions game-row-actions">
        <div class="game-status-row">
          <span class="status ${status}">${game.status === "completed" ? t("play.game.status.completed") : isPending ? t("play.game.status.pending") : t("play.game.status.active")}</span>
        </div>
        <div class="game-button-row">
          ${detailsAction}
          ${tournamentAction}
          ${mainAction}
          ${adminResultAction}
          ${exitAction}
        </div>
      </div>
    </div>
  `;
}

function tournamentMatchLabel(game) {
  const match = game.tournamentMatch || {};
  const tournament = game.tournament || {};
  return [
    tournament.name || t("tournaments.fallbackName"),
    match.roundNumber ? t("tournaments.round.title", { number: match.roundNumber }) : "",
    match.bracketPosition ? t("tournaments.match.numberLabel", { number: match.bracketPosition }) : ""
  ].filter(Boolean).join(" / ");
}

function tournamentMatchSourceId(game) {
  const fromSource = Number(game?.sourceId || game?.tournamentMatch?.id || 0);
  if (Number.isInteger(fromSource) && fromSource > 0) return fromSource;
  const fromSyntheticId = Number(String(game?.id || "").replace(/^tournament-match-/, ""));
  return Number.isInteger(fromSyntheticId) && fromSyntheticId > 0 ? fromSyntheticId : 0;
}

function getKnownTournamentGame(matchId) {
  const id = Number(matchId);
  if (!Number.isInteger(id) || id <= 0) return null;
  return [
    ...(state.games || []),
    ...(state.allGames || []),
    ...(state.playerProfile?.recentGames || []),
    ...(state.playerProfile?.pendingGames || [])
  ].find((game) =>
    game.sourceType === "tournament_match" && tournamentMatchSourceId(game) === id
  ) || null;
}

function pendingResultSummary(game, { links = false } = {}) {
  const pending = game.pendingResult;
  const result = pending?.result;
  const players = game.players || [];
  const submitter = players.find((player) => gameCardPlayerId(player) === pending?.submittedBy);
  if (!result) return t("games.pendingResult.awaitingConfirmation");
  const score = resultHeadline(game, result, { links });
  const submitterName = pending?.submittedBy === state.me?.id
    ? t("play.game.you")
    : submitter?.name || pending?.submittedByName || t("games.pendingResult.opponentFallback");
  const waiting = game.sourceType === "team_match_game" ? teamGamePendingMessage(game) : players.some((player) => player.hasProfile === false || Number(player.id) < 0)
    ? t("games.pendingResult.waitingForAdmin")
    : t("games.pendingResult.waitingForConfirmation");
  const name = links && submitter ? playerProfileLink({ ...submitter, name: submitterName })
    : links ? escapeHtml(submitterName) : submitterName;
  return t("games.pendingResult.summary", { name, score, waiting: links ? escapeHtml(waiting) : waiting });
}

function resultSummary(game) {
  const players = game.players || [];
  if (!game.result) return t("games.result.savedFallback");
  const score = resultHeadline(game, game.result, { links: true });
  if (!game.elo) return score;
  const eloParts = players.map((player) => `${playerProfileLink(player)} ${escapeHtml(signed(game.elo?.[player.id]?.delta ?? 0))}`);
  return t("games.result.withElo", { score, elo: eloParts.join(", ") });
}

async function loadFeedback() {
  if (!state.me?.isAdmin) return;
  try {
    const data = await api(`/api/admin/feedback?page=${state.feedbackPage || 1}`);
    state.feedback = data.feedback || []; state.feedbackPagination = data.pagination;
    state.feedbackError = "";
  } catch (err) {
    state.feedback = [];
    state.feedbackError = err.message;
  }
}

function renderFeedback() {
  const content = document.querySelector("[data-content]");
  const adminInbox = state.administrationContext && state.me?.isAdmin && state.feedbackMode === "inbox";
  content.innerHTML = `
    <section class="card panel">
      <div class="panel-header">
        <div>
          <h2>${t("feedback.title")}</h2>
          <p class="muted">${t("feedback.hint")}</p>
        </div>

      </div>
      ${adminInbox ? feedbackInboxMarkup() : feedbackFormMarkup()}
      ${adminInbox && state.feedbackPagination ? paginationMarkup("feedback",state.feedbackPagination,"feedback.pagination.items") : ""}
      <div class="message" data-message></div>
    </section>
  `;

  document.querySelectorAll("[data-feedback-mode]").forEach((button) => {
    button.addEventListener("click", async () => {
      state.feedbackMode = button.dataset.feedbackMode;
      if (state.feedbackMode === "inbox") await loadFeedback();
      renderFeedback();
    });
  });
  const form = document.querySelector("[data-feedback-form]");
  if (form) wireFeedbackForm(form);
  adminUi().wireFeedbackAdminActions();
  wirePaginationControls();
}

function feedbackFormMarkup() {
  return `
    <form class="feedback-form" data-feedback-form>
      <div class="field">
        <label>${t("feedback.form.screenLabel")}</label>
        <input name="screen" maxlength="80" placeholder="${t("feedback.form.screenPlaceholder")}" required>
      </div>
      <div class="field">
        <label>${t("feedback.form.descriptionLabel")}</label>
        <textarea name="description" maxlength="1200" rows="6" placeholder="${t("feedback.form.descriptionPlaceholder")}" required></textarea>
      </div>
      <div class="field">
        <label for="feedback-images">${t("feedback.screenshots")}</label>
        <input id="feedback-images" type="file" accept="image/png,image/jpeg,image/webp" multiple>
        <span class="field-help">${t("feedback.attachHelp")}</span>
        <div class="feedback-images" data-attachments aria-live="polite"></div>
        <span class="message error" data-attachment-error role="alert" hidden></span>
      </div>
      <button class="primary-button" type="submit">${t("feedback.form.submit")}</button>
    </form>
  `;
}

function feedbackInboxMarkup() {
  if (state.feedbackError) {
    return `<div class="empty">${t("feedback.inbox.loadError", { error: escapeHtml(state.feedbackError) })}</div>`;
  }
  if (!state.feedback.length) return `<div class="empty">${t("feedback.inbox.empty")}</div>`;
  return `
    <div class="list">
      ${state.feedback.map((item) => `
        <div class="row-card feedback-card">
          <div class="row-main">
            <div class="row-title">${escapeHtml(item.screen)}</div>
            <div class="row-meta">${KTEntityLinks.player({ userId: item.user?.id }, item.user?.name || t("feedback.inbox.deletedPlayer"))} &middot; ${fmtDate(item.createdAt)}</div>
            ${item.status === "resolved" ? `<div class="row-meta">${item.resolvedByUser?.name ? t("feedback.inbox.resolvedBy", { name: KTEntityLinks.player({ userId: item.resolvedByUser.id, name: item.resolvedByUser.name }) }) : t("feedback.inbox.resolvedLabel")}${item.resolvedAt ? ` &middot; ${fmtDate(item.resolvedAt)}` : ""}</div>` : ""}
            <p class="feedback-description">${escapeHtml(item.description)}</p>
            ${item.screenshotCount ? `<div class="feedback-images">${Array.from({length: item.screenshotCount}, (_, i) => {
              const url = `/api/admin/feedback/${item.id}/screenshots/${i+1}`;
              return `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" loading="lazy" alt="${t("feedback.screenshot", {number:i+1})}"></a>`;
            }).join("")}</div>` : ""}
          </div>
          <div class="row-actions">
            <span class="status ${item.status === "resolved" ? "completed" : "open"}">${item.status === "resolved" ? t("feedback.status.resolved") : t("feedback.status.open")}</span>
            <button class="small-button" data-feedback-status="${item.id}" data-status="${item.status === "resolved" ? "open" : "resolved"}">${item.status === "resolved" ? t("feedback.inbox.reopen") : t("feedback.inbox.resolve")}</button>
            <button class="danger-button" data-feedback-delete="${item.id}">${t("common.delete")}</button>
          </div>
        </div>
      `).join("")}
    </div>
  `;
}

async function compressFeedbackImage(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 20 * 1024 * 1024) throw new Error();
  const source = await window.createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", {alpha:false});
    for (const [size, quality] of [[1920, .88], [1600, .8], [1280, .72], [960, .65], [640, .55]]) {
      const ratio = Math.min(1, size / Math.max(source.width, source.height));
      canvas.width = Math.max(1, Math.round(source.width * ratio));
      canvas.height = Math.max(1, Math.round(source.height * ratio));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL("image/jpeg", quality);
      if (jpeg.startsWith("data:image/jpeg;base64,") && jpeg.length <= 23 + 240 * 1024 * 4 / 3) return jpeg;
    }
    throw new Error();
  } finally { source.close(); }
}

function wireFeedbackForm(form) {
  const picker = form.querySelector("#feedback-images"), submit = form.querySelector('[type="submit"]');
  const previews = form.querySelector("[data-attachments]"), error = form.querySelector("[data-attachment-error]");
  const images = [];
  function renderImages() {
    previews.innerHTML = images.map((image, index) => `<button class="small-button" type="button"
      aria-label="${t("feedback.removeImage", {number:index + 1})}"><img src="${image}" alt="">×</button>`).join("");
    previews.querySelectorAll("button").forEach((button, index) => button.onclick = () => {
      images.splice(index, 1);
      error.hidden = true;
      renderImages();
    });
  }
  async function attach(files) {
    if (!files.length || submit.disabled) return;
    submit.disabled = picker.disabled = true;
    error.hidden = true;
    try {
      for (const file of files) {
        if (images.length === 3) {
          error.textContent = t("feedback.imageLimit");
          error.hidden = false;
          break;
        }
        images.push(await compressFeedbackImage(file));
        renderImages();
      }
    } catch {
      error.textContent = t("feedback.imageError");
      error.hidden = false;
    } finally { submit.disabled = picker.disabled = false; }
  }
  picker.onchange = () => { const files = [...picker.files]; picker.value = ""; void attach(files); };
  form.onpaste = event => {
    const files = Array.from(event.clipboardData?.files || []).filter(file => file.type.startsWith("image/"));
    if (files.length) { event.preventDefault(); void attach(files); }
  };
  form.onreset = () => { images.length = 0; error.hidden = true; renderImages(); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = picker.disabled = true;
    try { await submitFeedback(event, images); }
    finally { submit.disabled = picker.disabled = false; }
  };
}

async function submitFeedback(event, screenshots) {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  try {
    await api("/api/feedback", {
      method: "POST",
      body: {
        screen: form.get("screen"),
        description: form.get("description"),
        screenshots,
        expectedAccountId: state.me?.id
      }
    });
    formElement?.reset();
    setMessage(t("feedback.form.successMessage"));
  } catch (err) {
    setMessage(err.message, true);
  }
}

function tieBreakerLabel(value) {
  return {
    primary: t("games.result.tiebreaker.primary"),
    critTac: t("games.result.tiebreaker.critTacReason"),
    apl: t("games.result.tiebreaker.apl"),
    fifthTurn: t("games.result.tiebreaker.fifthTurn"),
    rollOff: t("games.result.tiebreaker.rollOff")
  }[value] || t("tournaments.tiebreaker.title");
}

let profileStatsAskedFor = -1;

function getProfileStats() {
  const completedGames = state.games.filter((game) => game.status === "completed");
  const openGames = state.games.filter((game) => ["open", "pending_confirmation"].includes(game.status));
  const pendingIncoming = state.challenges.filter((item) => item.status === "pending" && item.toUserId === state.me?.id);
  const pendingOutgoing = state.challenges.filter((item) => item.status === "pending" && item.fromUserId === state.me?.id);
  const wins = completedGames.filter((game) => game.result?.winnerId === state.me?.id).length;
  const draws = completedGames.filter((game) => game.result && !game.result.winnerId).length;
  const losses = completedGames.filter((game) => game.result?.winnerId && game.result.winnerId !== state.me?.id).length;
  // Counted by the server, the same figure a visitor of this profile is shown.
  const eloDelta = Number(state.myStats?.eloDelta ?? 0);
  const winRate = completedGames.length ? Math.round((wins / completedGames.length) * 100) : 0;
  return { completedGames, openGames, pendingIncoming, pendingOutgoing, wins, draws, losses, eloDelta, winRate };
}

function playerRating(user, venueMode) {
  return Number(user?.ratings?.[venueMode] ?? user?.rating ?? 1000);
}

// The own profile and another player's page share this header.
function profileHeroMarkup(user, { backAttribute, titleId = "", admin = false } = {}) {
  const joined = t("profile.hero.joined", { date: i18n.formatDate(new Date(user.createdAt),
    { day: "numeric", month: "long", year: "numeric" }).replace(/\sг\.$/, "") });
  return `
      <button type="button" class="ghost-button profile-back-button" ${backAttribute}>${t("common.back")}</button>
      <div class="profile-avatar">${avatarMarkup(user)}</div>
      <div class="profile-main">
        <h2${titleId ? ` id="${titleId}"` : ""}>${escapeHtml(user.name)}</h2>
        <p class="muted">${admin ? `${t("profile.hero.role.admin")} &middot; ` : ""}${escapeHtml(joined)}</p>
      </div>
      ${profileRatingsMarkup(user)}
      <div class="profile-details">
        ${profileInfoMarkup(user)}
        <a class="small-button" data-app-link data-app-route href="/history/?userId=${encodeURIComponent(user.id)}">${adminLabel("Архив турниров", "Tournament archive")}</a>
      </div>`;
}

// One number, labelled MMR. It is the combined rating underneath; the per-venue
// TTS and IRL figures stay available on the leaderboard's venue tabs, which is
// where somebody goes when they want the split.
function profileRatingsMarkup(user) {
  return `
    <div class="profile-ratings">
      <div class="profile-rating"><span>${playerRating(user, "combined")}</span><small>${t("profile.rating.mmr")}</small></div>
    </div>
  `;
}

function achievementTitle(achievement) {
  return achievement.place && !achievement.textEdited ? t("achievements.podium", { place: achievement.place, event: achievement.description }) : achievement.name;
}

function achievementDescription(achievement) {
  return achievement.place && !achievement.textEdited ? t("achievements.podiumDescription", { place: achievement.place, event: achievement.description }) : achievement.description;
}

function achievementPicture(achievement) {
  return achievement.imageUrl
    ? `<img class="achievement-picture" src="${escapeHtml(achievement.imageUrl)}" alt="" loading="lazy" width="96" height="96">`
    : `<span class="achievement-emoji" aria-hidden="true">${escapeHtml(achievement.emoji)}</span>`;
}

function achievementCards(achievements, { compact = false, trainingTeams = [], wilsonAchievements = [], winRateAchievement = null, rankBadge = "", limit = Infinity, hasMore = false } = {}) {
  const en = i18n.getLocale() === 'en';
  const cards = [
    ...(winRateAchievement ? [winRateAchievement] : []).map(award => ({
      name: en ? award.nameEn : award.name, emoji: award.emoji, kind: 'player',
      description: t('achievements.winRate.description', { percent: award.percent, min: award.minGames, wins: award.wins, games: award.games }),
      href: `/tournament#/players/${award.userId}`
    })),
    ...wilsonAchievements.map(award => ({
      name: `${en ? award.nameEn : award.name}: ${award.team}`,
      emoji: award.emoji, kind: 'player',
      description: t('achievements.wilson.description', { score: formatWilsonScore(award.wilsonScore), threshold: award.threshold,
        wins: award.wins, games: award.games }),
      href: window.KTEntityLinks.teamPath(award.team) || '/tournament#/statistics'
    })),
    ...trainingTeams.filter(course => course.earned).map(course => ({
      name: course.kind === 'missions' ? (en ? course.titleEn : course.title) : `${en ? 'Team expert' : 'Знаток команды'}: ${course.name}`,
      imageUrl: course.kind === 'missions' ? '/training/approved-ops-2026.svg' : killTeamLogoSrc(course.name), kind: 'player',
      description: en ? 'Achievement earned and retained' : 'Ачивка получена и сохранена',
      href: '/training?team=' + encodeURIComponent(course.id) + '#training'
    })),
    ...achievements.map(item => ({ ...item,
      href: `/tournament#/${state.administrationContext ? 'administration/' : ''}achievements/${item.id}` }))
  ];
  const visibleCards = cards.slice(0, Math.max(0, limit - (rankBadge ? 1 : 0)));
  const showAll = compact && (cards.length + (rankBadge ? 1 : 0) > limit || hasMore);
  return cards.length || rankBadge ? `<div class="${compact ? "profile-achievement-list" : "achievement-grid"}">${rankBadge}${visibleCards.map((item) => `
    <a class="${compact ? "profile-achievement-item" : "achievement-card"}" href="${escapeHtml(item.href)}" title="${escapeHtml(achievementDescription(item))}">
      ${achievementPicture(item)}<strong>${escapeHtml(achievementTitle(item))}</strong>
      ${compact ? "" : `<span class="muted">${t(item.kind === "team" ? "achievements.team" : "achievements.personal")}</span>
      <span class="muted">${escapeHtml(achievementDescription(item))}</span>`}
    </a>`).join("")}</div>${showAll ? `<button class="small-button profile-achievements-all" type="button" data-profile-achievements-all aria-haspopup="dialog">${t("achievements.viewAll")}</button>` : ""}` : `<p class="empty">${t("achievements.empty")}</p>`;
}

function profileAchievementMarkup(data, compact, { limit = 5 } = {}) {
  const training = window.KTTrainingJourneyUI.achievement(data.trainingAchievement, { compact, locale: i18n.getLocale() });
  if (compact) {
    return achievementCards(data.achievements, { compact, rankBadge: training, limit,
      hasMore: Number.isFinite(limit) && Number(data.pagination?.total || 0) > data.achievements.length,
      trainingTeams: data.trainingTeamAchievements || [], wilsonAchievements: data.wilsonAchievements || [], winRateAchievement: data.winRateAchievement });
  }
  return training
    + (data.achievements.length || data.wilsonAchievements?.length || data.winRateAchievement || data.trainingTeamAchievements?.some(course => course.earned) || !data.trainingAchievement
      ? achievementCards(data.achievements, { compact, trainingTeams: data.trainingTeamAchievements || [], wilsonAchievements: data.wilsonAchievements || [], winRateAchievement: data.winRateAchievement }) : '');
}

async function loadAllProfileAchievements(data, field, id, isCurrent = () => true) {
  const achievements = new Map(data.achievements.map(item => [item.id, item]));
  for (let page = (data.pagination?.currentPage || 1) + 1; page <= (data.pagination?.totalPages || 1); page++) {
    if (!isCurrent()) return null;
    const next = await api(`/api/achievements?${field}=${encodeURIComponent(id)}&page=${page}`);
    for (const item of next.achievements) achievements.set(item.id, item);
  }
  return { ...data, achievements: [...achievements.values()], pagination: null };
}

function wireProfileAchievementList(target, field, id) {
  target.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-profile-achievements-all]");
    if (!button) return;
    const dialog = document.createElement("dialog");
    dialog.className = "tiebreaker-help-dialog profile-achievements-dialog";
    dialog.setAttribute("aria-labelledby", "profile-achievements-dialog-title");
    dialog.innerHTML = `<div class="tiebreaker-help-content">
      <div class="tiebreaker-help-header"><h3 id="profile-achievements-dialog-title">${t("achievements.allTitle")}</h3>
        <button class="dialog-close-button" type="button" data-achievements-close aria-label="${t("common.close")}">&times;</button></div>
      <div data-achievements-all-content><p role="status">${t("achievements.loading")}</p></div>
    </div>`;
    const root = target.closest("[data-content]") || target;
    root.appendChild(dialog);
    dialog.addEventListener("close", () => {
      dialog.remove();
      target.querySelector("[data-profile-achievements-all]")?.focus();
    }, { once: true });
    dialog.querySelector("[data-achievements-close]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (click) => { if (click.target === dialog) dialog.close(); });
    dialog.showModal();
    const body = dialog.querySelector("[data-achievements-all-content]");
    try {
      const data = await loadAllProfileAchievements(target.trainingSnapshot, field, id, () => dialog.isConnected);
      if (data && dialog.isConnected) body.innerHTML = profileAchievementMarkup(data, true, { limit: Infinity });
    } catch (err) {
      if (dialog.isConnected) body.innerHTML = `<p role="alert">${escapeHtml(err.message)}</p>`;
    }
  });
}

async function mountProfileAchievements(container, field, id) {
  if (!container || !id) return;
  const slot = container.querySelector("[data-profile-achievements]");
  const panel = slot || document.createElement("section");
  const compact = field === "userId";
  if (!slot) {
    panel.className = "card panel profile-achievements";
    panel.innerHTML = `<h3>${t("achievements.title")}</h3><div data-achievement-profile>${t("achievements.loading")}</div>`;
    const challengePanel = compact ? container.querySelector("[data-profile-challenge-progress]")?.closest(".card.panel") : null;
    if (challengePanel) {
      const pair = document.createElement("div");
      pair.className = "grid-2 wide-panel profile-progress-panels";
      challengePanel.before(pair);
      pair.append(challengePanel, panel);
    } else container.prepend(panel);
  }
  const target = panel.querySelector("[data-achievement-profile]");
  try {
    const data = await api(`/api/achievements?${field}=${encodeURIComponent(id)}`);
    if (panel.isConnected) {
      target.innerHTML = profileAchievementMarkup(data, compact);
      if (compact) {
        target.dataset.trainingUser = String(id);
        target.trainingSnapshot = data;
        wireProfileAchievementList(target, field, id);
        liveRefresh.schedule();
      } else {
        inlinePages(target,data.pagination,async number=>{
          const next=await api(`/api/achievements?${field}=${encodeURIComponent(id)}&page=${number}`);
          target.innerHTML=profileAchievementMarkup(next,compact); return next.pagination;
        });
      }
    }
  } catch (err) { if (panel.isConnected) target.textContent = err.message; }
}

function openAchievementEditor(achievement, page) {
  const dialog = document.createElement("dialog");
  dialog.className = "tiebreaker-help-dialog achievement-create";
  dialog.setAttribute("aria-labelledby", "achievement-edit-title");
  dialog.innerHTML = `<form class="tiebreaker-help-content">
    <div class="tiebreaker-help-header"><h3 id="achievement-edit-title">${t("achievements.edit")}</h3><button type="button" class="dialog-close-button" data-edit-close aria-label="${t("common.close")}">&times;</button></div>
    <div class="field"><label for="achievement-edit-name">${t("achievements.name")}</label><input id="achievement-edit-name" name="name" value="${escapeHtml(achievementTitle(achievement))}" maxlength="120" required></div>
    <div class="field"><label for="achievement-edit-description">${t("achievements.description")}</label><textarea id="achievement-edit-description" name="description" rows="5" maxlength="2000" required>${escapeHtml(achievementDescription(achievement))}</textarea></div>
    <p role="status" data-achievement-message></p>
    <div class="row-actions"><button type="button" class="small-button" data-edit-close>${t("common.cancel")}</button><button type="submit" class="primary-button">${t("common.save")}</button></div>
  </form>`;
  page.appendChild(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.querySelectorAll("[data-edit-close]").forEach((button) => button.addEventListener("click", () => dialog.close()));
  const form = dialog.querySelector("form");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await api(`/api/achievements/${achievement.id}`, { method: "PATCH", body: {
        name: form.elements.name.value, description: form.elements.description.value
      } });
      dialog.close();
      if (page.isConnected) renderAchievements();
    } catch (err) { form.querySelector("[data-achievement-message]").textContent = err.message; }
    finally { button.disabled = false; }
  });
  dialog.showModal();
  form.elements.name.focus();
}

async function renderAchievements() {
  const content = document.querySelector("[data-content]");
  const selectedId = state.selectedAchievementId;
  const category = state.achievementCategory || "achievement";
  content.innerHTML = `<section class="card panel" data-achievement-page><h2>${t("achievements.title")}</h2><p>${t("achievements.loading")}</p></section>`;
  const page = content.querySelector("[data-achievement-page]");
  const isCurrent = () => page.isConnected && state.view === "achievements";
  try {
    const data = await api(selectedId ? `/api/achievements/${selectedId}` : `/api/achievements?category=${category}&page=${state.achievementsPage || 1}`);
    if (!isCurrent()) return;
    if (selectedId) {
      const achievement = data.achievement;
      state.achievementCategory = achievement.category;
      page.innerHTML = `<div class="row-actions"><button type="button" class="ghost-button" data-achievement-back>${t("common.back")}</button></div>
        <div class="achievement-detail">${achievementPicture(achievement)}<h2>${escapeHtml(achievementTitle(achievement))}</h2><p>${escapeHtml(achievementDescription(achievement))}</p><span class="muted">${t(achievement.kind === "team" ? "achievements.team" : "achievements.personal")}</span></div>
        ${(state.administrationContext && state.me?.isAdmin) ? `<div class="row-actions achievement-edit-actions"><button type="button" class="small-button" data-achievement-edit>${t("achievements.edit")}</button></div>` : ""}
        ${achievement.tournamentId ? `<p class="muted">${t("achievements.auto")}</p>` : (state.administrationContext && state.me?.isAdmin) ? `
        <form data-achievement-award class="settings-block"><label>${t("achievements.recipient")}
          ${achievement.kind === "team" ? "<team-picker>" : ""}<select name="targetId" ${achievement.kind === "player" ? "data-user-search data-user-search-remote" : ""} required disabled><option value="">${t("achievements.loading")}</option></select>${achievement.kind === "team" ? "</team-picker>" : ""}</label>
          ${achievement.kind === "team" ? `<fieldset data-achievement-roster hidden><legend>${t("achievements.roster")}</legend><p class="muted">${t("achievements.rosterHint")}</p><div data-achievement-members></div></fieldset>` : ""}
          <button class="primary-button" disabled>${t("achievements.award")}</button></form>` : ""}
        <p role="status" data-achievement-message></p><h3>${t("achievements.recipients")}</h3>
        <div data-achievement-recipients></div>
        ${(state.administrationContext && state.me?.isAdmin) ? `<div class="row-actions achievement-delete-actions"><button type="button" class="danger-button" data-achievement-delete>${t("achievements.delete")}</button></div>` : ""}`;
      const showRecipients = (recipients) => {
        page.querySelector("[data-achievement-recipients]").innerHTML = recipients.length ? `<div class="list">${recipients.map((recipient) => `
          <div class="row-card"><div class="row-main"><a href="${recipient.teamId ? `/teams/${encodeURIComponent(recipient.slug)}` : `/tournament#/players/${recipient.userId}`}">${escapeHtml(recipient.name)}</a>
          ${recipient.members?.length ? `<div class="row-meta">${recipient.members.map((member) => member.userId ? `<a href="/tournament#/players/${member.userId}">${escapeHtml(member.name)}</a>` : escapeHtml(member.name)).join(", ")}</div>` : ""}</div><span class="muted">${fmtDate(recipient.awardedAt)}</span></div>`).join("")}</div>` : `<p class="empty">${t("achievements.noRecipients")}</p>`;
        scopeAdministrationLinks(page);
      };
      page.querySelector("[data-achievement-back]").addEventListener("click", () => navigateBack(`/tournament#/${state.administrationContext ? "administration/" : ""}achievements${achievement.category === "title" ? "/hall-of-fame" : ""}`));
      showRecipients(data.recipients);
      page.querySelector("[data-achievement-edit]")?.addEventListener("click", () => openAchievementEditor(achievement, page));
      page.querySelector("[data-achievement-delete]")?.addEventListener("click", async (event) => {
        const button = event.currentTarget;
        if (!await confirmDelete(t("achievements.deleteConfirm", { name: achievementTitle(achievement) }), t("achievements.delete"))) return;
        button.disabled = true;
        try {
          await api(`/api/achievements/${selectedId}`, { method: "DELETE" });
          if (isCurrent()) { state.selectedAchievementId=null; state.achievementCategory=achievement.category; syncAppHash(); renderAchievements(); }
        } catch (err) { if (isCurrent()) { page.querySelector("[data-achievement-message]").textContent = err.message; page.querySelector("[data-achievement-delete]").disabled = false; } }
      });
      const form = page.querySelector("[data-achievement-award]");
      if (form) {
        const result = await api(achievement.kind === "team" ? "/api/teams" : "/api/users");
        if (!isCurrent()) return;
        const targets = result.teams || result.users || [];
        const select = form.elements.targetId;
        select.innerHTML = `<option value="">${t("achievements.choose")}</option>` + targets.map((target) => `<option value="${target.id}">${escapeHtml(target.name)}</option>`).join("");
        select.disabled = false;
        form.querySelector("button").disabled = false;
        wireComboFields(form);
        if (achievement.kind === "team") {
          let rosterRequest = 0;
          const roster = form.querySelector("[data-achievement-roster]");
          const membersBox = form.querySelector("[data-achievement-members]");
          select.addEventListener("change", async () => {
            const request = ++rosterRequest;
            membersBox.innerHTML = "";
            roster.hidden = !select.value;
            const team = targets.find((item) => item.id === Number(select.value));
            if (!team) return;
            try {
              const details = await api(`/api/teams/${encodeURIComponent(team.slug)}`);
              if (!isCurrent() || request !== rosterRequest) return;
              const members = [...new Map([...(details.formerMembers || []), ...(details.currentMembers || [])].filter((member) => member.userId).map((member) => [member.userId, member])).values()];
              membersBox.innerHTML = members.length ? members.map((member) => `<label class="achievement-member"><input type="checkbox" name="memberIds" value="${member.userId}"><span>${escapeHtml(member.user?.name || member.displayNameSnapshot)}${member.endedAt ? ` (${t("achievements.former")})` : ""}</span></label>`).join("") : `<p class="muted">${t("achievements.rosterEmpty")}</p>`;
            } catch (err) { if (request === rosterRequest) membersBox.textContent = err.message; }
          });
        }
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const button = form.querySelector("button[type=submit], button.primary-button");
          button.disabled = true;
          const message = page.querySelector("[data-achievement-message]");
          try {
            const result = await api(`/api/achievements/${selectedId}/awards`, { method: "POST", body: { targetId: Number(select.value), memberIds: [...form.querySelectorAll('[name="memberIds"]:checked')].map((input) => Number(input.value)) } });
            message.textContent = t(result.awarded ? "achievements.awarded" : "achievements.duplicate");
            const fresh = await api(`/api/achievements/${selectedId}`);
            if (isCurrent()) showRecipients(fresh.recipients);
          } catch (err) { message.textContent = err.message; }
          finally { button.disabled = false; }
        });
      }
    } else {
      page.innerHTML = `<div class="panel-header"><h2>${t("achievements.title")}</h2>
        ${(state.administrationContext && state.me?.isAdmin) ? `<button type="button" class="primary-button" data-achievement-create-open>${t("achievements.create")}</button>` : ""}</div>
        ${pageTabs("achievements", [
          { id: "achievement", label: t("achievements.title") },
          { id: "title", label: t("achievements.hallOfFame") }
        ], category, { publicTabs: true })}
        ${window.KTTrainingJourneyUI.achievement(data.trainingAchievement, { locale: i18n.getLocale() })}
        ${achievementCards(data.achievements, { trainingTeams: data.trainingTeamAchievements || [], wilsonAchievements: data.wilsonAchievements || [], winRateAchievement: data.winRateAchievement })}
        ${data.pagination ? paginationMarkup("achievements",data.pagination,"achievements.pagination.items") : ""}
        ${(state.administrationContext && state.me?.isAdmin) ? `<dialog class="tiebreaker-help-dialog achievement-create" aria-labelledby="achievement-create-title" data-achievement-dialog>
          <form data-achievement-create class="tiebreaker-help-content">
            <div class="tiebreaker-help-header"><h3 id="achievement-create-title">${t("achievements.create")}</h3>
              <button type="button" class="dialog-close-button" data-achievement-create-close aria-label="${t("common.close")}">&times;</button></div>
            <div class="field"><label for="achievement-name">${t("achievements.name")}</label><input id="achievement-name" name="name" maxlength="120" required></div>
            <div class="field"><label for="achievement-kind">${t("achievements.kind")}</label><select id="achievement-kind" name="kind"><option value="player">${t("achievements.personal")}</option><option value="team">${t("achievements.team")}</option></select></div>
            <div class="field"><label for="achievement-category">${t("achievements.category")}</label><select id="achievement-category" name="category"><option value="achievement" ${category === "achievement" ? "selected" : ""}>${t("achievements.title")}</option><option value="title" ${category === "title" ? "selected" : ""}>${t("achievements.hallOfFame")}</option></select></div>
            <div class="field"><label for="achievement-description">${t("achievements.description")}</label><textarea id="achievement-description" name="description" rows="4" maxlength="2000" required></textarea></div>
            <div class="field"><label for="achievement-logo-type">${t("achievements.logoType")}</label><select id="achievement-logo-type" name="logoType"><option value="emoji">${t("achievements.emoji")}</option><option value="image">${t("achievements.picture")}</option></select></div>
            <div class="field" data-achievement-emoji-field><label for="achievement-emoji">${t("achievements.emoji")}</label><input id="achievement-emoji" name="emoji" value="🏅" maxlength="64" required aria-describedby="achievement-emoji-hint"><p id="achievement-emoji-hint" class="field-help">${t("achievements.emojiHint")}</p><span class="achievement-emoji" data-achievement-emoji-preview aria-hidden="true">🏅</span></div>
            <div class="field" data-achievement-image-field hidden><label for="achievement-image">${t("achievements.image")}</label><input id="achievement-image" name="image" type="file" accept="image/png,image/jpeg,image/webp" disabled></div>
            <img data-achievement-preview class="achievement-picture" alt="" hidden>
            <p role="status" data-achievement-message></p>
            <div class="row-actions"><button type="button" class="small-button" data-achievement-create-close>${t("common.cancel")}</button>
              <button type="submit" class="primary-button">${t("achievements.create")}</button></div>
          </form></dialog>` : ""}`;
      wirePageTabs(); wirePaginationControls();
      const form = page.querySelector("[data-achievement-create]");
      if (form) {
        const dialog = page.querySelector("[data-achievement-dialog]");
        page.querySelector("[data-achievement-create-open]").addEventListener("click", () => {
          dialog.showModal();
          form.elements.name.focus();
        });
        dialog.querySelectorAll("[data-achievement-create-close]").forEach((button) => {
          button.addEventListener("click", () => dialog.close());
        });
        let imageData = null;
        let imageRevision = 0;
        const message = form.querySelector("[data-achievement-message]");
        form.elements.emoji.addEventListener("input", () => {
          form.querySelector("[data-achievement-emoji-preview]").textContent = form.elements.emoji.value;
        });
        form.elements.logoType.addEventListener("change", () => {
          const useImage = form.elements.logoType.value === "image";
          form.querySelector("[data-achievement-emoji-field]").hidden = useImage;
          form.querySelector("[data-achievement-image-field]").hidden = !useImage;
          form.elements.emoji.disabled = useImage;
          form.elements.emoji.required = !useImage;
          form.elements.image.disabled = !useImage;
          form.elements.image.required = useImage;
          form.querySelector("[data-achievement-preview]").hidden = !useImage || !imageData;
          message.textContent = "";
        });
        form.elements.image.addEventListener("change", async () => {
          const revision = ++imageRevision;
          imageData = null;
          const preview = form.querySelector("[data-achievement-preview]");
          preview.hidden = true;
          const file = form.elements.image.files[0];
          if (!file) return;
          if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 1024 * 1024) { message.textContent = t("achievements.imageError"); return; }
          try {
            const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
            if (revision !== imageRevision) return;
            imageData = dataUrl;
            preview.src = dataUrl; preview.hidden = form.elements.logoType.value !== "image"; message.textContent = "";
          } catch { message.textContent = t("achievements.imageError"); }
        });
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const useImage = form.elements.logoType.value === "image";
          if (useImage && !imageData) { message.textContent = t("achievements.imageError"); return; }
          const button = form.querySelector("button[type=submit]"); button.disabled = true;
          try {
            const result = await api("/api/achievements", { method: "POST", body: { name: form.elements.name.value, description: form.elements.description.value, kind: form.elements.kind.value, category: form.elements.category.value, imageData: useImage ? imageData : null, emoji: useImage ? null : form.elements.emoji.value } });
            if (isCurrent()) {
              dialog.close();
              state.selectedAchievementId=result.achievement.id; syncAppHash(); renderAchievements();
            }
          } catch (err) { message.textContent = err.message; }
          finally { button.disabled = false; }
        });
      }
    }
  } catch (err) { if (isCurrent()) page.innerHTML = `<h2>${t("achievements.title")}</h2><p role="alert">${escapeHtml(err.message)}</p>`; }
}

function profileSettingsMarkup() {
  return `<div class="profile-dashboard-grid profile-settings-grid">
        <div class="settings-block profile-dashboard-card">
          <h3>${t("profile.settings.avatarTitle")}</h3>
          <div class="avatar-settings-row">
            <div class="profile-avatar compact-avatar" data-avatar-preview>${avatarMarkup(state.me)}</div>
            <div>
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-avatar-input hidden>
              <button class="primary-button" type="button" data-avatar-choose>${t("profile.settings.chooseAvatar")}</button>
              <p class="muted small-note">${t("profile.settings.avatarHint")}</p>
              <div class="row-actions">
                <button class="danger-button" data-remove-avatar type="button">${t("profile.settings.removeAvatar")}</button>
              </div>
            </div>
          </div>
        </div>
        <form class="settings-block profile-dashboard-card" data-profile-name-form>
          <h3>${t("profile.settings.nicknameTitle")}</h3>
          <div class="field">
            <label for="profile-name">${t("auth.field.name")}</label>
            <input id="profile-name" name="name" value="${escapeHtml(state.me.name)}" required minlength="2" maxlength="24">
          </div>
          <button class="primary-button" type="submit">${t("profile.settings.saveNickname")}</button>
        </form>
        <form class="settings-block profile-dashboard-card" data-profile-contact-form>
          <h3>${t("profile.contacts.title")}</h3>
          <div class="field">
            <label for="profile-register-nickname">${t("auth.field.registerNickname")}</label>
            <input id="profile-register-nickname" name="registerNickname" value="${escapeHtml(state.me.registerNickname || "")}" maxlength="40" placeholder="${t("auth.field.registerNicknamePlaceholder")}">
          </div>
          <div class="field">
            <label for="profile-telegram-contact">${t("auth.field.telegramContact")}</label>
            <input id="profile-telegram-contact" name="telegramContact" value="${escapeHtml(state.me.telegramContact || "")}" maxlength="80" placeholder="${t("auth.field.telegramContactPlaceholder")}" required>
          </div>
          <button class="primary-button" type="submit">${t("profile.settings.saveContacts")}</button>
        </form>
        <form class="settings-block profile-dashboard-card" data-profile-bcp-form>
          <h3>Best Coast Pairings</h3>
          <div class="field">
            <label for="profile-bcp-email">${t("profile.settings.bcpEmail")}</label>
            <input id="profile-bcp-email" name="bcpEmail" type="email" value="${escapeHtml(state.me.bcpEmail || "")}" maxlength="254" autocomplete="email" aria-describedby="profile-bcp-email-hint">
          </div>
          <p id="profile-bcp-email-hint" class="muted small-note">${t("profile.settings.bcpEmailHint")}</p>
          <button class="primary-button" type="submit">${t("profile.settings.saveBcpEmail")}</button>
        </form>
        ${emailProfileMarkup()}
        ${window.KTTelegram?.markup() || ""}
        ${window.KTSteam?.markup() || ""}
        <form class="settings-block profile-dashboard-card" data-profile-password-form>
          <h3>${t("auth.field.password")}</h3>
          <div class="field">
            <label for="current-password">${t("profile.settings.currentPassword")}</label>
            <input id="current-password" name="currentPassword" type="password" autocomplete="current-password" required>
          </div>
          <div class="field">
            <label for="new-password">${t("profile.settings.newPassword")}</label>
            <input id="new-password" name="newPassword" type="password" autocomplete="new-password" minlength="6" required>
          </div>
          <button class="primary-button" type="submit">${t("profile.settings.changePassword")}</button>
        </form>
        <section class="settings-block profile-dashboard-card">
          <h3>${t("profile.delete.title")}</h3>
          <p class="muted">${t("profile.delete.hint")}</p>
          <div class="row-actions"><button class="danger-button" type="button" data-profile-delete>${t("profile.delete.action")}</button></div>
        </section>
  </div>`;
}

function profileSectionsMarkup(user, { activity, settings }) {
  const canViewSettings = Boolean(state.me && (state.me.id === user.id || state.me.isAdmin));
  const tabs = [
    { id: "activity", label: t("profile.tab.activity"), content: activity },
    { id: "statistics", label: t("profile.tab.statistics"), content: `<div data-profile-statistics="${Number(user.id)}"></div>` }
  ];
  if (state.me) tabs.push({ id: "history", label: t("nav.games"), content: `<div data-profile-log="${Number(user.id)}"></div>` });
  if (canViewSettings) tabs.push({ id: "settings", label: t("profile.tab.settings"), content: settings });
  if (state.profileTabUserId !== user.id || !tabs.some(tab => tab.id === state.profileTab)) state.profileTab = "activity";
  state.profileTabUserId = user.id;
  const activeTab = state.profileTab;
  return `<div class="tabs page-tabs profile-tabs" role="tablist" aria-label="${t("profile.tabsAria")}">
    ${tabs.map(tab => `<button type="button" class="tab ${activeTab === tab.id ? "active" : ""}" role="tab"
      id="profile-tab-${tab.id}" data-profile-tab="${tab.id}" aria-controls="profile-panel-${tab.id}"
      aria-selected="${activeTab === tab.id}" tabindex="${activeTab === tab.id ? "0" : "-1"}">${tab.label}</button>`).join("")}
    </div>
    ${tabs.map(tab => `<div class="profile-tab-panel" role="tabpanel" id="profile-panel-${tab.id}"
      aria-labelledby="profile-tab-${tab.id}" data-profile-panel="${tab.id}" ${activeTab === tab.id ? "" : "hidden"}>${tab.content}</div>`).join("")}`;
}

function wireProfileTabs() {
  const buttons = Array.from(document.querySelectorAll("[data-profile-tab]"));
  const panels = Array.from(document.querySelectorAll("[data-profile-panel]"));
  const select = (button) => {
    state.profileTab = button.dataset.profileTab;
    if (state.profileTab === "statistics") profileStatisticsRequests.clear();
    for (const tab of buttons) {
      const active = tab === button;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    for (const panel of panels) panel.hidden = panel.dataset.profilePanel !== state.profileTab;
    renderProfileStatistics();
    void renderProfileLog();
    syncAppHash({ replace: true });
    rememberNavigationContext();
  };
  buttons.forEach((button, index) => {
    button.addEventListener("click", () => select(button));
    button.addEventListener("keydown", (event) => {
      let next;
      if (event.key === "ArrowRight") next = (index + 1) % buttons.length;
      else if (event.key === "ArrowLeft") next = (index - 1 + buttons.length) % buttons.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = buttons.length - 1;
      else return;
      event.preventDefault();
      select(buttons[next]);
      buttons[next].focus();
    });
  });
  renderProfileStatistics();
  void renderProfileLog();
}

async function renderProfileLog() {
  const panel = document.querySelector("[data-profile-log]");
  if (!panel || !state.me || state.profileTab !== "history" || panel.hasChildNodes()) return;
  const playerId = Number(panel.dataset.profileLog);
  const userId = state.me.id;
  panel.textContent = t("common.loading");
  try {
    const ui = await gameLogAssets();
    if (!panel.isConnected || state.me?.id !== userId) return;
    if (state.profileLog?.playerId !== playerId || state.profileLog.userId !== userId) {
      state.profileLog = { playerId, userId, view: ui.emptyView() };
    }
    const context = { userId, profileId: playerId === userId ? null : playerId, tab: "history",
      view: state.profileLog.view, locale: i18n.getLocale(), remember: rememberNavigationContext, confirm: confirmAction };
    const current = await ui.load(context);
    if (current && panel.isConnected && state.me?.id === userId) ui.mount(panel, context);
  } catch {
    panel.innerHTML = `<p role="alert">${t("games.log.loadError")}</p><button type="button" class="small-button">${t("providers.retry")}</button>`;
    panel.querySelector("button").onclick = () => { panel.replaceChildren(); void renderProfileLog(); };
  }
}

// Reuse requests while switching filters. Reopening the tab or the profile
// starts fresh so a newly recorded result is visible immediately.
const profileStatisticsRequests = new Map();

function profileStatisticsRequest(url) {
  const previous = profileStatisticsRequests.get(url);
  if (previous && (!previous.settledAt || Date.now() - previous.settledAt < 60_000)) return previous;
  const request = { data: previous?.data || null, error: "", settledAt: 0 };
  profileStatisticsRequests.set(url, request);
  api(url).then(data => { request.data = data; }, error => { request.error = error.message; })
    .then(() => { request.settledAt = Date.now(); renderProfileStatistics(); });
  return request;
}

function renderProfileStatistics() {
  const panel = document.querySelector("[data-profile-statistics]");
  if (!panel || state.profileTab !== "statistics") return;
  const userId = Number(panel.dataset.profileStatistics);
  if (state.profileStatistics?.userId !== userId) {
    state.profileStatistics = { userId, venue: "combined", season: "", expanded: [] };
  }
  const view = state.profileStatistics;
  if (!panel.hasChildNodes()) {
    profileStatisticsRequests.clear();
    // The own profile is one card already; another player's page has a card per block.
    if (!panel.closest(".panel")) panel.classList.add("card", "panel");
    panel.innerHTML = `${profileStatisticsFilters(view)}<div class="team-detail profile-statistics" data-profile-statistics-results></div>`;
    wireProfileStatistics(panel);
  }
  for (const button of panel.querySelectorAll("[data-profile-statistics-venue]")) {
    const active = button.dataset.profileStatisticsVenue === view.venue;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  panel.querySelector("[data-profile-statistics-season]").value = view.season;

  const url = `/api/users/${userId}/statistics?` + new URLSearchParams({ venue: view.venue, season: view.season });
  const statistics = profileStatisticsRequest(url);
  const history = profileStatisticsRequest(`/api/history/graph?userId=${userId}`);
  const results = panel.querySelector("[data-profile-statistics-results]");
  results.setAttribute("aria-busy", String(!statistics.settledAt));
  if (statistics.data) {
    results.innerHTML = profileStatisticsMarkup(statistics.data, history, view);
    scopeAdministrationLinks(results);
  } else if (statistics.error) {
    results.innerHTML = `<div class="empty"><p role="alert">${escapeHtml(statistics.error)}</p><button type="button" class="small-button" data-profile-statistics-retry>${t("providers.retry")}</button></div>`;
  } else if (!results.hasChildNodes()) results.innerHTML = `<div class="empty" role="status">${t("common.loading")}</div>`;
}

function wireProfileStatistics(panel) {
  const update = () => { renderProfileStatistics(); rememberNavigationContext(); };
  panel.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const { profileStatisticsVenue: venue, profileStatisticsMore: block } = button.dataset;
    const view = state.profileStatistics;
    if (venue) view.venue = venue;
    else if (block) view.expanded = view.expanded.includes(block) ? view.expanded.filter(id => id !== block) : [...view.expanded, block];
    else if (button.matches("[data-profile-statistics-retry]")) {
      for (const [url, request] of profileStatisticsRequests) if (request.error) profileStatisticsRequests.delete(url);
      panel.querySelector("[data-profile-statistics-results]").replaceChildren();
    } else return;
    update();
    if (block) panel.querySelector(`[data-profile-statistics-more="${block}"]`)?.focus({ preventScroll: true });
  });
  panel.addEventListener("change", event => {
    if (!event.target.matches("[data-profile-statistics-season]")) return;
    state.profileStatistics.season = event.target.value;
    update();
  });
}

function profileStatisticsFilters(view) {
  const current = currentRatingSeason();
  const periods = ratingSeasons.slice(0, ratingSeasons.indexOf(current) + 1)
    .filter(season => season.startsAt && !isPreviousEdition(season.startsAt)).reverse();
  const venues = [["combined", t("profile.statistics.allGames")], ["tts", "TTS"], ["irl", t("venue.irl")]];
  return `<div class="statistics-toolbar">
    <div class="tabs stats-tabs" role="group" aria-label="${t("profile.statistics.venueAria")}">
      ${venues.map(([id, label]) => `<button type="button" class="tab" data-profile-statistics-venue="${id}">${label}</button>`).join("")}
    </div>
    <div class="stats-season-row">
      <label for="profile-statistics-season">${t("tournaments.field.season")}</label>
      <select id="profile-statistics-season" data-profile-statistics-season>
        <option value="">${t("stats.season.alltime")}</option>
        ${periods.map(season => `<option value="${escapeHtml(season.id)}" ${season.id === view.season ? "selected" : ""}>${escapeHtml(season.name)}</option>`).join("")}
      </select>
    </div>
  </div>`;
}

// Both profile stats and analytics use the game log's newest-first order and calendar.
function recentGamesMarkup(games) {
  const locale = i18n.getLocale();
  const format = new Intl.DateTimeFormat(locale, { timeZone: "Asia/Yerevan",
    day: locale === "ru" ? "2-digit" : "numeric", month: locale === "ru" ? "2-digit" : "short" });
  const labels = { wins: ["profile.statistics.win", "stats.result.won"], draws: ["profile.statistics.draw", "stats.result.draw"],
    losses: ["profile.statistics.loss", "stats.result.lost"] };
  return `<div class="recent-games">${games.slice(0, 5).map(({ outcome, playedAt }) => {
    const [letter, result] = labels[outcome];
    const date = playedAt ? format.format(new Date(playedAt)) : "—";
    const label = escapeHtml(`${t(result)} · ${date}`);
    return `<span role="img" aria-label="${label}" title="${label}" data-outcome="${escapeHtml(outcome)}">
      <b>${t(letter)}</b><span>${escapeHtml(date)}</span></span>`;
  }).join("")}</div>`;
}

function profileStatisticsMarkup(data, history, view) {
  const games = data.recentGames ?? [...(data.recent || [])].reverse().map(outcome => ({ outcome }));
  if (!data.games && !games.length) return `<div class="empty">${t("profile.statistics.empty")}</div>`;
  const hasLogGames = data.formGames > data.games;
  const streak = metricCard(t("profile.statistics.bestStreak"), data.bestStreak);
  const recent = `<div class="profile-recent"><dt>${t("profile.statistics.recent")}</dt><dd>${recentGamesMarkup(games)}</dd></div>`;
  if (!data.games) return `<dl class="kt-metric-strip">${streak}${recent}</dl>`;
  const score = data.score.games ? `${statDecimal(data.score.own)} : ${statDecimal(data.score.opponent)}` : "—";
  const opponentNote = key => t("profile.statistics.opponentAverage", { value: statDecimal(data.operations.opponent[key]) });
  const record = { key: "wins", label: t("tournaments.standings.column.wdl"), value: row => `${row.wins}-${row.draws}-${row.losses}` };
  const average = { key: "avgPoints", label: t("profile.statistics.averageShort"), value: row => statDecimal(row.avgPoints) };
  const table = (id, name, rows, columns, nameCell) => profileStatisticsTable({ id, name, rows, columns, nameCell }, view);
  const teamCell = row => KTEntityLinks.team(row.value || row.name, row.name);
  const section = (title, body, hint = "") => `<section class="team-detail-section">
    <div class="panel-header"><div><h3>${title}</h3>${hint ? `<p class="muted">${hint}</p>` : ""}</div></div>${body}</section>`;
  return `
    <p class="muted">${plural(hasLogGames ? "profile.statistics.publicCount" : "games.count", data.games)} · ${plural("stats.count.wins", data.wins)} · ${plural("stats.count.losses", data.losses)} · ${plural("stats.count.draws", data.draws)}${hasLogGames
      ? `<br>${t("profile.statistics.formSource", { count: plural("games.count", data.formGames) })}` : ""}</p>
    <dl class="kt-metric-strip">
      ${metricCard(t("profile.statistics.averageScore"), score)}
      ${streak}
      ${metricCard(t("profile.statistics.opponents"), data.opponents, false, t("profile.statistics.opponentsNote"))}
      ${recent}
    </dl>
    ${section(t("profile.statistics.elo"), profileStatisticsElo(history, view))}
    ${section(t(view.userId === state.me?.id ? "profile.statistics.ownTeams" : "profile.statistics.teams"), table("teams", t("games.filter.teamLabel"), data.teams, [record, average], teamCell))}
    ${section(t("profile.statistics.matchups"), table("matchups", t("profile.statistics.opponentTeam"), data.matchups, [record, average], teamCell),
      t("profile.statistics.matchupsHint"))}
    ${section(t("profile.statistics.operations"), data.operations.games ? `<dl class="kt-metric-strip">
      ${[["crit", "Crit Op"], ["tac", "Tac Op"], ["kill", "Kill Op"], ["primary", "Primary"]].map(([key, label]) =>
        metricCard(label, statDecimal(data.operations.own[key]), false, opponentNote(key))).join("")}
    </dl>` : `<div class="empty">${t("profile.statistics.operationsEmpty")}</div>`,
      data.operations.games && data.operations.games < data.games
        ? t("profile.statistics.operationsHint", { counted: data.operations.games, total: data.games }) : "")}
    ${section("Tac Ops", table("tacOps", "Tac Op", data.tacOps, [
      { key: "wins", label: t("stats.column.wins"), value: row => row.wins }, { ...average, label: t("stats.column.avgVp") }]))}
    ${section(t("profile.statistics.killzones"), table("killzones", t("games.result.killzoneLabel"), data.killzones || [], [record, average]),
      t("profile.statistics.killzonesHint"))}
    ${section(t("profile.statistics.rivals"), table("rivals", t("games.filter.playerLabel"), data.rivals, [record, average],
      row => KTEntityLinks.player(row)), t("profile.statistics.rivalsHint"))}`;
}

function profileStatisticsElo(history, view) {
  if (history.data) return `<div class="season-elo"><div class="graph">${KTSeasonHistory.periodGraph(history.data, view.season, view.venue)}</div></div>`;
  return `<div class="empty" role="status">${history.error ? escapeHtml(history.error) : t("common.loading")}</div>`;
}

// Five rows, or three once the table turns into cards; the styles hide the rest.
// A win rate over fewer than five games is too thin to highlight.
function profileStatisticsTable({ id, name, rows, columns, nameCell }, view) {
  if (!rows.length) return `<div class="empty">${t("profile.statistics.tableEmpty")}</div>`;
  const tableId = `profile:${view.userId}:${id}`, expanded = view.expanded.includes(id);
  const all = [{ key: "games", label: t("stats.column.games"), value: row => row.games }, ...columns,
    { key: "winRate", label: t("stats.column.winrate"), value: row =>
      `<span class="${row.games < 5 ? "muted" : "rating-pill stat-rate"}">${row.winRate}%</span>` }];
  return `<div class="table-wrap">
    <table class="data-table statistics-table" data-statistics-table="${tableId}" style="--table-metric-count:${all.length}"${expanded ? " data-expanded" : ""}>
      <colgroup><col><col span="${all.length}" class="table-col-number"></colgroup>
      <thead><tr>${serverSortHeader(name, "name", tableId)}${all.map(column => serverSortHeader(column.label, column.key, tableId)).join("")}</tr></thead>
      <tbody>${sortStatisticsRows(rows, serverSortState(tableId)).map(row => `<tr>
        <td><strong>${nameCell ? nameCell(row) : escapeHtml(row.name)}</strong></td>
        ${all.map(column => `<td data-label="${escapeHtml(column.label)}">${column.value(row)}</td>`).join("")}
      </tr>`).join("")}</tbody>
    </table>
  </div>
  ${rows.length > 3 ? `<button type="button" class="small-button profile-statistics-more${rows.length > 5 ? "" : " is-cards-only"}" data-profile-statistics-more="${id}" aria-expanded="${expanded}">${
    expanded ? t("profile.statistics.showLess") : t("profile.statistics.showAll", { count: rows.length })}</button>` : ""}`;
}

function statDecimal(value) {
  return value == null ? "—" : new Intl.NumberFormat(i18n.getLocale(), { maximumFractionDigits: 1 }).format(value);
}

function renderProfile() {
  const content = document.querySelector("[data-content]");
  if (!state.teamsDashboard && !state.teamsError) {
    loadTeamsDashboard().then(() => {
      if (state.view === "profile") renderShell();
    }).catch(() => {});
  }
  const stats = getProfileStats();
  // A result confirmed while its game was open is already in the list above; the
  // figures the server counts arrive with the next account refresh, asked for here.
  const played = stats.completedGames.length;
  if (!state.myStats || state.myStats.matches === played) profileStatsAskedFor = -1;
  else if (profileStatsAskedFor !== played) {
    profileStatsAskedFor = played;
    refresh().then(() => { if (state.view === "profile") renderShell(); }).catch(() => {});
  }
  const recentGames = stats.completedGames.slice(0, 5);
  const latestActiveMatchmaking = latestActiveMatchmakingItem(stats);
  const challengeProgress = ownChallengeProgress();
  content.innerHTML = `
    <section class="card panel profile-dashboard" aria-labelledby="profile-dashboard-title">
    <header class="profile-hero profile-dashboard-hero">
      ${profileHeroMarkup(state.me, { backAttribute: "data-profile-back", titleId: "profile-dashboard-title", admin: state.me.isAdmin })}
    </header>

    <dl class="kt-metric-strip">
      ${metricCard(t("profile.metric.matches"), stats.completedGames.length)}
      ${metricCard(t("stats.column.wins"), stats.wins)}
      ${metricCard(t("stats.column.draws"), stats.draws)}
      ${metricCard(t("stats.column.losses"), stats.losses)}
      ${metricCard(t("profile.metric.eloChange"), signed(stats.eloDelta))}
      ${metricCard(t("profile.metric.winRate"), `${stats.winRate}%`)}
    </dl>

      ${profileSectionsMarkup(state.me, {
        activity: `      <div class="profile-dashboard-grid">
        <section class="settings-block profile-dashboard-card">
          <h3>${adminLabel("Мои тирлисты", "My tier lists")}</h3>
          <p class="muted">${adminLabel("Ваши сохранённые раскладки команд по сезонам.", "Your saved team rankings by season.")}</p>
          <a class="ghost-button" href="/tierlist">${adminLabel("Открыть тирлисты", "Open tier lists")}</a>
        </section>
      <section class="settings-block profile-dashboard-card">
        <div class="panel-header">
          <div>
            <h3>${t("profile.matchmaking.title")}</h3>
            <p class="muted">${latestActiveMatchmaking ? t("profile.matchmaking.subtitleLatest") : t("profile.matchmaking.subtitleEmpty")}</p>
          </div>
        </div>
        <div class="profile-card-content">${latestActiveMatchmaking ? activeMatchmakingPreview(latestActiveMatchmaking) : `<div class="empty">${t("profile.matchmaking.empty")}</div>`}</div>
      </section>
      <section class="settings-block profile-dashboard-card">
        <div class="panel-header">
          <div>
            <h3>${t("challenge.title")}</h3>
            <p class="muted">${t("profile.challenge.subtitle")}</p>
          </div>
        </div>
        <div class="profile-card-content">${profileChallengeNextCard(challengeProgress)}</div>
      </section>
      <section class="settings-block profile-dashboard-card profile-achievements" data-profile-achievements>
        <div class="panel-header"><h3>${t("achievements.title")}</h3></div>
        <div class="profile-card-content" data-achievement-profile>${t("achievements.loading")}</div>
      </section>
      <section class="settings-block profile-dashboard-card profile-teams-card">
        ${profileTeamsMarkup(state.teamsDashboard?.myTeams || [])}
      </section>
      <section class="settings-block profile-dashboard-card">
        <div class="panel-header"><h3>${t("profile.recent.title")}</h3></div>

        <div class="list profile-card-content">
          ${recentGames.length ? recentGames.map(gameCard).join("") : `<div class="empty">${t("profile.recent.empty")}</div>`}
        </div>
      </section>
      </div>
`,
        settings: profileSettingsMarkup()
      })}
      <div class="message" data-profile-message role="status" aria-live="polite"></div>
    </section>
  `;

  mountProfileAchievements(content, "userId", state.me?.id);
  document.querySelector("[data-profile-back]").addEventListener("click", () => navigateBack("/tournament#/mygames"));
  wireProfileTabs();
  wireProfileSettings();
  wireGameButtons();
  wireOpenMatchmakingButton();
  wireChallengeProgressButtons();
  wireProfileTeamLinks();
}

function profileTeamsMarkup(teams = []) {
  return `<div class="panel-header"><h3>${t("teams.profile.title")}</h3></div><div class="list">${teams.length ? teams.map((team) => `<div class="row-card compact-row-card">
    <div class="row-main"><div class="row-title">${clubNameMarkup(team)}</div></div>
    <a href="/teams/${escapeHtml(team.slug)}" data-app-link class="small-button" data-profile-team="${escapeHtml(team.slug)}">${t("common.open")}</a>
  </div>`).join("") : `<div class="empty">${t("teams.profile.empty")}</div>`}</div>`;
}

function clubNameMarkup(team) {
  const name = escapeHtml(team?.name || "");
  return team?.slug ? `<a href="/teams/${encodeURIComponent(team.slug)}" data-app-link data-app-route class="text-link-button entity-link">${name}</a>` : name;
}

function wireProfileTeamLinks() {
  document.querySelectorAll("[data-profile-team]").forEach((button) => {
    button.addEventListener("click", () => navigateToPlayerTeam(button.dataset.profileTeam));
  });
}

function ownChallengeProgress() {
  return state.challengeProgress.find((item) => item.user.id === state.me?.id) || null;
}

function profileChallengeNextCard(progress) {
  if (!progress) {
    return `
      <div class="empty">${t("profile.challenge.loading")}</div>
      <div class="row-actions profile-challenge-actions">
        <a href="/tournament#/challenge/${state.me?.id}" data-app-link class="small-button" data-profile-challenge-progress="${state.me?.id}">${t("profile.challenge.openAction")}</a>
      </div>
    `;
  }

  const current = progress.teams.find((item) => item.status === "current");
  if (!current) {
    return `
      <div class="row-card profile-challenge-next-card">
        <div class="row-main">
          <p class="profile-label">${t("profile.challenge.complete")}</p>
          <div class="row-title">${t("profile.challenge.allCompleted")}</div>
          <div class="row-meta">${t("challenge.detail.progress", { completed: progress.completedCount, total: progress.total })}</div>
        </div>
        <div class="row-actions">
          <a href="/tournament#/challenge/${progress.user.id}" data-app-link class="small-button" data-profile-challenge-progress="${progress.user.id}">${t("profile.challenge.openAction")}</a>
        </div>
      </div>
    `;
  }

  return `
    <div class="row-card profile-challenge-next-card">
      <div class="profile-challenge-next-main">
        ${challengeTeamLogo(current.team, true)}
        <div class="row-main">
          <p class="profile-label">${t("profile.challenge.nextLabel")}</p>
          <div class="row-title">${KTEntityLinks.team(current.team)}</div>
          <div class="row-meta">${t("challenge.detail.progress", { completed: progress.completedCount, total: progress.total })}</div>
        </div>
      </div>
      <div class="row-actions">
        <a href="/tournament#/challenge/${progress.user.id}" data-app-link class="small-button" data-profile-challenge-progress="${progress.user.id}">${t("profile.challenge.openAction")}</a>
      </div>
    </div>
  `;
}

function wireOpenMatchmakingButton() {
  document.querySelector("[data-open-matchmaking]")?.addEventListener("click", async (event) => {
    const gameId = Number(event.currentTarget.dataset.gameId || 0);
    if (gameId) {
      const game = getKnownGame(gameId) || await loadGame(gameId);
      if (game === undefined) return;
      if (game?.status === "open") {
        renderResultForm(gameId);
        return;
      }
      if (game?.status === "pending_confirmation") {
        if (game.pendingResult?.submittedBy === state.me?.id) renderResultForm(gameId);
        else renderResultReview(gameId);
        return;
      }
      await openGameDetail(gameId);
      return;
    }
    state.view = "play";
    state.playerProfile = null;
    state.selectedGameId = null;
    syncAppHash();
    renderShell();
  });
}

function latestActiveMatchmakingItem(stats) {
  const items = [
    ...stats.openGames.map((game) => ({
      type: "game",
      id: game.id,
      title: gamePlayerLinks(game),
      meta: game.status === "pending_confirmation" ? pendingResultSummary(game, { links: true }) : `${t("profile.matchmaking.acceptedMatch")} · ${fmtDate(game.createdAt)}`,
      at: game.submittedAt || game.updatedAt || game.createdAt
    })),
    ...stats.pendingIncoming.map((challenge) => ({
      type: "challenge",
      title: challengeTitleMarkup(challenge),
      meta: `${challengeFormat(challenge)} · ${t("profile.matchmaking.ratingElo", { rating: challenge.from?.ratings?.[challenge.venueMode] ?? challenge.from?.rating ?? "-" })} · ${fmtDate(challenge.createdAt)}`,
      at: challenge.updatedAt || challenge.createdAt
    })),
    ...stats.pendingOutgoing.map((challenge) => ({
      type: "challenge",
      title: challengeTitleMarkup(challenge),
      meta: `${challengeFormat(challenge)} · ${t("profile.matchmaking.ratingElo", { rating: challenge.to?.ratings?.[challenge.venueMode] ?? challenge.to?.rating ?? "-" })} · ${fmtDate(challenge.createdAt)}`,
      at: challenge.updatedAt || challenge.createdAt
    }))
  ];
  return items.sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0))[0] || null;
}

function activeMatchmakingPreview(item) {
  return `
    <div class="row-card">
      <div class="row-main">
        <div class="row-title">${item.title}</div>
        <div class="row-meta">${item.type === "game" ? item.meta : escapeHtml(item.meta)}</div>
      </div>
      <div class="row-actions">
        <span class="status ${item.type === "game" ? "open" : "pending"}">${item.type === "game" ? t("play.game.status.active") : t("play.game.status.pending")}</span>
        <a href="${item.type === "game" ? `/tournament#/games/game/${item.id}` : "/tournament#/mygames"}" data-app-link class="primary-button" data-open-matchmaking ${item.type === "game" ? `data-game-id="${item.id}"` : ""}>${t("tournaments.card.open")}</a>
      </div>
    </div>
  `;
}

function renderPlayerProfile() {
  const content = document.querySelector("[data-content]");
  const profile = state.playerProfile;
  if (!profile?.user) {
    content.innerHTML = `<section class="card panel"><div class="empty">${t("profile.playerProfile.loading")}</div></section>`;
    return;
  }

  const user = profile.user;
  const stats = profile.stats || {};
  const recentGames = profile.recentGames || [];
  const challengeProgress = profile.challengeProgress || state.challengeProgress.find((item) => item.user.id === user.id) || null;
  const activeMatchup = profile.activeMatchup || {};
  const activeGame = activeMatchup.game || activeGameWith(user.id);
  const pendingChallenge = activeMatchup.challenge || pendingChallengeWith(user.id);
  const challengeButton = !state.me ? `<a class="primary-button" href="${escapeHtml(window.KTCompanion.loginUrl())}">${t("auth.tab.signIn")}</a>` : user.id === state.me?.id
    ? ""
    : activeGame
      ? `<a href="/tournament#/games/game/${activeGame.id}" data-app-link class="primary-button game-challenge-button" data-profile-game="${activeGame.id}">${t("profile.playerProfile.openGame")}</a>`
      : `${pendingChallenge ? `<span class="row-meta">${escapeHtml(challengeFormat(pendingChallenge))}</span>` : challengeOptions()}<button class="primary-button game-challenge-button" data-profile-challenge="${user.id}" ${pendingChallenge ? "disabled" : ""}>${pendingChallenge ? t("profile.playerProfile.challengePending") : t("profile.playerProfile.challengeToPlay")}</button>`;

  content.innerHTML = `
    <section class="card panel profile-hero">
      ${profileHeroMarkup(user, { backAttribute: "data-player-back" })}
    </section>

    <dl class="kt-metric-strip">
      ${metricCard(t("profile.metric.matches"), stats.matches || 0)}
      ${metricCard(t("stats.column.wins"), stats.wins || 0)}
      ${metricCard(t("stats.column.draws"), stats.draws || 0)}
      ${metricCard(t("stats.column.losses"), stats.losses || 0)}
      ${metricCard(t("profile.metric.eloChange"), signed(stats.eloDelta || 0))}
      ${metricCard(t("profile.metric.winRate"), `${stats.winRate || 0}%`)}
    </dl>

    ${profileSectionsMarkup(user, {
      activity: `    <section class="grid-2">
      <div class="card panel game-challenge-card">
        <div class="panel-header">
          <h3 class="icon-heading"><span class="game-challenge-emblem" aria-hidden="true"></span><span>${t("profile.playerProfile.gameChallengesTitle")}</span></h3>
        </div>
        <div class="game-challenge-actions">${challengeButton}</div>
      </div>
      ${state.administrationContext && state.me?.isAdmin ? adminUi().adminPendingGamesCard(profile) : ""}
      <div class="card panel">
        ${profileTeamsMarkup(profile.playerTeams || [])}
      </div>
      <div class="card panel">
        <div class="panel-header">
          <div>
            <h3>${t("challenge.title")}</h3>
            <p class="muted">${t("profile.playerProfile.challengeSubtitle")}</p>
          </div>
        </div>
        ${profileChallengeNextCard(challengeProgress)}
      </div>
      <div class="card panel wide-panel">
        <div class="panel-header">
          <div>
            <h3>${t("profile.recent.title")}</h3>
            <p class="muted">${t("profile.playerProfile.recentSubtitle")}</p>
          </div>
        </div>

        <div class="list">
          ${recentGames.length ? recentGames.map(gameCard).join("") : `<div class="empty">${t("profile.recent.empty")}</div>`}
        </div>
      </div>
    </section>`,
      settings: state.me?.isAdmin ? adminUi().adminPlayerToolsCard(user) : ""
    })}
    <div class="message" data-player-profile-message role="status" aria-live="polite"></div>
  `;

  mountProfileAchievements(content, "userId", user.id);
  document.querySelector("[data-player-back]").addEventListener("click", () => navigateBack("/tournament#/leaderboard"));

  document.querySelector("[data-profile-challenge]")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await sendChallengeToUser(Number(button.dataset.profileChallenge), button.parentElement);
      await loadPlayerProfile(user.id);
      renderShell();
      setPlayerProfileMessage(t("profile.playerProfile.challengeSent"));
    } catch (err) {
      button.disabled = false;
      setPlayerProfileMessage(err.message, true);
    }
  });
  document.querySelector("[data-profile-game]")?.addEventListener("click", async (event) => {
    await openGameDetail(Number(event.currentTarget.dataset.profileGame));
  });
  wireProfileTabs();
  adminUi().wireAdminPlayerTools(user.id);
  adminUi().wireAdminPendingGameButtons(user.id);
  wireGameButtons();
  wireChallengeProgressButtons();
  wireProfileTeamLinks();
}

function wireProfileSettings() {
  window.KTTelegram?.mount(state.me?.id);
  window.KTSteam?.mount(state.me?.id);
  const avatarInput = document.querySelector("[data-avatar-input]");
  document.querySelector("[data-avatar-choose]")?.addEventListener("click", () => avatarInput?.click());
  const removeAvatar = document.querySelector("[data-remove-avatar]");
  const nameForm = document.querySelector("[data-profile-name-form]");
  const contactForm = document.querySelector("[data-profile-contact-form]");
  const bcpForm = document.querySelector("[data-profile-bcp-form]");
  const passwordForm = document.querySelector("[data-profile-password-form]");

  avatarInput?.addEventListener("change", async () => {
    const file = avatarInput.files?.[0];
    if (!file) return;
    try {
      setProfileMessage(t("profile.settings.preparingAvatar"));
      const avatarData = await compressAvatar(file);
      await updateProfile({ avatarData }, t("profile.settings.avatarUpdated"));
    } catch (err) {
      setProfileMessage(err.message, true);
    } finally {
      avatarInput.value = "";
    }
  });

  removeAvatar?.addEventListener("click", async () => {
    if (!await confirmDelete(t("dialog.profile.removeAvatar"), t("profile.settings.removeAvatar"))) return;
    await updateProfile({ avatarData: null }, t("profile.settings.avatarRemoved"));
  });

  document.querySelector("[data-profile-delete]")?.addEventListener("click", deleteOwnAccount);

  nameForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(nameForm);
    await updateProfile({ name: form.get("name"), expectedProfile: { name: nameForm.elements.name.defaultValue } }, t("profile.settings.nicknameUpdated"));
  });

  contactForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(contactForm);
    const patch = {}, expectedProfile = {};
    for (const key of ["registerNickname", "telegramContact"]) {
      const original = contactForm.elements[key].defaultValue;
      if (form.get(key) !== original) {
        patch[key] = form.get(key);
        expectedProfile[key] = original;
      }
    }
    await updateProfile({ ...patch, expectedProfile }, t("profile.settings.contactsUpdated"));
  });

  bcpForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(bcpForm);
    await updateProfile({ bcpEmail: form.get("bcpEmail"), expectedProfile: { bcpEmail: bcpForm.elements.bcpEmail.defaultValue } }, t("profile.settings.bcpEmailUpdated"));
  });

  passwordForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(passwordForm);
    await updateProfile({
      currentPassword: form.get("currentPassword"),
      newPassword: form.get("newPassword")
    }, t("profile.settings.passwordChanged"));
  });
}

// Two separate steps guard against a stray tap: a warning, then the password.
async function deleteOwnAccount() {
  if (!await confirmAction({ title: t("profile.delete.title"), message: t("profile.delete.warning"),
    note: t("profile.delete.kept"), confirmLabel: t("profile.delete.continue") })) return;
  const dialog = document.createElement("dialog");
  dialog.className = "tiebreaker-help-dialog confirm-dialog";
  dialog.setAttribute("aria-labelledby", "profile-delete-title");
  dialog.innerHTML = `<form class="tiebreaker-help-content" data-profile-delete-form>
    <div class="tiebreaker-help-header">
      <div><h3 id="profile-delete-title">${t("profile.delete.passwordTitle")}</h3></div>
      <button class="dialog-close-button" type="button" data-profile-delete-cancel aria-label="${t("common.close")}">&times;</button>
    </div>
    <p class="confirm-dialog-message">${escapeHtml(t("profile.delete.passwordHint", { name: state.me.name }))}</p>
    <div class="field">
      <label for="profile-delete-password">${t("profile.settings.currentPassword")}</label>
      <input id="profile-delete-password" name="password" type="password" autocomplete="current-password" maxlength="256" required>
    </div>
    <p class="message" role="alert" data-profile-delete-error></p>
    <div class="row-actions confirm-dialog-actions">
      <button class="small-button" type="button" data-profile-delete-cancel>${t("common.cancel")}</button>
      <button class="danger-button" type="submit" disabled>${t("profile.delete.final")}</button>
    </div>
  </form>`;
  document.body.appendChild(dialog);
  const form = dialog.querySelector("form"), submit = form.querySelector('[type="submit"]');
  let busy = false;
  const close = () => { if (!busy) { dialog.close(); dialog.remove(); } };
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
  for (const button of dialog.querySelectorAll("[data-profile-delete-cancel]")) button.addEventListener("click", close);
  form.elements.password.addEventListener("input", () => { submit.disabled = busy || !form.elements.password.value; });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    busy = submit.disabled = true;
    try {
      await api("/api/account/delete", { method: "POST", body: { password: form.elements.password.value } });
      window.KTCompanion?.changed();
      location.assign("/");
    } catch (error) {
      busy = submit.disabled = false;
      const message = form.querySelector("[data-profile-delete-error]");
      message.textContent = error.message;
      message.classList.add("error");
    }
  });
  dialog.showModal();
  form.elements.password.focus();
}

async function compressAvatar(file) {
  const allowedTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"];
  if (!allowedTypes.includes(file.type)) {
    throw new Error(t("profile.settings.avatarTypeError"));
  }
  if (file.size > 1024 * 1024) {
    throw new Error(t("profile.settings.avatarSizeError"));
  }

  const image = await loadImage(file);
  const canvas = document.createElement("canvas");
  const size = 384;
  canvas.width = size;
  canvas.height = size;

  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) {
    throw new Error(t("profile.settings.avatarReadError"));
  }

  const cropSize = Math.min(sourceWidth, sourceHeight);
  const sourceX = Math.round((sourceWidth - cropSize) / 2);
  const sourceY = Math.round((sourceHeight - cropSize) / 2);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#111111";
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, sourceX, sourceY, cropSize, cropSize, 0, 0, size, size);

  const blob = await canvasToBlob(canvas, "image/jpeg", 0.86);
  return blobToDataUrl(blob);
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(t("profile.settings.avatarReadError")));
    };
    image.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error(t("profile.settings.avatarPrepareError")));
        return;
      }
      resolve(blob);
    }, type, quality);
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(t("profile.settings.avatarPrepareError")));
    reader.readAsDataURL(blob);
  });
}

async function updateProfile(body, successMessage) {
  try {
    const data = await api("/api/me", { method: "PATCH", body });
    state.me = data.user;
    state.challenges = data.challenges || [];
    state.games = data.games || [];
    if (data.stats) state.myStats = data.stats;
    if (Object.hasOwn(body, "name")) {
      state.teamProfile = null;
      state.rosterProfile = null;
      state.publicTournamentDetail = null;
    }
    renderShell();
    setProfileMessage(successMessage);
  } catch (err) {
    setProfileMessage(err.message, true);
  }
}

function pendingChallengeWith(userId) {
  return (state.challenges || []).find((challenge) =>
    challenge.status === "pending" &&
    ((challenge.fromUserId === state.me?.id && challenge.toUserId === userId) ||
      (challenge.fromUserId === userId && challenge.toUserId === state.me?.id))
  ) || null;
}

function activeGameWith(userId) {
  return (state.games || []).find((game) =>
    ["open", "pending_confirmation"].includes(game.status) &&
    (game.playerIds || []).includes(state.me?.id) &&
    (game.playerIds || []).includes(userId)
  ) || null;
}

async function loadPlayerProfile(userId) {
  if (state.adminPasswordReset?.userId !== Number(userId)) state.adminPasswordReset = null;
  const sequence = loadPlayerProfile.sequence = (loadPlayerProfile.sequence || 0) + 1;
  const data = await api(`/api/users/${Number(userId)}`);
  if (sequence !== loadPlayerProfile.sequence) return null;
  state.playerProfile = data;
  if (state.playerProfile?.challengeProgress) upsertChallengeProgress(state.playerProfile.challengeProgress);
  return state.playerProfile;
}

async function openPlayerProfile(userId) {
  const id = Number(userId);
  if (id === state.me?.id) {
    state.adminPasswordReset = null;
    state.view = "profile";
    state.playerProfile = null;
    syncAppHash();
    renderShell();
    return;
  }
  if (!await loadPlayerProfile(id)) return;
  state.view = "player";
  syncAppHash();
  renderShell();
}

async function sendChallengeToUser(userId, options) {
  await api("/api/challenges", { method: "POST", body: {
    toUserId: Number(userId),
    approvedOpsId: options.querySelector("[name=challengeApprovedOps]").value,
    venueMode: options.querySelector("[name=challengeVenue]").value,
    ratingPolicy: options.querySelector("[name=challengeRating]").value
  } });
  await refresh();
}

function upsertChallengeProgress(progress) {
  if (!progress?.user?.id) return;
  const index = state.challengeProgress.findIndex((item) => item.user.id === progress.user.id);
  if (index === -1) state.challengeProgress.push(progress);
  else state.challengeProgress[index] = progress;
}

function getKnownChallengeProgress(userId) {
  const id = Number(userId);
  return state.challengeProgress.find((item) => item.user.id === id) || null;
}

async function loadChallengeProgress(userId = null) {
  try {
    const targetUserId = Number(userId || state.selectedChallengeUserId || state.me?.id);
    const data = await api(`/api/challenge-progress?userId=${targetUserId}`);
    (data.users || []).forEach(upsertChallengeProgress);
    state.challengeError = "";
    if (!state.selectedChallengeUserId) state.selectedChallengeUserId = targetUserId || state.me?.id;
  } catch (err) {
    state.challengeError = err.message;
  }
}

function selectedChallengeProgress() {
  return getKnownChallengeProgress(state.selectedChallengeUserId || state.me?.id);
}

async function openChallengeProgress(userId) {
  state.selectedChallengeUserId = Number(userId);
  state.challengeOpenedFromProfile = true;
  state.view = "challenge";
  syncAppHash();
  const needsLoad = !getKnownChallengeProgress(userId);
  renderShell();
  if (!needsLoad) return;
  await loadChallengeProgress(userId);
  if (state.view === "challenge" && Number(state.selectedChallengeUserId) === Number(userId)) {
    renderShell();
  }
}

function wireChallengeProgressButtons() {
  document.querySelectorAll("[data-profile-challenge-progress]").forEach((button) => {
    button.addEventListener("click", async () => {
      await openChallengeProgress(Number(button.dataset.profileChallengeProgress));
    });
  });
}

// The section opens the player's own game log. Guests have no log, so they keep
// the public list of every player's games.
function showsGameLog() {
  return Boolean(state.me) && !state.administrationContext && ["history", "analytics"].includes(state.gamesTab);
}

async function loadGamesSection() {
  if (state.gamesTab === "sessions" && state.me?.isAdmin) return adminUi().loadAdminGames();
  return showsGameLog() ? loadGameLog() : loadGames();
}

let gameLogUiPromise;
let gameLogError = "";
function gameLogAssets() {
  return gameLogUiPromise ??= loadTournamentAssets(
    ["tournament-game-log.css", "tournament-game-log.js"], "tournaments-1.10.80",
    "KTGameLog", t("games.log.loadError")
  ).catch(error => { gameLogUiPromise = null; throw error; });
}
// Loaded before the render, like the tournament archive, so Back returns to the same place in the list.
async function loadGameLog() {
  gameLogError = "";
  try {
    const ui = await gameLogAssets();
    if (state.me) await ui.load(gameLogContext(ui));
  } catch (error) { gameLogError = error.message; }
}

function gameLogContext(ui) {
  state.gameLog ||= ui.emptyView();
  return { userId: state.me.id, tab: state.gamesTab, view: state.gameLog, locale: i18n.getLocale(),
    add: state.gameLogAdd, confirm: confirmAction, remember: rememberNavigationContext, recentGamesMarkup };
}

function mountGameLog(container) {
  const ui = window.KTGameLog;
  if (gameLogError) {
    container.innerHTML = `<section class="card panel"><p role="alert">${escapeHtml(gameLogError)}</p><button type="button" class="small-button">${t("providers.retry")}</button></section>`;
    container.querySelector("button").onclick = handleHashNavigation;
  } else if (!ui) {
    container.innerHTML = `<section class="card panel" role="status">${t("common.loading")}</section>`;
  } else {
    ui.mount(container, gameLogContext(ui));
    if (ui.ready(state.me.id)) state.gameLogAdd = false;
  }
}

function gamesTabs(active) {
  return `<nav class="tabs page-tabs" aria-label="${t("nav.games")}">
    ${[["history", "#/games", t("games.tabs.history")], ["analytics", "#/games/analytics", t("games.tabs.analytics")], ["all", "#/games/all", t("games.tabs.all")]].map(([id, hash, label]) =>
      `<a href="/tournament${hash}" data-app-link data-app-route class="tab${active === id ? " active" : ""}"${active === id ? ' aria-current="page"' : ""}>${label}</a>`
    ).join("")}
  </nav>`;
}

async function loadGames() {
  window.clearTimeout(gamesFilterDebounce);
  const requestId = ++gamesRequestId;
  const filters = { ...state.gameFilters };
  const query = new URLSearchParams({ page: state.gamesPage, ...filters });
  const sort = serverSortState("games");
  query.set("sort", sort.key); query.set("direction", sort.dir);
  state.gamesLoading = true;
  try {
    const data = await api(`/api/games?${query}`);
    if (requestId !== gamesRequestId) return;
    state.gamesPageItems = data.games || [];
    state.allGames = [...state.gamesPageItems];
    state.gamesPagination = data.pagination;
    state.gamesPage = data.pagination.currentPage;
    state.gamesTotalCompleted = data.totalCompleted;
    state.gamesPlayerSuggestions = data.players || [];
    state.gamesSuggestionsQuery = filters.playerQuery;
    state.gamesError = "";
  } catch (err) {
    if (requestId !== gamesRequestId) return;
    state.gamesPageItems = [];
    state.gamesPlayerSuggestions = [];
    state.gamesError = err.message;
  } finally {
    if (requestId === gamesRequestId) state.gamesLoading = false;
  }
}

async function loadStatisticsGames() {
  try {
    const data = await api("/api/statistics/games");
    state.statisticsGames = data.games || [];
    state.statisticsError = "";
  } catch (err) {
    state.statisticsError = err.message;
  }
}

// Every filter, tab and sort click redraws the screen; the totals behind it change
// only with the loaded games or the selection named in the key.
function rememberedStatistics(key, calculate) {
  if (rememberedStatistics.games !== state.statisticsGames) {
    rememberedStatistics.games = state.statisticsGames;
    rememberedStatistics.values = new Map();
  }
  const id = JSON.stringify(key), values = rememberedStatistics.values;
  if (!values.has(id)) values.set(id, calculate());
  return values.get(id);
}

function cacheGame(game) {
  const sameId = item => String(item?.id) === String(game.id);
  const index = state.allGames.findIndex(sameId);
  if (index < 0) state.allGames.push(game);
  else state.allGames[index] = game;
  // Tournament notifications resolve their match ID in My Games first.
  const matchId = game.sourceType === "tournament_match" && tournamentMatchSourceId(game);
  state.games = (state.games || []).map(item => sameId(item) ||
    (matchId && item.sourceType === "tournament_match" && tournamentMatchSourceId(item) === matchId) ? game : item);
}

// null means unavailable. An obsolete request returns undefined so its caller leaves navigation alone.
async function loadGame(gameId) {
  const tournamentMatchId = tournamentMatchIdFromGameId(gameId);
  const id = normalizedGameDetailId(gameId);
  if (!tournamentMatchId && (!Number.isSafeInteger(id) || id <= 0)) return null;
  const pending = loadGame.pending ??= new Map();
  const viewer = state.me?.id;
  const request = Symbol();
  pending.set(id, request);
  const isCurrent = () => pending.get(id) === request && state.me?.id === viewer;
  try {
    const path = tournamentMatchId
      ? `/api/games/tournament-match/${tournamentMatchId}`
      : `/api/games/${id}`;
    const data = await api(path);
    if (!isCurrent()) return;
    const game = data.game || null;
    if (!game) return null;
    cacheGame(game);
    state.gamesError = "";
    return game;
  } catch (err) {
    if (!isCurrent()) return;
    state.gamesError = err.message;
    return null;
  } finally {
    if (pending.get(id) === request) pending.delete(id);
  }
}

function getKnownGame(gameId) {
  const tournamentMatchId = tournamentMatchIdFromGameId(gameId);
  if (tournamentMatchId) return getKnownTournamentGame(tournamentMatchId);
  const id = normalizedGameDetailId(gameId);
  if (!id) return null;
  const sameId = (game) => String(game?.id) === String(id);
  // The live My Games feed can have a newer score than a previously opened detail.
  return (state.view === "play" && state.games?.find(sameId)) ||
    (state.allGames || []).find(sameId) ||
    (state.adminGames || []).find(sameId) ||
    (state.games || []).find(sameId) ||
    (state.playerProfile?.pendingGames || []).find(sameId) ||
    (sameId(state.playerProfile?.activeMatchup?.game) ? state.playerProfile.activeMatchup.game : null) ||
    (state.playerProfile?.recentGames || []).find(sameId) ||
    null;
}

function tournamentMatchIdFromGameId(gameId) {
  const match = String(gameId || "").match(/^tournament-match-(\d+)$/);
  if (!match) return 0;
  const matchId = Number(match[1]);
  return Number.isSafeInteger(matchId) && matchId > 0 ? matchId : 0;
}

function normalizedGameDetailId(gameId) {
  const tournamentMatchId = tournamentMatchIdFromGameId(gameId);
  if (tournamentMatchId) return getKnownTournamentGame(tournamentMatchId)?.id || `tournament-match-${tournamentMatchId}`;
  const numericId = Number(gameId);
  return Number.isSafeInteger(numericId) && numericId > 0 ? numericId : null;
}

async function openGameDetail(gameId) {
  if (state.publicTournamentDetail?.management && state.me && canManageTournamentUi(state.publicTournamentDetail.tournament) &&
      tournamentSlugFromLocation() === state.publicTournamentDetail.tournament.slug) state.administrationContext = true;
  let id = normalizedGameDetailId(gameId);
  const known = getKnownGame(id);
  if (!known || state.administrationContext || (known.sourceType === "challenge" && known.playerIds?.includes(state.me?.id))) {
    const game = await loadGame(id);
    if (game === undefined) return;
    id = normalizedGameDetailId(game?.id || gameId);
  } else if (state.view === "play") {
    // Keep the same snapshot when the detail screen takes over from the live list.
    state.allGames = [known, ...state.allGames.filter(game => game.id !== known.id)];
  }
  state.selectedGameId = id;
  state.gameDetailMode = "";
  state.view = "gameDetail";
  syncAppHash();
  renderShell();
}

function renderGames(live = false) {
  const content = document.querySelector("[data-content]");
  if (state.gamesTab === "sessions" && !(state.administrationContext && state.me?.isAdmin)) state.gamesTab = "history";
  const activeTab = state.gamesTab;
  if (showsGameLog()) {
    content.innerHTML = gamesTabs(activeTab) + "<div data-game-log></div>";
    mountGameLog(content.querySelector("[data-game-log]"));
    liveRefresh.schedule();
    return;
  }
  setLiveContent(content, `
    ${state.me ? state.administrationContext ? "" : gamesTabs("all") : `<section class="card panel games-guest"><div class="panel-header"><p class="muted">${t("games.log.guest")}</p>
      <a class="primary-button" href="${escapeHtml(window.KTCompanion.loginUrl())}">${t("auth.tab.signIn")}</a></div></section>`}
    ${activeTab === "sessions" ? adminUi().adminActiveGamesPanel() : `
      <section class="card panel" data-statistics-table="games">
      <div class="panel-header">
        <div>
          <h2>${t("games.allTitle")}</h2>
          <p class="muted">${t("games.hint")}</p>
        </div>
      </div>
      <div class="filter-row games-filter-row">
        <div class="field compact-field">
          <label>${t("games.filter.playerLabel")}</label>
          <div class="filter-suggest-field">
            <input type="search" data-games-player-filter value="${escapeHtml(state.gameFilters.playerQuery)}" placeholder="${t("games.filter.playerPlaceholder")}" autocomplete="off">
            <div class="filter-suggestions" data-games-player-suggestions hidden></div>
          </div>
        </div>
        <div class="field compact-field">
          <label>${t("games.filter.teamLabel")}</label>
          <team-picker><select data-games-team-filter>
            <option value="">${t("games.filter.allTeams")}</option>
            ${killTeamOptions.map((team) => `<option value="${escapeHtml(team)}" ${state.gameFilters.team === team ? "selected" : ""}>${escapeHtml(team)}</option>`).join("")}
          </select></team-picker>
        </div>
        <div class="field compact-field">
          <label for="games-rating">${t("tournaments.card.rating")}</label>
          <select id="games-rating" data-games-rating-filter>
            <option value="">${t("profile.statistics.allGames")}</option>
            ${["ranked", "unranked"].map(key => `<option value="${key}" ${state.gameFilters.rating === key ? "selected" : ""}>${t("games.filter." + key)}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="filter-summary" data-games-filter-summary aria-live="polite">${gamesFilterSummary()}</div>
      ${statisticsListControls("games", gameStatisticsColumns(), "date", "desc")}
      <div data-games-pagination>${gamesPaginationMarkup()}</div>
      <div class="list games-history-list" data-games-list aria-busy="${state.gamesLoading}">${gamesListMarkup(state.gamesPageItems)}</div>
      <div data-games-pagination>${gamesPaginationMarkup()}</div>
      </section>
    `}
  `, live);
  wirePageTabs();
  if (activeTab === "sessions") {
    adminUi().wireAdminGameButtons();
  } else {
    wireGameFilters();
    wireGameButtons();
    wireGamesPagination();
  }
  liveRefresh.schedule();
}

function gamesFilterSummary() {
  if (state.gamesLoading) return t("common.loading");
  if (state.gamesError) return "";
  return plural("games.filterSummary", state.gamesTotalCompleted, { count: state.gamesPagination?.total || 0 });
}

function gamesPaginationMarkup() {
  return state.gamesPagination && !state.gamesError
    ? paginationMarkup("games", state.gamesPagination, "games.pagination.games", state.gamesLoading) : "";
}

function gamesListMarkup(games) {
  if (state.gamesError) {
    return `<div class="empty">${t("games.list.loadError", { error: escapeHtml(state.gamesError) })}
      <button class="small-button" data-games-retry>${t("games.list.retry")}</button></div>`;
  }
  if (state.gamesLoading && !games.length) return `<div class="empty">${t("common.loading")}</div>`;
  return games.length ? games.map(gameCard).join("") : `<div class="empty">${t("games.list.empty")}</div>`;
}

function renderGamePlayerSuggestions() {
  const box = document.querySelector("[data-games-player-suggestions]");
  const input = document.querySelector("[data-games-player-filter]");
  if (!box || !input) return;
  if (state.gamesError && !state.gamesLoading) {
    box.hidden = true;
    return;
  }
  if (state.gamesLoading || state.gamesSuggestionsQuery !== input.value) {
    box.innerHTML = `<div class="filter-suggestion-empty">${t("common.loading")}</div>`;
    box.hidden = false;
    return;
  }
  const options = state.gamesPlayerSuggestions;
  box.innerHTML = options.length
    ? options.map((player) => `
      <button class="filter-suggestion" type="button" data-games-player-suggestion="${player.id}" data-games-player-name="${escapeHtml(player.name)}">
        <span>${escapeHtml(player.name)}</span>
        <small>${plural("games.count", player.games)}</small>
      </button>
    `).join("")
    : `<div class="filter-suggestion-empty">${t("games.filter.noPlayersFound")}</div>`;
  box.hidden = false;
}

function closeGamePlayerSuggestions() {
  const box = document.querySelector("[data-games-player-suggestions]");
  if (box) box.hidden = true;
}

function refreshGamesList() {
  const list = document.querySelector("[data-games-list]");
  if (!list) return;
  list.innerHTML = gamesListMarkup(state.gamesPageItems);
  list.setAttribute("aria-busy", String(state.gamesLoading));
  const summary = document.querySelector("[data-games-filter-summary]");
  if (summary) summary.textContent = gamesFilterSummary();
  document.querySelectorAll("[data-games-pagination]").forEach((element) => {
    element.innerHTML = gamesPaginationMarkup();
  });
  wireGameButtons();
  wireGamesPagination();
}

async function reloadGamesPage({ scroll = false, suggestions = false } = {}) {
  const loading = loadGames();
  const requestId = gamesRequestId;
  refreshGamesList();
  await loading;
  if (requestId !== gamesRequestId || state.view !== "games" || state.gamesLoading) return;
  refreshGamesList();
  if (suggestions && document.activeElement?.matches("[data-games-player-filter]")) renderGamePlayerSuggestions();
  if (scroll && !state.gamesError) document.querySelector(".games-filter-row")?.scrollIntoView({ block: "start" });
}

function scheduleGamesFilter() {
  window.clearTimeout(gamesFilterDebounce);
  ++gamesRequestId;
  state.gamesPage = 1;
  state.gamesLoading = true;
  refreshGamesList();
  renderGamePlayerSuggestions();
  gamesFilterDebounce = window.setTimeout(() => reloadGamesPage({ suggestions: true }), 250);
}

function wireGamesPagination() {
  document.querySelectorAll('[data-pagination-target="games"]').forEach((button) => {
    button.addEventListener("click", () => {
      if (state.gamesLoading) return;
      state.gamesPage = Number(button.dataset.paginationPage);
      closeGamePlayerSuggestions();
      reloadGamesPage({ scroll: true });
    });
  });
  document.querySelector("[data-games-retry]")?.addEventListener("click", () => reloadGamesPage());
}

function wireGameFilters() {
  const playerInput = document.querySelector("[data-games-player-filter]");
  const suggestionBox = document.querySelector("[data-games-player-suggestions]");
  playerInput?.addEventListener("input", (event) => {
    state.gameFilters.playerQuery = event.target.value;
    state.gameFilters.playerId = "";
    scheduleGamesFilter();
  });
  playerInput?.addEventListener("focus", () => renderGamePlayerSuggestions());
  playerInput?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeGamePlayerSuggestions();
    if (event.key !== "Enter") return;
    const first = suggestionBox?.querySelector("[data-games-player-suggestion]");
    if (!first || suggestionBox.hidden) return;
    event.preventDefault();
    chooseGamePlayerSuggestion(first);
  });
  playerInput?.addEventListener("blur", () => {
    window.setTimeout(closeGamePlayerSuggestions, 120);
  });
  suggestionBox?.addEventListener("mousedown", (event) => {
    const button = event.target.closest("[data-games-player-suggestion]");
    if (!button) return;
    event.preventDefault();
    chooseGamePlayerSuggestion(button);
  });
  for (const key of ["team", "rating"]) document.querySelector(`[data-games-${key}-filter]`)?.addEventListener("change", (event) => {
    state.gameFilters[key] = event.target.value;
    state.gamesPage = 1;
    reloadGamesPage();
  });
}

function chooseGamePlayerSuggestion(button) {
  const input = document.querySelector("[data-games-player-filter]");
  state.gameFilters.playerId = button.dataset.gamesPlayerSuggestion;
  state.gameFilters.playerQuery = button.dataset.gamesPlayerName || "";
  if (input) input.value = state.gameFilters.playerQuery;
  closeGamePlayerSuggestions();
  state.gamesPage = 1;
  reloadGamesPage();
}

function renderStatistics() {
  const content = document.querySelector("[data-content]");
  const season = activeSeason();
  const packId = state.statisticsApprovedOpsId || season?.approvedOpsId;
  const selection = [state.statisticsVenue, packId || "", season?.id || ""];
  const { games, seasonGames } = rememberedStatistics(["games", ...selection], () => {
    const chosen = (state.statisticsGames || []).filter(game =>
      (state.statisticsVenue === "combined" || game.venueMode === state.statisticsVenue) &&
      (!packId || opsForGame(game).id === packId));
    return { games: chosen, seasonGames: filterGamesBySeason(chosen, season) };
  });
  const showSeasonSelector = ["killTeamWinrates", "tacOpWinrates", "teams", "customTeams"].includes(state.statisticsTab);
  const filterTeams = statsFilterTeams(state.statisticsFilters);
  const custom = state.statisticsTab === "customTeams";
  const killTeamSummary = rememberedStatistics(["teams", custom, ...selection], () => killTeamWinrateSummary(seasonGames, custom));
  const statisticsContent = custom || state.statisticsTab === "teams"
    ? state.selectedStatisticsTeam
      ? renderTeamDetail(rememberedStatistics(["team", state.selectedStatisticsTeam, ...selection],
        () => teamDetailSummary(state.selectedStatisticsTeam, seasonGames, games)), season)
      : renderTeamCards(killTeamSummary)
    : state.statisticsTab === "tacOpWinrates"
      ? renderTacOpWinrates(rememberedStatistics(["tacOps", state.statisticsFilters, ...selection],
        () => tacOpWinrateSummary(seasonGames, { ...state.statisticsFilters, officialOnly: true })))
      : renderKillTeamWinrates(killTeamSummary);
  content.innerHTML = `
    ${venueTabs("statistics", state.statisticsVenue)}
    <section class="card panel" data-statistics-table="global:${state.statisticsTab}">
      <div class="panel-header">
        <div>
          <h2>${t("stats.title")}</h2>
          <p class="muted">${state.statisticsVenue === "combined"
            ? t("stats.hintCombined")
            : t("stats.hintWithVenue", { venue: state.statisticsVenue === "irl" ? t("venue.irl") : "TTS" })}</p>
        </div>
      </div>
      <div class="statistics-toolbar">
        <div class="tabs stats-tabs">
          <button class="tab ${state.statisticsTab === "killTeamWinrates" ? "active" : ""}" data-statistics-tab="killTeamWinrates">${t("stats.tab.killTeamWinrates")}</button>
          <button class="tab ${state.statisticsTab === "tacOpWinrates" ? "active" : ""}" data-statistics-tab="tacOpWinrates">${t("stats.tab.tacOpWinrates")}</button>
          <button class="tab ${state.statisticsTab === "teams" ? "active" : ""}" data-statistics-tab="teams">${t("stats.tab.teams")}</button>
          <button class="tab ${custom ? "active" : ""}" data-statistics-tab="customTeams">${t("stats.tab.customTeams")}</button>
        </div>
        ${showSeasonSelector ? seasonSelectorMarkup() : ""}
        <div class="stats-season-row">
          <label for="stats-approved-ops">${t("games.field.approvedOpsPack")}</label>
          <select id="stats-approved-ops" data-statistics-approved-ops>
            <option value="">${t("stats.filter.all")}</option>
            ${approvedOpsOptionsHtml(packId)}
          </select>
        </div>
      </div>
      ${["killTeamWinrates", "tacOpWinrates"].includes(state.statisticsTab) ? statsFiltersMarkup(filterTeams) : ""}
      ${["killTeamWinrates", "tacOpWinrates"].includes(state.statisticsTab) ? statisticsListControls("global:" + state.statisticsTab,
        state.statisticsTab === "killTeamWinrates" ? [["team", t("games.filter.teamLabel")], ["games", t("stats.column.games")], ["wins", t("stats.column.wins")], ["losses", t("stats.column.losses")], ["draws", t("stats.column.draws")], ["winRate", t("stats.column.winrate")]] : [["tacOp", t("op.tac")], ["games", t("stats.column.games")], ["wins", t("stats.column.wins")], ["winRate", t("stats.column.winrate")], ["avgPoints", t("stats.column.avgVp")], ["avgPrimaryPoints", t("stats.column.avgVpAsPrimary")]], "winRate", "desc") : ""}
      ${state.statisticsGames
        ? statisticsContent
        : `<div class="empty" role="status">${state.statisticsError
          ? t("stats.error.loadFailed", { error: escapeHtml(state.statisticsError) })
          : t("common.loading")}</div>`}
    </section>
  `;
  wireVenueTabs();
  document.querySelectorAll("[data-statistics-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      state.statisticsTab = button.dataset.statisticsTab;
      state.statisticsTeamQuery = "";
      state.selectedStatisticsTeam = null;
      syncAppHash();
      renderStatistics();
    });
  });
  wireStatisticsSeasonSelector();
  document.querySelector("[data-statistics-approved-ops]")?.addEventListener("change", event => {
    const id = event.target.value;
    state.statisticsApprovedOpsId = id;
    if (season?.approvedOpsId && id !== season.approvedOpsId) {
      state.selectedSeasonId = id === LEGACY_APPROVED_OPS ? "2026-q4-dataslate" : "alltime";
    } else if (season?.id === "2026-q4-dataslate" && id === DEFAULT_APPROVED_OPS) {
      state.selectedSeasonId = seasons.find(item => item.approvedOpsId === id).id;
    }
    renderStatistics();
    rememberNavigationContext();
  });
  wireStatsFilters();
  wireTeamCardSearch(killTeamSummary);
  wireStatsSorting();
  wireTeamStatistics();
  document.querySelectorAll("[data-statistics-detail]").forEach(table => {
    const key = `${state.selectedStatisticsTeam}:${table.dataset.statisticsDetail}`;
    TGTVTournamentTables.enhance(table, { t, key, view: (state.statisticsTableViews ||= {})[key] ||= {},
      types: { 0: "text" }, defaultSort: { column: table.dataset.statisticsDetail === "players" ? 3 : 5, direction: "desc" },
      searchPlaceholder: "tournaments.table.searchPlayers", onChange: rememberNavigationContext });
  });
}

function activeSeason() {
  if (state.selectedSeasonId === "alltime") return null;
  const season = seasons.find((item) => item.id === state.selectedSeasonId) || latestSeason();
  state.selectedSeasonId = season.id;
  return season;
}

function seasonSelectorMarkup() {
  return `
    <div class="stats-season-row">
      <label for="stats-season">${t("tournaments.field.season")}</label>
      <select id="stats-season" data-season-select>
        <option value="alltime" ${state.selectedSeasonId === "alltime" ? "selected" : ""}>${t("stats.season.alltime")}</option>
        ${seasons.map((season) => `
          <option value="${escapeHtml(season.id)}" ${season.id === state.selectedSeasonId ? "selected" : ""}>${escapeHtml(season.name)}</option>
        `).join("")}
      </select>
    </div>
  `;
}

function wireStatisticsSeasonSelector() {
  document.querySelector("[data-season-select]")?.addEventListener("change", (event) => {
    state.selectedSeasonId = event.target.value;
    if (state.selectedSeasonId !== "alltime") state.statisticsApprovedOpsId = "";
    renderStatistics();
    rememberNavigationContext();
  });
}

function statsFilterTeams(filters) {
  const available = killTeamOptions.filter(team => statsTeamFilterMatchesWithFilters(team, { classification: filters.classification }));
  if (filters.team && !available.includes(filters.team)) filters.team = "";
  return available;
}

function statsFiltersMarkup(filterTeams) {
  return `
    <div class="filter-row stats-filter-row">
      <div class="field compact-field">
        <label>${t("stats.filter.classificationLabel")}</label>
        <select data-stats-classification-filter>
          <option value="all" ${state.statisticsFilters.classification === "all" ? "selected" : ""}>${t("stats.filter.all")}</option>
          <option value="classified" ${state.statisticsFilters.classification === "classified" ? "selected" : ""}>${t("stats.classification.classified")}</option>
          <option value="non-classified" ${state.statisticsFilters.classification === "non-classified" ? "selected" : ""}>${t("stats.classification.nonClassified")}</option>
        </select>
      </div>
      <div class="field compact-field">
        <label>${t("games.filter.teamLabel")}</label>
        <team-picker><select data-stats-team-filter>
          <option value="">${t("games.filter.allTeams")}</option>
          ${filterTeams.map((team) => `<option value="${escapeHtml(team)}" ${state.statisticsFilters.team === team ? "selected" : ""}>${escapeHtml(team)}</option>`).join("")}
        </select></team-picker>
      </div>
    </div>
  `;
}

function wireStatsFilters() {
  document.querySelector("[data-stats-classification-filter]")?.addEventListener("change", (event) => {
    state.statisticsFilters.classification = event.target.value;
    renderStatistics();
  });
  document.querySelector("[data-stats-team-filter]")?.addEventListener("change", (event) => {
    state.statisticsFilters.team = event.target.value;
    renderStatistics();
  });
}

function statisticsSortState(id, key = "winRate", dir = "desc") {
  const sorts = state.statisticsSorts ||= {};
  return sorts[id] ||= { key, dir };
}

function sortStatisticsRows(rows, sort, valueFor = row => row) {
  if (!sort?.key) return [...rows];
  const sign = sort.dir === "asc" ? 1 : -1;
  const missing = value => value == null || ["", "-", "—", "–"].includes(value);
  return rows.map((row, index) => ({ row, index, value: valueFor(row)[sort.key] })).sort((a, b) => {
    if (missing(a.value) || missing(b.value)) return missing(a.value) === missing(b.value) ? a.index - b.index : missing(a.value) ? 1 : -1;
    return compareStatValues(a.value, b.value) * sign || a.index - b.index;
  }).map(item => item.row);
}

function statisticsSortScope(element, id) {
  return typeof id === "string" && id.trim().length > 0 &&
    element?.closest?.("[data-statistics-table]")?.dataset.statisticsTable === id;
}

function statisticsListControls(id, columns, defaultKey = "", defaultDir = "desc") {
  const sort = statisticsSortState(id, defaultKey, defaultDir);
  return `<div class="statistics-order-controls" data-statistics-order="${escapeHtml(id)}" data-default-key="${escapeHtml(defaultKey)}" data-default-dir="${defaultDir}">
    <label>${t("stats.sort.by")} <select data-statistics-order-key="${escapeHtml(id)}">${[["", t("stats.sort.original")], ...columns].map(([key, label]) => `<option value="${escapeHtml(key)}" ${sort.key === key ? "selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select></label>
    <button type="button" class="small-button" data-statistics-order-direction="${escapeHtml(id)}" aria-label="${t(sort.dir === "asc" ? "tournaments.table.sortDescending" : "tournaments.table.sortAscending")}">${t(sort.dir === "asc" ? "stats.sort.ascending" : "stats.sort.descending")} ${sort.dir === "asc" ? "↑" : "↓"}</button>
    <button type="button" class="small-button" data-statistics-order-reset="${escapeHtml(id)}">${t("tournaments.table.reset")}</button>
  </div>`;
}

function gameStatisticsColumns(personal = false) {
  return [["date", t("stats.sort.date")], ["player", t("games.filter.playerLabel")], ["opponent", t("stats.column.opponent")],
    ["faction", t("games.filter.teamLabel")], ["score", t(personal ? "stats.sort.myVp" : "stats.sort.firstVp")],
    ["opponentScore", t("stats.sort.opponentScore")], ["vpDiff", t(personal ? "stats.sort.myVpDiff" : "stats.sort.firstVpDiff")], ["elo", t(personal ? "stats.sort.myElo" : "stats.sort.firstElo")],
    ["tournament", t("nav.tournaments")], ["round", t("stats.sort.round")], ["status", t("stats.sort.status")]];
}

function gameStatisticsValues(game, userId = null) {
  const result = game.result || game.pendingResult?.result;
  const players = game.players?.length ? game.players : (game.resultPlayerIds || game.playerIds || []).map(id => ({ id }));
  const own = (userId == null ? players[0] : players.find(player => Number(player.userId ?? player.id) === Number(userId))) || players[0] || {};
  const opponent = players.find(player => player !== own) || {};
  const score = result?.scores?.[own.id] || {};
  const other = result?.scores?.[opponent.id] || {};
  return { date: Date.parse(game.submittedAt || game.createdAt) || null, player: own.name, opponent: opponent.name,
    faction: score.faction || score.killTeam || score.team || own.faction || null, score: score.total ?? null,
    vpDiff: score.total == null || other.total == null ? null : Number(score.total) - Number(other.total),
    elo: game.elo?.[own.id]?.delta ?? null, opponentScore: other.total ?? null, tournament: game.tournament?.name,
    round: game.tournamentMatch?.roundNumber ?? game.teamMatch?.roundNumber ?? game.roundNumber, status: game.status };
}

function serverSortState(id) {
  if (id === "faction-players") return statisticsSortState(id, "wilsonScore", "desc");
  if (id.startsWith("profile:")) return statisticsSortState(id, "games", "desc");
  return statisticsSortState(id, id === "admin-teams" ? "" : id === "games" || id.startsWith("player-history:") || id.startsWith("team-history:") ? "date" : "rank",
    id === "games" || id.includes("-history:") ? "desc" : "asc");
}

function statisticsSortQuery(id, history = false) {
  const sort = serverSortState(id);
  return new URLSearchParams(history ? { historySort: sort.key, historyDirection: sort.dir } : { sort: sort.key, direction: sort.dir }).toString();
}

function serverSortHeader(label, key, id, { className = "", title = "" } = {}) {
  const sort = serverSortState(id), active = sort.key === key;
  const nextDirection = active ? sort.dir === "asc" ? "desc" : "asc" : ["name", "leaderName", "rank"].includes(key) ? "asc" : "desc";
  const attrs = (className ? ` class="${escapeHtml(className)}"` : "") + (title ? ` title="${escapeHtml(title)}"` : "");
  return `<th${attrs} aria-sort="${active ? sort.dir === "asc" ? "ascending" : "descending" : "none"}"><button type="button" class="sort-button" data-statistics-server-sort="${escapeHtml(id)}" data-sort-key="${escapeHtml(key)}" aria-label="${escapeHtml(title || label)}: ${t(nextDirection === "asc" ? "tournaments.table.sortAscending" : "tournaments.table.sortDescending")}">${escapeHtml(label)} ${active ? sort.dir === "asc" ? "↑" : "↓" : "↕"}</button></th>`;
}

function preserveStatisticsForms() {
  const signature = form => [...form.attributes].filter(attribute => /^(id|name|action|data-)/.test(attribute.name))
    .map(attribute => attribute.name + "=" + attribute.value).join("|");
  const forms = [...document.querySelectorAll("[data-content] form")].map(node => ({ node, key: signature(node) }));
  return () => {
    const candidates = [...document.querySelectorAll("[data-content] form")];
    for (const saved of forms) {
      const index = candidates.findIndex(node => signature(node) === saved.key);
      if (index < 0) continue;
      const [replacement] = candidates.splice(index, 1);
      if (replacement !== saved.node) replacement.replaceWith(saved.node);
    }
  };
}

async function refreshStatisticsSort(id) {
  if (id.startsWith("profile:")) {
    renderProfileStatistics();
    rememberNavigationContext();
    return;
  }
  const season = document.querySelector("[data-season-results]");
  if (season?.dataset.statisticsTable === id) {
    season.dispatchEvent(new Event("statistics-sort"));
    rememberNavigationContext();
    return;
  }
  const location = navigationUrl(), choice = JSON.stringify(statisticsSortState(id));
  const current = () => location === navigationUrl() && choice === JSON.stringify(statisticsSortState(id));
  const restoreForms = preserveStatisticsForms();
  try {
    if (id === "leaderboard") { state.leaderboardPage = 1; if (await loadLeaderboardSearch() && current()) renderTop(); }
    else if (id === "team-leaderboard") { state.teamLeaderboardPage = 1; if (await loadTeamLeaderboard() && current()) renderTop(); }
    else if (id === "games") { state.gamesPage = 1; await reloadGamesPage(); if (current()) renderGames(); }
    else if (tournamentSlugFromLocation() && state.publicTournamentDetail) renderPublicTournament(state.publicTournamentDetail);
    else if (playerTeamSlugFromLocation() && state.teamProfile) renderPlayerTeamProfile(state.teamProfile);
    else renderShell();
    if (current()) rememberNavigationContext();
  } finally { if (current()) restoreForms(); }
}

function wireStatisticsOrderEvents() {
  document.addEventListener("change", async event => {
    const input = event.target.closest("[data-statistics-order-key]");
    if (!input || !statisticsSortScope(input, input.dataset.statisticsOrderKey)) return;
    const id = input.dataset.statisticsOrderKey, sort = statisticsSortState(id);
    const previous = { ...sort };
    const revisions = wireStatisticsOrderEvents.revisions ||= {};
    const revision = revisions[id] = (revisions[id] || 0) + 1;
    const actionLocation = navigationUrl();
    sort.key = input.value;
    try { await refreshStatisticsSort(id);
      if (revisions[id] !== revision || actionLocation !== navigationUrl()) return;
      [...document.querySelectorAll("[data-statistics-order-key]")].find(node => node.dataset.statisticsOrderKey === id)?.focus({ preventScroll: true });
    } catch (error) { if (revisions[id] === revision && actionLocation === navigationUrl()) { Object.assign(sort, previous); setMessage(error.message, true); } }
  });
  document.addEventListener("click", async event => {
    const button = event.target.closest("[data-statistics-server-sort], [data-statistics-order-direction], [data-statistics-order-reset]");
    if (!button || button.disabled) return;
    const id = button.dataset.statisticsServerSort || button.dataset.statisticsOrderDirection || button.dataset.statisticsOrderReset;
    if (!statisticsSortScope(button, id)) return;
    const sort = button.dataset.statisticsServerSort ? serverSortState(id) : statisticsSortState(id);
    const previous = { ...sort };
    const revisions = wireStatisticsOrderEvents.revisions ||= {};
    const revision = revisions[id] = (revisions[id] || 0) + 1;
    const actionLocation = navigationUrl();
    if (button.dataset.statisticsOrderReset) {
      const controls = button.closest("[data-statistics-order]");
      sort.key = controls?.dataset.defaultKey ?? (id === "admin-teams" ? "name" : "rank");
      sort.dir = controls?.dataset.defaultDir ?? "asc";
    } else if (button.dataset.statisticsServerSort) {
      const key = button.dataset.sortKey;
      sort.dir = sort.key === key ? sort.dir === "asc" ? "desc" : "asc" : ["name", "leaderName", "rank"].includes(key) ? "asc" : "desc";
      sort.key = key;
    } else sort.dir = sort.dir === "asc" ? "desc" : "asc";
    button.disabled = true;
    try { await refreshStatisticsSort(id);
      if (revisions[id] !== revision || actionLocation !== navigationUrl()) return;
      const attribute = button.dataset.statisticsServerSort ? "statisticsServerSort" : button.dataset.statisticsOrderReset ? "statisticsOrderReset" : "statisticsOrderDirection";
      [...document.querySelectorAll("[data-statistics-server-sort], [data-statistics-order-reset], [data-statistics-order-direction]")].find(node => node.dataset[attribute] === id && (!button.dataset.sortKey || node.dataset.sortKey === button.dataset.sortKey))?.focus({ preventScroll: true });
    } catch (error) { if (revisions[id] === revision && actionLocation === navigationUrl()) { Object.assign(sort, previous); setMessage(error.message, true); } button.disabled = false; }
  });
}

function wireStatsSorting() {
  document.querySelectorAll("[data-stats-sort]").forEach(button => {
    if (!statisticsSortScope(button, "global:" + state.statisticsTab)) return;
    button.addEventListener("click", () => {
      const sort = statisticsSortState("global:" + state.statisticsTab);
      const key = button.dataset.statsSort;
      sort.dir = sort.key === key ? sort.dir === "asc" ? "desc" : "asc" : ["team", "tacOp"].includes(key) ? "asc" : "desc";
      sort.key = key;
      rememberNavigationContext();
      renderStatistics();
    });
  });
}

function formatWilsonScore(score) {
  return new Intl.NumberFormat(i18n.getLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(score);
}

function filterGamesBySeason(games, season) {
  return games.filter(game => gameInSeason(game, season));
}

function renderKillTeamWinrates(summary) {
  const rows = sortedStatRows(applyStatsTeamFilters(summary.rows), ["team", "games", "wins", "losses", "draws", "winRate"], "winRate");
  return `
    <div class="table-wrap">
      <table class="data-table statistics-table" data-statistics-table="global:${state.statisticsTab}" style="--table-metric-count:5">
        <colgroup><col><col span="5" class="table-col-number"></colgroup>
        <thead>
          <tr>
            ${sortableHeader(t("games.filter.teamLabel"), "team")}
            ${sortableHeader(t("stats.column.games"), "games")}
            ${sortableHeader(t("stats.column.wins"), "wins")}
            ${sortableHeader(t("stats.column.losses"), "losses")}
            ${sortableHeader(t("stats.column.draws"), "draws")}
            ${sortableHeader(t("stats.column.winrate"), "winRate")}
          </tr>
        </thead>
        <tbody>
          ${rows.length
            ? rows.map((row) => `
              <tr>
                <td><button class="text-link-button" data-stat-team="${escapeHtml(row.team)}">${escapeHtml(row.team)}</button></td>
                <td>${row.games}</td>
                <td>${row.wins}</td>
                <td>${row.losses}</td>
                <td>${row.draws}</td>
                <td><span class="rating-pill stat-rate">${row.winRate}%</span></td>
              </tr>
            `).join("")
            : `<tr><td colspan="6">${t("stats.empty.killTeam")}</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function renderTacOpWinrates(summary) {
  const rows = sortedStatRows(summary.rows, ["tacOp", "games", "wins", "winRate", "avgPoints", "avgPrimaryPoints"], "winRate");
  return `
    <div class="table-wrap">
      <table class="data-table statistics-table" data-statistics-table="global:${state.statisticsTab}" style="--table-metric-count:5">
        <colgroup><col><col span="5" class="table-col-number"></colgroup>
        <thead>
          <tr>
            ${sortableHeader(t("stats.column.tacOp"), "tacOp")}
            ${sortableHeader(t("stats.column.games"), "games")}
            ${sortableHeader(t("stats.column.wins"), "wins")}
            ${sortableHeader(t("stats.column.winrate"), "winRate")}
            ${sortableHeader(t("stats.column.avgVp"), "avgPoints")}
            ${sortableHeader(t("stats.column.avgVpAsPrimary"), "avgPrimaryPoints")}
          </tr>
        </thead>
        <tbody>
          ${rows.length
            ? rows.map((row) => `
              <tr>
                <td><strong>${escapeHtml(row.tacOp)}</strong></td>
                <td>${row.games}</td>
                <td>${row.wins}</td>
                <td><span class="rating-pill stat-rate">${row.winRate}%</span></td>
                <td>${row.avgPoints}</td>
                <td>${row.avgPrimaryPoints}</td>
              </tr>
            `).join("")
            : `<tr><td colspan="6">${t("stats.empty.tacOp")}</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function sortableHeader(label, key) {
  const sort = statisticsSortState("global:" + state.statisticsTab), active = sort.key === key;
  const nextDirection = active ? sort.dir === "asc" ? "desc" : "asc" : ["team", "tacOp"].includes(key) ? "asc" : "desc";
  return `<th aria-sort="${active ? sort.dir === "asc" ? "ascending" : "descending" : "none"}"><button type="button" class="sort-button" data-stats-sort="${escapeHtml(key)}" aria-label="${escapeHtml(label)}: ${t(nextDirection === "asc" ? "tournaments.table.sortAscending" : "tournaments.table.sortDescending")}">${escapeHtml(label)} ${active ? sort.dir === "asc" ? "↑" : "↓" : "↕"}</button></th>`;
}

function sortedStatRows(rows, allowedKeys, defaultKey) {
  const sort = statisticsSortState("global:" + state.statisticsTab, defaultKey);
  if (!allowedKeys.includes(sort.key)) Object.assign(sort, { key: defaultKey, dir: "desc" });
  return sortStatisticsRows(rows, sort);
}

function compareStatValues(a, b) {
  const aNumber = statSortNumber(a), bNumber = statSortNumber(b);
  if (aNumber !== null && bNumber !== null) return aNumber - bNumber;
  return String(a ?? "").localeCompare(String(b ?? ""), undefined, { numeric: true, sensitivity: "base" });
}

function statSortNumber(value) {
  if (value == null || ["-", "—", "–", ""].includes(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function applyStatsTeamFilters(rows) {
  return rows.filter((row) => statsTeamFilterMatches(row.team));
}

function statsTeamFilterMatches(team) {
  return statsTeamFilterMatchesWithFilters(team, state.statisticsFilters);
}

function renderTeamCards(summary) {
  const surface = summary.custom ? "custom-faction-cards" : "faction-cards";
  const teams = [...new Set(teamCardRows(summary).map(row => row.team))].sort((a, b) => a.localeCompare(b));
  return `<div data-statistics-table="${surface}">
    <div class="filter-row">
      <div data-stats-team-search>
        ${comboField(t("tournaments.table.searchKillTeams"), "statisticsTeamQuery", "statisticsTeams",
          state.statisticsTeamQuery || "", t("tournaments.table.searchKillTeams"),
          { items: teams, valueMode: "label", optional: true })}
      </div>
    </div>
    ${statisticsListControls(surface, [["team", t("games.filter.teamLabel")], ["games", t("stats.column.games")], ["winRate", t("stats.column.winrate")]], "winRate", "desc")}
    ${renderTeamCardGrid(summary)}
  </div>`;
}

function renderTeamCardGrid(summary) {
  const query = (state.statisticsTeamQuery || "").trim().toLocaleLowerCase();
  const rows = sortStatisticsRows(teamCardRows(summary).filter(row => row.team.toLocaleLowerCase().includes(query)),
    statisticsSortState(summary.custom ? "custom-faction-cards" : "faction-cards", "winRate", "desc"));
  return `<div class="team-card-grid" data-stats-team-grid>
      ${rows.length
        ? rows.map((row) => `
          <button class="team-stat-card${summary.custom ? " custom-team-card" : ""}" data-stat-team="${escapeHtml(row.value || row.team)}">
            ${summary.custom ? "" : `<img class="team-stat-logo" src="${killTeamLogoSrc(row.team)}"${killTeamLogoAttrs(112)} alt="">`}
            <span>${row.games ? plural("games.count", row.games) : t("stats.card.noGames")}</span>
            <strong>${escapeHtml(row.team)}</strong>
            <div class="team-stat-rate">${row.games ? row.winRate + "%" : "—"}</div>
          </button>
        `).join("")
        : `<div class="empty">${t(query ? "tournaments.table.noResults" : "stats.empty.killTeam")}</div>`}
    </div>`;
}

function wireTeamCardSearch(summary) {
  const field = document.querySelector("[data-stats-team-search]");
  if (!field) return;
  wireComboFields(field);
  const input = field.querySelector("[data-combo-input]");
  const update = () => {
    state.statisticsTeamQuery = input.value;
    const grid = document.querySelector("[data-stats-team-grid]");
    if (grid) {
      grid.outerHTML = renderTeamCardGrid(summary);
      wireTeamStatistics();
    }
    rememberNavigationContext();
  };
  input.addEventListener("input", update);
  input.addEventListener("change", update);
}

function teamCardRows(summary) {
  const activeRows = summary.rows || [];
  if (summary.custom) return activeRows;
  const activeTeams = new Set(activeRows.map((row) => row.team));
  const inactiveRows = killTeamOptions
    .filter((team) => !activeTeams.has(team))
    .map((team) => ({ team, games: 0, wins: 0, losses: 0, draws: 0, winRate: null }));
  return [...activeRows, ...inactiveRows];
}

function factionPlayerTable(rows, provisional = false) {
  const columns = [["name", t("games.filter.playerLabel")], ["games", t("stats.column.games")], ["wins", t("stats.column.wins")],
    ["winRate", t("stats.column.winrate")], ["wilsonScore", t("stats.column.wilson")]];
  return `<div class="table-wrap"><table class="data-table statistics-table" style="--table-metric-count:4" data-statistics-table="faction-players">
    <colgroup><col><col span="4" class="table-col-number"></colgroup>
    <thead><tr>${columns.map(([key, label]) => serverSortHeader(label, key, "faction-players")).join("")}</tr></thead>
    <tbody>${rows.length ? sortStatisticsRows(rows, serverSortState("faction-players")).slice(0, 5).map(row => `
      <tr data-provisional="${provisional}"${provisional ? "" : ` data-player-rank="${row.rank}"`}>
        <td>${provisional ? "" : `<span class="muted">${row.rank}.</span> `}<strong>${playerProfileLink({ id: row.userId, name: row.name })}</strong></td>
        <td data-label="${escapeHtml(t("stats.column.games"))}">${row.games}</td>
        <td data-label="${escapeHtml(t("stats.column.wins"))}">${row.wins}</td>
        <td data-label="${escapeHtml(t("stats.column.winrate"))}"><span class="rating-pill stat-rate">${row.winRate}%</span></td>
        <td data-label="${escapeHtml(t("stats.column.wilson"))}"${provisional ? ` title="${escapeHtml(t("stats.wilson.provisionalHint", { games: row.games, min: FACTION_RANKING_MIN_GAMES }))}"` : ""}>
          <strong>${formatWilsonScore(row.wilsonScore)}</strong>${provisional ? ` <small class="muted">${t("stats.wilson.provisionalShort")}</small>` : ""}</td>
      </tr>`).join("") : `<tr><td colspan="5">${t("stats.wilson.noQualified", { min: FACTION_RANKING_MIN_GAMES })}</td></tr>`}
    </tbody></table></div>`;
}

function renderTeamDetail(detail) {
  const custom = KTCustomKillTeams.parse(detail.team);
  const classification = custom ? "" : killTeamClassification(detail.team);
  return `
    <div class="team-detail">
      <div class="team-detail-hero${custom ? " custom-team-hero" : ""}">
        <button class="small-button" data-team-back>${t(custom ? "stats.tab.customTeams" : "stats.tab.teams")}</button>
        ${custom ? "" : `<img class="team-detail-logo" src="${killTeamLogoSrc(detail.team)}"${killTeamLogoAttrs(116, { lazy: false })} alt="">`}
        <div class="team-detail-main">
          <p class="profile-label">${t("games.filter.teamLabel")}</p>
          <h3>${escapeHtml(KTCustomKillTeams.display(detail.team))}</h3>
          ${custom ? "" : `<span class="team-classification ${classification === "Non-Classified" ? "non-classified" : "classified"}">${t(
            classification === "Non-Classified"
              ? "stats.classification.nonClassified"
              : "stats.classification.classified"
          )}</span>`}
          <p class="muted">${plural("games.count", detail.games)} · ${plural("stats.count.wins", detail.wins)} · ${plural("stats.count.losses", detail.losses)} · ${plural("stats.count.draws", detail.draws)}</p>
        </div>
        <div class="profile-rating team-detail-rate">
          <span>${detail.winRate}%</span>
          <small>${t("stats.column.winrate")}</small>
        </div>
        <a class="small-button" href="${custom ? "/studio#/library/" + encodeURIComponent(custom.id) : killTeamRulesUrl(detail.team)}" target="_blank" rel="noreferrer">${t("stats.team.rules")}</a>
      </div>

      <p class="muted">${t("stats.mirrorsExcluded", { count: detail.mirrorGames || 0 })}</p>
      <section class="grid-2 team-detail-grid">
        <div class="team-detail-section" data-statistics-table="faction-games:${escapeHtml(detail.team)}">
          <div class="panel-header"><h3>${t("stats.team.recentGames.title")}</h3></div>
          ${statisticsListControls("faction-games:" + detail.team, gameStatisticsColumns(true), "date", "desc")}
          <div class="list">
            ${detail.recentGames.length
              ? sortStatisticsRows(detail.recentGames, statisticsSortState("faction-games:" + detail.team, "date", "desc"), item => gameStatisticsValues(item.game, item.player.userId ?? item.player.id)).map((item) => teamRecentGameCard(item)).join("")
              : `<div class="empty">${t("stats.empty.teamGames")}</div>`}
          </div>
        </div>
        <div class="team-detail-section" data-statistics-table="faction-players">
          <div class="panel-header"><h3>${t("stats.team.bestPlayers.title")}</h3></div>
          <p class="muted">${t("stats.wilson.hint", { min: FACTION_RANKING_MIN_GAMES })}</p>
          ${statisticsListControls("faction-players", [["name", t("games.filter.playerLabel")], ["games", t("stats.column.games")],
            ["wins", t("stats.column.wins")], ["winRate", t("stats.column.winrate")], ["wilsonScore", t("stats.column.wilson")]], "wilsonScore", "desc")}
          ${factionPlayerTable(detail.players.filter(row => !row.provisional))}
          ${detail.players.some(row => row.provisional) ? `<div data-faction-provisional>
            <div class="panel-header"><h4>${t("stats.wilson.provisionalTitle")}</h4></div>
            <p class="muted">${t("stats.wilson.provisionalGroupHint", { min: FACTION_RANKING_MIN_GAMES })}</p>
            ${factionPlayerTable(detail.players.filter(row => row.provisional), true)}</div>` : ""}
        </div>
        <div class="team-detail-section team-detail-matchups">
          <div class="panel-header"><h3>${t("stats.team.matchups.title")}</h3></div>
          <div class="table-wrap">
            <table class="data-table statistics-table" style="--table-metric-count:5" data-statistics-table="faction-matchups" data-statistics-detail="matchups">
              <colgroup><col><col span="5" class="table-col-number"></colgroup>
              <thead><tr><th>${t("stats.column.opponent")}</th><th>${t("stats.column.games")}</th><th>${t("stats.column.wins")}</th><th>${t("stats.column.losses")}</th><th>${t("stats.column.draws")}</th><th>${t("stats.column.winrate")}</th></tr></thead>
              <tbody>
                ${detail.matchups.length
                  ? detail.matchups.map((row) => `
                    <tr>
                      <td><strong>${killTeamStatisticsLink(row.value || row.team)}</strong></td>
                      <td data-label="${escapeHtml(t("stats.column.games"))}">${row.games}</td>
                      <td data-label="${escapeHtml(t("stats.column.wins"))}">${row.wins}</td>
                      <td data-label="${escapeHtml(t("stats.column.losses"))}">${row.losses}</td>
                      <td data-label="${escapeHtml(t("stats.column.draws"))}">${row.draws}</td>
                      <td data-label="${escapeHtml(t("stats.column.winrate"))}"><span class="rating-pill stat-rate">${row.winRate}%</span></td>
                    </tr>
                  `).join("")
                  : `<tr><td colspan="6">${t("stats.empty.matchups")}</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  `;
}

function killTeamClassification(team) {
  return KTEntityLinks.isClassified(canonicalKillTeamName(team)) ? "Classified" : "Non-Classified";
}

function killTeamWinrateSummary(games, custom = false) {
  const stats = new Map();
  let totalGames = 0;
  let countedGames = 0;
  let mirrorGames = 0;
  let skippedGames = 0;

  for (const game of games.filter(KTTeamTotals.counted)) {
    const entries = gameScoreEntries(game).slice(0, 2);
    if (entries.some(entry => entry.custom) !== custom) continue;
    totalGames += 1;
    if (entries.length !== 2) {
      skippedGames += 1;
      continue;
    }
    const mirror = entries[0].key === entries[1].key;
    if (mirror) mirrorGames += 1;
    else countedGames += 1;
    for (const entry of custom ? entries.filter(entry => entry.custom) : entries) {
      if (!stats.has(entry.key) && (custom || !mirror)) {
        stats.set(entry.key, KTTeamTotals.record({ team: entry.custom?.name || entry.team, value: entry.team }));
      }
      if (!mirror) KTTeamTotals.add(stats.get(entry.key), KTTeamTotals.outcome(game, entry.player));
    }
  }

  return { rows: [...stats.values()].map(withWinRate).sort(statRowSort), custom, totalGames, countedGames, mirrorGames, skippedGames };
}

function tacOpWinrateSummary(games, filters = { classification: "all", team: "" }, excludeMirrors = true) {
  const stats = new Map();
  let totalPicks = 0;
  let totalGames = 0;

  for (const game of games.filter(KTTeamTotals.counted)) {
    const entries = gameScoreEntries(game);
    if (filters.officialOnly && entries.some(entry => entry.custom)) continue;
    totalGames += 1;
    if (excludeMirrors && entries.length === 2 && entries[0].key === entries[1].key) continue;
    for (const entry of entries) {
      if (!statsTeamFilterMatchesWithFilters(entry.team, filters) || !String(entry.score.tacOp || "").trim()) continue;
      totalPicks += 1;
      KTTeamTotals.addTacOp(stats, game, entry, KTTeamTotals.outcome(game, entry.player));
    }
  }

  const rows = KTTeamTotals.tacOpRows(stats).map(({ name, ...row }) => ({ ...row, tacOp: name,
    avgPoints: formatAverage(row.avgPoints), avgPrimaryPoints: row.primaryGames ? formatAverage(row.avgPrimaryPoints) : "-" }));
  return { rows, totalGames, totalPicks };
}

function killTeamOfScore(score, player) {
  const raw = score.faction || score.killTeam || score.team || player.faction;
  return KTCustomKillTeams.parse(raw) ? raw : canonicalKillTeamName(raw);
}

function gameScoreEntries(game) {
  return KTTeamTotals.entries(game, killTeamOfScore);
}

function statsTeamFilterMatchesWithFilters(team, filters) {
  const custom = KTCustomKillTeams.parse(team);
  if (custom) return filters.classification === "all" && (!filters.team || KTCustomKillTeams.parse(filters.team)?.id === custom.id);
  const canonical = canonicalKillTeamName(team);
  if (filters.team && canonical !== filters.team) return false;
  if (filters.classification === "classified" && killTeamClassification(canonical) !== "Classified") return false;
  if (filters.classification === "non-classified" && killTeamClassification(canonical) !== "Non-Classified") return false;
  return true;
}

function teamDetailSummary(team, games, allTimeGames = games) {
  const targetTeam = KTCustomKillTeams.parse(team) ? team : canonicalKillTeamName(team);
  const { totals, players, matchups, played } = KTTeamTotals.teamTotals(targetTeam, games, killTeamOfScore);
  return {
    team: targetTeam,
    ...withWinRate(totals),
    recentGames: played.sort((a, b) =>
      String(b.game.submittedAt || b.game.result?.confirmedAt || b.game.createdAt || "").localeCompare(String(a.game.submittedAt || a.game.result?.confirmedAt || a.game.createdAt || "")) ||
      Number(b.game.id) - Number(a.game.id)
    ).slice(0, 5).map(({ game, entry, opponent, result }) => ({
      game,
      player: entry.player,
      opponent: opponent.player,
      score: entry.score,
      opponentScore: opponent.score,
      opponentTeam: opponent.team,
      result
    })),
    players: allTimeGames === games ? players : KTTeamTotals.teamTotals(targetTeam, allTimeGames, killTeamOfScore).players,
    matchups: matchups.map(withWinRate).sort(statRowSort)
  };
}

function withWinRate(row) {
  return { ...row, winRate: KTTeamTotals.winRate(row) || 0 };
}

function statRowSort(a, b) {
  return b.winRate - a.winRate ||
    b.wins - a.wins ||
    b.games - a.games ||
    String(a.name || a.team).localeCompare(String(b.name || b.team));
}

function teamRecentGameCard(item) {
  const score = approvedTotal(item.score);
  const opponentScore = approvedTotal(item.opponentScore);
  const resultLabel = item.result === "wins" ? t("stats.result.won") : item.result === "losses" ? t("stats.result.lost") : t("stats.result.draw");
  const resultStatus = item.result === "wins" ? t("stats.result.status.win") : item.result === "losses" ? t("stats.result.status.loss") : t("stats.result.status.draw");
  const player = side => playerProfileLink({ id: KTTeamTotals.realUserId(side, item.game), name: side.name });
  const tacOp = side => {
    const name = KTTeamTotals.tacOpName(side.tacOp, item.game);
    if (!name) return "";
    return escapeHtml(name) + (Number.isFinite(side.tac) ? `&nbsp;(${side.tac}&nbsp;VP)` : "");
  };
  const ownTac = tacOp(item.score), opponentTac = tacOp(item.opponentScore);
  return `
    <div class="row-card">
      <div class="row-main">
        <div class="row-title">${player(item.player)} vs ${player(item.opponent)}</div>
        <div class="row-meta">${resultLabel}, <a class="text-link-button entity-link" href="/tournament#/games/game/${item.game.id}" data-app-link data-game-open="${item.game.id}">${score}-${opponentScore}</a> · vs ${killTeamStatisticsLink(item.opponentTeam)} · ${fmtDate(item.game.submittedAt || item.game.createdAt)}</div>
        ${ownTac || opponentTac ? `<div class="row-meta">${t("op.tac")} · ${ownTac || "—"} vs ${opponentTac || "—"}</div>` : ""}
      </div>
      <div class="row-actions">
        <span class="status ${item.result === "wins" ? "completed" : item.result === "losses" ? "pending" : "open"}">${resultStatus}</span>
        <a href="/tournament#/games/game/${item.game.id}" data-app-link class="small-button" data-game-open="${item.game.id}">${t("play.action.details")}</a>
      </div>
    </div>
  `;
}

function killTeamRulesUrl(team) {
  const slugs = {
    "Angels of Death": "angel-of-death",
    "Brood Brothers": "brood-brother",
    "Elucidian Starstriders": "elucidian-starstrider",
    "Fellgor Ravagers": "fellgor-ravager",
    "Goremongers": "goremonger",
    "Hearthkyn Salvagers": "hearthkyn-salvager",
    "Hernkyn Yaegirs": "hernkyn-yaegir",
    "Inquisitorial Agents": "inquisitorial-agent",
    "Navy Breachers": "imperial-navy-breacher",
    "Tempestus Aquilons": "tempestus-aquilons",
    "Void-dancer Troupe": "void-dancer-troupe",
    "XV26 Stealth Battlesuits": "xv26-stealth-battlesuits"
  };
  const slug = slugs[team] || statKey(team).replace(/\s+/g, "-");
  return `https://wahapedia.ru/kill-team3/kill-teams/${slug}/`;
}

function killTeamStatisticsLink(value) {
  return window.KTEntityLinks.team(value, undefined, state.view === "statistics" ? state.statisticsVenue : undefined) || "-";
}

function wireTeamStatistics() {
  document.querySelectorAll("[data-stat-team]").forEach((button) => {
    button.addEventListener("click", () => {
      state.statisticsTab = KTCustomKillTeams.parse(button.dataset.statTeam) ? "customTeams" : "teams";
      state.selectedStatisticsTeam = button.dataset.statTeam;
      syncAppHash();
      renderStatistics();
      window.scrollTo(0, 0);
    });
  });
  document.querySelector("[data-team-back]")?.addEventListener("click", () => {
    state.selectedStatisticsTeam = null;
    syncAppHash();
    renderStatistics();
  });
  wireGameButtons();
}

function formatAverage(value) {
  const rounded = Math.round(Number(value || 0) * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function searchKey(value) {
  return String(value || "")
    .normalize("NFKD")
    .trim()
    .toLowerCase()
    .replace(/[`'’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function compactSearchKey(value) {
  return searchKey(value).replace(/\s+/g, "");
}

function searchTextMatches(text, query) {
  const rawText = String(text || "").toLowerCase();
  const rawQuery = String(query || "").trim().toLowerCase();
  const queryKey = searchKey(query);
  if (!rawQuery && !queryKey) return true;
  if (rawQuery && rawText.includes(rawQuery)) return true;
  if (!queryKey) return false;
  const textKey = searchKey(text);
  return textKey.includes(queryKey) || compactSearchKey(text).includes(compactSearchKey(query));
}

function searchTextStartsWith(text, query) {
  const rawQuery = String(query || "").trim().toLowerCase();
  const queryKey = searchKey(query);
  if (!rawQuery && !queryKey) return true;
  return String(text || "").toLowerCase().startsWith(rawQuery) || searchKey(text).startsWith(queryKey);
}

function comboOptionMatchesQuery(option, query) {
  const optionLabel = comboOptionLabel(option);
  if (searchTextMatches(comboOptionSearchText(option), query)) return true;
  const canonicalQuery = canonicalKillTeamName(query);
  return Boolean(canonicalQuery) && searchKey(canonicalQuery) === searchKey(optionLabel);
}

function comboOptionStartsWithQuery(option, query) {
  return searchTextStartsWith(comboOptionSearchText(option), query);
}

function renderChallenge() {
  const content = document.querySelector("[data-content]");
  const selected = selectedChallengeProgress();
  const activeProgress = selected ? challengeTrackProgress(selected) : null;
  const subtitle = selected?.user?.id === state.me?.id
    ? t("challenge.subtitle.mine")
    : t("challenge.subtitle.other", { name: selected ? KTEntityLinks.player({ userId: selected.user.id, name: selected.user.name }) : t("challenge.subtitle.otherPlayer") });
  content.innerHTML = `
    <section class="card panel">
      <div class="panel-header">
        <div>
          <h2>${t("challenge.title")}</h2>
          <p class="muted">${t("challenge.subtitle", { progress: subtitle })}</p>
        </div>
      </div>
      <div class="tabs stats-tabs">
        <button class="tab ${state.challengeTab === "classified" ? "active" : ""}" data-challenge-tab="classified">${t("challenge.tab.classified")}</button>
        <button class="tab ${state.challengeTab === "allKillTeam" ? "active" : ""}" data-challenge-tab="allKillTeam">${t("challenge.tab.allKillTeam")}</button>
      </div>
      ${state.challengeError ? `<div class="empty">${t("challenge.error.load", { reason: escapeHtml(state.challengeError) })}</div>` : ""}
    </section>
    ${activeProgress ? challengeDetail(activeProgress) : `<section class="card panel"><div class="empty">${t("challenge.loading")}</div></section>`}
  `;

  document.querySelectorAll("[data-challenge-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      state.challengeTab = button.dataset.challengeTab;
      renderChallenge();
    });
  });
  document.querySelectorAll("[data-credit-team]").forEach((button) => {
    button.addEventListener("click", async () => {
      await adminUi().adminChallengeCredit(Number(button.dataset.creditUser), button.dataset.creditTeam, "credit");
    });
  });
  document.querySelectorAll("[data-remove-credit-team]").forEach((button) => {
    button.addEventListener("click", async () => {
      await adminUi().adminChallengeCredit(Number(button.dataset.removeCreditUser), button.dataset.removeCreditTeam, "remove");
    });
  });
}

function challengeTrackProgress(progress) {
  return progress?.tracks?.[state.challengeTab] || null;
}

function challengeDetail(progress) {
  const progressLine = t("challenge.detail.progress", { completed: progress.completedCount, total: progress.total });
  const progressTail = progress.nextTeam
    ? t("challenge.detail.next", { team: KTEntityLinks.team(progress.nextTeam) })
    : t("challenge.detail.complete");
  return `
    <section class="card panel">
      <div class="panel-header">
        <div>
          <h2>${KTEntityLinks.player({ userId: progress.user.id, name: progress.user.name })}</h2>
          <p class="muted">${progressLine} &middot; ${progressTail}</p>
        </div>
        ${canEditChallengeProgress(progress) ? adminUi().adminChallengeActions(progress) : ""}
      </div>
      <div class="challenge-track">
        ${progress.teams.map((item) => challengeTeamCard(item, false, progress.user.id)).join("")}
      </div>
      ${progress.wildcards?.length ? `<div class="panel-header challenge-subheader">
        <div>
          <h3>${t("challenge.wildcards.title")}</h3>
          <p class="muted">${t("challenge.wildcards.hint")}</p>
        </div>
      </div>
      <div class="challenge-track wildcard-track">
        ${progress.wildcards.map((item) => challengeTeamCard(item, true, progress.user.id)).join("")}
      </div>` : ""}
      <div class="message" data-message></div>
    </section>
  `;
}

function canEditChallengeProgress(progress) {
  if (!state.administrationContext || !state.me?.isAdmin) return false;
  if (progress.user.id === state.me?.id) return true;
  return state.challengeOpenedFromProfile;
}

function killTeamLogoSrc(team) {
  const logoFiles = {
    "Navy Breachers": "Imperial Navy Breachers",
    "Tempestus Aquillons": "Tempestus Aquilons",
    "Void-dancer Troupe": "Void-Dancer Troupe",
    "Warp Coven": "Warpcoven",
    "XV26 Stealth Suits": "XV26 Stealth Battlesuits"
  };
  // No `?v=` marker: the move from .png to .webp is itself a new URL, and every
  // later replacement can rename the same way rather than reusing a cached one.
  return `/kill-team-logos/${encodeURIComponent(logoFiles[team] || team)}.webp`;
}

// Grids draw all 48 Kill Teams at once. Explicit dimensions reserve the box so
// nothing reflows as they arrive, and lazy loading keeps the ones below the
// fold off the critical path.
function killTeamLogoAttrs(size, { lazy = true } = {}) {
  return ` width="${size}" height="${size}" decoding="async"${lazy ? ' loading="lazy"' : ""}`;
}

function challengeTeamLogo(team, profile = false) {
  const path = KTEntityLinks.teamPath(team);
  const image = `<img class="${profile ? "profile-challenge-logo" : "challenge-team-logo"}" src="${killTeamLogoSrc(team)}"${killTeamLogoAttrs(profile ? 86 : 96, { lazy: !profile })} alt="">`;
  return path ? `<a href="${escapeHtml(path)}" data-app-link data-app-route class="text-link-button" tabindex="-1" aria-label="${escapeHtml(team)}">${image}</a>` : image;
}

function challengeTeamCard(item, wildcard = false, userId = null) {
  const credit = item.credit;
  const game = credit?.source === "game" && Number.isSafeInteger(credit.gameId) && credit.gameId > 0
    ? `<a href="/tournament#/games/game/${credit.gameId}" data-app-link data-app-route class="text-link-button entity-link">${t("games.detail.title", { id: credit.gameId })}</a>` : "";
  const meta = credit
    ? `${game || t("challenge.card.manualCredit")} - ${fmtDate(credit.at)}`
    : item.status === "current" ? t("challenge.card.currentTarget") : item.status === "available" ? t("challenge.card.availableAnytime") : t("challenge.card.locked");
  const canEdit = userId && canEditChallengeProgress({ user: { id: userId } });
  const adminAction = canEdit
    ? item.status === "completed"
      ? `<button class="small-button" data-remove-credit-user="${userId}" data-remove-credit-team="${escapeHtml(item.team)}">${t("challenge.card.subtract")}</button>`
      : item.status === "current" || item.status === "available"
        ? `<button class="small-button" data-credit-user="${userId}" data-credit-team="${escapeHtml(item.team)}">${t("challenge.card.credit")}</button>`
        : ""
    : "";
  const statusKey = item.status === "completed" ? "challenge.status.completed"
    : item.status === "current" ? "challenge.status.current"
    : item.status === "available" ? "challenge.status.available"
    : "challenge.status.locked";
  return `
    <div class="challenge-team-card ${item.status}">
      <div class="challenge-team-main">
        ${challengeTeamLogo(item.team)}
        <div>
          <span>${wildcard ? t("challenge.card.wildcard") : `#${item.order}`}</span>
          <strong>${KTEntityLinks.team(item.team)}</strong>
          <small>${meta}</small>
        </div>
      </div>
      <div class="row-actions">
        <span class="status ${item.status === "completed" ? "completed" : item.status === "current" || item.status === "available" ? "open" : ""}">${t(statusKey)}</span>
        ${adminAction}
      </div>
    </div>
  `;
}

function canChangeChallengeResult(game) {
  return game.sourceType === "challenge" && game.status === "completed" && game.result &&
    !game.result.historicalKey && game.players?.every(player => player.hasProfile !== false) &&
    game.players.some(player => (player.userId ?? player.id) === state.me?.id);
}

function challengeChangePanel(game) {
  const pending = game.resultChange;
  const proposed = pending.result;
  const mine = pending.requestedBy === state.me?.id;
  const actor = game.players.find(player => player.id === pending.requestedBy);
  const title = t(proposed ? "games.change.correctBy" : "games.change.annulBy", { name: actor ? playerProfileLink(actor) : "" });
  return `
    <section class="killzone-panel">
      <h3>${title}</h3>
      ${proposed ? `
        <div class="result-headline">${resultHeadline(game, proposed, { links: true })}</div>
        ${killzoneReview(proposed, game)}
        <div class="score-grid">${game.players.map(player => reviewScoreCard(player, proposed.scores[player.id])).join("")}</div>
        ${proposed.tiebreakers?.enabled ? tieBreakerReview(game, proposed) : ""}
      ` : `<p>${t("games.change.annulHint")}</p>`}
      ${mine ? `<p class="muted">${t("games.change.waiting")}</p>` : ""}
      <div class="review-actions">
        ${mine ? `<button class="small-button" data-change-withdraw>${t("games.change.withdraw")}</button>` : `
          <button class="${proposed ? "primary-button" : "danger-button"}" data-change-approve>${t(proposed ? "games.change.accept" : "games.change.confirmAnnul")}</button>
          <button class="small-button" data-change-reject>${t("games.review.action.reject")}</button>`}
      </div>
    </section>`;
}

async function submitChallengeChange(game, action, result = {}, onSaved) {
  try {
    await api(`/api/games/${game.id}/result-change`, { method: "POST",
      body: { ...result, action, expectedResultRevision: game.resultRevision } });
    onSaved?.();
    await refresh();
    if (action === "approve") {
      await loadTop();
      await loadGames();
    }
    await loadGame(game.id);
    state.gameDetailMode = "";
    syncAppHash({ replace: true });
    renderGameDetail();
  } catch (err) {
    if (err.status === 409) {
      await loadGame(game.id);
      state.gameDetailMode = "";
      syncAppHash({ replace: true });
      renderGameDetail();
    }
    setMessage(err.message, true);
  }
}

function renderGameDetail(live = false) {
  const content = document.querySelector("[data-content]");
  const game = getKnownGame(state.selectedGameId);
  if (!game) {
    content.innerHTML = `<section class="card panel"><div class="empty">${t("games.detail.notFound")}</div></section>`;
    return;
  }

  const result = game.result || game.pendingResult?.result || null;
  const historical = Boolean(game.result?.historicalKey);
  const playedAt = historical ? game.submittedAt || result.confirmedAt : game.createdAt;
  const isTournamentGame = game.sourceType === "tournament_match";
  const isTeamTournamentGame = game.sourceType === "team_match_game";
  const tournament = game.tournament || {};
  const match = game.tournamentMatch || {};
  const statusLabel = game.status === "cancelled" ? t("play.game.status.cancelled") :
    game.technicalDraw ? adminLabel("Техническая ничья", "Technical draw") :
    game.status === "completed" ? t("play.game.status.completed") : game.status === "pending_confirmation" ? t("play.game.status.pending") : t("play.game.status.active");
  const submitter = game.players?.find((player) => ("userId" in player ? player.userId : player.id) === (game.pendingResult?.submittedBy ?? game.submittedBy));
  const isParticipant = game.players?.some((player) => Number("userId" in player ? player.userId : player.id) === state.me?.id);
  const canDeletePending = isParticipant && game.status === "pending_confirmation" && game.pendingResult?.submittedBy === state.me?.id;
  const playerAction = historical || (state.administrationContext && canManageGameUi(game) && !isParticipant) ? "" : isTeamTournamentGame ? teamGameResultAction(game) : isParticipant && game.status === "open"
    ? `<button class="primary-button" data-game-result="${game.id}">${resultEntryLabel(game)}</button>
       ${isTournamentGame || isTeamTournamentGame ? "" : `<button class="danger-button" data-exit-game="${game.id}">${t("play.action.exitGame")}</button>`}`
    : canDeletePending
      ? `<button class="small-button" data-game-result="${game.id}">${t("play.action.editResult")}</button>
         ${isTournamentGame || isTeamTournamentGame ? "" : `<button class="danger-button" data-exit-game="${game.id}">${t("play.action.deletePending")}</button>`}`
      : isParticipant && game.status === "pending_confirmation"
        ? `<button class="primary-button" data-game-review="${game.id}">${t("play.action.reviewResult")}</button>`
        : "";
  const archivedChallenge = game.sourceType === "challenge" && game.players?.some(player => player.hasProfile === false);
  const canChange = canChangeChallengeResult(game);
  const changeActions = canChange && !game.resultChange && !state.administrationContext
    ? `<button class="small-button" data-change-correct>${t("games.change.correct")}</button>
       <button class="danger-button" data-change-annul>${t("games.change.annul")}</button>` : "";
  const adminAction = !historical && game.status !== "cancelled" && state.administrationContext && canManageGameUi(game)
    // Keep the participant workflow (and opponent confirmation) for admins playing a game.
    ? `${playerAction || archivedChallenge || game.canEditResult === false ? "" : `<button class="primary-button" data-admin-edit-game="${game.id}">${result ? t("play.action.editResult") : t("play.action.enterResult")}</button>`}
       ${state.me?.isAdmin && !game.technicalDraw && game.status === "completed" && (game.sourceType === "challenge" ? game.ratingPolicy !== "unranked" : tournament.ratingPolicy === "ranked" || game.elo) ? `<button class="small-button" data-admin-recalculate-rating="${game.id}">${t("games.detail.recalculateRating")}</button>` : ""}
       ${!isTournamentGame && game.status === "pending_confirmation" && game.pendingResult?.result ? `<button class="small-button" data-admin-confirm-game="${game.id}" data-result-revision="${game.resultRevision}">${t("games.detail.forceConfirm")}</button>` : ""}
       ${!isTournamentGame && !isTeamTournamentGame && ["open", "pending_confirmation"].includes(game.status) ? `<button class="danger-button" data-admin-delete-game="${game.id}">${t("games.detail.deleteGame")}</button>` : ""}`
    : "";
  const tournamentAction = (isTournamentGame || isTeamTournamentGame) && tournament.slug
    ? `<a href="/tournaments/${escapeHtml(tournament.slug)}" data-app-link class="small-button" data-detail-tournament-open="${escapeHtml(tournament.slug)}">${t("play.tournamentMatch.openAction")}</a>`
    : "";
  const detailTitle = isTournamentGame ? t("games.detail.tournamentTitle") : t("games.detail.title", { id: game.id });
  setLiveContent(content, `
    <section class="card panel game-detail" data-live-view="game">
      <div class="panel-header game-detail-header">
        <div>
          <p class="game-detail-eyebrow">${detailTitle}</p>
          <h2>${gamePlayerLinks(game)}</h2>
          ${game.sourceType === "challenge" ? `<p class="muted">${escapeHtml(challengeFormat(game))}</p>` : ""}
          ${playedAt ? `<p class="muted game-detail-date"><time datetime="${escapeHtml(playedAt)}">${fmtDate(playedAt)}</time></p>` : ""}
        </div>
        <span class="status ${game.status === "completed" ? "completed" : game.status === "pending_confirmation" ? "pending" : "open"}">${statusLabel}</span>
      </div>
      ${isTeamTournamentGame && game.status === "pending_confirmation" ? `<p class="muted">${escapeHtml(teamGamePendingMessage(game))}</p>` : ""}
      <div class="game-detail-toolbar">
        <div class="row-actions game-detail-navigation">
          <button class="ghost-button" data-back-games>${t("common.back")}</button>
          ${gameTeamMatchId(game) ? `<a href="/tournament#/team-matches/${gameTeamMatchId(game)}" data-app-link class="small-button" data-detail-team-match="${gameTeamMatchId(game)}">${t("games.detail.teamMatch")}</a>` : ""}
          ${tournamentAction}
        </div>
        ${playerAction || adminAction || changeActions ? `<div class="row-actions game-detail-actions">
          ${playerAction}
          ${changeActions}
          ${adminAction}
        </div>` : ""}
      </div>
      ${isTournamentGame ? `
        <dl class="game-detail-context">
          <div class="game-detail-tournament">
            <dt>${t("games.detail.metric.tournament")}</dt>
            <dd>${escapeHtml(tournament.name || t("tournaments.fallbackName"))}</dd>
          </div>
          <div><dt>${t("games.detail.metric.round")}</dt><dd>${match.roundNumber ? escapeHtml(match.roundNumber) : t("common.notAssigned")}</dd></div>
          <div><dt>${t("games.detail.metric.match")}</dt><dd>${match.bracketPosition ? escapeHtml(match.bracketPosition) : t("common.notAssigned")}</dd></div>
          <div><dt>${t("games.detail.metric.table")}</dt><dd>${match.table?.tableNumber ? escapeHtml(match.table.tableNumber) : t("common.notAssigned")}</dd></div>
        </dl>
      ` : ""}
      ${!result && game.teamTournamentGame?.mission ? killzoneReview({ killzone: game.teamTournamentGame.mission }, game) : ""}
      ${teamTableImageMarkup(game.teamTournamentGame?.mission)}
      ${canChange && game.resultChange ? `<h3>${t("games.change.current")}</h3>` : ""}
      ${result ? `
        <div class="result-headline">${resultHeadline(game, result, { links: true })}</div>
        ${submitter ? `<p class="muted">${t("games.detail.submittedBy", { name: playerProfileLink(submitter) })}${game.submittedAt ? ` &middot; ${fmtDate(game.submittedAt)}` : ""}</p>` : ""}
        ${killzoneReview(result, game)}

        <div class="score-grid">
          ${(game.players || []).map((player) => reviewScoreCard(player, result.scores?.[player.id], result.technical)).join("")}
        </div>
        ${result.tiebreakers?.enabled ? tieBreakerReview(game, result) : ""}
        ${game.elo ? eloReview(game) : ""}
      ` : `
        <div class="empty">${t(game.status === "cancelled" ? "games.change.cancelled" : "games.detail.noResult")}</div>
      `}
      ${canChange && game.resultChange ? challengeChangePanel(game) : ""}
      <div class="message" data-message></div>
    </section>
  `, live);

  onLive(document.querySelector("[data-back-games]"), "click", () => navigateBack(gameBackFallback(game), { tournamentTab: "matches" }));
  onLive(document.querySelector("[data-change-correct]"), "click", () => renderResultForm(game.id));
  onLive(document.querySelector("[data-change-annul]"), "click", async () => {
    if (await confirmAction({ message: t("games.change.annulPrompt"), confirmLabel: t("games.change.send") })) {
      await submitChallengeChange(game, "annul");
    }
  });
  for (const action of ["approve", "reject", "withdraw"]) {
    onLive(document.querySelector(`[data-change-${action}]`), "click", () => submitChallengeChange(game, action));
  }
  onLive(document.querySelector("[data-detail-team-match]"), "click", () => openTeamPairing(gameTeamMatchId(game)));
  onLive(document.querySelector("[data-admin-edit-game]"), "click", () => {
    renderResultForm(game.id, { adminEdit: true });
  });
  onLive(document.querySelector("[data-admin-recalculate-rating]"), "click", (event) => {
    adminUi().adminRecalculateGameRating(game.id, event.currentTarget);
  });
  onLive(document.querySelector("[data-admin-delete-game]"), "click", (event) => {
    adminUi().adminDeleteGame(Number(event.currentTarget.dataset.adminDeleteGame));
  });
  onLive(document.querySelector("[data-admin-confirm-game]"), "click", (event) => {
    adminUi().adminForceConfirmGame(Number(event.currentTarget.dataset.adminConfirmGame), null, event.currentTarget.dataset.resultRevision);
  });
  onLive(document.querySelector("[data-exit-game]"), "click", (event) => {
    exitOpenGame(Number(event.currentTarget.dataset.exitGame));
  });
  onLive(document.querySelector("[data-game-result]"), "click", (event) => {
    renderResultForm(Number(event.currentTarget.dataset.gameResult));
  });
  onLive(document.querySelector("[data-game-review]"), "click", (event) => {
    renderResultReview(Number(event.currentTarget.dataset.gameReview));
  });
  onLive(document.querySelector("[data-detail-tournament-open]"), "click", (event) => {
    navigateToPublicTournament(event.currentTarget.dataset.detailTournamentOpen, { tab: "matches" });
  });
  wireLeaderboardProfiles();
  liveRefresh.schedule();
}

function gameTitle(game) {
  return (game.players || []).map((player) => player.name).join(" vs ") || t("games.detail.deletedPlayers");
}

function gamePlayerLinks(game) {
  const players = game.players || [];
  if (!players.length) return t("games.detail.deletedPlayers");
  return players.map((player) => playerProfileLink(player)).join(" vs ");
}

function playerProfileLink(player) {
  const id = player?.userId === undefined ? player?.id : player.userId;
  const userId = player?.isProxy || player?.hasProfile === false ? 0 : Number(id);
  if (!Number.isSafeInteger(userId) || userId <= 0) return escapeHtml(player?.name || t("tournaments.player.fallback"));
  return `<a href="/tournament#/players/${userId}" data-app-link class="text-link-button inline-profile-link" data-profile-user="${userId}">${escapeHtml(player.name)}</a>`;
}

// Preserve unsaved changes when opening a profile from a form or a dialog.
function formPlayerLink(player) {
  const userId = player.userId === undefined ? player.id : player.userId;
  return window.KTEntityLinks.player({ ...player, userId }, player.name || t("tournaments.player.fallback"), { newTab: true });
}

function tournamentParticipantProfileLink(participant, fallbackName = t("tournaments.participant.fallback")) {
  const displayName = participant?.displayName || fallbackName;
  if (!participant?.userId || participant.isProxy || participant.hasProfile === false) return escapeHtml(displayName);
  return playerProfileLink({ userId: participant.userId, name: displayName });
}

function eloReview(game) {
  return `
    <section class="card metric-card elo-detail-card">
      <span>${t("games.detail.eloChanges")}</span>
      <div class="review-lines">
        ${(game.players || []).map((player) => {
          const item = game.elo?.[player.id] || {};
          if (item.fixed) return metricRow(player.name, t("games.detail.guestRating", { rating: item.before }));
          return metricRowMarkup(playerProfileLink(player), escapeHtml(`${item.before ?? "-"} -> ${item.after ?? "-"} (${signed(item.delta ?? 0)})`));
        }).join("")}
      </div>
    </section>
  `;
}

function metricCard(label, value, wide = false, note = "") {
  return `
    <div${wide ? ' class="kt-metric-wide"' : ""}>
      <dt>${escapeHtml(label)}</dt>
      <dd>${escapeHtml(value)}${note ? `<span class="kt-metric-note">${escapeHtml(note)}</span>` : ""}</dd>
    </div>
  `;
}

function metricRow(label, value) {
  return metricRowMarkup(escapeHtml(label), escapeHtml(value));
}

function metricRowMarkup(labelHtml, valueHtml) {
  return `
    <div class="row-card">
      <div class="row-main">
        <div class="row-title">${labelHtml}</div>
      </div>
      <div class="row-actions">
        <span class="status">${valueHtml}</span>
      </div>
    </div>
  `;
}

function signed(value) {
  return value > 0 ? `+${value}` : String(value);
}

function handleSearchInput(event) {
  clearTimeout(searchDebounce);
  const value = event.currentTarget.value.trim();
  const box = document.querySelector("[data-search-results]");
  searchRequestId += 1;

  if (!value) {
    state.searchResults = [];
    box.innerHTML = `<div class="empty">${t("play.search.hint")}</div>`;
    return;
  }

  box.innerHTML = `<div class="empty">${t("play.search.searching")}</div>`;
  searchDebounce = setTimeout(() => searchUsers(), 220);
}

async function searchUsers(options = {}) {
  const { allowEmpty = false } = options;
  const input = document.querySelector("[data-search-input]");
  const box = document.querySelector("[data-search-results]");
  if (!input || !box) return;
  const raw = input.value.trim();
  if (!raw && !allowEmpty) {
    state.searchResults = [];
    box.innerHTML = `<div class="empty">${t("play.search.hint")}</div>`;
    return;
  }

  const requestId = ++searchRequestId;
  const q = encodeURIComponent(raw);
  try {
    const data = await api(`/api/users/search?q=${q}`);
    if (requestId !== searchRequestId) return;
    state.searchResults = data.users || [];
    renderSearchResults(box);
  } catch (err) {
    box.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
  }
}

function renderSearchResults(box) {
  box.innerHTML = state.searchResults.length ? state.searchResults.map((user) => `
    <div class="row-card suggestion-card">
      <div class="row-main">
        <div class="row-title">${KTEntityLinks.player({ userId: user.id, name: user.name })}</div>
        <div class="row-meta">${escapeHtml(searchResultMeta(user))}</div>
      </div>
      <div class="game-challenge-actions">
        ${challengeOptions()}
        <button class="primary-button" data-challenge-user="${user.id}">${t("play.search.challengeAction")}</button>
      </div>
    </div>
  `).join("") : `<div class="empty">${t("play.search.empty")}</div>`;

  document.querySelectorAll("[data-challenge-user]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await sendChallengeToUser(Number(button.dataset.challengeUser), button.parentElement);
        renderShell();
      } catch (err) {
        box.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
      }
    });
  });
}

function searchResultMeta(user) {
  const contacts = [
    user.registerNickname ? t("leaderboard.users.contact.register", { value: user.registerNickname }) : "",
    user.telegramContact ? t("leaderboard.users.contact.telegram", { value: user.telegramContact }) : ""
  ].filter(Boolean).join(" / ");
  const rating = t("profile.matchmaking.ratingElo", { rating: user.rating });
  return contacts ? `${rating} / ${contacts}` : rating;
}

function wireChallengeButtons() {
  document.querySelectorAll("[data-challenge-share]").forEach((button) => {
    onLive(button, "click", async () => {
      const originalText = button.textContent;
      try {
        await copyText(button.dataset.challengeShare);
        button.textContent = t("profile.admin.copied");
        button.disabled = true;
        window.setTimeout(() => {
          button.textContent = originalText;
          button.disabled = false;
        }, 1400);
      } catch (err) {
        window.alert(err.message);
      }
    });
  });
  document.querySelectorAll("[data-challenge-action]").forEach((button) => {
    onLive(button, "click", async () => {
      const action = button.dataset.challengeAction;
      await api(`/api/challenges/${button.dataset.id}/${action}`, { method: "POST" });
      await refresh();
      if (Number(state.focusChallengeId) === Number(button.dataset.id)) {
        state.focusChallengeId = null;
        syncAppHash({ replace: true });
      }
      renderShell();
    });
  });
}

function wireGameButtons() {
  document.querySelectorAll("[data-tournament-game-open]").forEach((button) => {
    onLive(button, "click", () => {
      navigateToPublicTournament(button.dataset.tournamentGameOpen);
    });
  });
  document.querySelectorAll("[data-game-open]").forEach((button) => {
    onLive(button, "click", async () => {
      await openGameDetail(Number(button.dataset.gameOpen));
      if (state.view === "gameDetail") window.scrollTo(0, 0);
    });
  });
  document.querySelectorAll("[data-game-result]").forEach((button) => {
    onLive(button, "click", () => renderResultForm(Number(button.dataset.gameResult)));
  });
  document.querySelectorAll("[data-game-admin-result]").forEach((button) => {
    onLive(button, "click", () => renderResultForm(Number(button.dataset.gameAdminResult), { adminEdit: true }));
  });
  document.querySelectorAll("[data-game-review]").forEach((button) => {
    onLive(button, "click", () => renderResultReview(Number(button.dataset.gameReview)));
  });
  document.querySelectorAll("[data-game-exit]").forEach((button) => {
    onLive(button, "click", () => exitOpenGame(Number(button.dataset.gameExit)));
  });
  wireLeaderboardProfiles();
}

async function exitOpenGame(gameId) {
  const game = getKnownGame(gameId);
  const confirmed = game?.status === "pending_confirmation"
    ? await confirmDelete(t("dialog.games.deletePendingGame"))
    : await confirmAction({ message: t("dialog.games.exitGame"), confirmLabel: t("play.action.exitGame") });
  if (!confirmed) return;
  try {
    await api(`/api/games/${gameId}/exit`, { method: "POST" });
    await refresh();
    await loadGames();
    state.view = "play";
    state.selectedGameId = null;
    syncAppHash();
    renderShell();
  } catch (err) {
    setMessage(err.message, true);
  }
}

function attachApprovedOpsMatch(form, game, refresh, allowManualResult = false) {
  if (!game.tournament || opsForGame(game).id !== "approved-ops-2026") return;
  const path = `/api/games/${encodeURIComponent(game.id)}/pre-match`;
  AO2026Match.attachForm({ form, game, playerName: formPlayerLink, locale: i18n.getLocale(), refresh, allowManualResult,
    read: () => api(path), write: body => api(path, { method: "POST", body }) });
}

// Keep a tab's unsent score through history navigation and reloads. Never
// replay it over a newer score, a different line-up or a different account.
function wireScoreDraft(form, game, scope, revision) {
  const key = `kt-score:${state.me.id}:${scope}`;
  const context = JSON.stringify([revision, game.players.map(p => p.id), opsForGame(game).id]);
  const clear = () => { try { sessionStorage.removeItem(key); } catch {} };
  const fields = Array.from(form.querySelectorAll("input[name], select[name], [data-tiebreaker-enabled]"))
    .filter(field => !field.disabled && (field.matches("[data-tiebreaker-enabled]") ||
      /^(?:(?:faction|tac-op|crit|kill|tac|primary|apl)--?\d+|fifthTurnResult|rollOffWinnerId|killzone|killzoneLayout|critOp)$/.test(field.name)));
  const snapshot = () => Object.fromEntries(fields.filter(el => el.type !== "radio" || el.checked)
    .map(el => [el.name || "tiebreakers", el.type === "checkbox" ? el.checked : el.value]));
  const original = snapshot();
  let draft;
  try { draft = JSON.parse(sessionStorage.getItem(key)); } catch {}
  if (draft?.context === context && draft.values && Date.now() - draft.time < 86400000) {
    for (const field of fields) {
      const name = field.name || "tiebreakers";
      const value = draft.values[name];
      if (value === undefined || draft.original?.[name] !== original[name]) continue;
      if (name === "killzoneLayout" && draft.original?.killzone !== original.killzone) continue;
      if (field.type === "radio") field.checked = field.value === value;
      else if (field.type === "checkbox") field.checked = value === true;
      else if (field.tagName === "SELECT") {
        if (field.name === "killzoneLayout") {
          window.TGTVBindMapLayoutControls?.(form.elements.killzone, field);
        }
        if (![...field.options].some(opt => opt.value === value)) continue;
        field.value = value;
        // A newly mounted team-picker will read this value in connectedCallback.
        if (field.hasAttribute("data-user-search")) syncUserSelect(field, true);
      } else field.value = value;
    }
    for (const field of fields) {
      if (field.type === "number") field.dispatchEvent(new Event("input"));
      if (field.name === "killzoneLayout") field.dispatchEvent(new Event("change"));
    }
    const note = document.createElement("p");
    note.className = "field-help";
    note.textContent = t("games.result.draftRestored");
    form.prepend(note);
  } else clear();
  const save = () => {
    const values = Object.fromEntries(Object.entries(snapshot()).filter(([name, value]) => original[name] !== value));
    if (!Object.keys(values).length) return clear();
    try { sessionStorage.setItem(key, JSON.stringify({ context, time: Date.now(), values, original })); } catch {}
  };
  form.addEventListener("input", save);
  form.addEventListener("change", save);
  return clear;
}

// On touch screens each operation takes a single tap. Keep one source of
// truth for validation, scoring, accessible keyboard input and form payloads.
function wireScoreChoices(form) {
  for (const input of form.querySelectorAll("[data-score-input]")) {
    const group = document.createElement("div");
    group.className = "score-choices";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", input.labels[0].textContent);
    for (let value = 0; value <= 6; value++) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = String(value);
      button.addEventListener("click", () => {
        input.value = button.textContent;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      group.append(button);
    }
    const sync = () => {
      for (const button of group.children) button.setAttribute("aria-pressed", String(button.textContent === input.value));
    };
    input.addEventListener("input", sync);
    input.addEventListener("change", sync);
    sync();
    input.closest("score-stepper").after(group);
  }
}

function resultSubmitLabel(game) {
  const needsReview = game.status === "pending_confirmation" || game.tournament?.requireResultConfirmation;
  if (game.sourceType === "team_match_game") {
    const permissions = teamGameResultPermissions(game);
    if (game.status !== "pending_confirmation" && (permissions.canFinalizeAsCaptain ||
      (!permissions.submitsAsCaptain && (game.venueMode || game.tournament?.venueMode) === "irl"))) return t("games.result.submitAction");
  }
  return t(needsReview || game.sourceType === "challenge" ? "games.result.sendForReview" : "games.result.submitAction");
}

function focusScorePage(container) {
  const heading = container.querySelector("h2");
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  window.scrollTo({ top: 0, behavior: "instant" });
}

function renderResultForm(gameId, options = {}) {
  const { adminEdit = false } = options;
  const game = getKnownGame(gameId);
  if (!game) return;
  state.view = "gameDetail";
  state.selectedGameId = game.id;
  state.gameDetailMode = adminEdit ? "edit" : "result";
  const correction = !adminEdit && canChangeChallengeResult(game) && !game.resultChange;
  if (!adminEdit && !correction && (["completed", "cancelled"].includes(game.status) || (game.sourceType === "team_match_game" && !teamGameResultPermissions(game).canSubmit))) {
    state.gameDetailMode = "";
    syncAppHash({ replace: true });
    renderGameDetail();
    return;
  }
  syncAppHash();
  const content = document.querySelector("[data-content]");
  const existingResult = adminEdit || correction
    ? game.result || game.pendingResult?.result || null
    : game.pendingResult?.submittedBy === state.me?.id ? game.pendingResult.result : null;
  const pack = opsForGame(game);
  const manualTournamentResult = adminEdit && ["tournament_match", "team_match_game"].includes(game.sourceType);
  const technicalWin = manualTournamentResult || canRecordTechnicalWin(game);
  const missionLocked = Boolean(game.teamTournamentGame?.missionLocked);
  const allowTiebreakers = game.sourceType !== "team_match_game" || game.tournament?.requireMatchTiebreakers;
  const missionDefaults = missionLocked ? game.teamTournamentGame.mission : existingResult?.killzone || game.teamTournamentGame?.mission || {};
  const canExitFromForm = !["tournament_match", "team_match_game"].includes(game.sourceType) && !adminEdit && (game.status === "open" || (game.status === "pending_confirmation" && game.pendingResult?.submittedBy === state.me?.id));
  content.innerHTML = `
    <section class="card panel">
      <div class="panel-header">
        <div>
          <h2>${adminEdit || correction ? t("games.result.editTitle") : t("games.result.title")}</h2>
          ${game.sourceType === "challenge" ? `<p>${escapeHtml(challengeFormat(game))}</p>` : ""}
          <p class="muted">${correction ? t("games.change.hint") : gameResultFormHint(game, adminEdit)}</p>
        </div>
        <div class="row-actions">
          ${canExitFromForm ? `<button class="danger-button" type="button" data-exit-game="${game.id}">${game.status === "pending_confirmation" ? t("play.action.deletePending") : t("play.action.exitGame")}</button>` : ""}
          <button class="ghost-button" type="button" data-back>${t("games.result.back")}</button>
        </div>
      </div>
      ${technicalWin ? technicalWinPanel(game.players, game.tournament, game.tournamentMatch) : ""}
      <form class="result-form" data-result-form>
        <div class="score-grid">
          ${game.players.map((player) => scoreCard(player, existingResult?.scores?.[player.id], pack, manualTournamentResult, game.tournament)).join("")}
        </div>
        <section class="killzone-panel">
          <h3>${t("games.result.missionTitle")}${missionLocked ? "" : " · " + t("games.result.optional")}</h3>
          <div class="killzone-grid">
            <div class="field">
              <label for="result-killzone">${t("games.result.killzoneLabel")}</label>
              <select id="result-killzone" name="killzone" ${missionLocked ? "disabled" : ""}>
                <option value="">${t("games.result.notSelected")}</option>
                ${killzoneOptionsHtml(missionDefaults.killzone)}
              </select>
            </div>
            <div class="field">
              <label for="result-critOp">${t("games.result.critOp")}</label>
              <select id="result-critOp" name="critOp" ${missionLocked ? "disabled" : ""}>
                <option value="">${t("games.result.notSelected")}</option>
                ${pack.critOpOptions.map((option) => `
                  <option value="${escapeHtml(option)}" ${missionDefaults.critOp === option ? "selected" : ""}>${escapeHtml(option)}</option>
                `).join("")}
              </select>
            </div>
            <div class="field">
              <label for="result-killzoneLayout">${t("games.result.layoutLabel")}</label>
              <select id="result-killzoneLayout" name="killzoneLayout" ${missionLocked ? "disabled" : ""}>
                <option value="">${t("games.result.notSelected")}</option>
                ${mapLayoutNumbers(missionDefaults.killzone).map((layout) => `
                  <option value="${layout}" ${Number(missionDefaults.layout) === layout ? "selected" : ""}>${layout}</option>
                `).join("")}
              </select>
            </div>
            ${pack.id === "approved-ops-2026" ? `<div class="field"><span>${t("op.kill")}</span>${AO2026Match.killOpButton(i18n.getLocale())}</div>` : ""}
          </div>
        </section>
        <section class="tiebreaker-panel">
          ${allowTiebreakers ? `<label class="checkbox-line">
            <input type="checkbox" data-tiebreaker-enabled ${existingResult?.tiebreakers?.enabled ? "checked" : ""}>
            <span>${t("games.result.tiebreaker.enable")}</span>
          </label>
          ${matchTiebreakerMenu(game, existingResult?.tiebreakers)}
          ` : `<p class="muted">${t("teams.results.noTiebreakers")}</p>`}
          <div class="tiebreaker-live" data-result-preview></div>
        </section>
        <div class="score-summary" data-live-score role="status"></div>
        <button class="primary-button" type="submit">${correction ? t("games.change.send") : adminEdit ? t("games.result.saveAction") : resultSubmitLabel(game)}</button>
      </form>
      <div class="message" data-message></div>
    </section>
  `;

  document.querySelector("[data-back]").addEventListener("click", () => navigateBack(`/tournament#/games/${String(game.id).replace(/^tournament-match-/, "tournament-match/").replace(/^(\d+)$/, "game/$1")}`));
  document.querySelector("[data-exit-game]")?.addEventListener("click", (event) => {
    exitOpenGame(Number(event.currentTarget.dataset.exitGame));
  });
  const refreshResultPreview = () => {
    updateTotals();
    updateTiebreakerMenu(game);
    updateResultPreview(game);
  };
  document.querySelectorAll("[data-score-input], [data-primary-input], [data-tiebreaker-input]").forEach((input) => {
    input.addEventListener("input", refreshResultPreview);
    input.addEventListener("change", refreshResultPreview);
  });
  document.querySelector("[data-tiebreaker-enabled]")?.addEventListener("change", refreshResultPreview);
  wireComboFields();
  focusScorePage(content);
  const resultForm = document.querySelector("[data-result-form]");
  const clearDraft = wireScoreDraft(resultForm, game, `game:${game.id}:${adminEdit ? "edit" : correction ? "correct" : "score"}`, game.resultRevision);
  wireScoreChoices(resultForm);
  attachApprovedOpsMatch(resultForm, game, refreshResultPreview, manualTournamentResult);
  wireLeaderboardProfiles();
  const saveResult = async (result, asManager = adminEdit) => {
    if (correction) return submitChallengeChange(game, "correct", result, clearDraft);
    try {
      if (result.doubleForfeit) {
        // This closes the pairing and removes its game, so return to the tournament.
        const match = game.tournamentMatch;
        await api(`/api/admin/tournaments/${game.tournament.id}/matches/${match.id}/result`, { method: "POST", body: {
          ...result, expectedGameId: game.id, expectedMatchRevision: match.resultRevision
        } });
        clearDraft();
        await refresh();
        await loadTop();
        await loadGames();
        navigateToPublicTournament(game.tournament.slug, { force: true });
        return;
      }
      const path = asManager ? `/api/admin/games/${game.id}/result` : `/api/games/${game.id}/result`;
      const submitted = await api(path, { method: "POST", body: {
        ...result,
        expectedResultRevision: game.resultRevision
      } });
      clearDraft();
      if (!asManager) {
        window.alert(gameResultSubmissionMessage(submitted.game));
      }
      await refresh();
      await loadTop();
      await loadGames();
      await loadGame(game.id);
      navigateBack(`/tournament#/games/${String(game.id).replace(/^tournament-match-/, "tournament-match/").replace(/^(\d+)$/, "game/$1")}`);
    } catch (err) {
      if (!resultForm.isConnected) return;
      if (result.doubleForfeit && err.status === 409 && !err.accountChanged) {
        navigateToPublicTournament(game.tournament.slug, { force: true });
      } else if (err.status === 409 && !err.accountChanged) {
        const current = await loadGame(game.id);
        if (!resultForm.isConnected) return;
        // Pre-match choices can also cause a conflict without changing the score.
        if (current && (asManager || current.resultRevision !== game.resultRevision)) {
          state.gameDetailMode = "";
          syncAppHash({ replace: true });
          renderGameDetail();
        }
      }
      setMessage(err.message, true);
    }
  };
  wireTechnicalWin(game.players, (result) => saveResult(result, true));
  resultForm.addEventListener("submit", (event) => {
    event.preventDefault();
    return saveResult({ ...approvedOpsPayloadFromForm(game.players), skipPreMatch: resultForm.dataset.skipPreMatch === "true" });
  });
  refreshResultPreview();
}

function renderResultReview(gameId) {
  const game = getKnownGame(gameId);
  const pending = game?.pendingResult;
  const result = pending?.result;
  if (!game) return;
  if (!result || (game.sourceType === "team_match_game" && !teamGameResultPermissions(game).canReview)) {
    state.gameDetailMode = "";
    syncAppHash({ replace: true });
    renderGameDetail();
    return;
  }
  state.view = "gameDetail";
  state.selectedGameId = game.id;
  state.gameDetailMode = "review";
  syncAppHash();
  const content = document.querySelector("[data-content]");
  const submitter = game.players.find((player) => gameCardPlayerId(player) === pending.submittedBy);
  content.innerHTML = `
    <section class="card panel">
      <div class="panel-header">
        <div>
          <h2>${t("games.review.title")}</h2>
          ${game.sourceType === "challenge" ? `<p>${escapeHtml(challengeFormat(game))}</p>` : ""}
          <p class="muted">${t("games.review.submittedBy", { name: submitter ? playerProfileLink(submitter) : escapeHtml(pending.submittedByName || t("games.review.opponentFallback")) })}</p>
        </div>
        <button class="ghost-button" data-back>${t("games.result.back")}</button>
      </div>
      <div class="result-headline">${resultHeadline(game, result, { links: true })}</div>
      ${killzoneReview(result, game)}
      <div class="score-grid">
        ${(game.players || []).map((player) => reviewScoreCard(player, result.scores?.[player.id])).join("")}
      </div>
      ${result.tiebreakers?.enabled ? tieBreakerReview(game, result) : ""}
      <div class="review-actions">
        <button class="primary-button" data-confirm-result="${game.id}">${t("games.review.action.confirm")}</button>
        <button class="danger-button" data-reject-result="${game.id}">${t("games.review.action.reject")}</button>
      </div>
      <div class="message" data-message></div>
    </section>
  `;
  focusScorePage(content);

  document.querySelector("[data-back]").addEventListener("click", () => navigateBack(`/tournament#/games/${String(game.id).replace(/^tournament-match-/, "tournament-match/").replace(/^(\d+)$/, "game/$1")}`));
  document.querySelector("[data-confirm-result]").addEventListener("click", async () => {
    try {
      await api(`/api/games/${game.id}/confirm-result`, { method: "POST", body: { expectedResultRevision: game.resultRevision } });
      await refresh();
      await loadTop();
      await loadGames();
      await loadGame(game.id);
      navigateBack(`/tournament#/games/${String(game.id).replace(/^tournament-match-/, "tournament-match/").replace(/^(\d+)$/, "game/$1")}`);
    } catch (err) {
      await showChangedResultReview(game.id, err);
    }
  });
  document.querySelector("[data-reject-result]").addEventListener("click", async () => {
    try {
      await api(`/api/games/${game.id}/reject-result`, { method: "POST", body: { expectedResultRevision: game.resultRevision } });
      await refresh();
      await loadGames();
      await loadGame(game.id);
      navigateBack(`/tournament#/games/${String(game.id).replace(/^tournament-match-/, "tournament-match/").replace(/^(\d+)$/, "game/$1")}`);
    } catch (err) {
      await showChangedResultReview(game.id, err);
    }
  });
  wireLeaderboardProfiles();
}

// The opponent changed the submission after this review opened: show the new one.
async function showChangedResultReview(gameId, err) {
  if (err.status === 409) {
    try {
      await loadGame(gameId);
      renderResultReview(gameId);
    } catch {}
  }
  setMessage(err.message, true);
}

function findTournamentMatch(data, matchId) {
  for (const round of data.rounds || []) {
    const match = (round.matches || []).find((item) => item.id === matchId);
    if (match) return match;
  }
  return null;
}

function participantResultPlayer(participant) {
  if (!participant) return null;
  const userId = participant.isProxy || participant.hasProfile === false ? null : participant.userId ?? null;
  return {
    id: participant.resultKey ?? participant.userId ?? -participant.id,
    userId,
    participantId: participant.id,
    name: participant.displayName || participant.user?.name || t("tournaments.player.fallback"),
    faction: participant.faction || "",
    factions: participant.source === "round_proxy" ? [] : tournamentRegisteredFactions(participant),
    factionHidden: participant.factionHidden,
    hasProfile: Boolean(userId)
  };
}

function tournamentGameLike(match) {
  return {
    id: match.id,
    tournamentMatch: match,
    status: match.status,
    players: [participantResultPlayer(match.participantA), participantResultPlayer(match.participantB)].filter(Boolean),
    pendingResult: match.pendingResult,
    result: match.result
  };
}

function tournamentScoreForPlayer(existingResult, player) {
  const score = existingResult?.scores?.[player.id] || {};
  return {
    ...score,
    faction: score.faction || player.faction || ""
  };
}

// Rendered above the result form and outside it: the form is long on a phone and stays hidden while players make their
// pre-match choices: a no-show must be recordable at that point.
function technicalWinPanel(players, tournament, match) {
  const both = tournament?.format === "swiss" && tournament.participantMode !== "team" &&
    tournament.status === "in_progress" && !tournament.roundDraft && match?.resultRevision &&
    !match.isBye && !match.doubleForfeit && [match.participantA, match.participantB].every(p => p?.status === "active");
  return `
    <details class="killzone-panel technical-win-panel" data-technical-win-panel>
      <summary>${t(both ? "games.result.technical.options" : "games.result.technical.noShow")}</summary>
      <p class="muted">${t(both ? "games.result.technical.optionsHint" : "games.result.technical.hint")}</p>
      <div class="row-actions">
        ${players.map((player) => `<button class="small-button" type="button" data-technical-win="${player.id}">${escapeHtml(t("games.result.technical.action", { name: player.name }))}</button>`).join("")}
        ${both ? `<button class="danger-button" type="button" data-technical-win="both">${t("games.result.technical.both")}</button>` : ""}
      </div>
    </details>
  `;
}

function wireTechnicalWin(players, save) {
  const buttons = [...document.querySelectorAll("[data-technical-win]")];
  for (const button of buttons) {
    button.addEventListener("click", async () => {
      const both = button.dataset.technicalWin === "both";
      const winner = players.find((player) => player.id === Number(button.dataset.technicalWin));
      if (!both && !winner) return;
      if (!await confirmAction(both ? { title: t("games.result.technical.both"),
        message: t("games.result.technical.bothConfirm", { players: players.map(p => p.name).join(" vs ") }),
        confirmLabel: t("games.result.technical.bothSave"), danger: true } : { title: t("games.result.technical.title"),
        message: t("games.result.technical.confirm", { name: winner.name }),
        confirmLabel: t("games.result.technical.save"), danger: false })) return;
      buttons.forEach((item) => { item.disabled = true; });
      try {
        await save(both ? { doubleForfeit: true } : { technicalWinnerId: winner.id });
      } finally {
        buttons.forEach((item) => { item.disabled = false; });
      }
    });
  }
}

function renderTournamentResultForm(data, match, options = {}) {
  const returnScroll = window.scrollY;
  const { admin = false, publicRoute = false, returnTo = "" } = options;
  const tournament = data.tournament || {};
  const game = { ...tournamentGameLike(match), tournament };
  const technicalWin = admin || canManageTournamentUi(tournament);
  // A player reports the kill team declared for the event, as in the bot and the
  // Mini App. Whoever runs the event can still correct it here.
  if (technicalWin && !tournament.lockFactions && (tournament.factionCount || 1) === 1 && !tournament.swapLimit) {
    for (const player of game.players) {
      if (!tournament.customAllowed || !player.factions.some(KTCustomKillTeams.parse)) delete player.factions;
    }
  }
  if (game.players.length !== 2) return;
  const existingResult = match.result || match.pendingResult?.result || null;
  const pack = opsForGame(tournament);
  const missionDefaults = existingResult?.killzone || match.mission || {};
  const panel = `
    <section class="card panel">
      <div class="panel-header">
        <div>
          <h2>${t("tournaments.result.title")}</h2>
          <p class="muted">${escapeHtml(tournament.name || t("tournaments.fallbackName"))} / ${t("tournaments.result.roundMatch", { round: match.roundNumber, match: match.bracketPosition })}</p>
        </div>
        <button class="ghost-button" type="button" data-tournament-result-back>${t("games.result.back")}</button>
      </div>
      ${technicalWin ? technicalWinPanel(game.players, tournament, match) : ""}
      <form class="result-form" data-tournament-result-form>
        ${admin ? "" : `<p class="muted">${gameResultFormHint({ ...game, sourceType: "tournament_match" })}</p>`}
        <div class="score-grid">
          ${game.players.map((player) => scoreCard(player, tournamentScoreForPlayer(existingResult, player), pack, admin, tournament)).join("")}
        </div>
        <section class="killzone-panel">
          <h3>${t("games.result.missionTitle")} · ${t("games.result.optional")}</h3>
          <div class="killzone-grid">
            <div class="field">
              <label for="result-killzone">${t("games.result.killzoneLabel")}</label>
              <select id="result-killzone" name="killzone">
                <option value="">${t("games.result.notSelected")}</option>
                ${killzoneOptionsHtml(missionDefaults.killzone)}
              </select>
            </div>
            <div class="field">
              <label for="result-critOp">${t("games.result.critOp")}</label>
              <select id="result-critOp" name="critOp">
                <option value="">${t("games.result.notSelected")}</option>
                ${pack.critOpOptions.map((option) => `
                  <option value="${escapeHtml(option)}" ${missionDefaults.critOp === option ? "selected" : ""}>${escapeHtml(option)}</option>
                `).join("")}
              </select>
            </div>
            <div class="field">
              <label for="result-killzoneLayout">${t("games.result.layoutLabel")}</label>
              <select id="result-killzoneLayout" name="killzoneLayout">
                <option value="">${t("games.result.notSelected")}</option>
                ${mapLayoutNumbers(missionDefaults.killzone).map((layout) => `
                  <option value="${layout}" ${Number(missionDefaults.layout) === layout ? "selected" : ""}>${layout}</option>
                `).join("")}
              </select>
            </div>
            ${pack.id === "approved-ops-2026" ? `<div class="field"><span>${t("op.kill")}</span>${AO2026Match.killOpButton(i18n.getLocale())}</div>` : ""}
          </div>
        </section>
        <section class="tiebreaker-panel">
          <label class="checkbox-line">
            <input type="checkbox" data-tiebreaker-enabled ${existingResult?.tiebreakers?.enabled ? "checked" : ""}>
            <span>${t("games.result.tiebreaker.enable")}</span>
          </label>
          ${matchTiebreakerMenu(game, existingResult?.tiebreakers)}
          <div class="tiebreaker-live" data-result-preview></div>
        </section>
        <div class="score-summary" data-live-score role="status"></div>
        <button class="primary-button" type="submit">${admin ? t("tournaments.result.completeMatch") : resultSubmitLabel(game)}</button>
      </form>
      <div class="message" data-message></div>
    </section>
  `;
  setTournamentResultContent(panel, publicRoute);

  document.querySelector("[data-tournament-result-back]").addEventListener("click", () =>
    returnFromTournamentResult(tournament, publicRoute, returnTo, returnScroll));
  const refreshResultPreview = () => {
    updateTotals();
    updateTiebreakerMenu(game);
    updateResultPreview(game);
  };
  document.querySelectorAll("[data-score-input], [data-primary-input], [data-tiebreaker-input]").forEach((input) => {
    input.addEventListener("input", refreshResultPreview);
    input.addEventListener("change", refreshResultPreview);
  });
  document.querySelector("[data-tiebreaker-enabled]").addEventListener("change", refreshResultPreview);
  wireComboFields();
  const resultForm = document.querySelector("[data-tournament-result-form]");
  const clearDraft = wireScoreDraft(resultForm, game, `match:${tournament.id}:${match.id}:${admin}`, match.resultRevision);
  wireScoreChoices(resultForm);
  attachApprovedOpsMatch(resultForm, { ...game, id: match.gameId, tournament, mission: match.mission }, refreshResultPreview, admin);
  wireLeaderboardProfiles();
  const saveResult = async (result, asManager = admin) => {
    try {
      const path = asManager
        ? `/api/admin/tournaments/${tournament.id}/matches/${match.id}/result`
        : `/api/tournaments/${tournament.id}/matches/${match.id}/result`;
      const saved = await api(path, { method: "POST", body: {
        ...result, expectedGameId: match.gameId, expectedMatchRevision: match.resultRevision
      } });
      clearDraft();
      const pending = findTournamentMatch(saved, match.id)?.status === "pending_confirmation";
      window.alert(t(pending ? (match.isProxyMatch ? "tournaments.match.proxyPending" : "message.games.resultSubmittedPending") : "message.games.matchResultSaved"));
      await refresh();
      await loadTop();
      await loadGames();
      if (admin) await adminUi().loadTournamentAdmin();
      await returnFromTournamentResult(tournament, publicRoute, returnTo);
    } catch (err) {
      if (err.status === 409) await returnFromTournamentResult(tournament, publicRoute, returnTo);
      setMessage(err.message, true);
    }
  };
  wireTechnicalWin(game.players, (result) => saveResult(result, true));
  resultForm.addEventListener("submit", (event) => {
    event.preventDefault();
    return saveResult({ ...approvedOpsPayloadFromForm(game.players), skipPreMatch: resultForm.dataset.skipPreMatch === "true" });
  });
  refreshResultPreview();
}

function renderTournamentResultReview(data, match, options = {}) {
  const returnScroll = window.scrollY;
  const { publicRoute = false, returnTo = "" } = options;
  const tournament = data.tournament || {};
  const game = { ...tournamentGameLike(match), tournament };
  const result = match.pendingResult?.result;
  if (!result || game.players.length !== 2) return;
  const submitter = game.players.find((player) => gameCardPlayerId(player) === match.pendingResult?.submittedBy);
  const panel = `
    <section class="card panel">
      <div class="panel-header">
        <div>
          <h2>${t("tournaments.review.title")}</h2>
          <p class="muted">${t("games.review.submittedBy", { name: submitter ? playerProfileLink(submitter) : t("games.review.opponentFallback") })}</p>
        </div>
        <button class="ghost-button" data-tournament-review-back>${t("games.result.back")}</button>
      </div>
      <div class="result-headline">${resultHeadline(game, result, { links: true })}</div>
      ${killzoneReview(result, game)}
      <div class="score-grid">
        ${(game.players || []).map((player) => reviewScoreCard(player, result.scores?.[player.id])).join("")}
      </div>
      ${result.tiebreakers?.enabled ? tieBreakerReview(game, result) : ""}
      <div class="review-actions">
        <button class="primary-button" data-tournament-confirm-result="${match.id}">${t("games.review.action.confirm")}</button>
        <button class="danger-button" data-tournament-reject-result="${match.id}">${t("games.review.action.reject")}</button>
      </div>
      <div class="message" data-message></div>
    </section>
  `;
  setTournamentResultContent(panel, publicRoute);
  document.querySelector("[data-tournament-review-back]").addEventListener("click", () =>
    returnFromTournamentResult(tournament, publicRoute, returnTo, returnScroll));
  document.querySelector("[data-tournament-confirm-result]").addEventListener("click", async () => {
    try {
      await api(`/api/tournaments/${tournament.id}/matches/${match.id}/confirm-result`, { method: "POST", body: { expectedMatchRevision: match.resultRevision } });
      await refresh();
      await loadTop();
      await loadGames();
      await returnFromTournamentResult(tournament, publicRoute, returnTo);
    } catch (err) {
      if (err.status === 409) await returnFromTournamentResult(tournament, publicRoute, returnTo);
      setMessage(err.message, true);
    }
  });
  document.querySelector("[data-tournament-reject-result]").addEventListener("click", async () => {
    try {
      await api(`/api/tournaments/${tournament.id}/matches/${match.id}/reject-result`, { method: "POST", body: { expectedMatchRevision: match.resultRevision } });
      await returnFromTournamentResult(tournament, publicRoute, returnTo);
    } catch (err) {
      if (err.status === 409) await returnFromTournamentResult(tournament, publicRoute, returnTo);
      setMessage(err.message, true);
    }
  });
  wireLeaderboardProfiles();
}

function setTournamentResultContent(panel, publicRoute) {
  const content = document.querySelector("[data-content]");
  if (content && !publicRoute) {
    content.innerHTML = panel;
    focusScorePage(content);
    return;
  }
  app.innerHTML = `<main class="public-tournament-layout">${panel}</main>`;
  focusScorePage(app);
}

async function returnFromTournamentResult(tournament, publicRoute, returnTo = "", returnScroll) {
  if (returnTo === "play") {
    await refresh();
    await loadGames();
    state.view = "play";
    state.selectedGameId = null;
    syncAppHash();
    renderShell();
  } else if (publicRoute) {
    await renderPublicTournamentRoute(tournament.slug, { force: true });
    if (!isCurrentPublicTournamentRoute(tournament.slug)) return;
  } else {
    state.view = "tournaments";
    state.tournamentsTab = "admin";
    state.adminTournamentMode = "detail";
    await adminUi().loadTournamentAdmin();
    syncAppHash();
    renderShell();
  }
  if (Number.isFinite(returnScroll)) window.scrollTo({ top: returnScroll, behavior: "instant" });
}

function killzoneReview(result = {}, game) {
  const killzone = result.killzone || {};
  const hasKillzone = Boolean(killzone.killzone);
  const hasCritOp = Boolean(killzone.critOp);
  const hasLayout = Boolean(killzone.layout);
  const killOp = opsForGame(game).id === "approved-ops-2026" ? AO2026Match.killOpButton(i18n.getLocale()) : "";
  if (!hasKillzone && !hasCritOp && !hasLayout && !killOp) return "";
  const text = [
    hasKillzone ? t("tournaments.mission.killzone", { name: killzone.killzone }) : "",
    hasCritOp ? t("tournaments.mission.critOp", { name: killzone.critOp }) : "",
    hasLayout ? t("tournaments.mission.layout", { layout: mapLayoutLabel(killzone) }) : ""
  ].filter(Boolean).join(" / ");
  return `<div class="killzone-review">${escapeHtml(text)} ${killOp}</div>`;
}

function reviewScoreCard(player, score = {}, technical = false) {
  return `
    <div class="score-card review-score-card">
      <h4>${playerProfileLink(player)}</h4>
      ${technical ? "" : `<div class="review-lines">
        ${metricRowMarkup(escapeHtml(t("games.filter.teamLabel")), player.factionHidden ? escapeHtml(t("tournaments.participant.factionHidden")) : killTeamStatisticsLink(killTeamOfScore(score, player)))}
        ${metricRow(t("op.tac"), score.tacOp || "-")}
        ${metricRow(t("op.crit"), score.crit ?? 0)}
        ${metricRow(t("tournaments.review.tacOpVp"), score.tac ?? 0)}
        ${metricRow(t("op.kill"), score.kill ?? 0)}
        ${metricRow(t("games.result.tiebreaker.primary"), opLabels[score.primary] ? t(opLabels[score.primary]) : t("op.crit"))}
        ${metricRow(t("tournaments.review.primaryBonus"), score.primaryBonus ?? 0)}
      </div>`}
      <div class="total-line">
        <span>${t("tournaments.score.total")}</span>
        <span>${score.total ?? 0} VP</span>
      </div>
    </div>
  `;
}

function tieBreakerReview(game, result) {
  const summary = tieBreakerReviewSummary(game, result);
  const winner = game.players.find((player) => player.id === summary.winnerId);
  const rollOffWinner = game.players.find((player) => player.id === summary.rollOffWinnerId);
  const winnerName = winner ? playerProfileLink(winner) : t("tournaments.tiebreaker.draw");
  const winnerText = winner && summary.decidedBy
    ? t("tournaments.tiebreaker.winnerBy", { name: winnerName, reason: tieBreakerLabel(summary.decidedBy) })
    : winnerName;
  return `
    <section class="tiebreaker-panel">
      <h3>${t("tournaments.tiebreaker.title")}</h3>
      <div class="review-lines">
        ${metricRowMarkup(t("games.result.tiebreaker.primaryBonus"), tieValueLine(game, summary.primary))}
        ${metricRowMarkup(t("games.result.tiebreaker.tacCrit"), tieValueLine(game, summary.critTac))}
        ${metricRowMarkup(t("games.result.tiebreaker.apl"), tieValueLine(game, summary.apl))}
        ${summary.fifthTurnResult !== undefined ? metricRowMarkup(t("games.result.tiebreaker.fifthTurn"),
          summary.fifthTurnResult === "draw" ? t("games.result.tiebreaker.stillTied") : winnerName) : ""}
        ${metricRowMarkup(t("games.result.tiebreaker.rollOff"), rollOffWinner ? playerProfileLink(rollOffWinner) : "-")}
        ${metricRowMarkup(t("tournaments.tiebreaker.winner"), winnerText)}
      </div>
    </section>
  `;
}

function tieBreakerReviewSummary(game, result) {
  const players = game.players || [];
  const [a, b] = players;
  const tiebreakers = result?.tiebreakers || {};
  const scores = result?.scores || {};
  const primary = Object.fromEntries(players.map((player) => [
    player.id,
    primaryBonusForReview(scores[player.id], tiebreakers.primary?.[player.id])
  ]));
  const critTac = Object.fromEntries(players.map((player) => {
    const score = scores[player.id] || {};
    const value = Number(score.crit ?? NaN) + Number(score.tac ?? NaN);
    return [player.id, Number.isFinite(value) ? value : Number(tiebreakers.critTac?.[player.id] || 0)];
  }));
  const apl = Object.fromEntries(players.map((player) => [
    player.id,
    Number(tiebreakers.apl?.[player.id] || 0)
  ]));
  const rollOffWinnerId = tiebreakers.rollOffWinnerId ? Number(tiebreakers.rollOffWinnerId) : null;

  const values = { primary, critTac, apl };
  if (!a || !b) return { ...values, winnerId: null, decidedBy: null };
  return { ...KTMatchRules.decideTie(a.id, b.id, values, rollOffWinnerId, tiebreakers.fifthTurnResult), rollOffWinnerId };
}

function primaryBonusForReview(score = {}, fallbackValue = 0) {
  if (score.primaryBonus !== undefined) return Number(score.primaryBonus || 0);
  if (score.primaryScore !== undefined) return KTMatchRules.primaryBonus(Number(score.primaryScore || 0));
  if (score.primary) return KTMatchRules.operationsScore(score).primaryBonus;
  const fallback = Number(fallbackValue || 0);
  return fallback > 3 ? KTMatchRules.primaryBonus(fallback) : fallback;
}

function tieValueLine(game, values = {}) {
  return game.players.map((player) => `${playerProfileLink(player)}: ${escapeHtml(values[player.id] ?? 0)}`).join(" / ");
}

function scoreCard(player, score = {}, pack, manualTournamentResult = false, tournament) {
  return `
    <div class="score-card" data-score-card="${player.id}">
      <h4>${formPlayerLink(player)}</h4>
      <div class="score-meta-grid">
        ${factionPicker(t("games.filter.teamLabel"), `faction-${player.id}`, player.factions?.length ? player.factions : killTeamOptions,
          player.factions?.length ? (player.factions.includes(score.faction) ? score.faction : player.factions[0]) : score.faction || player.faction,
          t("tournaments.score.searchKillTeam"), { classifiedOnly: tournament?.classifiedOnly })}
        ${comboField(t("op.tac") + " · " + t(manualTournamentResult && pack.id === "approved-ops-2026" ? "games.result.optional" : "games.result.required"), `tac-op-${player.id}`, "tacOp", score.tacOp, t("tournaments.score.searchTacOp"), { items: pack.tacOpOptions, valueMode: "label", optional: manualTournamentResult && pack.id === "approved-ops-2026" })}
      </div>
      <div class="score-fields">
        ${["crit", "tac", "kill"].map((op) => `
          <div class="field">
            <label for="score-${op}-${player.id}">${t(opLabels[op])}</label>
            <score-stepper><input id="score-${op}-${player.id}" inputmode="numeric" data-score-input name="${op}-${player.id}" type="number" min="0" max="6" value="${score[op] ?? 0}"></score-stepper>
          </div>
        `).join("")}
      </div>
      <fieldset class="field primary-op-field">
        <legend>${t("tournaments.score.primaryOp")}</legend>
        <div class="primary-op-options">
          ${["crit", "tac", "kill"].map((op) => `
            <label class="primary-op-choice">
              <input type="radio" data-primary-input name="primary-${player.id}" value="${op}" ${score.primary === op ? "checked" : ""}>
              <span>${t(opLabels[op])}</span>
            </label>
          `).join("")}
        </div>
      </fieldset>
      <div class="total-line">
        <span>${t("tournaments.score.total")}</span>
        <span data-total="${player.id}">0 VP</span>
      </div>
    </div>
  `;
}

function comboField(label, name, optionsKey, selected = "", placeholder = t("tournaments.combo.defaultPlaceholder"), options = {}) {
  const inputId = `combo-input-${comboField.nextId = (comboField.nextId || 0) + 1}`;
  const optional = Boolean(options.optional);
  const disabled = Boolean(options.disabled);
  const valueMode = options.valueMode || (options.items ? "value" : "label");
  const items = options.items ? normalizeComboOptions(options.items) : null;
  const normalizedSelected = valueMode === "value"
    ? String(selected || "")
    : selected;
  const selectedOption = items?.find((item) => String(item.value) === String(normalizedSelected));
  const displaySelected = valueMode === "value" ? selectedOption?.label || "" : normalizedSelected || "";
  const itemsAttribute = items ? ` data-combo-items="${escapeHtml(JSON.stringify(items))}"` : "";
  const valueInput = valueMode === "value"
    ? `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(normalizedSelected)}" data-combo-value-input ${disabled ? "disabled" : ""} ${options.valueAttributes || ""}>`
    : "";
  const inputName = valueMode === "value" ? "" : ` name="${escapeHtml(name)}"`;
  return `
    <div class="field combo-field" data-combo data-combo-options="${optionsKey}" data-combo-optional="${optional ? "true" : "false"}" data-combo-value-mode="${valueMode}"${itemsAttribute}>
      <label for="${inputId}">${escapeHtml(label)}</label>
      <div class="combo-control">
        <input
          class="combo-input"
          id="${inputId}"
          type="${optionsKey === "users" ? "search" : "text"}"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="false"
          aria-controls="${inputId}-options"
          ${inputName}
          value="${escapeHtml(displaySelected)}"
          placeholder="${escapeHtml(placeholder)}"
          autocomplete="off"
          ${optional ? "" : "required"}
          ${disabled ? "disabled" : ""}
          data-combo-input
        >
        ${valueInput}
        <button class="combo-toggle" type="button" data-combo-toggle aria-label="${t("tournaments.combo.showOptions")}" ${disabled ? "disabled" : ""}></button>
      </div>
      <div class="combo-menu" id="${inputId}-options" role="listbox" data-combo-menu hidden></div>
    </div>
  `;
}

function tournamentFinalStandingsReady(data) {
  return TGTVTournamentResults.isReady(data);
}

function canFinishTournamentUi(data) {
  const tournament = data?.tournament || {};
  return Boolean(tournament.viewer?.canFinish ?? (state.me?.isAdmin || state.me?.isSuperAdmin || (state.me?.id && Number(tournament.ownerUserId) === state.me.id)));
}

function tournamentCompletionBannerMarkup(data, options = {}) {
  if (!tournamentFinalStandingsReady(data) || !canFinishTournamentUi(data)) return "";
  return `<section class="tournament-completion-banner"><div><h3>${t("results.ready")}</h3><p>${t("results.readyHint")}</p></div>
    <button type="button" class="primary-button" ${options.admin ? 'data-admin-tournament-action' : 'data-public-admin-action'}="close-tournament">${t("admin.tournament.action.closeTournament")}</button></section>`;
}

function tournamentResultsMarkup(data) {
  return TGTVTournamentResults.render(data, { t, locale: i18n.getLocale() });
}

function wireTournamentResultsControls(data) {
  document.querySelectorAll("[data-tournament-results-download]").forEach(button => onLive(button, "click", async () => {
    if (button.disabled) return;
    button.disabled = true;
    const error = document.querySelector("[data-tournament-results-error]");
    if (error) error.textContent = "";
    try {
      const style = getComputedStyle(document.documentElement);
      const colors = Object.fromEntries(["surface", "panel", "ink", "muted", "line", "accent", "good"].map(key => [key, style.getPropertyValue(`--${key === "panel" ? "panel-2" : key}`).trim()]));
      await TGTVTournamentResults.download(data, { t, locale: i18n.getLocale(), colors });
    } catch (err) {
      if (error) error.textContent = t("results.exportFailed");
      else setMessage(t("results.exportFailed"), true);
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  }));
}

function normalizeComboOptions(options = []) {
  return options.map((option) => {
    if (typeof option === "string") return { value: option, label: option, search: option };
    const value = String(option?.value ?? "");
    const label = String(option?.label ?? value);
    const search = String(option?.search ?? label);
    return { value, label, search };
  });
}

function comboOptionLabel(option) {
  return typeof option === "string" ? option : String(option?.label ?? option?.value ?? "");
}

function comboOptionValue(option) {
  return typeof option === "string" ? option : String(option?.value ?? option?.label ?? "");
}

function comboOptionSearchText(option) {
  if (typeof option === "string") return option;
  return [option?.label, option?.search, option?.value].filter(Boolean).join(" ");
}

function comboOptionsFor(key, combo = null) {
  if (combo?.dataset.comboItems) {
    try {
      return normalizeComboOptions(JSON.parse(combo.dataset.comboItems));
    } catch {
      return [];
    }
  }
  if (key === "tacOp") return normalizeComboOptions(tacOpOptions);
  return [];
}

function userComboItems(users = []) {
  return users.map((user) => ({
    value: String(user.id),
    label: user.rating == null ? user.name : `${user.name} (${user.rating})`,
    search: user.name
  }));
}

function userSearchMatches(name, query) {
  return String(name || "").toLocaleLowerCase().includes(String(query || "").trim().toLocaleLowerCase());
}

// Keep the native control as the form value so roster and pairing rules share
// the same selection, including dynamically disabled or replaced options.
function enhanceUserSelects(root = document) {
  root.querySelectorAll("select[data-user-search]").forEach((select) => {
    if (select.dataset.userSearchBound) return;
    const fieldLabel = select.closest(".field")?.querySelector("label");
    const label = select.dataset.userSearchLabel || fieldLabel?.textContent || t("teams.invite.choose");
    const holder = document.createElement("div");
    holder.innerHTML = comboField(label, "", "users", "", t("leaderboard.users.searchPlaceholder"), {
      optional: !select.required, valueMode: "value", items: []
    });
    const combo = holder.firstElementChild;
    combo.classList.add("user-search-field");
    const input = combo.querySelector("[data-combo-input]");
    const valueInput = combo.querySelector("[data-combo-value-input]");
    valueInput.removeAttribute("name");
    if (fieldLabel || select.closest("label")) combo.querySelector("label").remove();
    if (select.id) {
      input.id = select.id;
      select.removeAttribute("id");
    }
    if (fieldLabel) fieldLabel.htmlFor = input.id;
    input.setAttribute("aria-label", label.trim());
    select.before(combo);
    combo.append(select);
    select.hidden = true;
    select.required = false;
    select.dataset.userSearchBound = "true";
    if (select.dataset.userSearchRemote !== undefined) {
      let timer, sequence=0;
      input.addEventListener('input',()=>{
        clearTimeout(timer);const current=++sequence,query=input.value;
        timer=setTimeout(async()=>{try{
          const data=await api('/api/users/search?q='+encodeURIComponent(query));
          if(current!==sequence||!input.isConnected)return;
          const value=select.value,selected=Array.from(select.options).find(option=>option.value===value);
          const excludedIds=new Set(String(select.dataset.userSearchExclude||'').split(','));
          const options=data.users.filter(user=>!excludedIds.has(String(user.id))).map(user=>new Option(user.name,user.id));
          if(selected&&!options.some(option=>option.value===value))options.unshift(selected);
          select.replaceChildren(new Option('',''),...options);select.value=value;
          syncUserSelect(select);input.value=query;input.dispatchEvent(new Event('combo-options-change',{bubbles:true}));
        }catch(error){setMessage(error.message,true);}},220);
      });
    }
    valueInput.addEventListener("change", () => {
      if (select.value === valueInput.value) return;
      select.value = valueInput.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    select.addEventListener("change", () => syncUserSelect(select));
    syncUserSelect(select, true);
  });
}

function syncPickerProfileLink(combo, userId, label) {
  const path = label && KTEntityLinks.playerPath({ userId });
  let link = combo.querySelector(".picker-link");
  if (!path) return link?.remove();
  if (!link) {
    link = Object.assign(document.createElement("a"), {
      className: "picker-link", target: "_blank", rel: "noopener", textContent: "↗"
    });
    link.dataset.uiSkip = "";
    combo.querySelector("[data-combo-toggle]").after(link);
  }
  link.href = path;
  link.title = t("nav.openProfile") + " · " + label;
  link.setAttribute("aria-label", link.title);
}

function syncUserSelect(select, resetQuery = false) {
  const combo = select.closest("[data-combo]");
  if (!combo) return;
  const input = combo.querySelector("[data-combo-input]");
  const valueInput = combo.querySelector("[data-combo-value-input]");
  const items = Array.from(select.options).filter((option) => option.value && !option.disabled).map((option) => ({
    value: option.value,
    label: option.textContent.trim(),
    search: option.dataset.userName || option.textContent.trim()
  }));
  combo.dataset.comboItems = JSON.stringify(items);
  if (resetQuery || select.value !== valueInput.value || select.value) {
    input.value = items.find((item) => item.value === select.value)?.label || "";
  }
  valueInput.value = select.value;
  input.disabled = select.disabled;
  const toggle = combo.querySelector("[data-combo-toggle]");
  toggle.disabled = select.disabled;
  // A seat or pairing slot can have the same number as an unrelated account.
  const option = select.selectedOptions[0];
  const byAccount = select.dataset.userSearchRemote !== undefined || /^(userId|captainUserId|member-\d+)$/.test(select.name);
  const userId = byAccount ? select.value : option?.dataset.profileId;
  syncPickerProfileLink(combo, userId, option?.dataset.userName || input.value);
  combo.dispatchEvent(new Event("combo-options-change"));
}

function wireComboFields(root = document) {
  enhanceUserSelects(root);
  root.querySelectorAll("[data-combo]").forEach((combo) => {
    if (combo.dataset.comboBound) return;
    combo.dataset.comboBound = "true";
    const input = combo.querySelector("[data-combo-input]");
    const valueInput = combo.querySelector("[data-combo-value-input]");
    const menu = combo.querySelector("[data-combo-menu]");
    const toggle = combo.querySelector("[data-combo-toggle]");
    const optionsKey = combo.dataset.comboOptions;
    const optional = combo.dataset.comboOptional === "true";
    const valueMode = combo.dataset.comboValueMode || "label";
    let options = comboOptionsFor(optionsKey, combo);
    let activeIndex = -1;
    let showAllOptions = true;

    const normalizeValue = () => {
      if (valueMode === "value") {
        const typed = String(input.value || "").trim();
        if (!valueInput.value && typed) {
          const exactMatches = options.filter((option) => option.label.toLocaleLowerCase() === typed.toLocaleLowerCase());
          const exact = exactMatches.length === 1 ? exactMatches[0] : null;
          if (exact) {
            input.value = exact.label;
            valueInput.value = exact.value;
          }
        }
        const current = options.find((option) => option.value === valueInput.value);
        if (!current || input.value !== current.label) valueInput.value = "";
        if (optionsKey === "users" && (valueInput.name === "userId" || valueInput.dataset.adminParticipantReplaceUser)) {
          syncPickerProfileLink(combo, valueInput.value, current?.search || typed);
        }
        if (valueInput.value || (optional && !typed)) {
          input.setCustomValidity("");
          return true;
        }
        input.setCustomValidity(t("common.chooseFromList"));
        return false;
      }
      return true;
    };

    const close = () => {
      menu.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      combo.classList.remove("open");
      activeIndex = -1;
    };

    const filteredOptions = (showAll = false) => {
      const query = input.value.trim();
      return (showAll || !query)
        ? options
        : options.filter((option) => optionsKey === "users"
            ? userSearchMatches(option.search, query) || userSearchMatches(comboOptionLabel(option), query)
            : comboOptionMatchesQuery(option, query))
            .sort((a, b) => {
              if (optionsKey === "statisticsTeams") return a.label.localeCompare(b.label);
              const aStarts = comboOptionStartsWithQuery(a, query);
              const bStarts = comboOptionStartsWithQuery(b, query);
              return Number(!aStarts) - Number(!bStarts) || comboOptionLabel(a).localeCompare(comboOptionLabel(b));
            });
    };

    const renderOptions = (showAll = showAllOptions) => {
      showAllOptions = showAll;
      const matches = filteredOptions(showAll);
      menu.innerHTML = matches.length
        ? matches.map((option, index) => `
          <button class="combo-option ${index === activeIndex ? "active" : ""}" id="${menu.id}-${index}" role="option" aria-selected="${index === activeIndex}" tabindex="-1" type="button" data-combo-value="${escapeHtml(comboOptionValue(option))}">
            ${escapeHtml(comboOptionLabel(option))}
          </button>
        `).join("")
        : `<div class="combo-empty">${t("common.noMatches")}</div>`;
      menu.hidden = false;
      input.setAttribute("aria-expanded", "true");
      if (matches[activeIndex]) {
        input.setAttribute("aria-activedescendant", `${menu.id}-${activeIndex}`);
        menu.children[activeIndex]?.scrollIntoView({ block: "nearest" });
      } else {
        input.removeAttribute("aria-activedescendant");
      }
      combo.classList.add("open");
    };

    const choose = (option) => {
      input.value = comboOptionLabel(option);
      if (valueInput) valueInput.value = comboOptionValue(option);
      normalizeValue();
      close();
      showAllOptions = true;
      if (valueInput) valueInput.dispatchEvent(new Event("change", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };

    input.addEventListener("focus", () => {
      activeIndex = -1;
      renderOptions(true);
    });
    input.addEventListener("click", () => {
      if (menu.hidden) {
        activeIndex = -1;
        renderOptions(true);
      }
    });
    input.addEventListener("blur", () => {
      window.setTimeout(() => {
        normalizeValue();
        if (!combo.contains(document.activeElement)) close();
      }, 0);
    });
    input.addEventListener("input", () => {
      activeIndex = -1;
      if (valueInput) valueInput.value = "";
      normalizeValue();
      renderOptions(false);
      if (valueInput) valueInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    input.addEventListener("keydown", (event) => {
      const items = Array.from(menu.querySelectorAll("[data-combo-value]"));
      if (event.key === "Escape" && !menu.hidden) {
        event.preventDefault();
        close();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        if (menu.hidden) renderOptions();
        const count = menu.querySelectorAll("[data-combo-value]").length;
        activeIndex = Math.min(activeIndex + 1, Math.max(count - 1, 0));
        renderOptions();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        if (menu.hidden) renderOptions();
        activeIndex = Math.max(activeIndex - 1, 0);
        renderOptions();
      } else if (event.key === "Enter" && !menu.hidden && items[activeIndex]) {
        event.preventDefault();
        const selected = options.find((option) => comboOptionValue(option) === items[activeIndex].dataset.comboValue);
        if (selected) choose(selected);
      }
    });
    toggle.addEventListener("click", () => {
      input.focus();
      activeIndex = -1;
      renderOptions(true);
    });
    menu.addEventListener("mousedown", (event) => event.preventDefault());
    menu.addEventListener("click", (event) => {
      const option = event.target.closest("[data-combo-value]");
      const selected = options.find((item) => comboOptionValue(item) === option?.dataset.comboValue);
      if (selected) choose(selected);
    });
    combo.addEventListener("combo-options-change", () => {
      options = comboOptionsFor(optionsKey, combo);
      normalizeValue();
      if (!menu.hidden) renderOptions();
    });
    normalizeValue();
  });

  if (!wireComboFields.bound) {
    document.addEventListener("click", (event) => {
      document.querySelectorAll("[data-combo]").forEach((combo) => {
        if (!combo.contains(event.target)) {
          combo.querySelector("[data-combo-menu]").hidden = true;
          combo.querySelector("[data-combo-input]").setAttribute("aria-expanded", "false");
          combo.querySelector("[data-combo-input]").removeAttribute("aria-activedescendant");
          combo.classList.remove("open");
        }
      });
    });
    wireComboFields.bound = true;
  }
}

function killzoneOptionsHtml(set) {
  return TGTVMapCatalog.savedSetOption(set) + optionsHtml(killzoneOptions, TGTVMapCatalog.editionName(set));
}

function optionsHtml(options, selected) {
  return options.map((option) => `
    <option value="${escapeHtml(option)}" ${option === selected ? "selected" : ""}>${escapeHtml(option)}</option>
  `).join("");
}

function matchTiebreakerMenu(game, saved) {
  const fifth = game.tournament?.fifthTurn;
  const players = selected => game.players.map(player =>
    `<option value="${player.id}" data-profile-id="${player.isProxy || player.hasProfile === false ? "" : player.userId === undefined ? player.id : player.userId || ""}" ${Number(selected) === player.id ? "selected" : ""}>${escapeHtml(player.name)}</option>`
  ).join("");
  return `<div class="tiebreaker-menu" data-tiebreaker-menu ${saved?.enabled ? "" : "hidden"}>
    <ol class="tiebreaker-list">
      <li>${t("games.result.tiebreaker.primaryBonus")}</li>
      <li>${t("games.result.tiebreaker.tacCrit")}</li>
      <li>${t("games.result.tiebreaker.apl")}</li>
      ${fifth ? `<li>${t("games.result.tiebreaker.fifthTurn")}</li>` : ""}
      <li>${t("games.result.tiebreaker.rollOff")}</li>
    </ol>
    <div class="tiebreaker-grid${fifth ? " with-fifth-turn" : ""}">
      ${game.players.map(player => `
        <div class="field">
          <label for="score-apl-${player.id}">${t("games.result.tiebreaker.aplPlayerLabel", { name: escapeHtml(player.name) })}</label>
          <score-stepper><input id="score-apl-${player.id}" inputmode="numeric" data-tiebreaker-input name="apl-${player.id}" type="number" min="0" max="99" value="${saved?.apl?.[player.id] ?? 0}"></score-stepper>
        </div>
      `).join("")}
      ${fifth ? `<div class="field">
        <label for="score-fifth-turn">${t("games.result.tiebreaker.fifthTurnLabel")}</label>
        <select id="score-fifth-turn" name="fifthTurnResult" data-tiebreaker-input>
          <option value="">${t("games.result.notSelected")}</option>
          ${players(saved?.fifthTurnResult)}
          <option value="draw" ${saved?.fifthTurnResult === "draw" ? "selected" : ""}>${t("games.result.tiebreaker.stillTied")}</option>
        </select>
        <small class="field-help">${t("games.result.tiebreaker.fifthTurnHint")}</small>
      </div>` : ""}
      <div class="field" data-roll-off>
        <label for="score-roll-off">${t("games.result.tiebreaker.rollOffWinnerLabel")}</label>
        <select id="score-roll-off" data-tiebreaker-input ${fifth ? "" : "data-user-search"} name="rollOffWinnerId">
          <option value="">${t("games.result.tiebreaker.selectIfTied")}</option>
          ${players(saved?.rollOffWinnerId)}
        </select>
      </div>
    </div>
  </div>`;
}

function updateTiebreakerMenu(game) {
  const checkbox = document.querySelector("[data-tiebreaker-enabled]");
  const menu = document.querySelector("[data-tiebreaker-menu]");
  if (!checkbox || !menu) return;
  if (game.tournament?.requireMatchTiebreakers || game.tournament?.format === "single_elimination") {
    const [a, b] = game.players.map(player => scoreFromForm(player.id));
    checkbox.disabled = true;
    checkbox.checked = Boolean(a.primary && b.primary && a.total === b.total);
    checkbox.closest("label").hidden = !checkbox.checked;
    const needApl = checkbox.checked && KTMatchRules.needsApl(a, b);
    menu.querySelector(".tiebreaker-grid").hidden = !needApl;
    const [left, right] = [...menu.querySelectorAll('input[name^="apl-"]')].map(input => Number(input.value));
    const fifth = menu.querySelector('[name="fifthTurnResult"]');
    if (fifth) {
      fifth.closest(".field").hidden = !needApl || left !== right;
      fifth.required = needApl && left === right;
    }
    const needRoll = needApl && left === right && (!fifth || fifth.value === "draw");
    menu.querySelector("[data-roll-off]").hidden = !needRoll;
    if (fifth) menu.querySelector('[name="rollOffWinnerId"]').required = needRoll;
  }
  menu.hidden = !checkbox.checked;
}

function updateResultPreview(game) {
  const el = document.querySelector("[data-result-preview]");
  if (!el) return;
  const preview = calculateResultPreview(game);
  if (!preview) {
    el.innerHTML = "";
    return;
  }

  const summary = el.closest("form").querySelector("[data-live-score]");
  const [left, right] = game.players;
  summary.innerHTML = `<span>${formPlayerLink(left)}</span><strong>${scoreFromForm(left.id).total} : ${scoreFromForm(right.id).total}</strong><span>${formPlayerLink(right)}</span>`;
  el.innerHTML = `
    <div class="preview-summary">${preview.steps.length ? preview.headline : ""}</div>
    ${preview.steps.length ? `
      <div class="preview-steps">
        ${preview.steps.map((step) => `
          <div class="preview-step ${step.state}">
            <span>${escapeHtml(step.label)}</span>
            <strong>${step.text}</strong>
          </div>
        `).join("")}
      </div>
    ` : ""}
  `;
}

function calculateResultPreview(game) {
  const players = game.players || [];
  const [a, b] = players;
  if (!a || !b) return null;
  const scores = Object.fromEntries(players.map((player) => [player.id, scoreFromForm(player.id)]));
  const scoreA = scores[a.id];
  const scoreB = scores[b.id];
  const scoreText = `${scoreA.total}-${scoreB.total}`;
  const tiebreakersEnabled = document.querySelector("[data-tiebreaker-enabled]")?.checked;

  if (scoreA.total !== scoreB.total) {
    const winner = scoreA.total > scoreB.total ? a : b;
    return {
      winnerId: winner.id,
      headline: t("games.result.playerWon", { name: formPlayerLink(winner), score: winnerScoreText(winner, a, b, scoreA, scoreB) }),
      steps: []
    };
  }

  if (!tiebreakersEnabled) {
    return {
      winnerId: null,
      headline: t("games.result.draw", { score: scoreText }),
      steps: []
    };
  }

  const apl = Object.fromEntries(players.map((player) => [
    player.id,
    Number(document.querySelector(`[name="apl-${player.id}"]`)?.value || 0)
  ]));
  const rollOffWinnerId = Number(document.querySelector(`[name="rollOffWinnerId"]`)?.value || 0) || null;
  const fifthTurnResult = game.tournament?.fifthTurn ? document.querySelector('[name="fifthTurnResult"]')?.value || null : undefined;
  const outcome = KTMatchRules.tieBreakers(a.id, b.id, scoreA, scoreB, apl, rollOffWinnerId, fifthTurnResult);
  const winner = players.find((player) => player.id === outcome.winnerId) || null;
  const labels = { primary: t("games.result.tiebreaker.primaryBonus"), critTac: t("games.result.tiebreaker.tacCrit"),
    apl: t("games.result.tiebreaker.apl"), ...(game.tournament?.fifthTurn && { fifthTurn: t("games.result.tiebreaker.fifthTurn") }),
    rollOff: t("games.result.tiebreaker.rollOff") };
  const steps = [];
  for (const [step, label] of Object.entries(labels)) {
    if (steps.length && steps.at(-1).state !== "tie") {
      steps.push({ label, text: t("games.result.preview.notReached"), state: "skipped" });
    } else if (step === "fifthTurn") {
      if (outcome.fifthTurnResult === "draw") steps.push({ label, text: t("games.result.tiebreaker.stillTied"), state: "tie" });
      else steps.push({ label, text: winner ? t("games.result.preview.winsName", { name: formPlayerLink(winner) }) : t("games.result.tiebreaker.selectFifthTurn"),
        state: winner ? "winner" : "pending" });
    } else if (step === "rollOff") {
      steps.push({ label, text: winner ? t("games.result.preview.winsName", { name: formPlayerLink(winner) }) : t("games.result.preview.selectRollOffWinner"),
        state: winner ? "winner" : "pending" });
    } else steps.push(previewStep(label, outcome[step], a, b, outcome.decidedBy === step ? winner : null));
  }

  return winner
    ? previewFromWinner(winner, scoreText, steps, outcome.decidedBy)
    : { winnerId: null, headline: `${t("games.result.draw", { score: scoreText })}. ${steps.find(step => step.state === "pending").text}.`, steps };
}

function scoreFromForm(playerId) {
  const crit = Number(document.querySelector(`[name="crit-${playerId}"]`)?.value || 0);
  const kill = Number(document.querySelector(`[name="kill-${playerId}"]`)?.value || 0);
  const tac = Number(document.querySelector(`[name="tac-${playerId}"]`)?.value || 0);
  const primary = document.querySelector(`[name="primary-${playerId}"]:checked`)?.value || "";
  return { crit, kill, tac, primary, ...KTMatchRules.operationsScore({ crit, kill, tac, primary }) };
}

function approvedOpsPayloadFromForm(players = []) {
  const scores = {};
  players.forEach((player) => {
    const primary = document.querySelector(`[name="primary-${player.id}"]:checked`)?.value || "";
    if (!Object.prototype.hasOwnProperty.call(opLabels, primary)) {
      throw new Error(t("games.result.selectPrimaryOpError", { name: player.name }));
    }
    scores[player.id] = {
      faction: document.querySelector(`[name="faction-${player.id}"]`)?.value || "",
      tacOp: document.querySelector(`[name="tac-op-${player.id}"]`)?.value || "",
      crit: Number(document.querySelector(`[name="crit-${player.id}"]`)?.value || 0),
      kill: Number(document.querySelector(`[name="kill-${player.id}"]`)?.value || 0),
      tac: Number(document.querySelector(`[name="tac-${player.id}"]`)?.value || 0),
      primary
    };
  });
  return {
    scores,
    tiebreakers: {
      enabled: Boolean(document.querySelector("[data-tiebreaker-enabled]")?.checked),
      apl: Object.fromEntries(players.map((player) => [
        player.id,
        Number(document.querySelector(`[name="apl-${player.id}"]`)?.value || 0)
      ])),
      fifthTurnResult: document.querySelector('[name="fifthTurnResult"]')?.value,
      rollOffWinnerId: document.querySelector(`[name="rollOffWinnerId"]`)?.value || null
    },
    killzone: {
      killzone: document.querySelector(`[name="killzone"]`)?.value || "",
      critOp: document.querySelector(`[name="critOp"]`)?.value || "",
      layout: document.querySelector(`[name="killzoneLayout"]`)?.value || ""
    }
  };
}

function previewStep(label, values, a, b, winner) {
  const compareLine = t("games.result.preview.compareLine", { aName: formPlayerLink(a), aValue: values[a.id], bName: formPlayerLink(b), bValue: values[b.id] });
  const suffix = winner ? ` - ${t("games.result.preview.winsName", { name: formPlayerLink(winner) })}` : ` - ${t("games.result.preview.tied")}`;
  return {
    label,
    text: `${compareLine}${suffix}`,
    state: winner ? "winner" : "tie"
  };
}

function previewFromWinner(winner, scoreText, steps, decidedBy = null) {
  const suffix = decidedBy ? ` ${t("games.result.decidedBySuffix", { reason: tieBreakerLabel(decidedBy) })}` : "";
  return {
    winnerId: winner.id,
    headline: `${t("games.result.playerWon", { name: formPlayerLink(winner), score: scoreText })}${suffix}`,
    steps
  };
}

function resultHeadline(game, result, { links = false } = {}) {
  const players = game.players || [];
  const [a, b] = players;
  const scoreA = result?.scores?.[a?.id];
  const scoreB = result?.scores?.[b?.id];
  if (!a || !b || !scoreA || !scoreB) return t("games.result.submittedFallback");
  const tiedByTotal = Number(scoreA.total) === Number(scoreB.total);
  const tiebreakerSummary = tiedByTotal && result.tiebreakers?.enabled
    ? tieBreakerReviewSummary(game, result)
    : null;
  const winnerId = tiebreakerSummary ? tiebreakerSummary.winnerId : result.winnerId;
  const winner = players.find((player) => player.id === winnerId);
  const scoreText = winner
    ? winnerScoreText(winner, a, b, scoreA, scoreB)
    : `${scoreA.total}-${scoreB.total}`;
  const suffix = result.technical ? ` (${t("games.result.technical.label")})` : tiebreakerSummary?.decidedBy ? ` ${t("games.result.decidedBySuffix", { reason: tieBreakerLabel(tiebreakerSummary.decidedBy) })}` : "";
  const score = links ? escapeHtml(scoreText) : scoreText;
  if (!winner) return t("games.result.draw", { score });
  return t("games.result.playerWon", { name: links ? playerProfileLink(winner) : winner.name, score }) + suffix;
}

function winnerScoreText(winner, a, b, scoreA, scoreB) {
  const loser = winner.id === a.id ? b : a;
  const byId = {
    [a.id]: scoreA,
    [b.id]: scoreB
  };
  return `${byId[winner.id].total}-${byId[loser.id].total}`;
}

function updateTotals() {
  document.querySelectorAll("[data-score-card]").forEach((card) => {
    const id = card.dataset.scoreCard;
    const score = {
      crit: Number(card.querySelector(`[name="crit-${id}"]`).value || 0),
      kill: Number(card.querySelector(`[name="kill-${id}"]`).value || 0),
      tac: Number(card.querySelector(`[name="tac-${id}"]`).value || 0),
      primary: card.querySelector(`[name="primary-${id}"]:checked`)?.value || ""
    };
    card.querySelector(`[data-total="${id}"]`).textContent = `${approvedTotal(score)} VP`;
  });
}

async function loadTop() { await loadLeaderboardSearch(); }
async function loadLeaderboardSearch() {
  const requestId = ++leaderboardSearchRequestId;
  const query = state.leaderboardQuery, venue = state.leaderboardVenue, sortQuery = statisticsSortQuery("leaderboard");
  const data = await api(`/api/users?venue=${encodeURIComponent(venue)}&q=${encodeURIComponent(query)}&page=${state.leaderboardPage || 1}&${sortQuery}${state.view === "top" || !state.me ? "&seasonStats=1" : ""}`);
  if (requestId !== leaderboardSearchRequestId || query !== state.leaderboardQuery || venue !== state.leaderboardVenue || sortQuery !== statisticsSortQuery("leaderboard")) return false;
  state.users = data.users || []; state.leaderboardPagination = data.pagination;
  return true;
}

function wireLeaderboardSearch(team) {
  const input = document.querySelector("[data-leaderboard-search]");
  const field = team ? "teamLeaderboardQuery" : "leaderboardQuery";
  input?.addEventListener("input", () => {
    clearTimeout(leaderboardSearchDebounce);
    state[field] = input.value;
    state[team ? "teamLeaderboardPage" : "leaderboardPage"] = 1;
    const query = state[field];
    const venue = state.leaderboardVenue;
    const results = document.querySelector("[data-leaderboard-results]");
    const isCurrent = () => input.isConnected && query === state[field] && venue === state.leaderboardVenue;
    results.innerHTML = `<div class="empty">${t("play.search.searching")}</div>`;
    leaderboardSearchDebounce = setTimeout(async () => {
      if (!isCurrent()) return;
      try {
        if (!await (team ? loadTeamLeaderboard() : loadLeaderboardSearch()) || !isCurrent()) return;
        results.innerHTML = team ? teamsTable(state.teamLeaderboard) : usersTable(state.users);
        wirePaginationControls();
      } catch (err) {
        if (isCurrent()) results.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
      }
    }, query.trim() ? 220 : 0);
  });
}

async function loadTeamLeaderboard() {
  const sequence = loadTeamLeaderboard.sequence = (loadTeamLeaderboard.sequence || 0) + 1;
  const venue = state.leaderboardVenue, query = statisticsSortQuery("team-leaderboard");
  const search = state.teamLeaderboardQuery;
  const data = await api(`/api/leaderboards/teams?venue=${encodeURIComponent(venue)}&page=${state.teamLeaderboardPage || 1}&q=${encodeURIComponent(search)}&seasonStats=1&${query}`);
  if (sequence !== loadTeamLeaderboard.sequence || venue !== state.leaderboardVenue || search !== state.teamLeaderboardQuery || query !== statisticsSortQuery("team-leaderboard")) return false;
  state.teamLeaderboard = data.teams || []; state.teamLeaderboardPagination = data.pagination;
  return true;
}

function paginate(items, page, pageSize = LEADERBOARD_PAGE_SIZE) {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const start = (currentPage - 1) * pageSize;
  const end = Math.min(start + pageSize, total);
  return {
    items: items.slice(start, end),
    currentPage,
    totalPages,
    total,
    start,
    end
  };
}

function paginationMarkup(target, pageData, itemLabelKey = "leaderboard.pagination.players", disabled = false) {
  if (pageData.totalPages <= 1) return "";
  const first = pageData.total ? pageData.start + 1 : 0;
  const control = (page, label) => {
    const inactive = disabled || page < 1 || page > pageData.totalPages;
    if (target === "tournaments" && !inactive) {
      return `<a class="small-button" href="${catalogPageUrl(page)}" data-app-link data-app-route>${t(label)}</a>`;
    }
    return `<button class="small-button" data-pagination-target="${escapeHtml(target)}" data-pagination-page="${page}" ${inactive ? "disabled" : ""}>${t(label)}</button>`;
  };
  return `
    <div class="pagination-row">
      <div class="pagination-summary">
        ${t("leaderboard.pagination.showing", { first, end: pageData.end, total: pageData.total, label: plural(itemLabelKey, pageData.total) })}
        <span class="pagination-current">${t("leaderboard.pagination.page", { current: pageData.currentPage, total: pageData.totalPages })}</span>
      </div>
      <div class="pagination-actions">
        ${control(pageData.currentPage - 1, "leaderboard.pagination.previous")}
        ${control(pageData.currentPage + 1, "leaderboard.pagination.next")}
      </div>
    </div>
  `;
}

function wirePaginationControls() {
  const loaders = {
    'leaderboard': ['leaderboardPage', loadTop],
    'team-leaderboard': ['teamLeaderboardPage', loadTeamLeaderboard],
    'admin-users': ['adminUsersPage', () => adminUi().loadAdminUsers()],
    'admin-special-users': ['adminSpecialUsersPage', () => adminUi().loadAdminSpecialUsers()],
    'admin-teams': ['adminTeamsPage', () => adminUi().loadAdminTeams()],
    'my-tournaments': ['myTournamentsPage', loadTournaments],
    'admin-tournaments': ['adminTournamentsPage', () => adminUi().loadAdminTournaments()],
    'feedback': ['feedbackPage', loadFeedback],
    'achievements': ['achievementsPage', async () => {}]
  };
  document.querySelectorAll('[data-pagination-target]').forEach(button => {
    button.onclick = async () => {
      const entry = loaders[button.dataset.paginationTarget]; if (!entry) return;
      const old = state[entry[0]]; state[entry[0]] = Number(button.dataset.paginationPage || 1);
      button.disabled = true;
      try { await entry[1](); renderShell(); }
      catch (error) { state[entry[0]] = old; setMessage(error.message, true); button.disabled = false; }
    };
  });
}
function remotePage(items, metadata, fallbackPage) {
  return metadata ? {...metadata,items} : paginate(items,fallbackPage);
}

function renderTop() {
  const content = document.querySelector("[data-content]");
  if (state.leaderboardTab === "users") state.leaderboardTab = "leaderboard";
  const team = state.leaderboardTab === "teams";
  content.innerHTML = `
    ${pageTabs("leaderboard", [
      { id: "leaderboard", label: t("nav.leaderboard") },
      { id: "teams", label: t("nav.playerTeams") }
    ], state.leaderboardTab, { publicTabs: true })}
    ${venueTabs("leaderboard", state.leaderboardVenue)}
    <section class="card panel">
      <div class="panel-header">
        <div>
          <h2>${t(team ? "teams.leaderboard.title" : "leaderboard.title")}</h2>
          <p class="muted">${KTSeasonHistory.hint(team, state.leaderboardVenue)}</p>
        </div>
        <div class="season-picker">${KTSeasonHistory.picker(state.leaderboardSeason, team)}</div>
      </div>
      <div data-season-results>${state.leaderboardSeason ? "" : `
        ${KTSeasonHistory.searchField(t(team ? "teams.field.name" : "leaderboard.users.searchPlaceholderTelegram"),
          team ? state.teamLeaderboardQuery : state.leaderboardQuery)}
        <div data-leaderboard-results>${team ? teamsTable(state.teamLeaderboard) : usersTable(state.users)}</div>
      `}</div>
      <div class="message" data-message></div>
    </section>
  `;
  wirePageTabs();
  wireVenueTabs();
  content.querySelector("[name=leaderboardSeason]").addEventListener("change", async e => {
    state.leaderboardSeason = e.target.value;
    syncAppHash();
    try {
      if (!state.leaderboardSeason) await (team ? loadTeamLeaderboard() : loadTop());
      if (state.view === "top") renderTop();
    } catch (err) { setMessage(err.message, true); }
  });
  if (state.leaderboardSeason) {
    void KTSeasonHistory.board(content.querySelector("[data-season-results]"), state.leaderboardSeason, state.leaderboardVenue, team);
    return;
  }
  wirePaginationControls();
  wireLeaderboardSearch(team);
}

function teamsTable(teams, { admin = false } = {}) {
  if (!admin) {
    const page = remotePage(teams, state.teamLeaderboardPagination, state.teamLeaderboardPage);
    state.teamLeaderboardPage = page.currentPage;
    return KTSeasonHistory.liveTable(page, true, state.teamLeaderboardQuery);
  }
  const pageData = remotePage(teams, state.adminTeamsPagination, state.adminTeamsPage);
  state.adminTeamsPage = pageData.currentPage;
  if (!pageData.total) return `<div class="empty">${t("teams.list.empty")}</div>`;
  const heading = label => `<th>${escapeHtml(t(label))}</th>`;
  return `<div><div class="table-wrap"><table class="data-table admin-teams-table">
    <colgroup><col><col class="table-col-text"><col class="table-col-number"><col span="3" class="table-col-rating"></colgroup>
    <thead><tr>${heading("teams.field.name")}${heading("teams.role.leader")}${heading("teams.members.count")}${heading("teams.rating.combined")}${heading("teams.rating.tts")}${heading("teams.rating.irl")}</tr></thead>
    <tbody>${pageData.items.map(team => `<tr>
      <td><a href="/teams/${escapeHtml(team.slug)}" data-app-link class="text-button player-name-button leaderboard-player-button" data-team-open="${escapeHtml(team.slug)}" title="${escapeHtml(team.name)}">
        <span class="leaderboard-avatar">${avatarMarkup({ name: team.name, avatarData: team.logoData })}</span><span>${escapeHtml(team.name)}</span>
      </a>${team.archivedAt ? `<span class="status">${t("teams.status.archived")}</span>` : ""}</td>
      <td>${escapeHtml(team.leaderName || "—")}</td>
      <td>${team.memberCount ?? 0}</td><td>${team.ratings.combined ?? 1000}</td><td>${team.ratings.tts}</td><td>${team.ratings.irl}</td>
    </tr>`).join("")}</tbody>
  </table></div>${paginationMarkup("admin-teams", pageData, "teams.pagination.teams")}</div>`;
}

function wireTeamLinks() {
  document.querySelectorAll("[data-team-open]").forEach((button) => button.addEventListener("click", () => navigateToPlayerTeam(button.dataset.teamOpen)));
}

function usersTable(users) {
  const page = remotePage(users, state.leaderboardPagination, state.leaderboardPage);
  state.leaderboardPage = page.currentPage;
  if (page.items.some(row => row.games === undefined)) return `<div role="status">${t("common.loading")}</div>`;
  return KTSeasonHistory.liveTable(page, false, state.leaderboardQuery);
}

function wireLeaderboardProfiles() {
  document.querySelectorAll("[data-profile-user]").forEach((button) => {
    onLive(button, "click", async () => {
      try {
        await openPlayerProfile(Number(button.dataset.profileUser));
        if (state.view === "player" || state.view === "profile") window.scrollTo(0, 0);
      } catch (err) {
        setMessage(err.message, true);
      }
    });
  });
}

function rollbackRoundActionState(data) {
  if (data.tournament?.roundDraft) return { canRollback: false };
  const rounds = (data.rounds || []).filter((round) => round.status !== "not_ready" ||
    (data.tournament?.participantMode === "team" && data.tournament?.status === "registration_closed"));
  const round = rounds[rounds.length - 1];
  if (!round) return { canRollback: false };
  const canRollback = data.tournament?.participantMode === "team"
    ? (round.matches || []).length > 0 && (round.matches || []).every((match) =>
      (match.phase !== "completed" || match.resolution) && !(match.games || []).some((link) => ["completed", "pending_confirmation"].includes(link.game?.status) || link.game?.pendingResult)
    )
    : (round.matches || []).length > 0 && (round.matches || []).every((match) =>
    match.isBye || (
      !["pending_confirmation", "completed"].includes(match.status) &&
      !match.pendingResult &&
      !match.result &&
      !match.elo
    )
    );
  return { canRollback, roundNumber: round.roundNumber, roundId: round.id };
}

function nextRoundActionState(data) {
  const tournament = data.tournament || {};
  const rounds = data.rounds || [];
  if (tournament.status !== "in_progress") return { canGenerate: false, message: t("admin.tournament.round.notRunning") };
  if (!rounds.length) return { canGenerate: true, message: "" };

  if (tournament.format === "swiss") {
    const currentRound = rounds[rounds.length - 1];
    const complete = (currentRound.matches || []).length > 0 &&
      (currentRound.matches || []).every((match) => tournament.participantMode === "team" ? match.phase === "completed" : match.status === "completed");
    if (!complete) return { canGenerate: false, message: t("admin.tournament.round.finishSwiss") };
    if (currentRound.roundNumber >= Number(tournament.swissRoundCount || 0)) {
      return { canGenerate: false, message: t("admin.tournament.round.allSwissGenerated") };
    }
    return { canGenerate: true, message: "" };
  }

  const nextRound = rounds.find((round) => round.status === "not_ready");
  if (!nextRound) return { canGenerate: false, message: t("admin.tournament.round.noNextBracket") };
  const previousRound = rounds.find((round) => round.roundNumber === nextRound.roundNumber - 1);
  const previousComplete = previousRound &&
    (previousRound.matches || []).length > 0 &&
    (previousRound.matches || []).every((match) => match.status === "completed");
  if (!previousComplete) return { canGenerate: false, message: t("admin.tournament.round.finishBracket") };
  const nextReady = (nextRound.matches || []).every((match) =>
    match.isBye || (match.participantAId && match.participantBId)
  );
  if (!nextReady) return { canGenerate: false, message: t("admin.tournament.round.waitingForWinners") };
  return { canGenerate: true, message: "" };
}

function tournamentStatsContent(data) {
  if (isPreviousEdition(data.tournament?.startsAt) && !(data.tournamentGames || []).some(g =>
    g.submittedAt && !isPreviousEdition(g.submittedAt))) {
    return `<div class="empty">${adminLabel("Прошлая редакция. Статистика фракций не рассчитывается.", "Previous edition. Faction statistics are unavailable.")}</div>`;
  }
  // Personal results count as soon as confirmed, even while their team match is in progress.
  const games = (data.tournamentGames || []).filter((game) => game.status === "completed" && game.result && countsForTeamStatistics(game));
  const factionPicks = tournamentFactionPicks(data);
  const teams = tournamentKillTeamStats(games, factionPicks.rows);
  const tacOps = tournamentTacOpStats(games);
  return `
    <div class="tournament-stats">
      <dl class="kt-metric-strip">
        ${metricCard(t("tournaments.stats.completedGames"), games.length)}
        ${metricCard(t("tournaments.stats.tacOpsCount"), tacOps.length)}
        ${metricCard(t("tournaments.stats.killTeamsCount"), teams.filter((team) => !team.technical).length)}
        ${metricCard(t("tournaments.field.season"), seasonLabel(data.tournament?.seasonId), true)}
      </dl>
      <div class="tournament-stats-grid">
        ${games.length ? `
          ${tournamentTacOpStatsTable(tacOps)}
        ` : `<div class="empty">${t("tournaments.stats.empty")}</div>`}
        ${tournamentKillTeamStatsTable(teams, factionPicks.hidden)}
      </div>
    </div>
  `;
}

function tournamentFactionPicks(data) {
  const participants = data.tournament?.participantMode === "team"
    ? (data.rosters || []).filter((roster) => roster.status !== "withdrawn")
      .flatMap((roster) => (roster.members || []).filter((member) => !member.endedAt)
        .map((member) => ({ faction: member.factionSnapshot, factions: member.factions, factionHidden: member.factionHidden })))
    : (data.participants || []).filter((participant) => !["withdrawn", "removed"].includes(participant.status));
  // A partial view of the viewer's own roster would misrepresent the tournament's picks.
  if (participants.some((participant) => participant.factionHidden)) return { hidden: true, rows: [] };
  const byFaction = new Map();
  for (const participant of participants) {
    for (const faction of tournamentRegisteredFactions(participant)) {
      if (faction) byFaction.set(faction, (byFaction.get(faction) || 0) + 1);
    }
  }
  return {
    hidden: false,
    rows: [...byFaction].map(([name, picks]) => ({ name, picks }))
      .sort((a, b) => b.picks - a.picks || a.name.localeCompare(b.name))
  };
}

function tournamentTacOpStats(games) {
  return tacOpWinrateSummary(games, { classification: "all", team: "" }, false).rows;
}

function tournamentKillTeamStats(games, picks = []) {
  const byTeam = new Map();
  const rowForFaction = (faction) => {
    const team = faction || t("tournaments.participant.factionMissing");
    const custom = KTCustomKillTeams.parse(team);
    const key = custom ? "studio:" + custom.id : team;
    if (!byTeam.has(key)) {
      byTeam.set(key, {
        key: team,
        name: custom?.name || team,
        picks: 0,
        matches: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        totalVp: 0,
        vpDiff: 0,
        eloDelta: 0
      });
    }
    return byTeam.get(key);
  };
  // Keep picked factions visible even before their first completed game.
  for (const { name, picks: count } of picks) rowForFaction(name).picks += count;
  for (const game of games) {
    const [a, b] = game.players || [];
    if (!a || !b) continue;
    if (game.result?.technical) {
      // A technical win is its own entry in the tournament table. The registered
      // kill teams of both players keep only the games they actually played.
      const [winner, loser] = Number(game.result.winnerId) === Number(a.id) ? [a, b] : [b, a];
      const row = rowForFaction(t("games.result.technical.title"));
      row.technical = true;
      addTournamentStatLine(row, winner, loser, game);
      continue;
    }
    const factionFor = player => {
      const score = game.result?.scores?.[player.id] || {};
      const raw = score.faction || score.killTeam || score.team || player.faction || "";
      return KTCustomKillTeams.parse(raw) ? raw : canonicalKillTeamName(raw);
    };
    addTournamentStatLine(rowForFaction(factionFor(a)), a, b, game);
    addTournamentStatLine(rowForFaction(factionFor(b)), b, a, game);
  }
  return [...byTeam.values()].sort((a, b) =>
    b.wins * 3 + b.draws - (a.wins * 3 + a.draws) ||
    b.vpDiff - a.vpDiff ||
    b.totalVp - a.totalVp ||
    a.name.localeCompare(b.name)
  );
}

function addTournamentStatLine(row, player, opponent, game) {
  const ownScore = game.result?.scores?.[player.id] || {};
  const opponentScore = game.result?.scores?.[opponent.id] || {};
  const ownTotal = Number(ownScore.total || 0);
  const opponentTotal = Number(opponentScore.total || 0);
  row.matches += 1;
  row.totalVp += ownTotal;
  row.vpDiff += ownTotal - opponentTotal;
  row.eloDelta += Number(game.elo?.[player.id]?.delta || 0);
  if (!game.result?.winnerId) row.draws += 1;
  else if (Number(game.result.winnerId) === Number(player.id)) row.wins += 1;
  else row.losses += 1;
}

function tournamentTacOpStatsTable(rows) {
  return `
    <section class="admin-subpanel tournament-stat-table">
      <h4>${t("tournaments.stats.tacOpTableTitle")}</h4>
      <div class="table-wrap">
        <table data-statistics-table="tournament-tac-ops" class="data-table statistics-table" data-tournament-table-kind="tacOps" style="--table-metric-count:5">
          <colgroup><col><col span="5" class="table-col-number"></colgroup>
          <thead>
            <tr>
              <th>${t("op.tac")}</th>
              <th>${t("stats.column.games")}</th>
              <th>${t("stats.column.wins")}</th>
              <th>${t("profile.metric.winRate")}</th>
              <th>${t("stats.column.avgVp")}</th>
              <th>${t("stats.column.avgVpAsPrimary")}</th>
            </tr>
          </thead>
          <tbody>
            ${rows.length ? rows.map((row) => `
              <tr>
                <td>${escapeHtml(row.tacOp)}</td>
                <td>${row.games}</td>
                <td>${row.wins}</td>
                <td>${row.winRate}%</td>
                <td>${row.avgPoints}</td>
                <td>${row.avgPrimaryPoints}</td>
              </tr>
            `).join("") : `<tr><td colspan="6">${t("tournaments.stats.tacOpEmpty")}</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function tournamentKillTeamStatsTable(rows, picksHidden) {
  return `
    <section class="admin-subpanel tournament-stat-table">
      <h4>${t("tournaments.stats.killTeamTableTitle")}</h4>
      <p class="hint">${t(picksHidden ? "tournaments.stats.factionPicksHidden" : "tournaments.stats.factionPicksHint")}</p>
      <div class="table-wrap">
        <table data-statistics-table="tournament-kill-teams" class="data-table statistics-table" data-tournament-table-kind="killTeams" style="--table-metric-count:6">
          <colgroup><col><col span="6" class="table-col-number"></colgroup>
          <thead>
            <tr>
              <th>${t("games.filter.teamLabel")}</th>
              <th>${t("tournaments.stats.factionPicksCount")}</th>
              <th>${t("tournaments.standings.column.wdl")}</th>
              <th>${t("profile.metric.winRate")}</th>
              <th>${t("tournaments.standings.totalVp")}</th>
              <th>${t("tournaments.standings.vpDiff")}</th>
              <th>${t("profile.hero.elo")}</th>
            </tr>
          </thead>
          <tbody>
            ${rows.length ? rows.map((row) => `
              <tr>
                <td>${row.technical ? escapeHtml(row.name) : KTEntityLinks.team(row.key, row.name)}</td>
                <td>${picksHidden ? "—" : row.picks}</td>
                <td>${row.wins}-${row.draws}-${row.losses}</td>
                <td>${row.matches ? `${Math.round((row.wins / row.matches) * 100)}%` : "—"}</td>
                <td>${row.totalVp}</td>
                <td>${signed(row.vpDiff)}</td>
                <td>${signed(row.eloDelta)}</td>
              </tr>
            `).join("") : `<tr><td colspan="7">${t(picksHidden ? "tournaments.stats.factionPicksHidden" : "tournaments.stats.factionPicksEmpty")}</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function tournamentParticipantHasMatch(data, participantId) {
  const id = Number(participantId);
  return (data.rounds || []).some((round) =>
    (round.matches || []).some(
      (match) => Number(match.participantAId) === id || Number(match.participantBId) === id
    )
  );
}

function participantResultPending(data, participantId) {
  return (data.rounds || []).some(round => (round.matches || []).some(match =>
    [match.participantAId, match.participantBId].includes(participantId) && match.status === "pending_confirmation"));
}

function canRemoveTournamentParticipant(data, participant) {
  const tournament = data.tournament || {};
  if (!participant || ["withdrawn", "removed"].includes(participant.status)) return false;
  if (["completed", "cancelled"].includes(tournament.status)) return false;
  if (tournament.status !== "in_progress") return true;
  if (tournament.format === "swiss" && tournament.participantMode !== "team") {
    return !participantResultPending(data, participant.id);
  }
  return participant.status === "pending_placement" && !tournamentParticipantHasMatch(data, participant.id);
}

function availableTournamentUsers(participants = [], { users = state.adminUsers || [], query = "", seatUserId } = {}) {
  const linkedUserIds = new Set(
    participants
      .filter((participant) => participant.userId && !["withdrawn", "removed"].includes(participant.status))
      .map((participant) => participant.userId)
  );
  if (seatUserId) linkedUserIds.add(seatUserId);
  // Opponent search omits the signed-in user, but organizers can also play.
  const me = state.me;
  if (me && userSearchMatches(me.name, query) && !users.some(user => user.id === me.id)) {
    users = [me, ...users];
  }
  return users.filter(user => !linkedUserIds.has(user.id));
}

function participantUserLabel(participant) {
  if (participant.isProxy) return t("admin.tournament.participants.proxyLabel");
  if (!participant.userId) return t("admin.tournament.participants.unregistered");
  return participant.user?.name
    ? t("admin.tournament.participants.tgtvUser", { name: participant.user.name })
    : t("admin.tournament.participants.tgtvUserId", { id: participant.userId });
}

function tournamentRulesValue(tournament) {
  return tournament.rulesSummary || tournament.description || "";
}

function tournamentTiebreakerSelects(selected = [], disabled = "") {
  const order = Array.isArray(selected) ? selected.slice(0, 4) : [];
  return `
    <div class="tiebreaker-rank-list" style="--tiebreaker-columns:4">
      ${[0, 1, 2, 3].map((index) => {
        const value = order[index] || "";
        return `
          <label class="tiebreaker-rank-field">
            <span>${t("admin.tournament.tiebreaker.priority", { index: index + 1 })}</span>
            <select data-tournament-tiebreaker-select ${disabled}>
              <option value="">${t("admin.tournament.tiebreaker.none")}</option>
              ${standingsTiebreakerOptions.map((item) => `
                <option value="${item.key}" ${item.key === value ? "selected" : ""}>${escapeHtml(t(item.labelKey))}</option>
              `).join("")}
            </select>
          </label>
        `;
      }).join("")}
    </div>
  `;
}

function tournamentIndividualTiebreakerFields(tournament, disabled = "") {
  const order = tournament.tiebreakerOrder ?? (tournament.id ? [] : TGTVTournamentResults.defaultIndividualTiebreakers);
  const custom = order.length > 0;
  return `<div class="tournament-tiebreakers" data-standings-tiebreakers data-tiebreaker-locked="${disabled ? '1' : '0'}">
    ${tournamentTiebreakerHeading()}
    <label class="checkbox-line"><input type="checkbox" name="customIndividualTiebreakers" ${custom ? 'checked' : ''} ${disabled}> <span>${t('classic.customOrder')}</span></label>
    ${tournamentTiebreakerSelects(order, disabled)}
    <p class="field-help">${t('admin.tournament.tiebreaker.individualHint')}</p>
  </div>`;
}

function tournamentTiebreakerHeading() {
  return `
    <div class="tournament-tiebreaker-heading">
      <span class="muted">${t("admin.tournament.tiebreaker.heading")}</span>
      <button class="info-icon-button" type="button" data-tournament-tiebreaker-help-open aria-label="${t("admin.tournament.tiebreaker.explainAria")}" title="${t("admin.tournament.tiebreaker.explainTitle")}">!</button>
    </div>
    <dialog class="tiebreaker-help-dialog" data-tournament-tiebreaker-help>
      <div class="tiebreaker-help-content">
        <div class="tiebreaker-help-header">
          <div>
            <h3>${t("admin.tournament.tiebreaker.heading")}</h3>
            <p>${t("admin.tournament.tiebreaker.explainBody")}</p>
          </div>
          <button class="dialog-close-button" type="button" data-tournament-tiebreaker-help-close aria-label="${t("common.close")}">&times;</button>
        </div>
        <dl class="tiebreaker-help-list">
          ${standingsTiebreakerOptions.map((item) => `
            <div>
              <dt>${escapeHtml(t(item.labelKey))}</dt>
              <dd>${escapeHtml(t(item.descriptionKey))}</dd>
            </div>
          `).join("")}
        </dl>
      </div>
    </dialog>
  `;
}

function tournamentStatusClass(status) {
  if (status === "completed") return "completed";
  if (["registration_open", "in_progress"].includes(status)) return "open";
  if (["registration_closed", "draft"].includes(status)) return "pending";
  return "";
}

function tournamentPublicUrl(tournament) {
  return `${window.location.origin}${tournamentPublicPath(tournament.slug || "")}`;
}

function datetimeLocalValue(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const offsetMs = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function datetimeLocalToIso(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return date.toISOString();
}

let rosterProfileRequestId = 0;

async function openRosterProfile(rosterId, { navigate = true } = {}) {
  if (navigate && state.publicTournamentDetail?.management && state.me && canManageTournamentUi(state.publicTournamentDetail.tournament) &&
      tournamentSlugFromLocation() === state.publicTournamentDetail.tournament.slug) state.administrationContext = true;
  const id = Number(rosterId);
  const requestId = ++rosterProfileRequestId;
  stopTeamPairingPoll();
  leavePublicTournamentRoute();
  state.view = "roster";
  state.selectedRosterId = id;
  state.rosterProfile = null;
  state.rosterProfileError = "";
  if (navigate) syncAppHash();
  renderShell();
  const isCurrent = () => requestId === rosterProfileRequestId && state.view === "roster"
    && appRouteFromHash()?.selectedRosterId === id && !playerTeamSlugFromLocation();
  try {
    if (!Number.isSafeInteger(id) || id < 1) throw new Error(t("teams.roster.notFound"));
    const data = await api(`/api/rosters/${id}`);
    if (!isCurrent()) return;
    state.rosterProfile = data;
  } catch (err) {
    if (!isCurrent() && id > 0) return;
    state.rosterProfileError = err.message;
  }
  renderRosterProfile();
}

function wireRosterLinks(root = document) {
  root.querySelectorAll("[data-roster-profile-link]").forEach((button) => {
    onLive(button, "click", () => openRosterProfile(button.dataset.rosterProfileLink));
  });
}

function rosterMatchHistoryMarkup(data) {
  const original = [...(data.teamMatches || [])].sort((a, b) => b.roundNumber - a.roundNumber || b.id - a.id);
  const matches = original;
  if (!matches.length) return `<div class="empty">${t("teams.roster.noMatches")}</div>`;
  return matches.map((match) => {
    const status = data.tournament.status === "registration_closed" ? t("admin.roundSetup.awaitingStart")
      : match.resolution === "bye" ? t("teams.pairing.bye")
      : match.resolution === "forfeit" ? t("teams.pairing.forfeit") : teamPairingPhaseLabel(match);
    const score = match.phase === "completed"
      ? teamMatchScoreLabel(match) : "";
    return `<article class="row-card team-match-card" data-roster-history-match="${match.id}">
      <div class="row-main"><p class="profile-label">${t("notifications.round", { number: match.roundNumber })}</p>
        <h3>${teamRosterLabel(match.rosterA)}${match.rosterB ? ` vs ${teamRosterLabel(match.rosterB)}` : ""}</h3>
        <p class="row-meta">${escapeHtml([match.lineNumber ? t("classic.line", { number: match.lineNumber }) : "", status, score].filter(Boolean).join(" · "))}</p>
        ${teamMatchGamesMarkup(match, { readOnly: true })}
      </div>
      <div class="row-actions"><a href="/tournament#/team-matches/${match.id}" data-app-link class="small-button" data-team-pairing-open="${match.id}">${t("games.detail.teamMatch")}</a></div>
    </article>`;
  }).join("");
}

function renderRosterProfile() {
  const content = document.querySelector("[data-content]") || app;
  if (!content) return;
  const data = state.rosterProfile;
  if (!data) {
    content.innerHTML = `<section class="card panel"><button class="ghost-button" data-roster-back>${t("common.back")}</button><p class="${state.rosterProfileError ? "message error" : "loading"}">${escapeHtml(state.rosterProfileError || t("common.loading"))}</p></section>`;
    content.querySelector("[data-roster-back]").addEventListener("click", () => navigateBack("/tournaments"));
    return;
  }
  const { roster, tournament, standing = {} } = data;
  const metrics = [
    [t("teams.roster.place"), standing.rank ?? "—"],
    [t(usesIndividualTeamPoints(tournament) ? "classic.playerTp" : "teams.tournament.ttp"), standing.teamTournamentPoints ?? 0],
    [t("tournaments.standings.column.wdl"), `${standing.wins ?? 0}-${standing.draws ?? 0}-${standing.losses ?? 0}`],
    [t("teams.tournament.individualWins"), standing.individualWins ?? 0],
    [t("teams.tournament.totalVp"), standing.totalVp ?? 0],
    [t("teams.tournament.tac"), standing.tacOpPoints ?? 0]
  ];
  const members = [...(roster.members || [])].sort((a, b) => Boolean(a.endedAt) - Boolean(b.endedAt) || a.slot - b.slot);
  content.innerHTML = `<div class="roster-profile-page">
    <section class="card panel">
      <div class="panel-header"><div class="roster-heading">${rosterTeamLogoMarkup(roster)}<div><p class="profile-label">${t("teams.tournament.roster")} · ${escapeHtml(tournament.name)}</p>
        <h2>${escapeHtml(roster.name)}</h2>
        <p class="muted">${rosterTeamLinkMarkup(roster)} · ${escapeHtml(teamRosterStatusLabel(roster.status))} · ${t("teams.roster.seed", { seed: roster.seed || "—" })}</p>
      </div></div><div class="row-actions">
        <button class="ghost-button" data-roster-back>${t("common.back")}</button>
        <button class="small-button" data-roster-tournament>${t("teams.pairing.openTournament")}</button>
        ${(data.viewer?.canRename && (state.administrationContext || data.viewer.isCaptain || data.viewer.isTeamLeader)) ? `<button class="small-button" data-roster-rename>${t("teams.roster.rename")}</button>` : ""}
        ${canEditTeamRosterDetails(data, roster) ? `<button class="small-button" data-roster-details-edit="${roster.id}">${t("teams.roster.editDetails")}</button>` : ""}
        ${roster.team?.slug ? `<a href="/teams/${escapeHtml(roster.team.slug)}" data-app-link class="small-button" data-team-profile-link="${escapeHtml(roster.team.slug)}">${t("teams.roster.openTeam")}</a>` : ""}
      </div></div>
      <dl class="kt-metric-strip">${metrics.map(([label, value]) => metricCard(label, value)).join("")}</dl>
    </section>
    <section class="card panel"><h3>${t("teams.roster.players")}</h3><div class="list">${members.map((member) => `<div class="row-card"><div class="row-main">
      <div class="row-title">${tournamentParticipantProfileLink({ ...member, displayName: member.displayNameSnapshot })}${member.userId && member.userId === roster.captainUserId && !member.endedAt ? ` · ${t("teams.role.captain")}` : ""}</div>
      <div class="row-meta">${tournamentFactionsMarkup(member)}${member.endedAt ? ` · ${t("teams.roster.formerPlayer")} · ${fmtDate(member.endedAt)}` : ""}</div>
    </div></div>`).join("")}</div></section>
    <section class="card panel"><h3>${t("teams.roster.matchHistory")}</h3><div class="list">${rosterMatchHistoryMarkup(data)}</div></section>
    <div class="message" data-message></div>
  </div>`;
  content.querySelector("[data-roster-back]").addEventListener("click", () => navigateBack(state.administrationContext ? `/tournament#/administration/tournaments/admin/${tournament.id}` : tournamentPublicPath(tournament.slug), { tournamentTab: "standings" }));
  content.querySelector("[data-roster-tournament]").addEventListener("click", () => navigateToPublicTournament(tournament.slug, { tab: "standings" }));
  content.querySelector("[data-roster-rename]")?.addEventListener("click", () => openRosterNameEditor(data));
  wireTeamRosterDetailsControls(data, { roster: true });
  wireTeamTournamentControls(data, { roster: true });
  wireLeaderboardProfiles();
}

function openRosterNameEditor(data) {
  if (!data.viewer?.canRename || !(state.administrationContext || data.viewer.isCaptain || data.viewer.isTeamLeader)) return;
  const { roster, tournament } = data;
  const dialog = document.createElement("dialog");
  dialog.className = "tiebreaker-help-dialog";
  dialog.setAttribute("aria-labelledby", "roster-rename-title");
  dialog.innerHTML = `<form class="tiebreaker-help-content" data-roster-rename-form>
    <div class="tiebreaker-help-header"><h3 id="roster-rename-title">${t("teams.roster.rename")}</h3><button class="dialog-close-button" type="button" data-roster-rename-close aria-label="${t("common.close")}">&times;</button></div>
    <div class="field"><label for="roster-rename-name">${t("teams.tournament.rosterName")}</label><input id="roster-rename-name" name="name" minlength="2" maxlength="80" value="${escapeHtml(roster.name)}" required></div>
    <div class="message error" data-roster-rename-message role="alert" hidden></div>
    <div class="row-actions"><button class="small-button" type="button" data-roster-rename-cancel>${t("common.cancel")}</button><button class="primary-button" type="submit">${t("common.save")}</button></div>
  </form>`;
  document.body.appendChild(dialog);
  const close = () => { dialog.close(); dialog.remove(); };
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  dialog.querySelector("[data-roster-rename-close]").addEventListener("click", close);
  dialog.querySelector("[data-roster-rename-cancel]").addEventListener("click", close);
  const form = dialog.querySelector("[data-roster-rename-form]");
  const message = form.querySelector("[data-roster-rename-message]");
  const submit = form.querySelector('[type="submit"]');
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    message.hidden = true;
    try {
      await api(`/api/tournaments/${tournament.id}/rosters/${roster.id}`, { method: "PATCH", body: { name: form.elements.name.value.trim(), expectedRoster: { name: roster.name } } });
      if (state.publicTournamentDetail?.tournament?.id === tournament.id) state.publicTournamentDetail = null;
      if (state.teamProfile?.team?.id === roster.teamId) state.teamProfile = null;
      close();
      if (state.view === "roster" && state.selectedRosterId === roster.id) await openRosterProfile(roster.id, { navigate: false });
    } catch (err) {
      message.textContent = err.message;
      message.hidden = false;
      submit.disabled = false;
    }
  });
  dialog.showModal();
  form.elements.name.focus();
  form.elements.name.select();
}

function rosterTeamLinkMarkup(roster) {
  const name = escapeHtml(roster.team?.name || roster.teamNameSnapshot || "");
  const slug = roster.team?.slug;
  return slug ? `<a class="text-link-button inline-profile-link" href="${escapeHtml(playerTeamPublicPath(slug))}" data-team-profile-link="${escapeHtml(slug)}">${name}</a>` : name;
}

function rosterTeamLogoMarkup(roster) {
  const name = roster.team?.name || roster.teamNameSnapshot || "";
  const logo = roster.team && Object.hasOwn(roster.team, "logoData") ? roster.team.logoData : roster.teamLogoSnapshot;
  return logo
    ? `<img class="roster-team-logo" src="${escapeHtml(logo)}" alt="${escapeHtml(t("teams.logoAlt", { name }))}" loading="lazy">`
    : `<span class="roster-team-logo roster-team-initials" aria-hidden="true">${escapeHtml(name.slice(0, 2).toUpperCase() || "?")}</span>`;
}

function teamRosterLabel(roster, fallback = t("teams.tournament.rosterFallback")) {
  if (!roster) return escapeHtml(fallback);
  const label = escapeHtml(roster.name || roster.teamNameSnapshot || fallback);
  return roster.id
    ? `<a href="/tournament#/rosters/${roster.id}" data-app-link class="text-link-button inline-profile-link" data-roster-profile-link="${roster.id}">${label}</a>`
    : label;
}

function teamRosterStatusLabel(status) {
  const key = {
    registered: "teams.roster.status.registered",
    incomplete: "teams.roster.status.incomplete",
    active: "teams.roster.status.active",
    withdrawn: "teams.roster.status.withdrawn",
    finished: "teams.roster.status.finished"
  }[status];
  return key ? t(key) : String(status || "");
}

function canEditTeamRosterDetails(data, roster) {
  return Boolean((data.viewer?.canEditDetails ?? canManageTournamentParticipants(data))
    && !roster.isReserve && !["withdrawn", "finished"].includes(roster.status)
    && !["completed", "cancelled"].includes(data.tournament?.status));
}

function wireTeamRosterDetailsControls(data, options = {}) {
  document.querySelectorAll("[data-roster-details-edit]").forEach((button) => {
    onLive(button, "click", () => {
      const roster = (data.rosters || [data.roster]).find((item) => item?.id === Number(button.dataset.rosterDetailsEdit));
      if (roster) openTeamRosterDetailsEditor(data, roster, options);
    });
  });
}

function openTeamRosterDetailsEditor(data, roster, options = {}) {
  if (!canEditTeamRosterDetails(data, roster)) return;
  const members = activeRosterMembersForUi(roster).slice().sort((a, b) => a.slot - b.slot);
  const captains = members.filter((member) => member.userId && !member.isProxy);
  const canAppoint = roster.captainUserId || data.viewer?.canAppointCaptain || data.tournament.viewer?.canFinish;
  const dialog = document.createElement("dialog");
  dialog.className = "tiebreaker-help-dialog team-roster-editor-dialog";
  dialog.setAttribute("aria-labelledby", "roster-details-title");
  dialog.innerHTML = `<form class="tiebreaker-help-content" data-roster-details-form>
    <div class="tiebreaker-help-header"><div><h3 id="roster-details-title">${t("teams.roster.editDetails")}</h3><p>${escapeHtml(roster.name)}</p></div><button class="dialog-close-button" type="button" data-roster-details-close aria-label="${t("common.close")}">&times;</button></div>
    <div class="field"><label for="roster-details-captain">${t("teams.tournament.captain")}</label>
      <select id="roster-details-captain" name="captainUserId" data-user-search ${canAppoint && captains.length ? "" : "disabled"}>
        ${!roster.captainUserId && captains.length ? `<option value="">${t("teams.tournament.noCaptain")}</option>` : ""}
        ${captains.length ? captains.map((member) => `<option value="${member.userId}" ${member.userId === roster.captainUserId ? "selected" : ""}>${escapeHtml(member.displayNameSnapshot)}</option>`).join("") : `<option value="">${t("teams.tournament.noCaptain")}</option>`}
      </select>
    </div>
    <div class="team-roster-member-grid">${members.map((member) => `<div class="team-roster-player-row">
      <div class="field"><label>${t("teams.tournament.player", { number: member.slot })}</label><strong>${KTEntityLinks.player(member, member.displayNameSnapshot, { newTab: true })}</strong></div>
      <div>${tournamentFactionFields(data.tournament, `roster-details-faction-${member.id}`, member, { optional: member.isProxy })}</div>
    </div>`).join("")}</div>
    <div class="message error" data-roster-details-message role="alert" hidden></div>
    <div class="row-actions"><button class="small-button" type="button" data-roster-details-cancel>${t("common.cancel")}</button><button class="primary-button" type="submit">${t("common.save")}</button></div>
  </form>`;
  document.body.appendChild(dialog);
  const close = () => { dialog.close(); dialog.remove(); };
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  dialog.querySelector("[data-roster-details-close]").addEventListener("click", close);
  dialog.querySelector("[data-roster-details-cancel]").addEventListener("click", close);
  const form = dialog.querySelector("[data-roster-details-form]");
  const message = form.querySelector("[data-roster-details-message]");
  const submit = form.querySelector('[type="submit"]');
  wireComboFields(form);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    message.hidden = true;
    try {
      await api(`/api/tournaments/${data.tournament.id}/rosters/${roster.id}`, { method: "PATCH", body: rosterEditPatch(roster, {
        ...(canAppoint && form.elements.captainUserId.value ? { captainUserId: Number(form.elements.captainUserId.value) } : {}),
        memberFactions: members.map(member => ({ memberId: member.id, factions: factionsFromForm(form, `roster-details-faction-${member.id}`) }))
      }) });
      if (state.publicTournamentDetail?.tournament?.id === data.tournament.id) state.publicTournamentDetail = null;
      if (state.teamProfile?.team?.id === roster.teamId) state.teamProfile = null;
      close();
      if (options.roster) await openRosterProfile(roster.id, { navigate: false });
      else await refreshTeamTournamentUi(data, options);
    } catch (err) {
      message.textContent = err.message;
      message.hidden = false;
      submit.disabled = false;
    }
  });
  dialog.showModal();
}

function publicTeamRostersList(rosters, data) {
  if (!rosters.length) return `<div class="empty">${t("teams.tournament.rostersEmpty")}</div>`;
  return `<div class="list public-team-rosters">${rosters.map((roster) => `
    <div class="row-card">
      <div class="row-main">
        <div class="roster-heading roster-heading-compact">${rosterTeamLogoMarkup(roster)}<div>
          <div class="row-title">${teamRosterLabel(roster)}</div>
          <div class="row-meta">${rosterTeamLinkMarkup(roster)} · ${escapeHtml(teamRosterStatusLabel(roster.status))}</div>
        </div></div>
        <div class="team-roster-members">${activeRosterMembersForUi(roster).slice().sort((a, b) => a.slot - b.slot).map((member) => `
          <span>${tournamentParticipantProfileLink({ ...member, displayName: member.displayNameSnapshot })} · ${tournamentFactionsMarkup(member)}${member.userId && member.userId === roster.captainUserId ? ` · ${t("teams.role.captain")}` : ""}</span>
        `).join("")}</div>
      </div>
      ${canEditTeamRosterDetails(data, roster) ? `<div class="row-actions"><button class="small-button" data-roster-details-edit="${roster.id}">${t("teams.roster.editDetails")}</button></div>` : ""}
    </div>
  `).join("")}</div>`;
}

const teamTiebreakerColumns = {
  individual_wins: ["individualWins", "classic.individual_wins"],
  vp_diff: ["vpDiff", "classic.vp_diff"],
  total_primary: ["totalPrimary", "tiebreaker.totalPrimary.label"],
  total_vp: ["totalVp", "classic.total_vp"],
  strength_of_schedule: ["strengthOfSchedule", "doubles.sos"],
  tac_op: ['tacOpPoints','teams.tournament.tac']
};
const doublesTiebreakerDefaults = ["strength_of_schedule", "total_vp"];
const teamTiebreakerDefaults = ["individual_wins", "vp_diff", "total_vp"];

function doublesStandingsHint() {
  return adminLabel(
    "За победу игрок получает 2 ТП, за ничью 1, за поражение 0. Команда с большим суммарным VP получает ещё 1 ТП.",
    "A player earns 2 TP for a win, 1 for a draw and 0 for a loss. The team with more total VP earns 1 extra TP."
  );
}

function teamTournamentSettingsFields(tournament = {}, disabled = "") {
  return `<section class="team-tournament-settings" data-team-mode-field ${tournament.participantMode === "team" ? "" : "hidden"}>
    <p class="field-help" data-doubles-settings ${tournament.pairingType === "doubles" ? "" : "hidden"}>${t("doubles.manualHint")}</p>
    <div data-team-classic-settings ${tournament.pairingType === "doubles" ? "hidden" : ""}>
    <div class="team-tournament-setting">
      <label class="checkbox-line"><input type="checkbox" name="captainPairingEnabled" ${tournament.captainPairingEnabled !== false ? "checked" : ""} ${disabled}> <span>${t("classic.captainPairing")}</span></label>
      <p class="field-help">${t("classic.manualHint")}</p>
    </div>
    </div>
  </section>`;
}

function teamTournamentTiebreakerFields(tournament, disabled = "") {
  if (tournament.pairingType === 'wtc_doubles') return `<div class="tournament-tiebreakers" data-standings-tiebreakers data-tiebreaker-fixed="1">
    <div class="tournament-tiebreaker-heading"><span class="muted">${t('classic.tiebreakers')}</span></div>
    <label class="checkbox-line"><input type="checkbox" name="customTeamTiebreakers" checked disabled> <span>${t('classic.customOrder')}</span></label>
    <div class="tiebreaker-rank-list team-tiebreaker-rank-list" style="--tiebreaker-columns:3" data-wtc-doubles-tiebreakers>
      ${['Wins', 'SOS', 'VP + Tac Op'].map((label, index) => `<label class="tiebreaker-rank-field">
        <span>${t('admin.tournament.tiebreaker.priority', { index: index + 1 })}</span>
        <select name="teamTiebreaker-${index}" disabled aria-readonly="true"><option selected>${label}</option></select>
      </label>`).join('')}
    </div>
    <p class="field-help">${t('wtcDoubles.fixedOrderHint')}</p>
  </div>`;
  const doubles = tournament.pairingType === "doubles";
  const defaults = doubles ? doublesTiebreakerDefaults : teamTiebreakerDefaults;
  const choices = [...defaults, "total_primary"];
  const custom = tournament.teamTiebreakerOrder != null || !tournament.id;
  const order = tournament.teamTiebreakerOrder ?? defaults;
  return `<div class="tournament-tiebreakers" data-standings-tiebreakers data-tiebreaker-locked="${disabled ? '1' : '0'}">
      <div class="tournament-tiebreaker-heading"><span class="muted">${t("classic.tiebreakers")}</span></div>
      <label class="checkbox-line"><input type="checkbox" name="customTeamTiebreakers" ${custom ? "checked" : ""} ${disabled}> <span>${t("classic.customOrder")}</span></label>
      <div class="tiebreaker-rank-list team-tiebreaker-rank-list" style="--tiebreaker-columns:${choices.length}">${choices.map((_, index) => `<label class="tiebreaker-rank-field">
        <span>${t("admin.tournament.tiebreaker.priority", { index: index + 1 })}</span>
        <select name="teamTiebreaker-${index}" ${disabled}>
          <option value="">${t("admin.tournament.tiebreaker.none")}</option>
          ${choices.map(key => `<option value="${key}" ${order[index] === key ? "selected" : ""}>${t(teamTiebreakerColumns[key][1])}</option>`).join("")}
        </select>
      </label>`).join("")}</div>
      <p class="field-help">${doubles
        ? adminLabel("При стандартном порядке после ТП сравниваются SOS и суммарный VP.",
          "The default order compares SOS and total VP after TP.")
        : t("classic.legacyOrder")}</p>
    </div>`;
}

function teamMatchScoreLabel(match) {
  if (usesIndividualTeamPoints(match)) {
    return `${match.teamTournamentPointsA ?? 0}:${match.teamTournamentPointsB ?? 0} ${t("classic.tp")}`;
  }
  const points = `${match.teamTournamentPointsA ?? 0}:${match.teamTournamentPointsB ?? 0} TTP`;
  return `${points} · ${match.teamGamePointsA}:${match.teamGamePointsB} GP`;
}

function syncCaptainMatchupChoices(form, changed) {
  for (const side of ["a", "b"]) {
    const players = [...form.querySelectorAll(`select[name^="player-${side}-"]`)];
    if (changed?.value && players.includes(changed)) {
      const previousSlot = players.find(slot => slot !== changed && slot.value === changed.value);
      if (previousSlot) previousSlot.value = changed.dataset.previousPlayer || "";
    }
    for (const slot of players) slot.dataset.previousPlayer = slot.value;
  }

  if (Number(form.dataset.pairingSize) === 2 || form.dataset.wtcDoubles) {
    for (const prefix of ["table-", "mission-"]) {
      const fields = [...form.querySelectorAll(`select[name^="${prefix}"]`)];
      for (const field of fields) {
        for (const option of field.options) {
          option.disabled = Boolean(option.value && fields.some(other => other !== field && other.value === option.value));
        }
      }
    }
  }
}

function teamManualPairingForm(match) {
  const members = roster => (roster?.members || []).filter(member => !member.endedAt && (member.userId || member.isProxy));
  const select = (name, values, label, selectedIndex) => `<label>${escapeHtml(label)}<select name="${name}" required>${teamSizeFor(match) === 2 ? `<option value="">${t("games.result.notSelected")}</option>` : ""}${values.map((value,index) => `<option value="${escapeHtml(value.value)}" ${index === selectedIndex ? "selected" : ""}>${escapeHtml(value.label)}</option>`).join("")}</select></label>`;
  const players = roster => members(roster).map(member => ({ value: member.id, label: teamPairingMemberLabel(member) }));
  const tables = (match.tables || teamTournamentTables(match.tournamentId)).filter(table => match.tableIds.includes(table.id)).map(table => ({ value: table.id, label: tableLabel(table) }));
  return `<form data-team-pairing-form="manual" data-pairing-size="${teamSizeFor(match)}" data-team-match-id="${match.id}" class="team-manual-pairing"><h4>${t(match.pairingType === "wtc_doubles" ? "wtcDoubles.manual" : match.pairingType === "doubles" ? "doubles.manual" : "classic.manual")}</h4>
    ${match.pairingType === "wtc_doubles" ? `<p class="field-help">${t("wtcDoubles.manualHint")}</p>` : match.pairingType === "doubles" ? `<p class="field-help">${t("doubles.pairingRules")}</p>` : ""}
    ${Array.from({ length: teamSizeFor(match) }, (_, index) => `<fieldset class="grid-2"><legend>${t("teams.pairing.game", { number: index+1 })}</legend>
      ${select(`player-a-${index}`, players(match.rosterA), t("classic.playerA"), index)}
      ${select(`player-b-${index}`, players(match.rosterB), t("classic.playerB"), index)}
      ${select(`table-${index}`, tables, t("classic.table"), index)}
      ${select(`mission-${index}`, (match.missions || []).map(m => ({ value: m.critOp, label: m.critOp })), t("classic.mission", { number: index+1 }), index)}
    </fieldset>`).join("")}<button type="submit" class="primary-button">${t("classic.savePairs")}</button></form>`;
}

function teamTournamentStandingsContent(data) {
  const tabs = state.teamTournamentStandingsTabs ||= {};
  const id = data.tournament.id;
  const active = tabs[id] === "individual" ? "individual" : "team";
  tabs[id] = active;
  return `<div class="tabs tournament-info-tabs team-standings-tabs" role="tablist" aria-label="${t("tournaments.tab.standings")}">
    ${["team", "individual"].map(tab => `<button type="button" class="tab ${active === tab ? "active" : ""}" data-team-standings-tab="${tab}" role="tab" aria-selected="${active === tab}" id="team-standings-tab-${id}-${tab}" aria-controls="team-standings-panel-${id}">${t(tab === "team" ? "teams.tournament.teamStandings" : "teams.tournament.individualStandings")}</button>`).join("")}
    </div>
    <div role="tabpanel" id="team-standings-panel-${id}" aria-labelledby="team-standings-tab-${id}-${active}">
      ${active === "individual" ? teamIndividualStandingsTable(data) : teamStandingsTable(data)}
    </div>`;
}

function teamIndividualStandingsTable(data) {
  const rows = data.individualStandings || [];
  const rosters = new Map((data.rosters || []).map(roster => [roster.id, roster]));
  const rosterLinks = row => {
    // IDs and labels in the standings are sorted independently.
    const teams = (row.rosterIds || []).map(id => rosters.get(id)).filter(Boolean);
    if (!teams.length || teams.length !== row.rosterIds.length) return escapeHtml((row.rosterNames || []).join(" · ") || "—");
    const name = roster => roster.name || roster.teamNameSnapshot || roster.team?.name || "—";
    return teams.sort((a, b) => name(a).localeCompare(name(b))).map(roster => teamRosterLabel(roster, name(roster))).join(" · ");
  };
  const hint = `<p class="field-help">${t("teams.tournament.individualStandingsHint")}</p>`;
  if (!rows.length) return `${hint}<div class="empty">${t("teams.tournament.individualStandingsEmpty")}</div>`;
  return `${hint}<div class="table-wrap">
    <table data-statistics-table="team-personal-standings" class="data-table team-individual-standings-table" style="--table-metric-count:5">
      <colgroup><col class="table-col-rank"><col><col class="table-col-text"><col span="5" class="table-col-number"></colgroup>
      <thead><tr><th class="rank">#</th><th>${t("tournaments.player.fallback")}</th><th>${t("teams.tournament.roster")}</th><th>${t("teams.tournament.individualGames")}</th><th>${t("tournaments.standings.column.tp")}</th><th>${t("teams.tournament.individualGp")}</th><th>${t("teams.tournament.individualDiff")}</th><th>${t("tournaments.standings.column.wdl")}</th></tr></thead>
      <tbody>${rows.map(row => `<tr><td class="rank">${row.rank}</td><td>${tournamentParticipantProfileLink({ ...row, displayName: row.name }, t("tournaments.player.fallback"))}</td><td>${rosterLinks(row)}</td><td>${row.gamesPlayed ?? 0}</td><td>${row.matchPoints ?? 0}</td><td>${row.totalGp ?? 0}</td><td>${row.gpDiff ?? 0}</td><td>${row.wins ?? 0}-${row.draws ?? 0}-${row.losses ?? 0}</td></tr>`).join("")}</tbody>
    </table>
  </div>`;
}

function teamStandingsTable(data) {
  const source = Array.isArray(data.tournament?.finalResults) && data.tournament.finalResults.length
    ? data.tournament.finalResults
    : data.standings || [];
  const rosters = new Map((data.rosters || []).map((roster) => [roster.id, roster]));
  const order = data.tournament?.pairingType === 'wtc_doubles' ? ['individual_wins','strength_of_schedule','total_vp','tac_op'] : data.tournament?.teamTiebreakerOrder ??
    (data.tournament?.pairingType === "doubles" ? doublesTiebreakerDefaults : null);
  const teamColumns = order
    ? order.map(key => teamTiebreakerColumns[key])
    : [["individualWins", "teams.tournament.individualWins"], ["totalVp", "teams.tournament.totalVp"], ["tacOpPoints", "teams.tournament.tac"]];
  if (data.tournament?.pairingType === "sword_shield_classic") {
    for (const column of [["individualWins", "classic.individual_wins"], ["vpDiff", "classic.vp_diff"],
      ["totalVp", "classic.total_vp"], ["tacOpPoints", "teams.tournament.tac"]]) {
      if (!teamColumns.some(([key]) => key === column[0])) teamColumns.push(column);
    }
  }
  if (!source.length) return `<div class="empty">${t("teams.tournament.standingsEmpty")}</div>`;
  return `
    <div class="table-wrap">
      <table data-statistics-table="team-standings" class="data-table team-standings-table" style="--table-metric-count:${2 + teamColumns.length}">
        <colgroup><col class="table-col-rank"><col><col span="${2 + teamColumns.length}" class="table-col-number"></colgroup>
        <thead><tr><th class="rank">#</th><th>${t("teams.tournament.roster")}</th><th>${t(usesIndividualTeamPoints(data.tournament) ? "classic.playerTp" : "teams.tournament.ttp")}</th>${teamColumns.map(([, label]) => `<th>${t(label)}</th>`).join("")}<th>${t("tournaments.standings.column.wdl")}</th></tr></thead>
        <tbody>${source.map((row) => {
          const roster = rosters.get(Number(row.rosterId || row.roster?.id));
          return `<tr><td class="rank">${row.rank}</td><td>${teamRosterLabel(roster)}</td><td>${row.teamTournamentPoints ?? 0}</td>${teamColumns.map(([key]) => { const value = row[key] ?? data.standings?.find(item => item.rosterId === row.rosterId)?.[key] ?? 0; return `<td>${key === 'strengthOfSchedule' && data.tournament?.pairingType === 'wtc_doubles' ? Number(value).toFixed(2) : value}</td>`; }).join("")}<td>${row.wins ?? 0}-${row.draws ?? 0}-${row.losses ?? 0}</td></tr>`;
        }).join("")}</tbody>
      </table>
    </div>`;
}

function teamPairingPhaseLabel(match) {
  if (match.captainPairingEnabled === false && match.phase === "environment_selection") return t(match.pairingType === "wtc_doubles" ? "wtcDoubles.manual" : match.pairingType === "doubles" ? "doubles.manual" : "classic.manual");
  if (match.pairingType === "sword_shield_classic" && match.phase === "awaiting_roll") return t("classic.initiative");
  return teamMatchPhaseLabel(match.phase);
}

function teamMatchPhaseLabel(phase) {
  const key = {
    awaiting_roll: "teams.pairing.phase.awaitingRoll",
    mission_ban: "teams.pairing.phase.ban",
    shield_selection: "teams.pairing.phase.shield",
    sword_selection: "teams.pairing.phase.sword",
    environment_selection: "teams.pairing.phase.environment",
    in_progress: "teams.pairing.phase.inProgress",
    completed: "teams.pairing.phase.completed"
  }[phase];
  return key ? t(key) : String(phase || "");
}

function teamPairingMemberLabel(member) {
  if (!member) return t("tournaments.player.fallback");
  const name = member.displayNameSnapshot || t("tournaments.player.fallback");
  const faction = tournamentFactionsLabel(member);
  return `${name} (${faction})`;
}

function teamPairingMemberMarkup(member) {
  if (!member) return escapeHtml(t("tournaments.player.fallback"));
  const name = KTEntityLinks.player(member, member.displayNameSnapshot || t("tournaments.player.fallback"));
  return `${name} (${tournamentFactionsMarkup(member)})`;
}

function teamRosterMemberLabel(roster, memberId, links = false) {
  const member = (roster?.members || []).find(item => item.id === Number(memberId));
  return links ? teamPairingMemberMarkup(member) : teamPairingMemberLabel(member);
}

function teamPairingRostersMarkup(match) {
  if (match.phase === "completed" || !match.rosterA || !match.rosterB) return "";
  const rosters = [match.rosterA, match.rosterB];
  const size = teamSizeFor(match);
  const members = rosters.map(roster => activeRosterMembersForUi(roster).slice().sort((a, b) => a.slot - b.slot).slice(0, size));
  // Use the same opponents as the game cards, including historical participants
  // when a roster has since changed. An existing game takes precedence.
  const matchups = new Map([...(match.pairings || []), ...(match.games || [])].map(pairing => [Number(pairing.slot), pairing]));
  const used = [new Set(), new Set()];
  const rows = [...matchups.values()].sort((a, b) => Number(a.slot) - Number(b.slot)).slice(0, size).map(pairing =>
    rosters.map((roster, side) => {
      const memberId = Number(side ? pairing.rosterBMemberId : pairing.rosterAMemberId);
      const member = (roster.members || []).find(item => Number(item.id) === memberId);
      if (member) used[side].add(Number(member.id));
      return member;
    })
  );
  const remaining = members.map((list, side) => list.filter(member => !used[side].has(Number(member.id))));
  const remainingRows = Math.min(size - rows.length, Math.max(...remaining.map(list => list.length)));
  for (let index = 0; index < remainingRows; index++) rows.push(remaining.map(list => list[index]));
  const id = `team-pairing-rosters-${Number(match.id)}`;
  const memberMarkup = (member, side) => {
    if (!member) return `<div aria-hidden="true"></div>`;
    return `<div class="team-pairing-roster-member" aria-labelledby="${id}-${side}">
      <strong>${tournamentParticipantProfileLink({ ...member, displayName: member.displayNameSnapshot }, t("tournaments.player.fallback"))}</strong>
      <span class="team-pairing-roster-faction">${tournamentFactionsMarkup(member)}</span>
    </div>`;
  };
  return `<section class="team-pairing-rosters" aria-labelledby="${id}">
    <h3 id="${id}">${t("teams.tournament.rosters")}</h3>
    <div class="team-pairing-rosters-grid">
      ${rosters.map((roster, side) => `<h4 id="${id}-${side}">${teamRosterLabel(roster)}</h4>`).join("")}
      ${rows.map(row => row.map((member, side) => memberMarkup(member, side)).join("")).join("")}
    </div>
  </section>`;
}

function teamPairingMatchupLabel(match, slot, links = false) {
  const pairing = (match.pairings || []).find((item) => Number(item.slot) === Number(slot));
  if (!pairing) return t("teams.pairing.game", { number: links ? escapeHtml(slot) : slot });
  return t("teams.pairing.matchup", {
    playerA: teamRosterMemberLabel(match.rosterA, pairing.rosterAMemberId, links),
    playerB: teamRosterMemberLabel(match.rosterB, pairing.rosterBMemberId, links)
  });
}

function teamPairingChoiceLabel(roster, memberId, confirmed) {
  if (memberId) return teamRosterMemberLabel(roster, memberId, true);
  return confirmed ? t("teams.pairing.choiceLocked") : t("teams.pairing.choiceWaiting");
}

function teamPairingSideMarkup(match, side) {
  const isA = side === "a";
  const roster = isA ? match.rosterA : match.rosterB;
  const opponent = isA ? match.rosterB : match.rosterA;
  const isAttacker = match.attackerRosterId === roster?.id;
  const role = match.attackerRosterId
    ? t(match.pairingType === "sword_shield_classic" ? (isAttacker ? "classic.initiative" : "classic.initiativeOther") : isAttacker ? "teams.pairing.attacker" : "teams.pairing.defender")
    : t("teams.pairing.rolePending");
  const shieldId = isA ? match.shieldAMemberId : match.shieldBMemberId;
  const shieldConfirmed = isA ? match.shieldAConfirmed : match.shieldBConfirmed;
  const swordId = isA ? match.swordAMemberId : match.swordBMemberId;
  const swordConfirmed = isA ? match.swordAConfirmed : match.swordBConfirmed;
  return `<section class="team-pairing-side">
    <div class="team-pairing-side-header">
      <strong>${teamRosterLabel(roster)}</strong>
      <span class="status-pill">${escapeHtml(role)}</span>
    </div>
    <dl class="team-pairing-choices">
      <div><dt>${t("teams.pairing.shield")}</dt><dd>${teamPairingChoiceLabel(roster, shieldId, shieldConfirmed)}</dd></div>
      <div><dt>${t("teams.pairing.sword")}</dt><dd>${teamPairingChoiceLabel(opponent, swordId, swordConfirmed)}</dd></div>
    </dl>
  </section>`;
}

function teamPairingSelectionsMarkup(match) {
  if (match.pairingType === 'wtc_doubles') {
    const state = match.environment?.wtcDoubles;
    const winner = match.attackerRosterId === match.rosterAId ? match.rosterA : match.rosterB;
    const own = state?.tableSide === 'a' ? match.rosterA : match.rosterB;
    const summary = state?.right ? `<p>${escapeHtml(t('wtcDoubles.rightChosen',{name:winner?.name || '',right:t('wtcDoubles.'+state.right)}))}</p>` : '';
    const tableChoices = (state?.tables || []).map(choice=>`<p>${teamRosterMemberLabel(own, choice.memberId, true)} · ${escapeHtml(tableLabel((match.tables || []).find(table=>table.id === choice.tableId) || {tableNumber:choice.tableId}))}</p>`).join('');
    return teamRollHistoryMarkup(match) + summary + tableChoices + teamPairingTablesPreviewMarkup(match) + teamMissionPoolMarkup(match);
  }
  if (match.captainPairingEnabled === false) return teamPairingTablesPreviewMarkup(match) + teamMissionPoolMarkup(match);
  const selections = `${teamRollHistoryMarkup(match)}<div class="team-pairing-selections">${teamPairingSideMarkup(match, "a")}${teamPairingSideMarkup(match, "b")}</div>${teamPairingTablesPreviewMarkup(match)}${teamMissionPoolMarkup(match)}`;
  return ["in_progress", "completed"].includes(match.phase)
    ? `<details class="team-pairing-details" data-team-pairing-details="${match.id}"><summary>${t("teams.pairing.details")}</summary>${selections}</details>`
    : selections;
}

function teamPairingTablesPreviewMarkup(match) {
  const tables = (match.tables || teamTournamentTables(match.tournamentId))
    .filter((table) => !match.tableIds?.length || match.tableIds.includes(table.id));
  if (!tables.length) return "";
  return `<section class="team-pairing-tables-preview" data-live-key="pairing-tables-${match.id}">
    <h4>${match.lineNumber ? t("classic.line", { number: match.lineNumber }) : t("teams.pairing.tablesPreview")}</h4>
    <div class="team-pairing-table-grid">${tables.map((table) => `<figure class="team-pairing-table-preview" data-live-key="table-${table.id}">
      <figcaption>${escapeHtml(tableLabel(table))}</figcaption>
      ${teamTableImageMarkup(table) || `<div class="team-pairing-table-no-image muted">${t("teams.pairing.tableNoImage")}</div>`}
    </figure>`).join("")}</div>
  </section>`;
}

function teamRollHistoryMarkup(match) {
  if (!(match.rollHistory || []).length) return match.rollResult
    ? `<div class="team-roll-history"><p>${escapeHtml(t("teams.pairing.rollResult", { result: match.rollResult }))}</p></div>` : "";
  return `<div class="team-roll-history">${match.rollHistory.map((roll, index) => `<p>${escapeHtml(t("teams.pairing.rollOffResult", {
    round: index + 1, nameA: match.rosterA?.name || "A", a: roll.a || "—", nameB: match.rosterB?.name || "B", b: roll.b || "—"
  }))}${roll.a && roll.a === roll.b ? ` · ${t("teams.pairing.reroll")}` : ""}</p>`).join("")}</div>`;
}

function teamMissionPoolMarkup(match) {
  if (!(match.missions || []).length) return "";
  const bans = match.missionBans || [];
  const used = new Set((match.environment?.assignments || []).map((item) => item.mission?.critOp));
  const turn = match.nextAction;
  const next = turn && match.pairingType === 'wtc_doubles' && turn.kind !== 'ban'
    ? escapeHtml(t('wtcDoubles.turn',{name:(turn.side === 'a' ? match.rosterA : match.rosterB)?.name || turn.side,action:t('wtcDoubles.'+turn.kind)}))
    : turn ? t(turn.kind === "either" ? "classic.firstChoice" : turn.kind === "ban" ? "teams.pairing.turnBan" : turn.kind === "table" ? "teams.pairing.turnTable" : "teams.pairing.turnMission", {
    name: escapeHtml((turn.side === "a" ? match.rosterA : match.rosterB)?.name || turn.side.toUpperCase()),
    matchup: turn.kind === "ban" ? "" : teamPairingMatchupLabel(match, turn.slot, true)
  }) : "";
  return `<section class="team-mission-pool"><h4>${t("teams.pairing.pool")}</h4><div class="team-mission-options">${(match.missions || []).map(({ critOp }) => {
    const ban = bans.find((item) => item.mission === critOp);
    const label = ban ? t("teams.pairing.bannedBy", { name: (ban.side === "a" ? match.rosterA : match.rosterB)?.name || ban.side }) : used.has(critOp) ? t("teams.pairing.assigned") : "";
    return `<span class="team-mission-option ${ban ? "is-banned" : used.has(critOp) ? "is-assigned" : ""}">${escapeHtml(critOp)}${label ? `<small>${escapeHtml(label)}</small>` : ""}</span>`;
  }).join("")}</div>${next ? `<p class="team-pairing-turn">${next}</p>` : ""}</section>`;
}

function teamTournamentTables(tournamentId) {
  const detail = [state.teamPairingDetail, state.publicTournamentDetail, state.adminTournamentDetail]
    .find((data) => data?.tournament?.id === tournamentId);
  return detail?.tables || [];
}

function teamMatchProgressMarkup(match) {
  if (match.pairingType === "doubles") {
    const progress = match.progress || { completed: 0, total: 2 };
    const s = match.scoring;
    return `<p class="team-match-progress">${escapeHtml(t("doubles.progress", { count: progress.completed, total: 2 }))}${s ? ` · ${escapeHtml(t("doubles.breakdown", { tpA: s.baseTpA, tpB: s.baseTpB, vpA: s.totalVpA, vpB: s.totalVpB, bonusA: s.vpBonusA ?? "—", bonusB: s.vpBonusB ?? "—" }))}` : ""}</p>`;
  }
  if (!(match.games || []).length) return "";
  const progress = match.progress || { completed: 0, total: 3, gpA: 0, gpB: 0 };
  return `<p class="team-match-progress">${escapeHtml(t(match.pairingType === "sword_shield_classic" ? "classic.progress" : "teams.results.progress", { count: progress.completed, total: progress.total, a: match.pairingType === "sword_shield_classic" ? progress.winsA : progress.gpA, b: match.pairingType === "sword_shield_classic" ? progress.winsB : progress.gpB, tpA: progress.tpA ?? 0, tpB: progress.tpB ?? 0 }))}</p>`;
}

function teamMatchGamesMarkup(match, options = {}) {
  const pairings = new Map((match.pairings || []).map((pairing) => [Number(pairing.slot), pairing]));
  const assignments = new Map((match.environment?.assignments || []).map((assignment) => [Number(assignment.slot), assignment]));
  const games = new Map((match.games || []).map((link) => [Number(link.slot), link]));
  const slots = [...new Set([...(options.preview && !match.resolution ? Array.from({ length: teamSizeFor(match) }, (_, index) => index + 1) : []), ...pairings.keys(), ...assignments.keys(), ...games.keys()])].sort((a, b) => a - b);
  if (!slots.length) return "";
  const summary = options.showProgress === false ? "" : teamMatchProgressMarkup(match);
  return `${summary}<div class="team-match-games">${slots.map((slot) => {
    const pairing = pairings.get(slot);
    const assignment = assignments.get(slot);
    const link = games.get(slot);
    const game = link?.game;
    const players = link || pairing;
    const matchup = players ? t("teams.pairing.matchup", {
      playerA: teamRosterMemberLabel(match.rosterA, players.rosterAMemberId, true),
      playerB: teamRosterMemberLabel(match.rosterB, players.rosterBMemberId, true)
    }) : options.preview ? t("teams.pairing.awaitingMatchup") : "";
    const mission = link?.mission || assignment?.mission || {};
    const tableId = link?.tableId ?? assignment?.tableId;
    const table = link?.table || (tableId ? (match.tables || teamTournamentTables(match.tournamentId)).find((item) => item.id === Number(tableId)) : null);
    const tableImage = teamTableImageMarkup(table);
    const details = [pairing?.shieldOwner && !options.preview && !["in_progress", "completed"].includes(match.phase) ? t("teams.pairing.shieldOwner", { side: pairing.shieldOwner.toUpperCase() }) : "", teamMissionLabel(mission)];
    if (table) details.push(mission.killzone ? t("tournaments.match.table", { number: table.tableNumber }) : tableLabel(table));
    const environment = details.filter(Boolean).join(" · ");
    let result = match.resolution ? "" : `<span class="match-result-state" data-result-state="unplayed">${escapeHtml(t("teams.results.unplayed"))}</span>`;
    if (game) {
      const completed = game.status === "completed" && game.result;
      const resultState = completed ? "completed" : game.status === "pending_confirmation" ? "pending" : "unplayed";
      const status = t(`teams.results.${resultState}`);
      const [playerAId, playerBId] = game.resultPlayerIds || game.playerIds || [];
      const visibleResult = completed ? game.result : resultState === "pending" ? game.pendingResult?.result : null;
      const vpA = visibleResult?.scores?.[playerAId]?.total ?? 0;
      const vpB = visibleResult?.scores?.[playerBId]?.total ?? 0;
      const score = [
        visibleResult ? `${vpA}:${vpB} VP` : "",
        visibleResult?.technical ? t("games.result.technical.label") : "",
        usesIndividualTeamPoints(match) ? "" : completed ? `${link.gamePointsA}:${link.gamePointsB} GP` : t("teams.results.notCounted")
      ].filter(Boolean).join(" · ");
      result = `<span class="match-result-state" data-result-state="${resultState}">${[status, score].filter(Boolean).map(escapeHtml).join(" · ")}</span>`;
    }
    const adminReview = options.adminReview && game?.status === "pending_confirmation" && game.pendingResult?.result;
    const resultAction = adminReview
      ? `<button class="primary-button" data-team-game-review="${game.id}" data-team-game-admin-review="1">${t("play.action.reviewResult")}</button>`
      : options.adminReview && game?.status === "open" && match.phase === "in_progress"
      ? `<button class="primary-button" data-team-game-result="${game.id}" data-team-game-admin-result="1">${t("play.action.enterResult")}</button>`
      : options.readOnly ? "" : link?.permissions?.canSubmit
      ? `<button class="primary-button" data-team-game-result="${game?.id}">${t(game?.status === "pending_confirmation" ? "play.action.editResult" : "play.action.enterResult")}</button>`
      : link?.permissions?.canReview ? `<button class="primary-button" data-team-game-review="${game?.id}">${t("play.action.reviewResult")}</button>` : "";
    const awaitingReview = game?.status === "pending_confirmation"
      ? `<p class="row-meta">${escapeHtml(teamGamePendingMessage({ ...game, teamMatch: match, resultPermissions: link.permissions }))}</p>` : "";
    return `<div class="team-match-game" data-team-game-slot="${slot}"${game ? ` data-team-game-status="${escapeHtml(game.status || "open")}"` : ""}><div class="row-main"><strong>${t("teams.pairing.game", { number: slot })}${matchup ? ` · ${matchup}` : ""}</strong>${environment ? `<div class="row-meta">${escapeHtml(environment)}</div>` : ""}${pairingWarningsMarkup(teamPairingWarnings(match, slot))}${tableImage}${result}${awaitingReview}</div>${game?.id ? `<div class="row-actions team-game-actions">${resultAction}${tournamentGameDetailsLink(game.id)}</div>` : ""}</div>`;
  }).join("")}</div>`;
}

function teamMissionLabel(mission = {}) {
  return [
    mission.critOp || "",
    mission.killzone || "",
    mission.layout ? t("tournaments.mission.layout", { layout: mapLayoutLabel(mission) }) : ""
  ].filter(Boolean).join(" · ");
}

function teamEnvironmentStep(match, tournament) {
  if (match.pairingVersion === 2) return match.nextAction;
  const attackerSide = match.attackerRosterId === match.rosterAId ? "a" : "b";
  const defenderSide = attackerSide === "a" ? "b" : "a";
  const attackerShieldSlot = (match.pairings || []).find((pairing) => pairing.shieldOwner === attackerSide)?.slot;
  const defenderShieldSlot = (match.pairings || []).find((pairing) => pairing.shieldOwner === defenderSide)?.slot;
  const plan = tournament.venueMode === "tts"
    ? [{ side: attackerSide, kind: "mission", slot: defenderShieldSlot }, { side: defenderSide, kind: "mission", slot: attackerShieldSlot }]
    : [{ side: defenderSide, kind: "table", slot: defenderShieldSlot }, { side: attackerSide, kind: "mission", slot: defenderShieldSlot }, { side: attackerSide, kind: "table", slot: attackerShieldSlot }, { side: defenderSide, kind: "mission", slot: attackerShieldSlot }];
  return plan[Number(match.environment?.step || 0)] || null;
}

function teamCaptainPairingControl(match, tournament) {
  if (!state.me || tournament.status !== "in_progress" || ["in_progress", "completed"].includes(match.phase)) return "";
  const side = match.rosterA?.captainUserId === state.me?.id ? "a" : match.rosterB?.captainUserId === state.me?.id ? "b" : null;
  if (match.captainPairingEnabled === false) return side || canManageTournamentUi(tournament) ? teamManualPairingForm(match) : "";
  if (!side && state.administrationContext && canManageTournamentUi(tournament)) {
    return `<section class="team-admin-pairing"><h4>${t("teams.pairing.adminControls")}</h4><p class="muted">${t("teams.pairing.adminHint")}</p><div class="team-pairing-selections">${["a", "b"].map((side) => `
      <section class="team-pairing-side" data-admin-captain-side="${side}"><h4>${escapeHtml(t("teams.pairing.actingFor", { name: (side === "a" ? match.rosterA : match.rosterB)?.name || side.toUpperCase() }))}</h4>${teamPairingControlForSide(match, tournament, side)}</section>
    `).join("")}</div></section>`;
  }
  return side ? teamPairingControlForSide(match, tournament, side) : "";
}

function wtcDoublesChoiceForm(match, side) {
  const action = match.nextAction;
  if (!action || action.side !== side) return `<span class="muted">${t('teams.pairing.waitingTurn')}</span>`;
  const select = (name,label,items) => `<label>${escapeHtml(label)}<select name="${name}" required><option value="">${t('games.result.notSelected')}</option>${items.map(item=>`<option value="${escapeHtml(item.value)}">${escapeHtml(item.label)}</option>`).join('')}</select></label>`;
  let fields = '';
  const players = roster => activeRosterMembersForUi(roster).map(member=>({value:member.id,label:teamPairingMemberLabel(member)}));
  if (action.kind === 'right') fields = select('right',t('wtcDoubles.right'),['pairings','tables'].map(value=>({value,label:t('wtcDoubles.'+value)})));
  if (action.kind === 'pairings') fields = [0,1].map(i=>`<fieldset class="grid-2"><legend>${t('teams.pairing.game',{number:i+1})}</legend>${select('player-a-'+i,match.rosterA.name,players(match.rosterA))}${select('player-b-'+i,match.rosterB.name,players(match.rosterB))}</fieldset>`).join('');
  if (action.kind === 'tables') {
    const own = side === 'a' ? match.rosterA : match.rosterB;
    const tables = (match.tables || []).filter(table=>match.tableIds.includes(table.id)).map(table=>({value:table.id,label:tableLabel(table)}));
    fields = activeRosterMembersForUi(own).map((member,i)=>`<input type="hidden" name="member-${i}" value="${member.id}">${select('table-'+i,teamPairingMemberLabel(member),tables)}`).join('');
  }
  if (action.kind === 'missions') {
    const missions = (match.missions || []).filter(m=>!(match.missionBans || []).some(b=>b.mission === m.critOp)).map(m=>({value:m.critOp,label:m.critOp}));
    fields = [0,1].map(i=>select('mission-'+i,teamPairingMatchupLabel(match,i+1),missions)).join('');
  }
  return `<form class="team-manual-pairing" data-team-pairing-form="environment" data-wtc-doubles="1" data-team-match-id="${match.id}" data-side="${side}" data-kind="${action.kind}" data-step="${Number(match.environment?.step || 0)}"><h4>${t('wtcDoubles.'+action.kind)}</h4>${fields}<button type="submit" class="primary-button">${t('common.confirm')}</button></form>`;
}

function teamPairingControlForSide(match, tournament, side) {
  if (match.pairingType === 'wtc_doubles' && match.phase === 'environment_selection') return wtcDoublesChoiceForm(match,side);
  const ownRoster = side === "a" ? match.rosterA : match.rosterB;
  const opponent = side === "a" ? match.rosterB : match.rosterA;
  const adminControls = state.administrationContext && canManageTournamentUi(tournament)
    && ![ownRoster, opponent].some(roster => roster?.captainUserId === state.me?.id);
  if (match.phase === "awaiting_roll" && match.pairingType === "sword_shield_classic") {
    return `<form class="team-pairing-control" data-team-pairing-form="initiative" data-team-match-id="${match.id}" data-side="${side}"><p>${t("classic.initiativeHint")}</p><label>${t("classic.initiative")}<team-picker><select name="winnerSide" required>${["a","b"].map(key => `<option value="${key}">${escapeHtml((key === "a" ? match.rosterA : match.rosterB)?.name || key)}</option>`).join("")}</select></team-picker></label><button type="submit" class="primary-button">${t("common.confirm")}</button></form>`;
  }
  if (match.phase === "awaiting_roll") {
    const current = (match.rollHistory || [])[Number(match.rollRound || 1) - 1];
    if (match.pairingVersion === 2 && current?.[side]) return `<span class="muted">${t("teams.pairing.rolledWaiting", { result: current[side] })}</span>`;
    return `<div class="team-roll-controls"><button class="primary-button" data-team-pair-action="roll" data-team-match-id="${match.id}" data-side="${side}" data-roll-round="${match.rollRound || 1}">${t("teams.pairing.roll")}</button>
      <form class="team-pairing-control" data-team-pairing-form="roll" data-team-match-id="${match.id}" data-side="${side}" data-roll-round="${match.rollRound || 1}">
        <label>${t("teams.pairing.manualRoll")}<input name="result" type="number" min="1" max="6" step="1" inputmode="numeric" required></label>
        <button class="small-button" type="submit">${t("common.confirm")}</button>
      </form></div>`;
  }
  if (match.phase === "mission_ban") {
    if (match.nextAction?.side !== side) return `<span class="muted">${t("teams.pairing.waitingTurn")}</span>`;
    const choices = (match.missions || []).filter(({ critOp }) => !(match.missionBans || []).some((ban) => ban.mission === critOp));
    return `<form class="team-pairing-control" data-team-pairing-form="ban" data-team-match-id="${match.id}" data-side="${side}"><label>${t("teams.pairing.banMission")}<select name="mission" required>${choices.map(({ critOp }) => `<option value="${escapeHtml(critOp)}">${escapeHtml(critOp)}</option>`).join("")}</select></label><button class="primary-button" type="submit">${t("teams.pairing.ban")}</button></form>`;
  }
  if (match.phase === "shield_selection") {
    const confirmed = side === "a" ? match.shieldAConfirmed : match.shieldBConfirmed;
    if (confirmed && !adminControls) return `<span class="muted">${t("teams.pairing.waitingOpponent")}</span>`;
    return teamMemberChoiceForm(match, "shield", ownRoster, t("teams.pairing.chooseShield"), side, side === "a" ? match.shieldAMemberId : match.shieldBMemberId);
  }
  if (match.phase === "sword_selection") {
    const confirmed = side === "a" ? match.swordAConfirmed : match.swordBConfirmed;
    if (confirmed && !adminControls) return `<span class="muted">${t("teams.pairing.waitingOpponent")}</span>`;
    const shieldId = side === "a" ? match.shieldBMemberId : match.shieldAMemberId;
    return teamMemberChoiceForm(match, "sword", { ...opponent, members: (opponent.members || []).filter((member) => member.id !== shieldId) }, t("teams.pairing.chooseSword"), side, side === "a" ? match.swordAMemberId : match.swordBMemberId);
  }
  if (match.phase === "environment_selection") {
    const step = teamEnvironmentStep(match, tournament);
    if (!step || step.side !== side) return `<span class="muted">${t("teams.pairing.waitingOpponent")}</span>`;
    if (step.kind === "either") return `<p>${t("classic.firstChoice")}</p>` + ["table", "mission"].map(kind => teamPairingControlForSide({ ...match, nextAction: { ...step, kind } }, tournament, side)).join("");
    const assigned = match.environment?.assignments || [];
    if (step.kind === "mission") {
      const used = new Set([...assigned.map((item) => item.mission?.critOp), ...(match.missionBans || []).map((item) => item.mission)].filter(Boolean));
      const choices = (match.missions || []).filter((mission) => !used.has(mission.critOp));
      return teamEnvironmentChoiceForm(match, "mission", choices.map((mission) => ({ value: mission.critOp, label: mission.critOp })), step.slot, side);
    }
    const used = new Set(assigned.map((item) => item.tableId).filter(Boolean));
    const choices = (match.tableIds || []).filter((id) => !used.has(id)).map((id) => {
      const table = (match.tables || teamTournamentTables(match.tournamentId)).find((item) => item.id === id) || { tableNumber: id };
      return { value: id, label: tableLabel(table), table };
    });
    return teamEnvironmentChoiceForm(match, "tableId", choices, step.slot, side);
  }
  return "";
}

function teamMemberChoiceForm(match, action, roster, label, side, selectedId) {
  const members = (roster.members || []).filter((member) => !member.endedAt);
  return `<form class="team-pairing-control" data-team-pairing-form="${action}" data-team-match-id="${match.id}" data-side="${side}"><div class="field"><label>${escapeHtml(label)}</label><select name="memberId" data-user-search required>${members.map((member) => `<option value="${member.id}" data-profile-id="${KTEntityLinks.playerId(member)}" ${member.id === selectedId ? "selected" : ""}>${escapeHtml(teamPairingMemberLabel(member))}</option>`).join("")}</select></div><button class="primary-button" type="submit">${t("common.confirm")}</button></form>`;
}

function teamEnvironmentChoiceForm(match, name, choices, slot, side) {
  const label = t(name === "mission" ? "teams.pairing.chooseMission" : "teams.pairing.chooseTable", {
    matchup: teamPairingMatchupLabel(match, slot)
  });
  const images = choices.filter((choice) => choice.table).map((choice) => `<figure>${teamTableImageMarkup(choice.table)}<figcaption>${escapeHtml(choice.label)}</figcaption></figure>`).join("");
  return `<form class="team-pairing-control" data-team-pairing-form="environment" data-kind="${name === "mission" ? "mission" : "table"}" data-team-match-id="${match.id}" data-side="${side}" data-step="${match.environment?.step || 0}"><label><span>${escapeHtml(label)}</span><select name="${name}" required>${choices.map((choice) => `<option value="${escapeHtml(choice.value)}">${escapeHtml(choice.label)}</option>`).join("")}</select></label><button class="primary-button" type="submit">${t("common.confirm")}</button></form>${images ? `<div class="team-table-choice-images">${images}</div>` : ""}`;
}

function mapLayoutLabel(table) {
  const map = TGTVMapCatalog.find(table);
  return map?.label || map?.number || table?.deployment || table?.layout || "";
}

function mapLayoutNumbers(killzone) {
  const maps = TGTVMapCatalog.mapsFor(killzone);
  return maps.length ? maps.map(map => map.slot) : [1, 2, 3, 4, 5, 6];
}

function teamTableImageMarkup(table) {
  const id = Number(table?.imageId);
  if (!Number.isSafeInteger(id) || id < 1) {
    const map = TGTVMapCatalog.find(table);
    if (!map) return "";
    return `<a href="${map.imageUrl}" target="_blank" rel="noopener"><img class="team-table-image" src="${map.imageUrl}" alt="${escapeHtml(map.set + ' · ' + map.number)}" loading="lazy"></a>`;
  }
  const label = [t("teams.tableImage.label"), table.killzone, table.deployment || table.layout ? t("tournaments.mission.layout", { layout: mapLayoutLabel(table) }) : ""].filter(Boolean).join(" · ");
  return `<img class="team-table-image" src="/api/tournament-table-images/${id}" alt="${escapeHtml(label)}" loading="lazy">`;
}

function teamMatchResultMarkup(match) {
  if (match.phase !== "completed" || !Number.isFinite(match.teamTournamentPointsA) || !Number.isFinite(match.teamTournamentPointsB)) return "";
  const pointsA = match.teamTournamentPointsA;
  const pointsB = match.teamTournamentPointsB;
  const winner = pointsA > pointsB ? match.rosterA : pointsB > pointsA ? match.rosterB : null;
  const headline = pointsA === pointsB ? t("teams.results.draw")
    : t("teams.results.winner", { name: winner?.name || winner?.teamNameSnapshot || t("teams.tournament.rosterFallback") });
  const score = teamMatchScoreLabel(match);
  const note = match.resolution === "bye" ? t("teams.pairing.bye")
    : match.resolution === "forfeit" ? t("teams.pairing.forfeit") : "";
  return `<div class="result-headline team-match-result">
    <div>${escapeHtml(headline)}</div>
    <div class="team-match-score">${escapeHtml(score)}</div>
    ${note ? `<div class="team-match-result-note">${escapeHtml(note)}</div>` : ""}
  </div>`;
}

function teamTournamentMatchMarkup(match, tournament, options = {}) {
  const completeScore = match.phase === "completed" ? teamMatchScoreLabel(match) : "";
  const resultMarkup = teamMatchResultMarkup(match);
  if (match.resolution === "bye") return `<article class="row-card team-match-card"><div class="row-main"><div class="row-title">${teamRosterLabel(match.rosterA)}</div>${resultMarkup || `<div class="row-meta">${t("teams.pairing.bye")}</div>`}</div></article>`;
  const canReset = state.administrationContext && canManageTournamentUi(tournament) && tournament.status === "in_progress" && !match.resolution && match.rosterA?.status !== "withdrawn" && match.rosterB?.status !== "withdrawn";
  const canOpenPairing = !options.standalone;
  const resetPhases = match.captainPairingEnabled === false ? ["environment_selection"] : match.pairingType === 'wtc_doubles' ? ['awaiting_roll'] : ["awaiting_roll", ...(match.pairingVersion === 2 && match.pairingType !== "sword_shield_classic" ? ["mission_ban"] : []), "shield_selection", "sword_selection", "environment_selection"];
  const resetPhaseIndex = resetPhases.indexOf(match.phase);
  const resetOptions = resetPhases.slice(0, resetPhaseIndex === -1 ? undefined : resetPhaseIndex + 1)
    .map((phase) => `<option value="${phase}">${teamPairingPhaseLabel({ ...match, phase })}</option>`).join("");
  const status = [tournament.status === "registration_closed" ? t("admin.roundSetup.awaitingStart")
    : match.resolution === "forfeit" ? t("teams.pairing.forfeit")
    : ["in_progress", "completed"].includes(match.phase) ? "" : teamPairingPhaseLabel(match), completeScore].filter(Boolean).join(" · ");
  return `<article class="row-card team-match-card">
    <div class="row-main">
      <div class="row-title">${teamRosterLabel(match.rosterA)} vs ${teamRosterLabel(match.rosterB)}</div>
      ${pairingWarningsMarkup(teamPairingWarnings(match))}
      ${teamMatchProgressMarkup(match)}
      ${resultMarkup || (status ? `<div class="row-meta">${escapeHtml(status)}</div>` : "")}
      ${options.standalone ? teamPairingRostersMarkup(match) : ""}
      ${teamPairingSelectionsMarkup(match)}${teamMatchGamesMarkup(match, { showProgress: false })}
      <div class="team-captain-control">${teamCaptainPairingControl(match, tournament)}${canReset && match.captainPairingEnabled !== false && match.pairingType !== 'wtc_doubles' ? adminUi().adminTeamPairingOverrideForm(match) : ""}</div>
      ${match.canUndo && (state.administrationContext || [match.rosterA?.captainUserId, match.rosterB?.captainUserId].includes(state.me?.id)) && tournament.status === "in_progress" ? `<div class="row-actions team-pairing-undo"><button class="ghost-button" data-team-match-undo="${match.id}" data-revision="${match.pairingRevision}" data-resets-results="${Boolean(match.undoResetsResults)}">${t("teams.pairing.undo")}</button></div>` : ""}
      ${match.undoRequiresOrganizer && tournament.status === "in_progress" ? `<p class="muted team-pairing-undo-note">${t("teams.pairing.undoOrganizerOnly")}</p>` : ""}
    </div>
    ${canOpenPairing || canReset ? `<div class="row-actions team-match-admin-actions">${canOpenPairing ? `<a href="/tournament#/team-matches/${match.id}" data-app-link class="small-button" data-team-pairing-open="${match.id}">${t("play.teamPairings.open")}</a>` : ""}${canReset ? `<label>${t("teams.pairing.resetTo")}<select data-team-match-reset-phase="${match.id}">${resetOptions}</select></label><button class="danger-button" data-team-match-reset="${match.id}">${t("teams.pairing.reset")}</button>` : ""}</div>` : ""}
  </article>`;
}


function teamPairingLogMember(member) {
  if (!member) return t("tournaments.player.fallback");
  const faction = member.factionHidden ? t("tournaments.participant.factionHidden") : KTEntityLinks.team(member.faction);
  const name = KTEntityLinks.player(member, member.playerName || t("tournaments.player.fallback"));
  return faction ? `${name} (${faction})` : name;
}

function teamPairingLogAssignment(assignment) {
  const parts = [t("teams.pairing.game", { number: escapeHtml(assignment.slot) })];
  if (assignment.playerA && assignment.playerB) parts.push(t("teams.pairing.matchup", {
    playerA: teamPairingLogMember(assignment.playerA), playerB: teamPairingLogMember(assignment.playerB)
  }));
  if (assignment.table) parts.push(escapeHtml(t("teams.pairing.log.table", {
    number: assignment.table.number, killzone: assignment.table.killzone, layout: assignment.table.layout
  })));
  if (assignment.mission) parts.push(escapeHtml(assignment.mission));
  return parts.join(" · ");
}

function teamPairingLogEvent(event) {
  const actorName = event.actorName ? KTEntityLinks.player({ userId: event.actorUserId }, event.actorName) : t("teams.pairing.log.unknownActor");
  const role = ["captain", "admin"].includes(event.actorRole) ? event.actorRole : "player";
  let actor = t(`teams.pairing.log.actor.${role}`, { name: actorName });
  if (event.rosterName) actor = t("teams.pairing.log.actorTeam", { actor, team: escapeHtml(event.rosterName) });
  let text = "", details = [];
  if (event.type === "team_match_roll") {
    text = event.initiative ? `${t("classic.initiative")}: ${escapeHtml(event.attackerName || event.initiative.toUpperCase())}`
      : t(event.manual ? "teams.pairing.log.manualRoll" : "teams.pairing.log.roll", { actor, result: escapeHtml(event.result ?? "?") });
    if (event.tied) details.push(t("teams.pairing.log.tie"));
    if (event.attackerName && !event.initiative) details.push(escapeHtml(t("teams.pairing.log.roles", { attacker: event.attackerName, defender: event.defenderName })));
  } else if (event.type === "mission_ban") {
    text = t("teams.pairing.log.ban", { actor, mission: escapeHtml(event.mission || "?") });
  } else if (event.type === 'wtc_doubles_select') {
    text = t('wtcDoubles.turn',{name:actor,action:escapeHtml(t('wtcDoubles.'+(event.right || event.kind)))});
    details = (event.assignments || []).map(teamPairingLogAssignment);
  } else if (["shield_select", "shields_reveal", "sword_select", "swords_reveal"].includes(event.type)) {
    const kind = event.type.startsWith("shield") ? "shield" : "sword";
    const choice = event.choice ? teamPairingLogMember(event.choice) : t("teams.pairing.log.hiddenChoice");
    text = event.choice || event.choiceHidden
      ? t(`teams.pairing.log.${kind}`, { actor, choice })
      : t(`teams.pairing.log.recorded.${kind}`, { actor });
    if (event.confirmed === false) details.push(t("teams.pairing.log.notConfirmed"));
    for (const revealed of event.revealedChoices || []) details.push(t(`teams.pairing.log.revealed.${kind}`, {
      team: escapeHtml(revealed.rosterName), choice: teamPairingLogMember(revealed.choice)
    }));
  } else if (event.type === "environment_select") {
    const selection = (event.assignments || []).find(item => item.slot === event.slot);
    text = event.kind === "table"
      ? t("teams.pairing.log.tableChoice", { actor, number: escapeHtml(selection?.table?.number ?? "?"), slot: escapeHtml(event.slot ?? "?") })
      : t("teams.pairing.log.missionChoice", { actor, mission: escapeHtml(event.mission || selection?.mission || "?"), slot: escapeHtml(event.slot ?? "?") });
    details = (event.assignments || []).map(teamPairingLogAssignment);
  } else if (event.type === "personal_games_create") {
    text = t("teams.pairing.log.gamesCreated", { actor });
    details = (event.assignments || []).map(teamPairingLogAssignment);
  } else if (event.type === "team_pairing_undo") {
    const actions = { roll: "roll", banMission: "ban", selectShield: "shield", selectSword: "sword", selectEnvironment: "environment" };
    const action = t(`teams.pairing.log.action.${actions[event.undoneAction] || "previous"}`);
    text = t("teams.pairing.log.undo", { actor, action });
    if (event.phase) details.push(escapeHtml(teamMatchPhaseLabel(event.phase)));
  } else if (event.type === "team_match_reset") {
    text = t("teams.pairing.log.reset", { actor, phase: escapeHtml(teamMatchPhaseLabel(event.phase)) });
  } else if (event.type === "team_pairings_override") {
    text = t("teams.pairing.log.override", { actor });
    details = (event.assignments || []).map(teamPairingLogAssignment);
  } else if (event.type === "team_round_tables_update") {
    text = t("teams.pairing.log.tablesUpdated", { actor });
  } else {
    const actions = { team_game_result_submit: "submit", team_game_result_confirm: "confirm", team_game_result_reject: "reject", "team_game_result_admin-save": "edit" };
    if (actions[event.type]) text = t(`teams.pairing.log.result.${actions[event.type]}`, { actor, slot: escapeHtml(event.slot ?? "?") });
  }
  return { text, details };
}

function teamPairingLogMarkup(events = []) {
  const items = events.map(event => ({ event, ...teamPairingLogEvent(event) })).filter(item => item.text);
  return `<section class="card panel team-pairing-log" aria-labelledby="team-pairing-log-title">
    <h3 id="team-pairing-log-title">${t("teams.pairing.log.title")}</h3>
    <p class="muted">${t("teams.pairing.log.hint")}</p>
    ${items.length ? `<ol class="team-pairing-log-list" data-team-pairing-log-list tabindex="0" aria-label="${t("teams.pairing.log.title")}">
      ${items.map(({ event, text, details }) => `<li data-pairing-event="${Number(event.id)}">
        <time class="muted" datetime="${escapeHtml(event.at || "")}">${escapeHtml(fmtDate(event.at))}</time>
        <div><p>${text}</p>${details.length ? `<ul class="team-pairing-log-details">${details.map(detail => `<li>${detail}</li>`).join("")}</ul>` : ""}</div>
      </li>`).join("")}
    </ol>` : `<p class="empty">${t("teams.pairing.log.empty")}</p>`}
  </section>`;
}

function openTeamPairingInstructions(match, tournament) {
  const guide = window.TGTVPairingInstructions.get(match, tournament, i18n.getLocale());
  const dialog = document.createElement("dialog");
  dialog.className = "tiebreaker-help-dialog";
  dialog.setAttribute("aria-labelledby", "pairing-instructions-title");
  dialog.innerHTML = `<div class="tiebreaker-help-content">
    <div class="tiebreaker-help-header"><h3 id="pairing-instructions-title">${escapeHtml(guide.title)}</h3><button type="button" class="dialog-close-button" aria-label="${t("common.close")}">&times;</button></div>
    <ol>${guide.steps.map(step => `<li><p>${escapeHtml(step)}</p></li>`).join("")}</ol>
  </div>`;
  const opener = document.activeElement;
  dialog.addEventListener("close", () => { dialog.remove(); opener?.focus(); });
  dialog.querySelector("button").addEventListener("click", () => dialog.close());
  document.body.appendChild(dialog);
  dialog.showModal();
}

function renderTeamPairing(live = false) {
  const content = document.querySelector("[data-content]") || app;
  const data = state.teamPairingDetail;
  if (!data?.teamMatch) {
    content.innerHTML = `<section class="card panel"><div class="loading">${t("teams.pairing.loading")}</div><div class="message" data-message></div></section>`;
    return;
  }
  const tournament = data.tournament || {};
  const match = data.teamMatch;
  setLiveContent(content, `<div data-live-view="pairing" class="team-pairing-page">
    <section class="card panel team-pairing-hero">
      <div class="panel-header">
        <div>
          <p class="profile-label">${escapeHtml(tournament.name || "")} · ${t("notifications.round", { number: match.roundNumber })}</p>
          <h2>${t(match.pairingType === 'wtc_doubles' ? (match.captainPairingEnabled === false ? 'wtcDoubles.manual' : 'wtcDoubles.name') : match.captainPairingEnabled === false ? (match.pairingType === "doubles" ? "doubles.manual" : "classic.manual") : match.pairingType === "sword_shield_classic" ? "classic.name" : "teams.pairing.screenTitle")}</h2>
          <p class="muted">${t(match.pairingType === "wtc_doubles" ? (match.captainPairingEnabled === false ? "wtcDoubles.manualHint" : "wtcDoubles.guidedHint") : match.pairingType === "doubles" ? "doubles.manualHint" : match.captainPairingEnabled === false ? "classic.manualHint" : "teams.pairing.screenHint")}</p>
        </div>
        <div class="row-actions">
          <button class="small-button" data-team-pairing-help>${t("teams.pairing.instructions")}</button>
          <button class="ghost-button" data-team-pairing-back>${t("common.back")}</button>
          ${tournament.slug ? `<a href="/tournaments/${escapeHtml(tournament.slug)}" data-app-link class="small-button" data-team-pairing-tournament="${escapeHtml(tournament.slug)}">${t("teams.pairing.openTournament")}</a>` : ""}
        </div>
      </div>
    </section>
    <section class="card panel team-pairing-workspace">
      ${teamTournamentMatchMarkup(match, tournament, { standalone: true })}
    </section>
    ${teamPairingLogMarkup(data.eventLog || [])}
    <div class="message" data-message></div>
  </div>`, live);
  onLive(document.querySelector("[data-team-pairing-help]"), "click", () => openTeamPairingInstructions(match, tournament));
  onLive(document.querySelector("[data-team-pairing-back]"), "click", () => {
    navigateBack(state.administrationContext ? `/tournament#/administration/tournaments/admin/${tournament.id}` : tournament.slug ? tournamentPublicPath(tournament.slug) : "/tournament#/mygames", { tournamentTab: "matches" });
  });
  onLive(document.querySelector("[data-team-pairing-tournament]"), "click", (event) => {
    navigateToPublicTournament(event.currentTarget.dataset.teamPairingTournament, { tab: "matches" });
  });
  wireTeamTournamentControls(data, { standalone: true });
  wireLeaderboardProfiles();
  liveRefresh.schedule();
}

function teamTournamentMatchPreviewMarkup(match, tournament) {
  const adminReview = Boolean(state.me && !match.resolution && tournament.status === "in_progress" && tournament.viewer?.canAdmin !== false && canManageTournamentUi(tournament));
  const score = match.phase === "completed" ? teamMatchScoreLabel(match) : "";
  const status = tournament.status === "registration_closed" ? t("admin.roundSetup.awaitingStart")
    : match.resolution === "bye" ? t("teams.pairing.bye")
    : match.resolution === "forfeit" ? t("teams.pairing.forfeit")
    : ["in_progress", "completed"].includes(match.phase) ? "" : teamPairingPhaseLabel(match);
  const meta = [match.lineNumber ? t("classic.line", { number: match.lineNumber }) : "", status, score].filter(Boolean).join(" · ");
  return `<details class="row-card team-match-card team-match-preview tournament-match-disclosure" data-team-match-preview="${match.id}" data-match-disclosure="${match.id}" ${state.tournamentMatchViews?.[tournament.id]?.expanded?.[match.id] ? "open" : ""}>
    <summary class="team-match-preview-header">
      <div class="row-main">
        <div class="row-title">${teamRosterLabel(match.rosterA)}${match.rosterB ? ` vs ${teamRosterLabel(match.rosterB)}` : ""}</div>
        ${pairingWarningsMarkup(teamPairingWarnings(match))}
        ${teamMatchProgressMarkup(match)}
        ${meta ? `<div class="row-meta">${escapeHtml(meta)}</div>
        ${match.isBye ? "" : teamTableImageMarkup(match.table?.imageId ? match.table : match.mission || match.table)}` : ""}
      </div>
    </summary>
    <div class="tournament-match-content">
      ${match.resolution === "bye" ? "" : `<a href="/tournament#/team-matches/${match.id}" data-app-link class="small-button" data-team-pairing-open="${match.id}">${t("play.teamPairings.open")}</a>`}
      ${teamMatchGamesMarkup(match, { showProgress: false, readOnly: true, preview: true, adminReview })}</div>
  </details>`;
}

function teamTournamentMatchPreviewsMarkup(data) {
  const rounds = data.rounds || [];
  if (!rounds.length) return `<div class="empty">${t("tournaments.matches.empty")}</div>`;
  return tournamentRoundsTabbedMarkup(rounds, (match) => teamTournamentMatchPreviewMarkup(match, data.tournament || {}), data.tournament?.id, data.tournament);
}

function teamTournamentRoundsMarkup(data) {
  return `<div data-team-match-previews="${data.tournament.id}">${teamTournamentMatchPreviewsMarkup(data)}</div>`;
}

function wireTeamMatchPreviews(root) {
  wireRosterLinks(root);
  wireTeamGameResultButtons(root);
  root.querySelectorAll("[data-team-pairing-open]").forEach((button) => {
    onLive(button, "click", () => openTeamPairing(button.dataset.teamPairingOpen));
  });
}

function wireTeamGameResultButtons(root = document) {
  root.querySelectorAll("[data-team-game-result], [data-team-game-review]").forEach((button) => {
    onLive(button, "click", async () => {
      const gameId = Number(button.dataset.teamGameResult || button.dataset.teamGameReview);
      const origin = navigationUrl();
      const tab = state.tournamentInfoTab;
      button.disabled = true;
      try {
        stopTeamPairingPoll();
        const game = await loadGame(gameId);
        if (game === undefined || navigationUrl() !== origin || state.tournamentInfoTab !== tab) return;
        if (!game) {
          setMessage(state.gamesError || t("games.detail.notFound"), true);
          return;
        }
        const playerIds = game.playerIds || (game.players || []).map(player => player.userId ?? player.id);
        const isPlayer = playerIds.includes(state.me?.id);
        const isCaptain = [game.teamMatch?.rosterA, game.teamMatch?.rosterB]
          .some(roster => roster?.captainUserId === state.me?.id);
        const adminEdit = canManageGameUi(game) && (button.dataset.teamGameAdminResult === "1" || (!isPlayer && !isCaptain));
        const adminReview = button.dataset.teamGameAdminReview === "1" && canManageGameUi(game);
        if (adminEdit || adminReview) state.administrationContext = true;
        if (button.dataset.teamGameReview) {
          if (game.status !== "pending_confirmation" || !game.pendingResult?.result || !teamGameResultPermissions(game).canReview) {
            await openGameDetail(game.id);
            return;
          }
          renderResultReview(game.id);
        } else renderResultForm(game.id, { adminEdit });
      } catch (err) { setMessage(err.message, true); }
      finally { if (button.isConnected) button.disabled = false; }
    });
  });
}

const tournamentFeed = { key: "", revision: null, data: null, anchor: null, epoch: -1, userId: null, fetchedAt: 0 };

function tournamentLiveEditing() {
  return tournamentWritesPending > 0 || Boolean(document.querySelector('dialog[open], .tournament-settings-menu[open], [data-round-setup-modal], [data-live-dirty], .tournament-registration-shell, [data-tournament-result-form], [data-result-form]'))
    || Boolean(document.activeElement?.matches('input, textarea, select, [contenteditable="true"]'));
}

async function fetchLiveRefresh(target) {
  if (!["tournament", "adminTournament"].includes(target.kind)) return api(target.url);
  const epoch = tournamentRefreshEpoch;
  const userId = state.me?.id ?? null;
  // Ask for the revision of this tournament: the platform-wide one moves on
  // every change anywhere and made each open page download its tournament again.
  const tournamentId = Number(target.kind === "tournament" ? state.publicTournamentDetail?.tournament?.id : target.id);
  const feed = await api(Number.isInteger(tournamentId) && tournamentId > 0
    ? `/api/tournaments/revision?tournament=${tournamentId}` : "/api/tournaments/revision");
  // A tournament's revision does not move for what belongs to the viewer (their
  // own teams), so an unchanged revision is trusted for a minute at most.
  if (target.key === tournamentFeed.key && target.anchor === tournamentFeed.anchor &&
      epoch === tournamentFeed.epoch && userId === tournamentFeed.userId && feed.revision === tournamentFeed.revision &&
      Date.now() - tournamentFeed.fetchedAt < 60000 &&
      JSON.stringify(feed) === tournamentFeed.data?._livePermissionsKey) return tournamentFeed.data;
  if ((feed.isAdmin || feed.capabilities?.canOpenAdministration) && !await loadAdminUi()) throw new Error("Could not load admin controls");
  const id = target.kind === "tournament" ? state.publicTournamentDetail?.tournament?.id : null;
  const management = Boolean(id && (feed.isAdmin || feed.managedTournamentIds?.includes(id)));
  const url = id ? management ? `/api/admin/tournaments/${id}` : `/api/tournaments/${encodeURIComponent(target.id)}` : target.url;
  const data = { ...await api(url), management, _liveRole: feed.isAdmin, _livePermissions: feed, _livePermissionsKey: JSON.stringify(feed) };
  // Cache the response, not just the revision: a selected text range can defer
  // rendering it for several polling cycles. The controller owns stale-response
  // rejection and applies only after interactions finish.
  if (epoch === tournamentRefreshEpoch && userId === (state.me?.id ?? null)) {
    Object.assign(tournamentFeed, { key: target.key, anchor: target.anchor, epoch, userId, revision: feed.revision, data, fetchedAt: Date.now() });
  }
  return data;
}

document.addEventListener("input", event => {
  const form = event.target.closest?.("form, .tournament-participant-admin");
  if (event.target.matches?.("[data-registration-paid], [data-check-in-entry], [data-participant-search], [data-attendance-filter]")) return;
  if (form && (state.view === "tournaments" || tournamentSlugFromLocation())) form.dataset.liveDirty = "1";
}, true);

function tournamentLogoMarkup(tournament) {
  const ownLogo = /^(?:data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+|\/api\/tournament-logos\/\d+\?v=[a-f0-9]+)$/i.test(tournament.logoData || "");
  const fallback = providerLogoUrl(tournament.provider);
  const src = ownLogo ? tournament.logoData : fallback;
  if (!src) return "";
  return `<img class="tournament-logo" loading="lazy" decoding="async" src="${escapeHtml(src)}" data-event-logo="${ownLogo ? escapeHtml(fallback) : ""}" alt="${escapeHtml(t("tournaments.logo.alt", { name: tournament.name || "" }))}">`;
}

document.addEventListener("error", event => {
  const image = event.target;
  if (!image.matches?.("[data-event-logo]")) return;
  if (image.dataset.eventLogo) {
    image.src = image.dataset.eventLogo;
    image.dataset.eventLogo = "";
  } else {
    const hero = image.closest(".tournament-preview-hero");
    image.closest(".tournament-preview-logo")?.remove();
    hero?.classList.remove("has-logo");
    image.remove();
  }
}, true);

function tournamentLogoField(tournament = {}, disabledAttrs = "") {
  return `<div class="field tournament-logo-upload">
    <label>${t("tournaments.logo.label")}</label>
    <div class="tournament-logo-controls">
      <img class="tournament-logo" data-tournament-logo-preview ${tournament.logoData ? `src="${escapeHtml(tournament.logoData)}"` : "hidden"} alt="${t("tournaments.logo.preview")}">
      <input type="file" name="tournamentLogo" accept="image/png,image/jpeg,image/webp,image/gif" data-tournament-logo-file ${disabledAttrs}>
      <input type="hidden" name="logoData">
      <button class="danger-button" type="button" data-tournament-logo-remove ${tournament.logoData ? "" : "hidden"} ${disabledAttrs}>${t("tournaments.logo.remove")}</button>
    </div>
    <span class="field-help" data-tournament-logo-status>${t("tournaments.logo.hint")}</span>
  </div>`;
}

async function resizeTournamentLogo(file) {
  if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) throw new Error(t("tournaments.logo.typeError"));
  if (file.size > 1024 * 1024) throw new Error(t("tournaments.logo.sizeError"));
  const image = await loadImage(file);
  const scale = Math.min(1, 640 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return blobToDataUrl(await canvasToBlob(canvas, "image/webp", 0.85));
}

function wireTournamentLogo(form) {
  const input = form.querySelector("[data-tournament-logo-file]");
  if (!input) return;
  const preview = form.querySelector("[data-tournament-logo-preview]");
  const remove = form.querySelector("[data-tournament-logo-remove]");
  const status = form.querySelector("[data-tournament-logo-status]");
  let version = 0;
  const apply = (value) => {
    form.elements.logoData.value = value;
    form.elements.logoData.dataset.changed = "1";
    preview.hidden = !value;
    if (value) preview.src = value;
    else preview.removeAttribute("src");
    remove.hidden = !value;
    form.dataset.logoLoading = "";
    form.dispatchEvent(new CustomEvent("tournament-autosave-request", { bubbles: true }));
  };
  input.addEventListener("change", async () => {
    const current = ++version;
    const file = input.files?.[0];
    form.dataset.logoLoading = "";
    if (!file) return;
    form.dataset.logoLoading = "1";
    status.textContent = t("tournaments.logo.loading");
    try {
      if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) throw new Error(t("tournaments.logo.typeError"));
      if (file.size > 1024 * 1024) throw new Error(t("tournaments.logo.sizeError"));
      const value = await resizeTournamentLogo(file);
      if (version !== current) return;
      apply(value);
      status.textContent = file.name;
    } catch (err) {
      if (version !== current) return;
      input.value = "";
      status.textContent = err.message;
      setMessage(err.message, true);
    } finally {
      if (version === current) form.dataset.logoLoading = "";
    }
  });
  remove.addEventListener("click", async () => {
    if (!await confirmDelete(t("dialog.tournaments.removeLogo"), t("tournaments.logo.remove"))) return;
    version += 1;
    input.value = "";
    status.textContent = t("tournaments.logo.hint");
    apply("");
  });
}

function updateTournamentFormatFields(form) {
  const format = form.querySelector("[data-admin-tournament-format]")?.value || "single_elimination";
  form.querySelectorAll("[data-format-field]").forEach((field) => {
    const active = field.dataset.formatField === format;
    field.hidden = !active;
    field.querySelectorAll("input, select, textarea").forEach((control) => {
      if (!control.dataset.initialDisabled) {
        control.dataset.initialDisabled = control.disabled ? "1" : "0";
      }
      control.disabled = !active || control.dataset.initialDisabled === "1";
    });
  });
}

function handleTournamentRulesFile(input) {
  const form = input.closest("form");
  const file = input.files?.[0];
  const hidden = form?.elements.rulesFileData;
  const status = form?.querySelector("[data-tournament-rules-file-status]");
  if (!form || !hidden) return;
  if (!file) {
    hidden.value = "";
    form.dataset.rulesFileLoading = "";
    if (status) status.textContent = form.dataset.existingRulesLinkType === "pdf" ? t("admin.tournament.field.existingPdf") : t("admin.tournament.field.noPdfSelected");
    return;
  }
  const looksLikePdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  if (!looksLikePdf) {
    input.value = "";
    hidden.value = "";
    form.dataset.rulesFileLoading = "";
    if (status) status.textContent = t("admin.tournament.rulesFile.choosePdf");
    setMessage(t("admin.tournament.rulesFile.mustBePdf"), true);
    return;
  }
  if (file.size > MAX_TOURNAMENT_RULES_PDF_SIZE) {
    input.value = "";
    hidden.value = "";
    form.dataset.rulesFileLoading = "";
    if (status) status.textContent = t("admin.tournament.rulesFile.tooLarge");
    setMessage(t("admin.tournament.rulesFile.tooLargeMessage"), true);
    return;
  }
  form.dataset.rulesFileLoading = "1";
  if (status) status.textContent = t("admin.tournament.rulesFile.loading");
  const reader = new FileReader();
  reader.onload = () => {
    hidden.value = String(reader.result || "");
    form.dataset.rulesFileLoading = "";
    if (form.elements.rulesLink) form.elements.rulesLink.value = "";
    if (status) status.textContent = file.name;
    form.dispatchEvent(new CustomEvent("tournament-autosave-request", { bubbles: true }));
  };
  reader.onerror = () => {
    input.value = "";
    hidden.value = "";
    form.dataset.rulesFileLoading = "";
    if (status) status.textContent = t("admin.tournament.rulesFile.readError");
    setMessage(t("admin.tournament.rulesFile.readErrorMessage"), true);
  };
  reader.readAsDataURL(file);
}

function syncTournamentTiebreakerFields(form) {
  form.querySelectorAll('[data-standings-tiebreakers]').forEach(block => {
    const custom = block.querySelector('input[type="checkbox"]');
    const fixed = block.dataset.tiebreakerFixed === '1';
    const inactive = block.closest('[data-team-mode-field]')?.hidden || block.closest('[data-individual-mode-field]')?.hidden;
    const locked = block.dataset.tiebreakerLocked === '1' || Boolean(inactive);
    custom.disabled = locked || fixed;
    block.querySelector('.tiebreaker-rank-list').hidden = !custom.checked;
    block.querySelectorAll('select').forEach(select => { select.disabled = locked || fixed || !custom.checked; });
  });
}

function updateTournamentTiebreakerSelects(form) {
  const selects = Array.from(form.querySelectorAll("[data-tournament-tiebreaker-select]"));
  const selected = new Set(selects.map((select) => select.value).filter(Boolean));
  selects.forEach((select) => {
    select.querySelectorAll("option").forEach((option) => {
      option.disabled = Boolean(option.value && option.value !== select.value && selected.has(option.value));
    });
  });
}

function currentTournamentDetail() {
  return state.adminTournamentDetail || state.publicTournamentDetail || null;
}

async function refreshTournamentParticipantView(tournament) {
  if (tournamentSlugFromLocation() && tournament?.slug) {
    await renderPublicTournamentRoute(tournament.slug, { force: true });
    return;
  }
  await adminUi().loadTournamentAdmin();
  renderTournaments();
}

function wireWaitlist(data, options) {
  const { tournament, waitlist } = data;
  if (options.admin && document.querySelector("[data-waitlist]")) adminUi().wireAdminRegistrationAnswers(data);
  document.querySelectorAll("[data-waitlist-promote], [data-waitlist-remove]").forEach(button => {
    onLive(button, "click", async () => {
      const promote = Boolean(button.dataset.waitlistPromote);
      const entry = waitlist.find(item => item.id === Number(button.dataset.waitlistPromote || button.dataset.waitlistRemove));
      if (!entry || button.disabled) return;
      const next = tournamentRegistrationCount(data) + 1;
      const limit = tournament.registrationLimit;
      const over = Boolean(promote && limit && next > limit);
      const reset = promote && tournament.status === "registration_closed" && data.rounds?.length;
      const vars = { name: entry.name, next, limit };
      if ((!promote || over || reset) && !await confirmAction({
        message: t(!promote ? "tournaments.waitlist.cancelConfirm" : over ? "tournaments.waitlist.overConfirm" : "tournaments.waitlist.resetRound", vars),
        note: over && reset ? t("tournaments.waitlist.resetRound", vars) : "",
        confirmLabel: over ? t("tournaments.waitlist.over") : button.textContent.trim(),
        danger: !promote || over
      })) return;
      button.disabled = true;
      try {
        const path = `/tournaments/${tournament.id}/waitlist/${entry.id}`;
        if (promote) await api("/api/admin" + path + "/promote", { method: "POST", body: { confirmOverLimit: over } });
        else await api("/api" + path, { method: "DELETE" });
        await refreshTournamentParticipantView(tournament);
      } catch (error) {
        button.disabled = false;
        const message = error.message === "Registration limit reached" ? t("tournaments.waitlist.fullNow") : error.message;
        const alert = document.querySelector("[data-waitlist-error]");
        if (alert) alert.textContent = message;
        else setMessage(message, true);
      }
    });
  });
}

function wireTournamentInfoControls(data, options = {}) {
  if (data?.waitlist?.length) wireWaitlist(data, options);
  if (data?.tournament?.checkInEnabled) wireTournamentCheckIns(document, data);
  const pairingsButton = document.querySelector("[data-round-pairings-text]");
  onLive(pairingsButton, "click", async () => {
    const text = roundPairingsText(tournamentPreviewRound(data.rounds));
    const output = document.querySelector("[data-round-pairings-output]");
    const status = document.querySelector("[data-round-pairings-status]");
    output.value = text;
    output.hidden = false;
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = t("admin.tournament.detail.copied");
    } catch {
      output.focus();
      output.select();
      status.textContent = t("tournaments.round.copyManually");
    }
  });
  wireTournamentResultsControls(data);
  wireLeaderboardProfiles();
  wireTournamentRoundTabs();
  wireTeamRosterDetailsControls(data, options);
  if (data?.tournament?.participantMode === "team") wireTeamTournamentControls(data, options);
  wireTeamTournamentStandingsTabs(data, options);
  wireTournamentTabButtons(document, data, options);
  if (document.querySelector("[data-admin-tournament-table-add]")) {
    adminUi().wireTournamentTableAdminControls();
  }
  if (document.querySelector("[data-participant-list]")) {
    wireComboFields();
    adminUi().wireTournamentParticipantAdminControls(data);
  }
  // Bind every row's profile links before restoring filters that hide some rows.
  wireTournamentDataTables(data);
}

function wireTournamentTabButtons(root, data, options) {
  root.querySelectorAll("[data-tournament-info-tab]").forEach((button) => {
    onLive(button, "click", async () => {
      const tab = button.dataset.tournamentInfoTab || "preview";
      state.tournamentInfoTab = tab;
      if (options.publicRoute && (tab === "my-registration" || tab === "waitlist")) {
        pushAppLocation(tournamentPublicPath(data.tournament.slug) + "#" + tab, { replace: true });
      } else if (options.publicRoute && (window.location.hash === "#my-registration" || window.location.hash === "#waitlist" || (window.location.hash === "#matches" && tab !== "matches") ||
        (window.location.hash === "#settings" && tab !== "settings"))) {
        pushAppLocation(tournamentPublicPath(data.tournament.slug), { replace: true });
      }
      const origin = navigationUrl();
      try {
        if (options.admin && state.tournamentInfoTab === "participants" && canManageTournamentParticipants(data)) {
          if (!state.adminUsers.length) await adminUi().loadAdminUsers();
        }
        if (options.publicRoute && (navigationUrl() !== origin || !isCurrentPublicTournamentRoute(data?.tournament?.slug) || state.tournamentInfoTab !== tab)) return;
        if (options.publicRoute) renderPublicTournament(data);
        else renderTournaments();
        if (button.dataset.focusEntries !== undefined || button.dataset.focusRegistration !== undefined) {
          const heading = document.querySelector(".tournament-tab-heading h3");
          if (heading) {
            heading.tabIndex = -1;
            heading.focus({ preventScroll: true });
            heading.scrollIntoView({ block: "center" });
          }
        }
        rememberNavigationContext();
      } catch (err) {
        setMessage(err.message, true);
      }
    });
  });

}

function wireTeamTournamentStandingsTabs(data, options = {}) {
  document.querySelectorAll("[data-team-standings-tab]").forEach(button => {
    onLive(button, "click", () => {
      (state.teamTournamentStandingsTabs ||= {})[data.tournament.id] = button.dataset.teamStandingsTab === "individual" ? "individual" : "team";
      if (options.publicRoute) renderPublicTournament(data);
      else renderTournaments();
      rememberNavigationContext();
    });
  });
}

function wireTournamentDataTables(data) {
  if (!data?.tournament) return;
  const views = state.tournamentTableViews ||= {};
  const factionsFor = person => person?.factionHidden ? [] : tournamentRegisteredFactions(person || {});
  const matchesFaction = (row, filters) => (!filters.team && filters.classification === "all") ||
    (row.factions || []).some(team => statsTeamFilterMatchesWithFilters(team, filters));
  const enhance = (selector, key, options) => document.querySelectorAll(selector).forEach(table => {
    const id = `${data.tournament.id}:${key}`;
    scopeAdministrationLinks(table);
    const individual = key === "teamIndividualStandings";
    const mine = individual || key === "individualStandings" || key === "teamStandings" ? viewerStanding(data, individual) : null;
    const viewerIndex = mine ? (individual ? data.individualStandings : displayedStandings(data)).indexOf(mine) : -1;
    TGTVTournamentTables.enhance(table, { t, key, viewerIndex, view: views[id] ||= {},
      onChange: rememberNavigationContext, ...options,
      factionLabel: team => KTCustomKillTeams.display(team),
      factions: options.factions?.map(team => KTCustomKillTeams.parse(team) ? team : canonicalKillTeamName(team)).filter(Boolean) });
  });

  const individualTable = document.querySelector(".individual-standings-table");
  if (individualTable) {
    const participants = TGTVTournamentResults.standingsParticipants(data);
    const metadata = displayedStandings(data).map(row => ({ factions: factionsFor(participants.get(row.participantId)) }));
    enhance(".individual-standings-table", "individualStandings", {
      types: { 1: "text", 2: "text", 4: "record" }, ascendingColumns: [0], defaultSort: { column: 0, direction: "asc" },
      metadata, factions: metadata.flatMap(row => row.factions), matches: matchesFaction,
      searchPlaceholder: "tournaments.table.searchPlayers"
    });
  }
  const teamTable = document.querySelector(".team-standings-table");
  if (teamTable) {
    const rosters = new Map((data.rosters || []).map(roster => [roster.id, roster]));
    const metadata = displayedStandings(data).map(row => {
      const roster = rosters.get(Number(row.rosterId || row.roster?.id));
      const members = (roster?.members || []).filter(member => !member.endedAt);
      return { factions: members.flatMap(factionsFor),
        searchText: [roster?.team?.name || roster?.teamNameSnapshot, ...members.map(member => member.displayNameSnapshot)].filter(Boolean).join(" ") };
    });
    enhance(".team-standings-table", "teamStandings", {
      types: { 1: "text", [teamTable.tHead.rows[0].cells.length - 1]: "record" },
      ascendingColumns: [0], defaultSort: { column: 0, direction: "asc" },
      metadata, factions: metadata.flatMap(row => row.factions), matches: matchesFaction,
      searchPlaceholder: "tournaments.table.searchRosters"
    });
  }
  if (document.querySelector(".team-individual-standings-table")) {
    enhance(".team-individual-standings-table", "teamIndividualStandings", {
      types: { 1: "text", 2: "text", 7: "record" },
      ascendingColumns: [0], defaultSort: { column: 0, direction: "asc" },
      searchPlaceholder: "tournaments.table.searchPlayers"
    });
  }
  if (document.querySelector("[data-tournament-table-kind]")) {
    const games = (data.tournamentGames || []).filter(game => game.status === "completed" && game.result);
    const picks = tournamentFactionPicks(data);
    const teams = tournamentKillTeamStats(games, picks.rows);
    const factions = teams.map(row => row.key);
    enhance('[data-tournament-table-kind="tacOps"]', "tacOps", {
      types: { 0: "text" }, defaultSort: { column: 3, direction: "desc" }, gamesColumn: 1,
      factions, matchesClassification: statsTeamFilterMatchesWithFilters, minimumGames: true, searchPlaceholder: "tournaments.table.searchTacOps",
      filteredTable: filters => tournamentTacOpStatsTable(tacOpWinrateSummary(games, filters, false).rows)
    });
    enhance('[data-tournament-table-kind="killTeams"]', "killTeams", {
      types: { 0: "text", 2: "record" }, factions, matchesClassification: statsTeamFilterMatchesWithFilters, minimumGames: true,
      metadata: teams.map(row => ({ factions: [row.key], games: row.matches })), matches: matchesFaction,
      searchPlaceholder: "tournaments.table.searchKillTeams"
    });
  }
}

function wireTournamentRoundTabs(root = document) {
  root.querySelectorAll("[data-tournament-round-switcher]").forEach((switcher) => {
    const views = state.tournamentMatchViews ||= {};
    const view = views[switcher.dataset.roundSelectionKey] ||= { queries: {}, expanded: {} };
    switcher.querySelectorAll("[data-tournament-round-panel]").forEach(panel => {
      const input = panel.querySelector("[data-round-match-search]");
      const reset = panel.querySelector("[data-round-search-reset]");
      if (!input) return;
      const rows = [...panel.querySelectorAll("[data-round-match]")];
      const filter = () => {
        const terms = normalizeTournamentMatchSearch(input.value).split(" ").filter(Boolean);
        let shown = 0;
        for (const row of rows) {
          row.hidden = !terms.every(term => row.dataset.roundSearchText.includes(term));
          if (!row.hidden) shown += 1;
        }
        panel.querySelector("[data-round-search-count]").textContent = t("tournaments.round.searchCount", { shown, total: rows.length });
        panel.querySelector("[data-round-search-empty]").hidden = shown > 0;
        reset.disabled = !input.value;
      };
      onLive(input, "input", () => {
        (view.queries ||= {})[panel.dataset.tournamentRoundPanel] = input.value;
        filter();
        rememberNavigationContext();
      });
      onLive(reset, "click", () => {
        input.value = "";
        (view.queries ||= {})[panel.dataset.tournamentRoundPanel] = "";
        filter();
        rememberNavigationContext();
        input.focus();
      });
      filter();
    });
    switcher.querySelectorAll("[data-match-disclosure]").forEach(details => {
      onLive(details, "toggle", () => {
        (view.expanded ||= {})[details.dataset.matchDisclosure] = details.open;
        rememberNavigationContext();
      });
    });
    const selectRound = (roundNumber) => {
      switcher.querySelectorAll("[data-tournament-round-tab]").forEach((tab) => {
        const selected = tab.dataset.tournamentRoundTab === roundNumber;
        tab.classList.toggle("active", selected);
        tab.setAttribute("aria-selected", selected ? "true" : "false");
      });
      switcher.querySelectorAll("[data-tournament-round-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.tournamentRoundPanel !== roundNumber;
      });
    };
    const savedRound = currentNavigationEntry()?.context?.tournamentRound;
    const tabs = [...switcher.querySelectorAll("[data-tournament-round-tab]")];
    if (tabs.some((tab) => tab.dataset.tournamentRoundTab === savedRound)) selectRound(savedRound);
    const selected = tabs.find(tab => tab.getAttribute("aria-selected") === "true");
    if (selected) {
      const strip = selected.parentElement;
      const target = selected.getBoundingClientRect(), bounds = strip.getBoundingClientRect();
      if (target.right > bounds.right) strip.scrollLeft += target.right - bounds.right;
      else if (target.left < bounds.left) strip.scrollLeft -= bounds.left - target.left;
    }
    switcher.querySelectorAll("[data-tournament-round-tab]").forEach((button) => {
      onLive(button, "click", () => {
        if (switcher.dataset.roundSelectionKey) tournamentRoundSelections.set(switcher.dataset.roundSelectionKey, Number(button.dataset.tournamentRoundTab));
        selectRound(button.dataset.tournamentRoundTab);
        rememberNavigationContext();
      });
    });
  });
}

function setFormValue(body, form, fieldName) {
  const field = form.elements[fieldName];
  if (!field || field.disabled) return;
  body[fieldName] = field.value;
}

async function openNextRoundSetupModal(tournamentId) {
  try {
    const preview = await api(`/api/admin/tournaments/${tournamentId}/rounds/next/preview`);
    renderRoundSetupModal(preview);
  } catch (err) {
    setMessage(err.message, true);
  }
}

function closeRoundSetupModal() {
  const dialog = document.querySelector("[data-round-setup-modal]");
  dialog?.close();
  dialog?.remove();
}

function renderRoundSetupModal(preview) {
  closeRoundSetupModal();
  const tournament = state.adminTournamentDetail?.tournament || {};
  const round = preview.round || {};
  const tables = preview.tables || state.adminTournamentDetail?.tables || [];
  document.body.insertAdjacentHTML("beforeend", `
    <dialog class="modal-backdrop" data-round-setup-modal aria-labelledby="round-setup-title">
      <section class="card panel round-setup-dialog">
        <div class="panel-header">
          <div>
            <h2 id="round-setup-title">${t(preview.activePairings ? "admin.round.pairingsTitle" : preview.tableOnly ? "admin.round.tablesTitle" : preview.prepared ? "admin.roundSetup.firstPairingsTitle" : preview.restoredDraft ? "admin.roundSetup.regenerateTitle" : "admin.roundSetup.title", { number: round.roundNumber || "" })}</h2>
            <p class="muted">${t(preview.activePairings ? "admin.round.pairingsHint" : preview.tableOnly ? "admin.round.tablesHint" : preview.prepared ? "admin.roundSetup.prepareHint" : preview.restoredDraft ? "admin.roundSetup.restoredHint" : "admin.roundSetup.hint")}</p>
          </div>
          <button class="ghost-button" type="button" data-round-setup-close>${t("common.cancel")}</button>
        </div>
        <form class="round-setup-form${preview.activePairings ? " active-pairings" : ""}" data-round-setup-form>
          ${tournament.venueMode === "tts" && !preview.tableOnly ? roundDeadlineField(round) : ""}
          ${preview.activePairings ? roundMissionFields(tournament, round, true) : ""}
          ${!preview.tableOnly ? `<div class="round-setup-tools">
            ${preview.prepared ? '<strong data-round-setup-summary aria-live="polite"></strong>' : ""}
            <button class="small-button" type="button" data-round-setup-shuffle>${t("admin.roundSetup.shuffle")}</button>
          </div>` : ""}
          ${preview.activePairings ? `<div class="field-help" data-round-setup-unassigned></div>${preview.lockedMatches.length ? `<section class="admin-subpanel"><h3>${t("admin.round.lockedPairings")}</h3><div class="list">${preview.lockedMatches.map(match => {
            const side = player => {
              const name = KTEntityLinks.player(player, player?.displayName || "—", { newTab: true });
              return player?.status === "removed" ? `<s>${name}</s>` : name;
            };
            const label = match.doubleForfeit ? t("tournaments.match.doubleForfeit") : tournamentMatchStatusLabel(match.status);
            return `<div class="row-card compact-row-card"><div class="row-main">
              <div class="row-title">${side(match.participantA)} vs ${match.isBye ? t("tournaments.match.byeUpper") : side(match.participantB)}</div>
              <div class="row-meta">${escapeHtml(label)}</div></div></div>`;
          }).join("")}</div></section>` : ""}` : ""}
          <div class="round-setup-list" data-round-setup-list>
            ${(preview.tableOnly ? [] : round.matches || []).map((match, index) =>
              match.isBye ? `<input type="hidden" data-round-bye-index="${index}" value="${match.participantAId || ""}">`
              : preview.teamRound ? teamRoundSetupMatchRow(match, tables) : roundSetupMatchRow(match, tournament, tables, preview.participants, tournament.format === "swiss", preview.activePairings)
            ).join("")}
          </div>
          ${tournament.format === "swiss" && !preview.teamRound && !preview.tableOnly ? `<div><button class="small-button" type="button" data-round-setup-add-empty>${t("admin.roundSetup.addEmpty")}</button></div>` : ""}
          ${preview.activePairings ? "" : preview.tableOnly ? teamTableSetupFields(tables, tournament.venueMode, preview.lines === false && tournament.venueMode === "tts" && tournament.pairingType !== "sword_shield_classic") : preview.teamRound ? teamRoundMissionFields(tables, round, preview.reuseLines, tournament) : roundMissionFields(tournament, round)}
          <div class="round-setup-footer">
            <div class="row-actions">
              <button class="primary-button" type="submit">${t(preview.activePairings || preview.tableOnly ? "common.save" : preview.prepared ? "admin.roundSetup.prepareSubmit" : preview.restoredDraft ? "admin.roundSetup.regenerateSubmit" : "admin.roundSetup.submit")}</button>
            </div>
            <div class="message" data-round-setup-message role="status"></div>
          </div>
        </form>
      </section>
    </dialog>
  `);
  wireRoundSetupModal(tournament, tables, preview);
}

function teamRoundMissionFields(tables = [], round = {}, reuseLines = false, tournament = state.adminTournamentDetail?.tournament) {
  const doubles = teamSizeFor(tournament) === 2;
  const classic = tournament?.pairingType === "sword_shield_classic";
  const venue = tournament?.venueMode;
  const sharedTables = !classic && venue !== "irl";
  return `<section class="admin-subpanel"><p class="muted">${t(sharedTables ? (doubles ? "wtcDoubles.tablesHint" : "teams.tournament.tablesHint") : venue === "irl" ? "classic.readyIrl" : "classic.readyTts")}</p>
    <p class="muted">${t(doubles ? "doubles.missionsHint" : classic ? "classic.missionsHint" : "teams.tournament.missionPoolHint")}</p>
    ${doubles ? `<div class="grid-2">${Array.from({ length: 4 }, (_, index) => `
      <div class="field">
        <label for="doubles-mission-${index}">${t("classic.mission", { number: index + 1 })}</label>
        <select id="doubles-mission-${index}" name="doublesMission-${index}" required>${opsForGame(tournament).critOpOptions.map(mission => `<option value="${escapeHtml(mission)}" ${round.missions?.[index]?.critOp === mission ? "selected" : ""}>${escapeHtml(mission)}</option>`).join("")}</select>
      </div>`).join("")}</div>` : ""}
    ${reuseLines && !sharedTables ? savedTeamLinesMarkup(tables) : teamTableSetupFields(tables, venue, sharedTables)}</section>`;
}

function savedTeamLinesMarkup(tables) {
  const size = teamSizeFor(state.adminTournamentDetail?.tournament);
  return `<section class="saved-team-lines" data-saved-team-lines>
    <div data-team-lines-summary>
      <h4>${t("classic.savedLines")}</h4>
      <p class="muted">${t("classic.savedLinesHint")}</p>
      <div class="saved-team-lines-list">${Array.from({ length: tables.length / size }, (_, index) => `<div class="row-card compact-row-card"><strong>${t("classic.line", { number: index + 1 })}</strong><span>${tables.slice(index * size, index * size + size).map(table => escapeHtml(t("tournaments.match.table", { number: table.tableNumber }))).join(" · ")}</span></div>`).join("")}</div>
      <button class="small-button" type="button" data-team-lines-edit>${t("classic.editLines")}</button>
    </div>
    <div data-team-lines-editor hidden></div>
  </section>`;
}

function teamTableSetupFields(tables = [], venueMode = "tts", sharedTables = false) {
  const optionalKillzone = venueMode === "irl";
  const size = teamSizeFor(state.adminTournamentDetail?.tournament);
  return `${sharedTables ? "" : `<p class="muted">${t(size === 2 ? "doubles.linesHint" : optionalKillzone ? "classic.linesHintIrl" : "classic.linesHint")}</p>`}<div class="team-table-setup">${Array.from({ length: sharedTables ? size : Math.max(size, tables.length) }, (_, index) => `
    ${!sharedTables && index % size === 0 ? `<h4 class="team-line-heading">${t("classic.line", { number: index / size + 1 })}</h4>` : ""}
    <section class="team-table-setup-card" data-team-table-setup="${index}">
      ${tables[index]?.id ? `<input type="hidden" name="teamTableId-${index}" value="${Number(tables[index].id)}">` : ""}
      <div class="grid-3">
        <div class="field">
          <label for="team-table-number-${index}">${t("admin.tournament.tables.field.number")}</label>
          <input id="team-table-number-${index}" name="teamTableNumber-${index}" type="number" min="1" max="2147483647" step="1" required value="${Number(tables[index]?.tableNumber) || index + 1}">
        </div>
        <div class="field">
          <label for="team-killzone-${index}">${t(optionalKillzone ? "classic.killzoneOptional" : "games.result.killzoneLabel")}</label>
          <select id="team-killzone-${index}" name="teamKillzone-${index}" ${optionalKillzone ? "" : "required"}><option value="">${t("games.result.notSelected")}</option>${killzoneOptionsHtml(tables[index]?.killzone)}</select>
        </div>
        <div class="field">
          <label for="team-layout-${index}">${t("admin.tournament.tables.field.deployment")}</label>
          <select id="team-layout-${index}" name="teamLayout-${index}" required><option value="">${t("games.result.notSelected")}</option>${mapLayoutNumbers(tables[index]?.killzone).map((number) => `<option value="${number}" ${Number(tables[index]?.deployment) === number ? "selected" : ""}>${number}</option>`).join("")}</select>
        </div>
      </div>
      ${venueMode === "irl" ? "" : teamTableImageField(tables[index], index)}
    </section>`).join("")}</div>`;
}

function teamTableSetupPayload(form) {
  let count = 0;
  while (form.elements[`teamKillzone-${count}`]) count += 1;
  return Array.from({ length: count }, (_, index) => ({
    ...(form.elements[`teamTableId-${index}`] ? { id: Number(form.elements[`teamTableId-${index}`].value) } : {}),
    ...(form.elements[`teamTableNumber-${index}`] ? { tableNumber: Number(form.elements[`teamTableNumber-${index}`].value) } : {}),
    killzone: form.elements[`teamKillzone-${index}`].value, deployment: Number(form.elements[`teamLayout-${index}`].value),
    ...(form.elements[`teamImageData-${index}`] ? { imageId: Number(form.elements[`teamImageId-${index}`].value) || null,
      imageData: form.elements[`teamImageData-${index}`].value || null } : {}) }));
}

function teamTableImageField(table = {}, index) {
  const imageId = Number(table.imageId) || 0;
  return `<div class="field team-table-image-field">
    <label for="team-table-image-${index}">${t("teams.tableImage.label")}</label>
    <input id="team-table-image-${index}" type="file" accept="image/png,image/jpeg,image/webp" data-team-table-image-file>
    <span class="field-help">${t("teams.tableImage.hint")}</span>
    <input type="hidden" name="teamImageId-${index}" value="${imageId || ""}">
    <input type="hidden" name="teamImageData-${index}" value="">
    <img class="team-table-image" data-team-table-image-preview ${imageId ? `src="/api/tournament-table-images/${imageId}"` : "hidden"} alt="${t("teams.tableImage.label")}">
    <button class="danger-button" type="button" data-team-table-image-remove ${imageId ? "" : "hidden"}>${t("teams.tableImage.remove")}</button>
    <span class="message error" data-team-table-image-error></span>
  </div>`;
}

function tableImageDimensions(width, height) {
  if (!(width > 0 && height > 0)) throw new Error(t("teams.tableImage.error"));
  const scale = 200 / Math.min(width, height);
  const resized = { width: Math.round(width * scale), height: Math.round(height * scale) };
  if (Math.max(resized.width, resized.height) > 8192) throw new Error(t("teams.tableImage.error"));
  return resized;
}

async function resizeTableImage(file) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 20 * 1024 * 1024) {
    throw new Error(t("teams.tableImage.error"));
  }
  const image = await loadImage(file);
  const dimensions = tableImageDimensions(image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await canvasToBlob(canvas, "image/png");
  if (blob.size > 1024 * 1024) throw new Error(t("teams.tableImage.error"));
  return blobToDataUrl(blob);
}

function wireTeamTableImages(form) {
  if (!form) return;
  form.querySelectorAll("[data-team-table-setup]").forEach((card) => {
    const index = card.dataset.teamTableSetup;
    const input = card.querySelector("[data-team-table-image-file]");
    if (!input || input.dataset.tableImageBound) return;
    input.dataset.tableImageBound = "true";
    const preview = card.querySelector("[data-team-table-image-preview]");
    const remove = card.querySelector("[data-team-table-image-remove]");
    const error = card.querySelector("[data-team-table-image-error]");
    let revision = 0;
    const apply = (value) => {
      form.elements[`teamImageId-${index}`].value = "";
      form.elements[`teamImageData-${index}`].value = value;
      preview.hidden = remove.hidden = !value;
      if (value) preview.src = value;
      else preview.removeAttribute("src");
      card.dispatchEvent(new Event("map-image-change"));
    };
    const clear = () => {
      revision += 1;
      delete card.dataset.imageLoading;
      input.value = "";
      error.textContent = "";
      apply("");
    };
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      const request = ++revision;
      card.dataset.imageLoading = "1";
      error.textContent = t("teams.tableImage.processing");
      try {
        const value = await resizeTableImage(file);
        if (request !== revision) return;
        apply(value);
        error.textContent = "";
      } catch (err) {
        if (request === revision) { error.textContent = err.message; input.value = ""; }
      } finally {
        if (request === revision) delete card.dataset.imageLoading;
      }
    });
    remove.addEventListener("click", async () => {
      if (await confirmAction({ message: t("teams.tableImage.removeConfirm"), confirmLabel: t("teams.tableImage.remove") })) clear();
    });
    // A table image is kept until explicitly removed or replaced.
  });
}

function teamRoundSetupMatchRow(match = {}, tables = []) {
  const tournament = state.adminTournamentDetail?.tournament || {};
  const size = teamSizeFor(tournament);
  const sharedTables = tournament.venueMode === "tts" && tournament.pairingType !== "sword_shield_classic";
  return `<div class="row-card compact-row-card round-setup-match-row"><div class="row-main"><div class="round-setup-match-grid">${teamRoundSetupRosterSelect("rosterAId", match.rosterAId)}${teamRoundSetupRosterSelect("rosterBId", match.rosterBId)}${sharedTables ? "" : `<label>${t("classic.line", { number: "" })}<select name="lineNumber">${Array.from({ length: tables.length / size }, (_, index) => `<option value="${index+1}" ${Number(match.lineNumber || match.bracketPosition) === index+1 ? "selected" : ""}>${t("classic.line", { number: index+1 })} · ${tables.slice(index*size,index*size+size).map(table => table.tableNumber).join(", ")}</option>`).join("")}</select></label>`}</div><div data-pairing-warnings></div></div></div>`;
}

function teamRoundSetupRosterSelect(name, selectedId = "") {
  const rosters = (state.adminTournamentDetail?.rosters || []).filter((roster) => ["registered", "active"].includes(roster.status));
  const allowBye = teamSizeFor(state.adminTournamentDetail?.tournament) !== 2 && name === "rosterBId" && rosters.length % 2 === 1;
  return `<div class="field"><label>${name === "rosterAId" ? t("teams.tournament.rosterA") : t("teams.tournament.rosterB")}</label><team-picker><select name="${name}" ${allowBye ? "" : "required"}><option value="" ${!selectedId ? "selected" : ""}>${t(allowBye ? "teams.pairing.bye" : "games.result.notSelected")}</option>${rosters.map((roster) => `<option value="${roster.id}" ${Number(selectedId) === roster.id ? "selected" : ""}>${escapeHtml(roster.name)}</option>`).join("")}</select></team-picker></div>`;
}

function roundMissionFields(tournament, round, activePairings = false) {
  const mission = round.mission || {};
  const useTables = tournament.venueMode === "irl";
  const killzoneField = activePairings || tournament.venueMode === "tts" ? `
    <div class="field">
      <label for="round-killzone">${t("games.result.killzoneLabel")}</label>
      <select id="round-killzone" name="roundKillzone">
        <option value="">${t(useTables ? "admin.round.tableMaps" : "games.result.notSelected")}</option>
        ${killzoneOptionsHtml(mission.killzone)}
      </select>
    </div>
    <div class="field">
      <label for="round-layout">${t("games.result.layoutLabel")}</label>
      <select id="round-layout" name="roundLayout" ${useTables && !mission.killzone ? "disabled" : ""}>
        <option value="">${t("games.result.notSelected")}</option>
        ${mapLayoutNumbers(mission.killzone).map(layout => `<option value="${layout}" ${Number(mission.layout) === layout ? "selected" : ""}>${layout}</option>`).join("")}
      </select>
    </div>
  ` : "";
  return `
    <section class="admin-subpanel">
      ${activePairings ? `<span class="field-help">${t("admin.round.missionHint")}</span>` : ""}
      <div class="${activePairings ? "killzone-grid" : "grid-2"}">
        ${activePairings ? "" : killzoneField}
        <div class="field">
          <label for="round-crit-op">${t("op.crit")}</label>
          <select id="round-crit-op" name="roundCritOp">
            <option value="">${t("games.result.notSelected")}</option>
            ${optionsHtml(opsForGame(tournament).critOpOptions, mission.critOp || "")}
          </select>
        </div>
        ${activePairings ? killzoneField : ""}
      </div>
    </section>
  `;
}

function roundSetupMatchRow(match = {}, tournament = {}, tables = [], participants, allowRemove = false, active = false) {
  const proxy = match.isProxyMatch;
  const fixed = (side, id, label) => `<div class="field"><label>${t("admin.roundSetup.player" + side)}</label>
    <select name="participant${side}Id" disabled><option value="${id || ""}">${escapeHtml(label)}</option></select></div>`;
  return `
    <div class="row-card compact-row-card round-setup-match-row" data-round-match-id="${match.id || ""}" ${proxy ? 'data-round-proxy="true"' : ""}>
      <div class="row-main">
        <div class="round-setup-match-grid ${tournament.venueMode === "irl" ? "has-table" : ""}">
          ${proxy && match.participantAId ? fixed("A", match.participantAId, match.participantA.displayName)
            : roundSetupPlayerSelect("participantAId", match.participantAId, participants)}
          ${proxy ? fixed("B", active ? match.participantBId : null, t("tournaments.match.proxy"))
            : roundSetupPlayerSelect("participantBId", match.participantBId, participants)}
          ${tournament.venueMode === "irl" ? roundSetupTableSelect(match.tableId, tables) : ""}
        </div>
        <div data-pairing-warnings></div>
      </div>
      <div class="row-actions">
        ${proxy ? "" : `<button class="small-button" type="button" data-round-setup-clear>${t("admin.roundSetup.clear")}</button>`}
        ${allowRemove && (!proxy || (active && !match.participantAId)) ? `<button class="small-button danger" type="button" data-round-setup-remove>${t("admin.roundSetup.remove")}</button>` : ""}
      </div>
    </div>
  `;
}

function roundSetupPlayerSelect(name, selectedId = "", pool) {
  const participants = pool || listedTournamentParticipants(state.adminTournamentDetail?.participants || [])
    .filter((participant) => ["joined", "active", "pending_placement"].includes(participant.status));
  return `
    <div class="field">
      <label>${name === "participantAId" ? t("admin.roundSetup.playerA") : t("admin.roundSetup.playerB")}</label>
      <select name="${name}" data-user-search>
        <option value="">${t("admin.roundSetup.emptySlot")}</option>
        ${participants.map((participant) => `
          <option value="${participant.id}" data-profile-id="${KTEntityLinks.playerId(participant)}" data-user-name="${escapeHtml(participant.displayName)}" ${Number(selectedId) === participant.id ? "selected" : ""}>
            ${escapeHtml(participant.displayName)}${participant.faction && !participant.factionHidden ? ` / ${escapeHtml(KTCustomKillTeams.display(participant.faction))}` : ""}
          </option>
        `).join("")}
      </select>
    </div>
  `;
}

function roundSetupTableSelect(selectedId, tables = []) {
  const selectedTable = tables.find((table) => Number(selectedId) === table.id);
  return `
    <div class="field">
      <label>${t("admin.roundSetup.tableLabel")}</label>
      <select name="tableId" aria-label="${t("admin.roundSetup.tableLabel")}">
        <option value="">${t("admin.roundSetup.auto")}</option>
        ${tables.map((table) => `
          <option value="${table.id}" data-deployment="${escapeHtml(table.deployment || "")}" data-killzone="${escapeHtml(table.killzone || "")}" data-image-id="${Number(table.imageId) || 0}" ${Number(selectedId) === table.id ? "selected" : ""}>
            ${escapeHtml(tableLabel(table))}
          </option>
        `).join("")}
      </select>
      <div data-round-table-map></div><span class="field-help" data-round-table-deployment>${selectedTable?.deployment ? t("tournaments.mission.deployment", { layout: mapLayoutLabel(selectedTable) }) : t("admin.roundSetup.deploymentAuto")}</span>
    </div>
  `;
}

function tableLabel(table = {}) {
  return [
    t("tournaments.match.table", { number: table.tableNumber }),
    table.killzone || "",
    table.deployment ? t("tournaments.mission.deployment", { layout: mapLayoutLabel(table) }) : ""
  ].filter(Boolean).join(" / ");
}

function roundSetupShuffleFields(form) {
  return [...form.querySelectorAll(".round-setup-match-row select")].filter(select =>
    ["participantAId", "participantBId", "rosterAId", "rosterBId"].includes(select.name) &&
    !select.disabled && select.value
  );
}

function shuffleRoundSetupPairings(form, random = Math.random) {
  const fields = roundSetupShuffleFields(form);
  if (fields.length < 2) return false;
  const values = fields.map(select => select.value);
  for (let index = values.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [values[index], values[other]] = [values[other], values[index]];
  }
  fields.forEach((select, index) => { select.value = values[index]; });
  return true;
}

async function redrawRoundSetupPairings(form, tournament, preview) {
  const { round, activePairings, teamRound } = preview;
  const prefix = teamRound ? "roster" : "participant";
  const rows = [...form.querySelectorAll(".round-setup-match-row")].map(row =>
    ["A", "B"].map(side => row.querySelector(`[name="${prefix}${side}Id"]`))
  ).filter(([a, b]) => !a.disabled && !b.disabled && a.value && (b.value || teamRound));
  if (!rows.length) return false;
  const ids = rows.flat().filter(field => field.value).map(field => Number(field.value));
  const { pairs } = await api(`/api/admin/tournaments/${tournament.id}/rounds/shuffle`, {
    method: "POST", body: {
      roundNumber: round.roundNumber,
      ...(activePairings ? { activeRoundId: round.id, expectedRevision: preview.revision } : {}),
      ...(!teamRound ? { participantIds: ids } : {})
    }
  });
  // Only replace opponents. Keep the table, mission, deadline and any incomplete rows.
  const selected = new Set(ids);
  if (pairs.length !== rows.length || pairs.flat().some(id => id != null && !selected.delete(id)) || selected.size) {
    throw new Error(t("admin.roundSetup.playersChanged"));
  }
  const changed = rows.some(([a, b], i) => Number(a.value) !== pairs[i][0] || (Number(b.value) || null) !== pairs[i][1]);
  rows.forEach(([a, b], i) => {
    a.value = String(pairs[i][0]);
    b.value = pairs[i][1] == null ? "" : String(pairs[i][1]);
  });
  return changed;
}

function updateRoundSetupSummary(summary, form, preview) {
  const prefix = preview.teamRound ? "roster" : "participant";
  const byes = (preview.round.matches || []).filter(match => match.isBye);
  const assigned = new Set(byes.map(match => String(match.participantAId)));
  let pairs = 0;
  for (const row of form.querySelectorAll(".round-setup-match-row")) {
    const a = row.querySelector(`[name="${prefix}AId"]`).value;
    const b = row.querySelector(`[name="${prefix}BId"]`).value;
    if (a) assigned.add(a);
    if (b && !row.dataset?.roundProxy) assigned.add(b);
    if (a && (b || row.dataset?.roundProxy)) pairs++;
  }
  const parts = [plural(preview.teamRound ? "admin.roundSetup.rosters" : "admin.roundSetup.players", assigned.size),
    plural("admin.roundSetup.pairs", pairs)];
  for (const match of byes) {
    const name = match.participantA?.displayName || t("games.filter.playerFallback", { id: match.participantAId });
    parts.push(t("admin.roundSetup.byeRecipient", { name }));
  }
  summary.textContent = parts.join(" · ");
}

function wireRoundSetupModal(tournament, tables, preview = {}) {
  const removedMatchIds = new Set();
  const form = document.querySelector("[data-round-setup-form]");
  const dialog = form.closest?.("[data-round-setup-modal]");
  if (dialog) {
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.addEventListener("keydown", event => {
      // A search input otherwise clears its selection and reopens the list on Escape.
      if (event.key !== "Escape" || event.defaultPrevented || !event.target.matches("[data-combo-input]")) return;
      event.preventDefault();
      closeRoundSetupModal();
    });
    dialog.showModal();
  }
  const updatePlayers = () => {
    updateRoundSetupPlayerSelects();
    if (!preview.tableOnly) updateRoundSetupWarnings(tournament, tables, preview);
    const shuffle = form.querySelector("[data-round-setup-shuffle]");
    if (shuffle) shuffle.disabled = roundSetupShuffleFields(form).length < 2;
    const summary = form.querySelector("[data-round-setup-summary]");
    if (summary) updateRoundSetupSummary(summary, form, preview);
    const help = document.querySelector("[data-round-setup-unassigned]");
    if (!help) return;
    const assigned = new Set([...document.querySelectorAll('.round-setup-match-row select[name="participantAId"], .round-setup-match-row select[name="participantBId"]')].map(select => Number(select.value)));
    const unassigned = (preview.participants || []).filter(participant => !assigned.has(participant.id));
    help.textContent = unassigned.length ? t("admin.round.unassigned", { names: unassigned.map(p => p.displayName).join(", ") }) : t("admin.round.allAssigned");
  };
  wireTeamTableImages(document.querySelector("[data-round-setup-form]"));
  function syncTableMaps() {
    if (!preview.activePairings || tournament.venueMode !== "irl") return;
    const { roundKillzone, roundLayout } = form.elements;
    roundLayout.disabled = !roundKillzone.value;
    if (roundLayout.disabled) roundLayout.value = "";
    form.classList.toggle("has-round-map", Boolean(roundKillzone.value));
    const tableNames = new Map(tables.map(table => [String(table.id), t("tournaments.match.table", { number: table.tableNumber })]));
    for (const option of form.querySelectorAll('select[name="tableId"] option[data-killzone]')) {
      option.label = roundKillzone.value ? tableNames.get(option.value) : option.text;
    }
  }
  form.querySelector('[name="roundKillzone"]')?.addEventListener("change", syncTableMaps);
  syncTableMaps();
  document.querySelector("[data-team-lines-edit]")?.addEventListener("click", () => {
    const editor = document.querySelector("[data-team-lines-editor]");
    if (!editor) return;
    editor.innerHTML = teamTableSetupFields(tables, tournament.venueMode);
    editor.hidden = false;
    document.querySelector("[data-team-lines-summary]").hidden = true;
    wireTeamTableImages(editor.closest("form"));
  });
  document.querySelector("[data-round-setup-close]")?.addEventListener("click", closeRoundSetupModal);
  form.querySelector("[data-round-setup-shuffle]")?.addEventListener("click", async () => {
    if (form.inert) return;
    const message = form.querySelector("[data-round-setup-message]");
    form.inert = true;
    try {
      const changed = preview.round.roundNumber === 1
        ? shuffleRoundSetupPairings(form)
        : await redrawRoundSetupPairings(form, tournament, preview);
      if (form.isConnected === false) return;
      updatePlayers();
      message.classList.remove("error");
      message.textContent = t(changed ? "admin.roundSetup.shuffled" : "admin.roundSetup.samePairs");
    } catch (err) {
      message.classList.add("error");
      message.textContent = err.status === 409 ? t("admin.roundSetup.playersChanged") : err.message;
    } finally {
      form.inert = false;
    }
  });
  document.querySelector("[data-round-setup-add-empty]")?.addEventListener("click", () => {
    document.querySelector("[data-round-setup-list]")?.insertAdjacentHTML(
      "beforeend",
      roundSetupMatchRow({}, tournament, tables, preview.participants, tournament.format === "swiss")
    );
    syncTableMaps();
    updatePlayers();
  });
  document.querySelector("[data-round-setup-list]")?.addEventListener("click", (event) => {
    const remove = event.target.closest("[data-round-setup-remove]");
    if (remove) {
      const row = remove.closest(".round-setup-match-row");
      if (preview.activePairings && row?.dataset.roundMatchId) removedMatchIds.add(Number(row.dataset.roundMatchId));
      row?.remove();
      updatePlayers();
      return;
    }
    const button = event.target.closest("[data-round-setup-clear]");
    if (!button) return;
    const row = button.closest(".round-setup-match-row");
    row?.querySelectorAll("select").forEach((select) => {
      select.value = "";
      syncUserSelect(select, true);
      if (select.name === "tableId") updateRoundSetupTableDeployment(select);
    });
    updatePlayers();
  });
  document.querySelector("[data-round-setup-list]")?.addEventListener("change", (event) => {
    if (["participantAId", "participantBId", "rosterAId", "rosterBId"].includes(event.target?.name)) {
      updatePlayers();
      return;
    }
    if (event.target?.name === "tableId") updateRoundSetupTableDeployment(event.target);
    if (!preview.tableOnly) updateRoundSetupWarnings(tournament, tables, preview);
  });
  updatePlayers();
  document.querySelectorAll('[name="tableId"]').forEach(updateRoundSetupTableDeployment);
  if (!preview.tableOnly) updateRoundSetupWarnings(tournament, tables, preview);
  document.querySelector("[data-round-setup-form]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (form.inert) return;
    const message = document.querySelector("[data-round-setup-message]");
    try {
      if (event.currentTarget.querySelector("[data-image-loading]")) throw new Error(t("teams.tableImage.processing"));
      const submit = event.currentTarget.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        const request = preview.activePairings || preview.tableOnly || preview.prepared ? api : apiWithPairingWarnings;
        const result = await request(preview.activePairings
          ? `/api/admin/tournaments/${tournament.id}/rounds/${preview.round.id}/pairings`
          : preview.tableOnly
          ? `/api/admin/tournaments/${tournament.id}/rounds/${preview.round.id}/tables`
          : `/api/admin/tournaments/${tournament.id}/rounds/next`, {
          method: preview.activePairings || preview.tableOnly ? "PATCH" : "POST",
          body: preview.tableOnly
            ? { tables: teamTableSetupPayload(event.currentTarget), expectedUpdatedAt: preview.round.updatedAt }
            : roundSetupPayload(event.currentTarget, tournament, preview, removedMatchIds)
        });
        if (result === null) return;
      } finally { submit.disabled = false; }
      closeRoundSetupModal();
      await adminUi().loadTournamentAdmin();
      state.tournamentInfoTab = "matches";
      renderTournaments();
      if (!preview.tableOnly && !preview.activePairings && !preview.prepared) {
        const latest = Math.max(...state.adminTournamentDetail.rounds.map(round => round.roundNumber));
        const tab = document.querySelector(`[data-tournament-round-tab="${latest}"]`);
        tab?.click();
        tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      if (preview.tableOnly) setMessage(t("admin.round.tablesSaved"));
      if (preview.activePairings) setMessage(t("admin.round.pairingsSaved"));
    } catch (err) {
      if (message) {
        message.textContent = err.message;
        message.classList.add("error");
      } else {
        setMessage(err.message, true);
      }
    }
  });
}

function updateRoundSetupWarnings(tournament, tables, preview) {
  const data = state.adminTournamentDetail || {};
  const history = preview.pairingHistory || tournamentPairingHistory(data);
  const rows = [...document.querySelectorAll(".round-setup-match-row")];
  let proposed = rows.map(row => {
    const value = name => Number(row.querySelector(`[name="${name}"]`)?.value) || null;
    const roundNumber = preview.round?.roundNumber;
    return preview.teamRound
      ? TGTVPairingWarnings.team({ roundNumber, rosterAId: value("rosterAId"), rosterBId: value("rosterBId") }, data.rosters)
      : TGTVPairingWarnings.individual({ roundNumber, participantAId: value("participantAId"),
        isProxyMatch: Boolean(row.dataset.roundProxy),
        participantBId: value("participantBId"), tableId: value("tableId") }, preview.participants || data.participants, tables);
  });
  if (!preview.teamRound && !preview.activePairings && tournament.venueMode === "irl") {
    proposed = TGTVPairingWarnings.assignTables(proposed, tables, history.players);
  }
  const locked = !preview.teamRound ? (preview.lockedMatches || []).map(match => TGTVPairingWarnings.individual(
    { ...match, roundNumber: preview.round?.roundNumber }, data.participants, tables)) : [];
  const conflicts = !preview.teamRound ? TGTVPairingWarnings.tableConflicts([...proposed, ...locked], tournament.venueMode) : [];
  rows.forEach((row, index) => {
    row.dataset.resolvedTableId = proposed[index].tableId || "";
    const mapBox = row.querySelector('[data-round-table-map]');
    if (mapBox) TGTVMapPreview(mapBox, tables.find(table => Number(table.id) === Number(proposed[index].tableId)));
    const container = row.querySelector("[data-pairing-warnings]");
    const tableConflict = conflicts.find(warning => warning.matchIndex === index);
    row.querySelector('[name="tableId"]')?.setCustomValidity(tableConflict ? pairingWarningText(tableConflict) : "");
    if (container) container.innerHTML = pairingWarningsMarkup([
      ...TGTVPairingWarnings.warnings(proposed[index], preview.teamRound ? history.teams : history.players, tournament.venueMode),
      ...(tableConflict ? [tableConflict] : [])
    ]);
  });
}

function updateRoundSetupPlayerSelects() {
  const selects = Array.from(
    document.querySelectorAll('.round-setup-match-row select[name="participantAId"], .round-setup-match-row select[name="participantBId"], .round-setup-match-row select[name="rosterAId"], .round-setup-match-row select[name="rosterBId"]')
  );
  const assigned = new Set(selects.map((select) => select.value).filter(Boolean));
  document.querySelectorAll("[data-round-bye-index]").forEach(input => {
    if (input.value) assigned.add(input.value);
  });
  selects.forEach((select) => {
    select.querySelectorAll("option").forEach((option) => {
      option.disabled = Boolean(option.value && option.value !== select.value && assigned.has(option.value));
    });
    syncUserSelect(select);
  });
  wireComboFields();
}

function updateRoundSetupTableDeployment(select) {
  const help = select.closest(".field")?.querySelector("[data-round-table-deployment]");
  if (!help) return;
  const deployment = select.selectedOptions[0]?.dataset.deployment || "";
  const box = select.closest('.field')?.querySelector('[data-round-table-map]');
  const option = select.selectedOptions[0];
  const table = { killzone: option?.dataset.killzone, deployment, imageId: Number(option?.dataset.imageId) || null };
  if (box) TGTVMapPreview(box, table);
  help.textContent = deployment ? t("tournaments.mission.deployment", { layout: mapLayoutLabel(table) }) : t("admin.roundSetup.deploymentAuto");
}

function roundDeadlinePayload(form) {
  return form.elements.roundEndsAt ? { endsAt: datetimeLocalToIso(form.elements.roundEndsAt.value) || null } : {};
}

function roundSetupPayload(form, tournament, preview = {}, removedMatchIds = []) {
  const rows = Array.from(form.querySelectorAll(".round-setup-match-row"));
  const endsAt = form.elements.roundEndsAt;
  const deadline = preview.activePairings && endsAt && endsAt.value === endsAt.defaultValue ? {} : roundDeadlinePayload(form);
  if (tournament.participantMode === "team") {
    return {
      ...deadline,
      ...(["doubles","wtc_doubles"].includes(tournament.pairingType) ? { missions: Array.from({ length: 4 }, (_, index) => form.elements[`doublesMission-${index}`]?.value || "") } : {}),
      ...(form.elements["teamKillzone-0"] ? { tables: teamTableSetupPayload(form) } : {}),
      matchups: rows.map((row) => ({
        lineNumber: Number(row.querySelector('[name="lineNumber"]')?.value) || null,
        rosterAId: row.querySelector('[name="rosterAId"]')?.value || "",
        rosterBId: row.querySelector('[name="rosterBId"]')?.value || ""
      }))
    };
  }
  const matchups = rows.map(row => {
    const table = row.querySelector('[name="tableId"]')?.value || (preview.activePairings ? "" : row.dataset.resolvedTableId);
    return {
      ...(preview.activePairings ? { matchId: row.dataset.roundMatchId || null } : {}),
      participantAId: row.querySelector('[name="participantAId"]')?.value || "",
      participantBId: row.querySelector('[name="participantBId"]')?.value || "",
      tableId: tournament.venueMode === "irl" ? table || "" : ""
    };
  });
  const mission = {
    killzone: form.elements.roundKillzone?.value || "",
    ...(form.elements.roundLayout ? { layout: form.elements.roundLayout.value || "" } : {}),
    critOp: form.elements.roundCritOp?.value || ""
  };
  if (preview.activePairings) {
    const previous = preview.round.mission || {};
    const changes = {};
    if (mission.critOp !== (previous.critOp || "")) changes.critOp = mission.critOp;
    if (mission.killzone !== TGTVMapCatalog.editionName(previous.killzone || "") || mission.layout !== String(previous.layout || "")) {
      changes.killzone = mission.killzone;
      changes.layout = mission.layout;
    }
    return { ...deadline, expectedRevision: preview.revision, removedMatchIds: [...removedMatchIds],
      ...(Object.keys(changes).length ? { mission: changes } : {}), matchups };
  }
  const byes = [...form.querySelectorAll("[data-round-bye-index]")];
  const proxy = preview.round?.matches?.find(match => match.isProxyMatch);
  for (const bye of byes) matchups.splice(Number(bye.dataset.roundByeIndex), 0, {});
  return {
    ...deadline,
    ...(proxy ? { byeParticipantId: proxy.participantAId } : {}),
    ...(byes.length ? { byeParticipantId: Number(byes[0].value) } : {}),
    mission,
    matchups
  };
}

function tablePayloadFromForm(form) {
  const data = new FormData(form);
  return {
    tableNumber: data.get("tableNumber") || "",
    killzone: data.get("killzone") || "",
    deployment: data.get("deployment") || ""
  };
}

function savedThemePreference() {
  if (window.KTAppearance) return window.KTAppearance.theme;
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (["dark", "light"].includes(saved)) return saved;
  } catch {
    // Local storage can be unavailable in privacy-restricted browsers.
  }
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function applyTheme(theme) {
  if (window.KTAppearance) { window.KTAppearance.refresh(); return; }
  const selected = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = selected;
  const button = document.querySelector("[data-theme-toggle]");
  if (!button) return;
  const nextLabel = selected === "light" ? t("common.themeToggle.toDark") : t("common.themeToggle.toLight");
  button.setAttribute("aria-label", nextLabel);
  button.setAttribute("title", nextLabel);
  button.innerHTML = selected === "light" ? "&#9790;" : "&#9728;";
}

function wireThemeToggle() {
  if (window.KTAppearance) return;
  document.querySelector("[data-theme-toggle]")?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // The theme still applies for the current page when storage is blocked.
    }
    applyTheme(next);
  });
}

function savedLocalePreference() {
  if (window.KTAppearance) return window.KTAppearance.locale;
  try {
    const saved = window.localStorage.getItem(I18N_LOCALE_STORAGE_KEY);
    if (I18N_SUPPORTED_LOCALES.includes(saved)) return saved;
  } catch {
    // Local storage can be unavailable in privacy-restricted browsers.
  }
  return "ru";
}

function applyLocale(locale) {
  const selected = i18n.setLocale(locale);
  document.documentElement.lang = selected;
  const button = document.querySelector("[data-lang-toggle]");
  if (!button) return;
  // The label states the CURRENT language; the tooltip states the action.
  button.textContent = selected === "ru" ? "RU" : "EN";
  const label = t("common.langToggle");
  button.setAttribute("aria-label", `${button.textContent} · ${label}`);
  button.setAttribute("title", label);
}

// index.html ships only the dictionary the visitor is in (theme-boot.js writes
// the tag). The other one is fetched the first time somebody actually switches
// language, which keeps ~60 KB of translations most visitors never read off
// every page load. i18n.js reads both globals through getters, so nothing else
// has to know the dictionary arrived late.
const loadedLocaleScripts = new Map();

function loadLocaleDictionary(locale) {
  // Dictionaries declare classic-script const bindings, not window properties.
  // Reuse an already loaded binding when another service changes the locale.
  const available = locale === "ru" ? typeof TGTV_I18N_RU !== "undefined" : typeof TGTV_I18N_EN !== "undefined";
  if (available) return Promise.resolve();
  if (loadedLocaleScripts.has(locale)) return loadedLocaleScripts.get(locale);

  // Reuse the version marker index.html gave theme-boot.js so a released
  // dictionary is cache-busted exactly like every other asset.
  const boot = document.querySelector('script[src*="theme-boot.js"]');
  const query = boot && boot.src.includes("?") ? boot.src.slice(boot.src.indexOf("?")) : "";
  const pending = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = `/i18n/${locale}.js${query}`;
    // Resolve on failure too: a missing dictionary falls back to English keys,
    // which is far better than a toggle that silently does nothing.
    script.onload = () => resolve();
    script.onerror = () => resolve();
    document.head.appendChild(script);
  });
  loadedLocaleScripts.set(locale, pending);
  return pending;
}

function wireLocaleToggle() {
  if (window.KTAppearance) {
    window.addEventListener("kt:locale", async (event) => {
      const next = event.detail.locale;
      await loadLocaleDictionary(next);
      if (window.KTAppearance.locale !== next) return;
      applyLocale(next);
      render();
    });
    return;
  }
  const button = document.querySelector("[data-lang-toggle]");
  if (!button) return;
  // Start the fetch on hover/focus so the click itself is usually instant.
  const warm = () => loadLocaleDictionary(i18n.getLocale() === "ru" ? "en" : "ru");
  button.addEventListener("pointerenter", warm);
  button.addEventListener("focus", warm);
  button.addEventListener("click", async () => {
    const next = i18n.getLocale() === "ru" ? "en" : "ru";
    try {
      window.localStorage.setItem(I18N_LOCALE_STORAGE_KEY, next);
    } catch {
      // The language still applies to the current page when storage is blocked.
    }
    button.disabled = true;
    try {
      await loadLocaleDictionary(next);
    } finally {
      button.disabled = false;
    }
    applyLocale(next);
    applyTheme(document.documentElement.dataset.theme);
    render();
  });
}

function updateTournamentParticipantModeFields(form) {
  const participantMode = form.querySelector("[data-admin-tournament-participant-mode]")?.value || "individual";
  const isTeam = participantMode === "team";
  const formatSelect = form.querySelector("[data-admin-tournament-format]");
  if (formatSelect) {
    if (isTeam) formatSelect.value = "swiss";
    formatSelect.disabled = isTeam || formatSelect.dataset.modeBaseDisabled === "1";
    formatSelect.setAttribute("aria-disabled", formatSelect.disabled ? "true" : "false");
  }
  form.querySelectorAll("[data-team-mode-field]").forEach((field) => {
    field.hidden = !isTeam;
    field.querySelectorAll("input, select, textarea").forEach((control) => {
      if (control.dataset.modeBaseDisabled === undefined) {
        control.dataset.modeBaseDisabled = control.disabled ? "1" : "0";
      }
      control.disabled = !isTeam || control.dataset.modeBaseDisabled === "1";
    });
  });
  form.querySelectorAll("[data-individual-mode-field]").forEach((field) => {
    field.hidden = isTeam;
  });
  const tbd = form.elements.tbdEnabled;
  if (tbd) {
    form.querySelector("[data-faction-deadline]").hidden = !tbd.checked;
    form.elements.factionDeadline.disabled = isTeam || tbd.disabled || !tbd.checked;
  }
  const type = form.elements.pairingType;
  const doubles = isTeam && type?.value === "doubles";
  const wtcDoubles = isTeam && type?.value === "wtc_doubles";
  const sizeLabel = form.querySelector("[data-team-size-label]");
  if (sizeLabel) sizeLabel.value = t(doubles || wtcDoubles ? "doubles.teamSize" : "tournaments.teamVariant.teamsOfThree");
  form.querySelectorAll("[data-team-classic-settings]").forEach((classicSettings) => {
    classicSettings.hidden = doubles || wtcDoubles;
    classicSettings.querySelectorAll("input,select").forEach(control => { control.disabled = doubles || wtcDoubles || !isTeam || control.dataset.modeBaseDisabled === "1"; });
  });
  form.querySelectorAll("[data-doubles-settings]").forEach((settings) => { settings.hidden = !doubles; });
  const venue = form.elements.venueMode;
  if (venue) {
    const tts = [...venue.options].find(option => option.value === "tts");
    if (tts) tts.disabled = doubles;
    if (doubles) venue.value = "irl";
  }
  const factionCount = form.elements.factionCount;
  if (factionCount) {
    if (factionCount.dataset.modeBaseDisabled === undefined) factionCount.dataset.modeBaseDisabled = factionCount.disabled ? '1' : '0';
    if (wtcDoubles) factionCount.value = "1";
    factionCount.disabled = wtcDoubles || factionCount.dataset.modeBaseDisabled === "1";
  }
  const wtcHint = form.querySelector("[data-wtc-doubles-hint]");
  if (wtcHint) { wtcHint.hidden = !wtcDoubles; wtcHint.textContent = t("wtcDoubles.settingsHint"); }
  updateTournamentVenueAddressField(form);
  if ((doubles || wtcDoubles) && form.dataset.previousPairingType && form.dataset.previousPairingType !== "doubles" && form.elements.swissRoundCount && !form.elements.swissRoundCount.disabled) form.elements.swissRoundCount.value = "4";
  form.dataset.previousPairingType = type?.value || "";
  if (type && !type.dataset.doublesWired) {
    type.dataset.doublesWired = "1";
    type.addEventListener("change", () => updateTournamentParticipantModeFields(form));
  }
  const teamTiebreakers = form.querySelector('[data-team-tiebreaker-settings]');
  if (teamTiebreakers && teamTiebreakers.dataset.pairingType !== type?.value) {
    teamTiebreakers.dataset.pairingType = type?.value || 'shield_sword';
    teamTiebreakers.innerHTML = teamTournamentTiebreakerFields({ pairingType: teamTiebreakers.dataset.pairingType }, teamTiebreakers.dataset.locked === '1' ? 'disabled' : '');
  }
  syncTournamentTiebreakerFields(form);
  updateTournamentFormatFields(form);
  const proxy = form.elements.proxyMatch;
  if (proxy) {
    proxy.dataset.locked ??= proxy.disabled ? "1" : "0";
    const eligible = !isTeam && formatSelect?.value === "swiss";
    proxy.closest("[data-format-option]").hidden = !eligible;
    proxy.disabled = !eligible || proxy.dataset.locked === "1";
  }
  const limitField = form.querySelector('[name="registrationLimit"]');
  if (limitField) {
    const waitlist = form.querySelector('[name="waitlistEnabled"]');
    if (waitlist && !waitlist.dataset.locked) {
      const sync = () => {
        waitlist.disabled = limitField.disabled || !(Number.isInteger(limitField.valueAsNumber) && limitField.valueAsNumber > 0);
        if (waitlist.disabled) waitlist.checked = false;
      };
      limitField.oninput = sync;
      sync();
    }
    if (!isTeam && formatSelect?.value === "single_elimination") {
      limitField.max = form.elements.singleEliminationSize?.value || "8";
    } else {
      limitField.removeAttribute("max");
    }
  }
}

async function loadTeamsDashboard() {
  try {
    const data = state.me ? await api("/api/teams/dashboard?membershipOnly=1") : {};
    state.teamsDashboard = data;
    state.teamsError = "";
    return data;
  } catch (err) {
    state.teamsError = err.message;
    throw err;
  }
}

async function refreshTeamTournamentUi(data, options = {}) {
  if (options.standalone) {
    const matchId = Number(data.teamMatch?.id || state.selectedTeamMatchId);
    if (!isCurrentTeamPairingRoute(matchId)) return;
    const detail = await loadTeamPairing(matchId, { force: true });
    if (!detail) return;
    if (detail.teamMatch?.phase === "completed") {
      state.teamPairings = state.teamPairings.filter((item) => item.id !== matchId);
    } else {
      const summary = state.teamPairings.find((item) => item.id === matchId);
      if (summary) summary.phase = detail.teamMatch.phase;
    }
    if (isCurrentTeamPairingRoute(matchId)) renderTeamPairing();
    return;
  }
  if (options.admin) {
    await adminUi().loadAdminTournamentDetail(data.tournament.id);
    renderTournaments();
    return;
  }
  if (isCurrentPublicTournamentRoute(data.tournament.slug)) await renderPublicTournamentRoute(data.tournament.slug, { force: true });
}

function updateTeamPairingFormWarnings(form, data) {
  const container = form.querySelector("[data-team-form-warnings]");
  const match = [data.teamMatch, ...(data.teamMatches || [])].find(item => item?.id === Number(form.dataset.teamMatchId));
  if (!container || !match) return;
  const proposed = structuredClone(match);
  if (form.dataset.teamPairingForm === "manual") {
    proposed.games = [];
    proposed.pairings = Array.from({ length: teamSizeFor(match) }, (_, index) => ({ slot: index + 1,
      rosterAMemberId: Number(form.elements[`player-a-${index}`]?.value),
      rosterBMemberId: Number(form.elements[`player-b-${index}`]?.value) }));
    proposed.environment = { assignments: proposed.pairings.map(pair => ({ slot: pair.slot,
      tableId: Number(form.elements[`table-${pair.slot - 1}`]?.value) || null })) };
  } else if (form.elements.tableId) {
    const slot = teamEnvironmentStep(match, data.tournament)?.slot;
    const assignments = (proposed.environment?.assignments || []).filter(item => item.slot !== slot);
    assignments.push({ slot, tableId: Number(form.elements.tableId.value) || null });
    proposed.environment = { ...proposed.environment, assignments };
  }
  const history = tournamentPairingHistory(data).players;
  container.innerHTML = pairingWarningsMarkup(TGTVPairingWarnings.teamGames(proposed, data.rosters, data.tables)
    .flatMap(game => TGTVPairingWarnings.warnings(game, history, data.tournament.venueMode)));
}

async function submitTeamPairingAction(data, options, path, body, method = "POST") {
  if (teamPairingMutationPending) return;
  teamPairingMutationPending = true;
  stopTeamPairingPoll();
  teamPairingRequestId += 1;
  publicTournamentRequestId += 1;
  try {
    if (await apiWithPairingWarnings(path, { method, body }) === null) return;
    await refreshTeamTournamentUi(data, options);
  } catch (err) {
    // Refresh conflicts too, so both captains continue from the saved step.
    try { await refreshTeamTournamentUi(data, options); } catch { }
    throw err;
  } finally {
    teamPairingMutationPending = false;
    liveRefresh.schedule();
  }
}

function wireTeamTournamentControls(data, options = {}) {
  const previews = document.querySelector("[data-team-match-previews]");
  if (previews) {
    wireTeamMatchPreviews(previews);
    return;
  }
  wireComboFields();
  wireRosterLinks();
  const pairingRevision = (id) => [data.teamMatch, ...(data.teamMatches || [])].find((match) => match?.id === Number(id))?.pairingRevision;
  if (options.admin && document.querySelector("[data-admin-team-roster-save-seeds]")) {
    adminUi().wireAdminTeamRosterControls(data);
  }
  document.querySelectorAll("[data-team-profile-link]").forEach((button) => {
    onLive(button, "click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button > 0) return;
      event.preventDefault();
      navigateToPlayerTeam(button.dataset.teamProfileLink);
    });
  });
  document.querySelectorAll("[data-team-pairing-open]").forEach((button) => {
    onLive(button, "click", () => openTeamPairing(button.dataset.teamPairingOpen));
  });
  wireTeamGameResultButtons();
  document.querySelectorAll("[data-team-pair-action='roll']").forEach((button) => {
    onLive(button, "click", async () => {
      button.disabled = true;
      try {
        await submitTeamPairingAction(data, options, `/api/tournaments/${data.tournament.id}/team-matches/${button.dataset.teamMatchId}/roll`, { rollRound: Number(button.dataset.rollRound), side: button.dataset.side, revision: pairingRevision(button.dataset.teamMatchId) });
      } catch (err) { setMessage(err.message, true); button.disabled = false; }
    });
  });
  document.querySelectorAll("[data-team-pairing-form]").forEach((form) => {
    if (["manual", "environment"].includes(form.dataset.teamPairingForm)) {
      if (!form.querySelector("[data-team-form-warnings]")) {
        form.querySelector('[type="submit"]')?.insertAdjacentHTML("beforebegin", '<div data-team-form-warnings aria-live="polite"></div>');
      }
      syncCaptainMatchupChoices(form);
      onLive(form, "change", event => {
        syncCaptainMatchupChoices(form, event.target);
        updateTeamPairingFormWarnings(form, data);
      });
      updateTeamPairingFormWarnings(form, data);
    }
    onLive(form, "submit", async (event) => {
      event.preventDefault();
      const action = form.dataset.teamPairingForm;
      const body = { side: form.dataset.side, revision: pairingRevision(form.dataset.teamMatchId) };
      if (action === "roll") {
        body.result = Number(form.elements.result.value);
        body.rollRound = Number(form.dataset.rollRound);
      }
      if (action === "initiative") body.winnerSide = form.elements.winnerSide.value;
      if (action === "manual") body.pairings = Array.from({ length: Number(form.dataset.pairingSize || 3) }, (_, index) => ({
        rosterAMemberId: Number(form.elements[`player-a-${index}`].value), rosterBMemberId: Number(form.elements[`player-b-${index}`].value),
        tableId: Number(form.elements[`table-${index}`].value), mission: form.elements[`mission-${index}`].value
      }));
      if (action === "ban") body.mission = form.elements.mission.value;
      if (action === "shield" || action === "sword") body.memberId = Number(form.elements.memberId.value);
      if (action === "environment") {
        body.step = Number(form.dataset.step || 0);
        body.kind = form.dataset.kind;
        if (form.elements.mission) body.mission = form.elements.mission.value;
        if (form.elements.tableId) body.tableId = Number(form.elements.tableId.value);
        if (form.dataset.wtcDoubles) {
          if (body.kind === 'right') body.right = form.elements.right.value;
          if (body.kind === 'pairings') body.pairings = [0,1].map(i=>({rosterAMemberId:Number(form.elements['player-a-'+i].value),rosterBMemberId:Number(form.elements['player-b-'+i].value)}));
          if (body.kind === 'tables') body.tables = [0,1].map(i=>({memberId:Number(form.elements['member-'+i].value),tableId:Number(form.elements['table-'+i].value)}));
          if (body.kind === 'missions') body.missions = [0,1].map(i=>({slot:i+1,mission:form.elements['mission-'+i].value}));
        }
      }
      try {
        form.querySelector('[type="submit"]').disabled = true;
        await submitTeamPairingAction(data, options, `/api/tournaments/${data.tournament.id}/team-matches/${form.dataset.teamMatchId}/${action}`, body);
      } catch (err) { setMessage(err.message, true); }
      finally { form.querySelector('[type="submit"]').disabled = false; }
    });
  });
  document.querySelectorAll("[data-team-match-undo]").forEach((button) => {
    onLive(button, "click", async () => {
      const resetsResults = button.dataset.resetsResults === "true";
      if (!await confirmAction({ message: t(resetsResults ? "teams.pairing.undoResultsConfirm" : "teams.pairing.undoConfirm"), confirmLabel: t("teams.pairing.undo") })) return;
      button.disabled = true;
      try {
        await submitTeamPairingAction(data, options, `/api/tournaments/${data.tournament.id}/team-matches/${button.dataset.teamMatchUndo}/undo`, {
          revision: Number(button.dataset.revision), confirmResultsReset: resetsResults
        });
      } catch (err) { setMessage(err.message, true); }
      finally { if (button.isConnected) button.disabled = false; }
    });
  });
  document.querySelectorAll("[data-team-match-reset]").forEach((button) => {
    onLive(button, "click", async () => {
      if (!await confirmAction({ message: t("teams.pairing.resetConfirm"), confirmLabel: t("teams.pairing.reset") })) return;
      button.disabled = true;
      try {
        const phase = document.querySelector(`[data-team-match-reset-phase="${button.dataset.teamMatchReset}"]`)?.value || "awaiting_roll";
        await submitTeamPairingAction(data, options, `/api/admin/tournaments/${data.tournament.id}/team-matches/${button.dataset.teamMatchReset}/reset`, { phase, revision: pairingRevision(button.dataset.teamMatchReset), confirmResultsReset: true });
      } catch (err) { setMessage(err.message, true); }
      finally { if (button.isConnected) button.disabled = false; }
    });
  });
  document.querySelectorAll("[data-team-pairings-override]").forEach((form) => {
    onLive(form, "submit", async (event) => {
      event.preventDefault();
      const pairings = [1, 2, 3].map((slot) => ({
        rosterAMemberId: Number(form.elements[`pair-a-${slot}`].value),
        rosterBMemberId: Number(form.elements[`pair-b-${slot}`].value)
      }));
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        await submitTeamPairingAction(data, options, `/api/admin/tournaments/${data.tournament.id}/team-matches/${form.dataset.teamPairingsOverride}/pairings`, { pairings }, "PATCH");
      } catch (err) { setMessage(err.message, true); }
      finally { if (button.isConnected) button.disabled = false; }
    });
  });

}

async function loadPlayerTeam(slug, options = {}) {
  const signature = slug;
  if (!options.force && state.teamProfile?.team?.slug === slug && loadPlayerTeam.signature === signature) return state.teamProfile;
  const sequence = loadPlayerTeam.sequence = (loadPlayerTeam.sequence || 0) + 1;
  const data = await api(`/api/teams/${encodeURIComponent(slug)}`);
  if (sequence !== loadPlayerTeam.sequence) return null;
  state.teamProfile = data;
  loadPlayerTeam.signature = signature;
  return data;
}

function playerTeamContainer() {
  state.view = "teams";
  if (!document.querySelector("[data-content]")) renderShell();
  return document.querySelector("[data-content]");
}

async function renderPlayerTeamRoute(slug, options = {}) {
  if (!options.initial) playerTeamContainer().innerHTML = `<div class="loading">${t("teams.loading")}</div>`;
  try {
    const data = await loadPlayerTeam(slug, options);
    if (!data || playerTeamSlugFromLocation() !== slug) return;
    if (options.initial) {
      state.view = "teams";
      renderShell();
    } else renderPlayerTeamProfile(data);
  } catch (err) {
    if (playerTeamSlugFromLocation() !== slug) return;
    playerTeamContainer().innerHTML = `<section class="card panel"><h2>${t("teams.notFound")}</h2><p class="muted">${escapeHtml(err.message)}</p></section>`;
  }
}

function renderTeams() {
  const content = document.querySelector("[data-content]");
  if (state.teamProfile?.team) {
    renderPlayerTeamProfile(state.teamProfile);
    return;
  }
  const data = state.teamsDashboard || {};
  state.teamProfileTabTeamId = null;
  const incoming = data.incomingInvitations || [], outgoing = data.outgoingInvitations || [];
  content.innerHTML = `<div class="teams-layout">
    ${state.me && (incoming.length || outgoing.length) ? `<section class="card panel">
      ${incoming.length ? `<h3>${t("teams.invitations.incoming")}</h3><div class="list">${teamInvitationCards(incoming, "incoming")}</div>` : ""}
      ${outgoing.length ? `<h3>${t("teams.invitations.outgoing")}</h3><div class="list">${teamInvitationCards(outgoing, "outgoing")}</div>` : ""}
    </section>` : ""}
    <section class="card panel">
      <div class="panel-header"><h2>${t("nav.playerTeams")}</h2>
        ${state.me ? `<button class="primary-button" type="button" data-team-create-open>${t("teams.create.title")}</button>` : ""}
      </div>
      <div data-team-directory></div>
    </section>
    <div class="message ${state.teamsError ? "error" : ""}" data-message>${escapeHtml(state.teamsError || "")}</div>
  </div>`;
  void KTSeasonHistory.teamDirectory(content.querySelector("[data-team-directory]"), {
    id: state.teamsTab === "archive" ? state.teamsArchiveId : "",
    scope: state.teamsTab === "archive" ? "archive" : state.teamsScope,
    mine: data.myTeams || [], search: state.teamsQuery,
    onChange(query, scope) {
      state.teamsQuery = query;
      state.teamsScope = scope;
      const tab = scope === "archive" ? "archive" : "mine";
      if (tab !== state.teamsTab) {
        state.teamsTab = tab;
        syncAppHash({ replace: true });
      }
      rememberNavigationContext();
    }
  });
  wireTeamsDashboard();
  if (state.focusInvitationId) {
    focusNotificationTarget(`[data-invitation-card="${state.focusInvitationId}"]`);
  }
}

function teamInvitationCards(invitations, direction) {
  if (!invitations.length) return `<div class="empty">${t("teams.invitations.empty")}</div>`;
  return invitations.map((invitation) => {
    const focused = direction === "incoming" && Number(state.focusInvitationId) === Number(invitation.id);
    const other = direction === "incoming" ? invitation.invitedBy : invitation.invitee;
    return `
    <div class="row-card compact-row-card ${focused ? "notification-target-highlight" : ""}" data-invitation-card="${invitation.id}" tabindex="-1">
      <div class="row-main"><div class="row-title">${clubNameMarkup(invitation.team)}</div><div class="row-meta">${KTEntityLinks.player({ userId: other?.id, name: other?.name })}</div></div>
      <div class="row-actions">
        ${direction === "incoming" ? `<button class="primary-button" data-invitation-action="accept" data-invitation-id="${invitation.id}">${t("teams.invitations.accept")}</button><button class="small-button" data-invitation-action="decline" data-invitation-id="${invitation.id}">${t("teams.invitations.decline")}</button>` : `<button class="danger-button" data-invitation-action="revoke" data-invitation-id="${invitation.id}">${t("teams.invitations.revoke")}</button>`}
      </div>
    </div>`;
  }).join("");
}

function teamLogoField(id) {
  return `<div class="field">
    <label for="${id}">${t("teams.field.logo")}</label>
    <input id="${id}" name="logo" type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-describedby="${id}-hint ${id}-error">
    <span id="${id}-hint" class="field-help">${t("teams.logo.hint")}</span>
    <span id="${id}-error" class="message error" data-team-logo-error role="alert" hidden></span>
  </div>`;
}

function teamLogoFileError(file) {
  if (!file) return "";
  if (file.size > 1024 * 1024) return t("teams.logo.sizeError");
  if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) return t("teams.logo.typeError");
  return "";
}

function wireTeamLogoValidation(form) {
  const input = form?.elements.logo;
  if (!input) return;
  const message = form.querySelector("[data-team-logo-error]");
  const validate = () => {
    const error = form.elements.removeLogo?.checked ? "" : teamLogoFileError(input.files?.[0]);
    input.setCustomValidity(error);
    input.setAttribute("aria-invalid", String(Boolean(error)));
    message.textContent = error;
    message.hidden = !error;
  };
  input.addEventListener("change", () => {
    if (input.files?.[0] && form.elements.removeLogo) form.elements.removeLogo.checked = false;
    validate();
  });
  form.elements.removeLogo?.addEventListener("change", validate);
}

async function teamLogoFromForm(form) {
  if (form.elements.removeLogo?.checked) return null;
  const file = form.elements.logo?.files?.[0];
  const error = teamLogoFileError(file);
  if (error) throw new Error(error);
  return file ? resizeTournamentLogo(file) : undefined;
}

function openTeamCreator() {
  const dialog = document.createElement("dialog");
  dialog.className = "tiebreaker-help-dialog team-roster-editor-dialog";
  dialog.innerHTML = `<form class="tiebreaker-help-content" data-team-create-dialog>
    <div class="tiebreaker-help-header"><div><h3>${t("teams.create.title")}</h3></div><button class="dialog-close-button" type="button" data-team-create-close aria-label="${t("common.close")}">&times;</button></div>
    <div class="field"><label>${t("teams.field.name")}</label><input name="name" minlength="2" maxlength="80" required></div>
    ${markdownEditorField({ name: "description", label: t("teams.field.description"), rows: 10 })}
    ${teamLogoField("team-create-logo")}
    <div class="message" data-team-create-message></div>
    <div class="row-actions"><button class="small-button" type="button" data-team-create-cancel>${t("common.cancel")}</button><button class="primary-button" type="submit">${t("teams.create.submit")}</button></div>
  </form>`;
  document.body.appendChild(dialog);
  const close = () => { dialog.close(); dialog.remove(); };
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  dialog.querySelector("[data-team-create-close]")?.addEventListener("click", close);
  dialog.querySelector("[data-team-create-cancel]")?.addEventListener("click", close);
  const form = dialog.querySelector("[data-team-create-dialog]");
  wireMarkdownEditors(form);
  wireTeamLogoValidation(form);
  const message = form.querySelector("[data-team-create-message]");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    message.textContent = "";
    message.classList.remove("error");
    try {
      const data = await api("/api/teams", { method: "POST", body: {
        name: form.elements.name.value,
        description: form.elements.description.value,
        logoData: await teamLogoFromForm(form)
      } });
      close();
      state.teamsQuery = "";
      navigateToPlayerTeam(data.team.slug);
    } catch (err) {
      message.textContent = err.message;
      message.classList.add("error");
      submit.disabled = false;
    }
  });
  dialog.showModal();
  form.elements.name.focus();
}

function wireTeamsDashboard() {
  wireTeamLinks();
  document.querySelector("[data-team-create-open]")?.addEventListener("click", openTeamCreator);
  document.querySelectorAll("[data-invitation-action]").forEach((button) => button.addEventListener("click", async () => {
    try {
      await api(`/api/team-invitations/${button.dataset.invitationId}/${button.dataset.invitationAction}`, { method: "POST" });
      await loadTeamsDashboard();
      if (Number(state.focusInvitationId) === Number(button.dataset.invitationId)) {
        state.focusInvitationId = null;
        syncAppHash({ replace: true });
      }
      await loadNotifications();
      renderTeams();
    } catch (err) { setMessage(err.message, true); }
  }));
}

function renderPlayerTeamProfile(data) {
  state.teamProfile = data;
  const team = data.team || {};
  const current = data.currentMembers || [];
  const former = data.formerMembers || [];
  const canViewManagement = Boolean(state.me && ((state.administrationContext && team.viewer?.canAdmin) || team.viewer?.isLeader));
  const canManage = Boolean(state.me && ((state.administrationContext && team.viewer?.canAdmin) || (team.viewer?.isLeader && !team.archivedAt)));
  const tabs = [
    { id: "team", label: t("teams.profile.tab.team"), content: `
      <section class="card panel team-members-panel"><h3>${t("teams.members.current")}</h3><div class="list">${teamMemberCards(current, team, canManage)}</div><h3>${t("teams.members.former")}</h3><div class="list">${teamMemberCards(former, team, false)}</div></section>
      ${state.me && team.viewer?.isMember ? `<section class="card panel"><button class="danger-button" data-team-leave="${team.id}">${t("teams.action.leave")}</button></section>` : ""}
    ` },
    ...(canViewManagement ? [{ id: "management", label: t("teams.profile.tab.management"), content: `
      ${canManage ? teamManagementPanel(data) : ""}
      ${teamDeletionPanel(team)}
    ` }] : []),
    { id: "history", label: t("teams.profile.tab.history"), content: `
      ${KTSeasonHistory.graph("team", team.id)}
      <section class="card panel"><h3>${t("teams.history.tournaments")}</h3><div class="list">${teamRosterHistory(data.rosters || [])}</div></section>
      <section class="card panel"><h3>${t("teams.history.games")}</h3><div class="list">${teamGameHistory(data.recentGames || [])}</div></section>
    ` }
  ];
  if (state.teamProfileTabTeamId !== team.id || !tabs.some((tab) => tab.id === state.teamProfileTab)) {
    const history = new URLSearchParams(window.location.search).get("tab") === "history" ||
      (team.archivedAt && !current.length && data.rosters?.some(r => r.tournament?.historyKey));
    state.teamProfileTab = history ? "history" : "team";
  }
  state.teamProfileTabTeamId = team.id;
  const activeTab = state.teamProfileTab;
  const container = playerTeamContainer();
  container.innerHTML = `
    <div class="public-tournament-layout ${state.me ? "embedded-public-tournament" : ""}">
      <section class="card panel">
        <div class="panel-header">
          <div class="team-hero">${team.logoData ? `<img class="team-logo" src="${team.logoData}" alt="${t("teams.logoAlt", { name: escapeHtml(team.name) })}">` : `<span class="mark">${escapeHtml(String(team.name || "?").slice(0, 2).toUpperCase())}</span>`}<div><h2>${escapeHtml(team.name || "")}</h2><p class="muted">${team.archivedAt ? t("teams.status.archived") : fmtDate(team.createdAt)}</p></div></div>
          <div class="row-actions"><button class="small-button" data-team-back>${t("common.back")}</button>${!state.me ? `<button class="primary-button" data-team-login>${t("auth.tab.signIn")}</button>` : ""}</div>
        </div>
        ${team.description ? `<div class="markdown-content team-description">${markdownToHtml(team.description)}</div>` : ""}
        <dl class="kt-metric-strip">${metricCard(t("teams.rating.combined"), team.ratings?.combined ?? 1000)}${metricCard(t("teams.rating.tts"), team.ratings?.tts ?? 1000)}${metricCard(t("teams.rating.irl"), team.ratings?.irl ?? 1000)}${metricCard(t("teams.metric.tournaments"), data.stats?.tournaments ?? 0)}${metricCard(t("teams.metric.rosters"), data.stats?.rosters ?? 0)}${metricCard(t("teams.metric.record"), `${data.stats?.wins ?? 0}-${data.stats?.draws ?? 0}-${Math.max(0, Number(data.stats?.team_matches || 0) - Number(data.stats?.wins || 0) - Number(data.stats?.draws || 0))}`)}</dl>
      </section>
      <div class="tabs page-tabs team-profile-tabs" role="tablist" aria-label="${t("teams.profile.tabsAria")}">
        ${tabs.map((tab) => `<button type="button" class="tab ${activeTab === tab.id ? "active" : ""}" role="tab"
          id="team-profile-tab-${tab.id}" data-team-profile-tab="${tab.id}" aria-controls="team-profile-panel-${tab.id}"
          aria-selected="${activeTab === tab.id}" tabindex="${activeTab === tab.id ? "0" : "-1"}">${escapeHtml(tab.label)}</button>`).join("")}
      </div>
      ${tabs.map((tab) => `<div class="team-profile-panel" role="tabpanel" id="team-profile-panel-${tab.id}"
        aria-labelledby="team-profile-tab-${tab.id}" data-team-profile-panel="${tab.id}" ${activeTab === tab.id ? "" : "hidden"}>${tab.content}</div>`).join("")}
      <div class="message" data-message></div>
    </div>`;
  mountProfileAchievements(document.querySelector(".team-profile-panel"), "teamId", team.id);
  wirePlayerTeamProfile(data);
  scopeAdministrationLinks(container);
}

function teamMemberCards(members, team, canManage) {
  if (!members.length) return `<div class="empty">${t("teams.members.empty")}</div>`;
  return members.map((membership) => `
    <div class="row-card compact-row-card"><div class="row-main">
      <div class="row-title">${KTEntityLinks.player(membership, membership.user?.name || membership.displayNameSnapshot)}</div>
      <div class="row-meta">${membership.role === "leader" ? t("teams.role.leader") : t("teams.role.member")} / ${fmtDate(membership.joinedAt)}${membership.endedAt ? ` - ${fmtDate(membership.endedAt)}` : ""}</div>
    </div><div class="row-actions">${KTEntityLinks.playerPath(membership) ? `<a href="/tournament#/players/${membership.userId}" data-app-link class="small-button" data-team-player="${membership.userId}">${t("common.open")}</a>` : ""}${canManage && (membership.role !== "leader" || (state.administrationContext && team.viewer?.canAdmin)) && !membership.endedAt ? `<button class="danger-button" data-team-member-remove="${membership.id}">${t("teams.action.remove")}</button>` : ""}</div></div>`).join("");
}

function teamRosterHistory(rosters) {
  if (!rosters.length) return `<div class="empty">${t("teams.history.empty")}</div>`;
  const time = r => Date.parse(r.tournament?.startsAt || r.registeredAt) || 0;
  return [...rosters].sort((a, b) => time(b) - time(a)).map((roster) => roster.tournament?.historyKey
    ? KTSeasonHistory.archivedRoster(roster)
    : `<div class="row-card compact-row-card"><div class="row-main">
    <div class="row-title">${teamRosterLabel(roster)}</div>
    <div class="row-meta">${escapeHtml(roster.tournament?.name || "")} / ${t("teams.roster.seed", { seed: roster.seed || "-" })} / ${escapeHtml(teamRosterStatusLabel(roster.status))}</div>
    ${activeRosterMembersForUi(roster).map((member) => `${teamPairingMemberMarkup(member)}${member.userId && member.userId === roster.captainUserId ? ` — ${t("teams.role.captain")}` : ""}`).join("<br>")}
  </div><a href="/tournament#/rosters/${roster.id}" data-app-link class="small-button" data-roster-profile-link="${roster.id}">${t("common.open")}</a></div>`).join("");
}

function activeRosterMembersForUi(roster) {
  return (roster.members || []).filter((member) => !member.endedAt);
}

function teamGameHistory(games) {
  if (!games.length) return `<div class="empty">${t("teams.history.empty")}</div>`;
  return games.map((game) => `<div class="row-card compact-row-card"><div class="row-main"><div class="row-title">${escapeHtml(game.tournament?.name || "")}</div><div class="row-meta">${t("tournaments.round.title", { number: game.roundNumber })} / ${teamRosterLabel(game.rosterA)} vs ${teamRosterLabel(game.rosterB)}</div></div><a href="/tournament#/games/game/${game.id}" data-app-link class="small-button" data-team-game="${game.id}">${t("common.open")}</a></div>`).join("");
}

function teamManagementPanel(data) {
  const team = data.team;
  const current = data.currentMembers || [];
  const memberIds = new Set(current.map((membership) => membership.userId));
  const inviteCandidates = (state.users || []).filter((user) => !memberIds.has(user.id));
  return `<section class="card panel team-management-panel"><h3>${t("teams.manage.title")}</h3>
    ${!team.archivedAt && state.me?.isAdmin && state.administrationContext && team.viewer?.canAdmin ? `<form data-team-add-member>
      <div class="field"><label for="team-add-user">${t("teams.members.add")}</label>
        <select id="team-add-user" name="userId" data-user-search data-user-search-remote data-user-search-exclude="${escapeHtml([...memberIds].join(","))}" required><option value="">${t("teams.invite.choose")}</option>${inviteCandidates.map((user) => `<option value="${user.id}">${escapeHtml(user.name)}</option>`).join("")}</select>
        <span class="field-help">${t("teams.members.addHint")}</span>
      </div>
      <button class="small-button" type="submit">${t("teams.members.add")}</button>
      <div class="message error" data-team-add-member-message role="alert" hidden></div>
    </form>` : ""}
    <form data-team-edit>
      <div class="field"><label for="team-edit-name">${t("teams.field.name")}</label><input id="team-edit-name" name="name" minlength="2" maxlength="80" value="${escapeHtml(team.name || "")}" required></div>
      ${markdownEditorField({ name: "description", label: t("teams.field.description"), value: team.description || "", rows: 10 })}
      ${teamLogoField("team-edit-logo")}
      ${team.logoData ? `<label class="checkbox-field"><input name="removeLogo" type="checkbox">${t("teams.field.removeLogo")}</label>` : ""}
      <button class="small-button" type="submit">${t("common.save")}</button>
      <div class="message error" data-team-edit-message role="alert" hidden></div>
    </form>
    ${!team.archivedAt ? `<form data-team-invite><div class="field"><label for="team-invite-user">${t("teams.invite.player")}</label><select id="team-invite-user" name="userId" data-user-search data-user-search-remote required><option value="">${t("teams.invite.choose")}</option>${inviteCandidates.map((user) => `<option value="${user.id}">${escapeHtml(user.name)}</option>`).join("")}</select></div><button class="small-button" type="submit">${t("teams.invite.submit")}</button><div class="message" data-team-invite-message role="status" aria-live="polite" aria-atomic="true" hidden></div></form>` : ""}
    <form data-team-leadership><div class="field"><label for="team-leader-user">${t("teams.leadership.label")}</label><select id="team-leader-user" name="userId" data-user-search required><option value="">${t("teams.invite.choose")}</option>${current.filter((membership) => membership.role !== "leader" && membership.userId).map((membership) => `<option value="${membership.userId}">${escapeHtml(membership.user?.name || membership.displayNameSnapshot)}</option>`).join("")}</select></div><button class="small-button" type="submit">${t("teams.leadership.submit")}</button></form>
    <div class="row-actions">${team.archivedAt && state.administrationContext && team.viewer?.canAdmin ? `<button class="small-button" data-team-restore="${team.id}">${t("teams.action.restore")}</button>` : !team.archivedAt ? `<button class="danger-button" data-team-archive="${team.id}">${t("teams.action.archive")}</button>` : ""}</div>
  </section>`;
}

function teamDeletionPanel(team) {
  if (!state.me || !(team.viewer?.isLeader || (state.administrationContext && team.viewer?.canAdmin))) return "";
  const hint = team.viewer.deleteBlockedReason === "matches" ? "teams.delete.matches"
    : team.viewer.deleteBlockedReason === "activeTournament" ? "teams.delete.activeTournament" : "teams.delete.hint";
  return `<section class="card panel"><h3>${t("teams.action.delete")}</h3>
    <p class="muted">${t(hint)}</p>
    <button class="danger-button" data-team-delete="${team.id}" ${team.viewer.canDelete ? "" : "disabled"}>${t("teams.action.delete")}</button>
  </section>`;
}

async function deletePlayerTeam(team, button) {
  if (!await confirmDelete(t("teams.dialog.delete", { name: team.name }), t("teams.action.delete"))) return;
  button.disabled = true;
  try {
    await api(`/api/teams/${team.id}`, { method: "DELETE" });
    clearPlayerTeamRoute();
    state.teamProfile = null;
    state.teamReturnHash = "";
    state.teamsTab = "mine";
    state.view = state.administrationContext ? "administration" : "teams";
    if (state.administrationContext) { state.adminHubTab="people"; state.adminPeopleTab="teams"; await adminUi().loadAdministration(); }
    await loadTeamsDashboard();
    await loadNotifications();
    syncAppHash({ replace: true });
    renderShell();
    setMessage(t("teams.message.deleted"));
  } catch (err) {
    setMessage(err.message, true);
  } finally {
    button.disabled = false;
  }
}

async function addPlayerTeamMember(team, form) {
  const button = form.querySelector('[type="submit"]');
  if (button.disabled) return;
  const select = form.elements.userId;
  const userId = Number(select.value);
  const name = select.selectedOptions[0]?.textContent.trim() || "";
  const message = form.querySelector("[data-team-add-member-message]");
  button.disabled = true;
  message.hidden = true;
  try {
    await api(`/api/admin/teams/${team.id}/members`, { method: "POST", body: { userId } });
    await renderPlayerTeamRoute(team.slug, { force: true });
    await loadNotifications();
    setMessage(t("teams.message.memberAdded", { name }));
  } catch (err) {
    message.textContent = err.message;
    message.hidden = false;
  } finally {
    button.disabled = false;
  }
}

function wirePlayerTeamProfile(data) {
  const team = data.team;
  wireRosterLinks();
  wireMarkdownEditors();
  wireTeamProfileTabs();
  wireComboFields();
  document.querySelector("[data-team-add-member]")?.addEventListener("submit", (event) => {
    event.preventDefault();
    addPlayerTeamMember(team, event.currentTarget);
  });
  document.querySelector("[data-team-delete]")?.addEventListener("click", (event) => deletePlayerTeam(team, event.currentTarget));
  document.querySelector("[data-team-back]")?.addEventListener("click", () => navigateBack(state.administrationContext ? "/tournament#/administration/people" : "/tournament#/teams"));
  document.querySelector("[data-team-login]")?.addEventListener("click", () => { state.authMode = "login"; clearPlayerTeamRoute(); render(); });
  document.querySelectorAll("[data-team-player]").forEach((button) => button.addEventListener("click", () => openPlayerProfile(Number(button.dataset.teamPlayer))));
  document.querySelectorAll("[data-team-tournament]").forEach((button) => button.addEventListener("click", () => navigateToPublicTournament(button.dataset.teamTournament)));
  document.querySelectorAll("[data-team-game]").forEach((button) => button.addEventListener("click", () => openGameDetail(Number(button.dataset.teamGame))));
  const editForm = document.querySelector("[data-team-edit]");
  wireTeamLogoValidation(editForm);
  editForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const message = form.querySelector("[data-team-edit-message]");
    message.hidden = true;
    try {
      await api(`/api/teams/${team.id}`, { method: "PATCH", body: { name: form.elements.name.value, description: form.elements.description.value, logoData: await teamLogoFromForm(form) } });
      await renderPlayerTeamRoute(team.slug, { force: true });
    } catch (err) {
      message.textContent = err.message;
      message.hidden = false;
    }
  });
  document.querySelector("[data-team-invite]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('[type="submit"]');
    if (button.disabled) return;
    const select = form.elements.userId;
    const userId = Number(select.value);
    const name = select.selectedOptions[0]?.textContent.trim() || "";
    const message = form.querySelector("[data-team-invite-message]");
    button.disabled = true;
    message.hidden = true;
    try {
      await api(`/api/teams/${team.id}/invitations`, { method: "POST", body: { userId } });
      message.textContent = t("teams.message.invitedPlayer", { name });
      message.classList.remove("error");
      message.classList.add("success");
      // Keep a different selection if the user started preparing another invite.
      if (Number(select.value) === userId) {
        select.value = "";
        syncUserSelect(select, true);
      }
    } catch (err) {
      message.textContent = err.message;
      message.classList.remove("success");
      message.classList.add("error");
    } finally {
      message.hidden = false;
      button.disabled = false;
    }
  });
  document.querySelector("[data-team-leadership]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    try { await api(`/api/teams/${team.id}/leadership`, { method: "POST", body: { userId: Number(event.currentTarget.elements.userId.value) } }); await renderPlayerTeamRoute(team.slug, { force: true }); }
    catch (err) { setMessage(err.message, true); }
  });
  document.querySelectorAll("[data-team-member-remove]").forEach((button) => button.addEventListener("click", async () => {
    const member = data.currentMembers.find((item) => item.id === Number(button.dataset.teamMemberRemove));
    if (!await confirmDelete(t("teams.dialog.remove", { name: member?.user?.name || member?.displayNameSnapshot || "" }), t("teams.action.remove"))) return;
    try { await api(`/api/teams/${team.id}/members/${button.dataset.teamMemberRemove}/remove`, { method: "POST" }); await renderPlayerTeamRoute(team.slug, { force: true }); }
    catch (err) { setMessage(err.message, true); }
  }));
  document.querySelector("[data-team-leave]")?.addEventListener("click", async () => {
    if (!await confirmAction({ message: t("teams.dialog.leave"), confirmLabel: t("teams.action.leave") })) return;
    try { await api(`/api/teams/${team.id}/leave`, { method: "POST" }); clearPlayerTeamRoute(); state.teamProfile = null; await loadTeamsDashboard(); renderShell(); }
    catch (err) { setMessage(err.message, true); }
  });
  document.querySelector("[data-team-archive]")?.addEventListener("click", async () => {
    if (!await confirmAction({ message: t("teams.dialog.archive"), confirmLabel: t("teams.action.archive") })) return;
    try { await api(`/api/teams/${team.id}/archive`, { method: "POST" }); await renderPlayerTeamRoute(team.slug, { force: true }); }
    catch (err) { setMessage(err.message, true); }
  });
  document.querySelector("[data-team-restore]")?.addEventListener("click", async () => {
    try { await api(`/api/admin/teams/${team.id}/restore`, { method: "POST" }); await renderPlayerTeamRoute(team.slug, { force: true }); }
    catch (err) { setMessage(err.message, true); }
  });
}

function wireTeamProfileTabs() {
  const buttons = Array.from(document.querySelectorAll("[data-team-profile-tab]"));
  const panels = Array.from(document.querySelectorAll("[data-team-profile-panel]"));
  const select = (button) => {
    state.teamProfileTab = button.dataset.teamProfileTab;
    for (const tab of buttons) {
      const active = tab === button;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    for (const panel of panels) panel.hidden = panel.dataset.teamProfilePanel !== state.teamProfileTab;
    rememberNavigationContext();
  };
  buttons.forEach((button, index) => {
    button.addEventListener("click", () => select(button));
    button.addEventListener("keydown", (event) => {
      let next;
      if (event.key === "ArrowRight") next = (index + 1) % buttons.length;
      else if (event.key === "ArrowLeft") next = (index - 1 + buttons.length) % buttons.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = buttons.length - 1;
      else return;
      event.preventDefault();
      select(buttons[next]);
      buttons[next].focus();
    });
  });
}

applyLocale(savedLocalePreference());
wireLocaleToggle();
applyTheme(savedThemePreference());
wireThemeToggle();
wireNotificationControl();
boot();

// Preserve browser link gestures while plain clicks use the application router.
function handleAppLinkClick(event) {
  const link = event.target.closest?.("a[data-app-link]");
  if (!link) return;
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) { event.stopImmediatePropagation(); return; }
  event.preventDefault();
  // Route-only links have no element-specific action handler.
  if (link.hasAttribute("data-app-route")) {
    pushAppLocation(link.href);
    return handleHashNavigation();
  }
}
document.addEventListener("click", handleAppLinkClick, true);
