const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../../public/app.js"), "utf8");
const messages = require("../../public/i18n/en.js");
const extract = (name) => {
  const code = source.match(new RegExp(`function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\r?\\n\\}`))?.[0];
  assert.ok(code, name);
  return code;
};
function renderer(state) {
  return new Function("state", "t", `${extract("profileSectionsMarkup")}; return profileSectionsMarkup;`)(state, key => messages[key] || key);
}

test("only the profile owner and administrators can see the settings tab and its contents", () => {
  for (const [me, allowed] of [[null, false], [{ id: 2 }, false], [{ id: 1 }, true], [{ id: 2, isAdmin: true }, true]]) {
    const state = { me, profileTab: "settings", profileTabUserId: 1 };
    const html = renderer(state)({ id: 1 }, { activity: "PUBLIC_ACTIVITY", settings: "PRIVATE_SETTINGS" });
    assert.ok(html.includes("PUBLIC_ACTIVITY"));
    assert.equal(html.includes('data-profile-tab="settings"'), allowed);
    assert.equal(html.includes("PRIVATE_SETTINGS"), allowed);
    assert.ok(html.includes('data-profile-tab="statistics"'), "statistics are as public as the profile");
    assert.ok(html.includes('data-profile-statistics="1"'));
    assert.equal(html.includes('data-profile-tab="history"'), Boolean(me));
    assert.equal(html.includes('data-profile-log="1"'), Boolean(me));
    if (!allowed) assert.equal(state.profileTab, "activity");
  }
});

test("settings start closed for a new profile and stay selected when that profile rerenders", () => {
  const state = { me: { id: 2, isAdmin: true }, profileTab: "settings", profileTabUserId: 3 };
  const render = renderer(state);
  const sections = { activity: "PUBLIC_ACTIVITY", settings: "PRIVATE_SETTINGS" };
  let html = render({ id: 1 }, sections);
  assert.match(html, /data-profile-panel="settings" hidden/);
  assert.equal(state.profileTab, "activity");
  state.profileTab = "settings";
  html = render({ id: 1 }, sections);
  assert.match(html, /data-profile-panel="activity" hidden/);
  assert.match(html, /data-profile-panel="settings" >/);
});

test("a guest who opened the statistics tab keeps it when the profile rerenders", () => {
  const state = { me: null, profileTab: "statistics", profileTabUserId: 1 };
  const html = renderer(state)({ id: 1 }, { activity: "PUBLIC_ACTIVITY", settings: "" });
  assert.equal(state.profileTab, "statistics");
  assert.match(html, /data-profile-panel="statistics" >/);
  assert.match(html, /data-profile-panel="activity" hidden/);
});

test("matchmaking profiles link real users without replacing challenge actions or exposing deleted accounts", () => {
  const state = { me: { id: 3 }, searchResults: [{ id: 11, name: "<Friend>" }] };
  const functions = ["challengeTitleMarkup", "challengeCard", "latestActiveMatchmakingItem", "activeMatchmakingPreview", "renderSearchResults"];
  const render = new Function("state", "KTEntityLinks", "t", "document", `
    const escapeHtml = String, challengeFormat = () => "IRL", challengeShareUrl = () => "", fmtDate = () => "";
    const challengeOptions = () => "", searchResultMeta = () => "";
    ${functions.map(extract).join("\n")}
    return { challengeCard, latestActiveMatchmakingItem, activeMatchmakingPreview, renderSearchResults };
  `)(state, require("../../public/entity-links"), (key, values) => values?.name || key, { querySelectorAll: () => [] });
  const incoming = { id: 5, fromUserId: 11, toUserId: 3, from: state.searchResults[0] };
  const card = render.challengeCard(incoming);
  assert.match(card, /#\/players\/11"[^>]+>&lt;Friend&gt;<\/a>/);
  assert.match(card, /data-challenge-action="accept"/);
  assert.doesNotMatch(render.challengeCard({ ...incoming, from: null }), /#\/players\//);
  const preview = render.latestActiveMatchmakingItem({ openGames: [], pendingIncoming: [], pendingOutgoing: [{ fromUserId: 3, to: incoming.from }] });
  assert.match(render.activeMatchmakingPreview(preview), /#\/players\/11"/);
  const box = {};
  render.renderSearchResults(box);
  assert.match(box.innerHTML, /#\/players\/11"[^>]+>&lt;Friend&gt;<\/a>/);
  assert.match(box.innerHTML, /data-challenge-user="11"/);
});

test("clubs link current and former accounts and visible roster teams, never hidden picks or proxy IDs", () => {
  const functions = ["profileTeamsMarkup", "clubNameMarkup", "teamMemberCards", "teamRosterHistory", "teamRosterLabel",
    "teamRosterStatusLabel", "activeRosterMembersForUi", "teamPairingMemberMarkup", "tournamentFactionsLabel",
    "tournamentRegisteredFactions", "tournamentFactionsMarkup"];
  const render = new Function("KTEntityLinks", "t", "escapeHtml", "fmtDate", `
    ${functions.map(extract).join("\n")}
    return { profileTeamsMarkup, teamMemberCards, teamRosterHistory };
  `)(require("../../public/entity-links"), key => messages[key] || key, String, String);
  const members = [
    { id: 10, userId: 91, displayNameSnapshot: "Alpha", faction: "Kommandos" },
    { id: 11, userId: 92, displayNameSnapshot: "Beta", factionHidden: true, faction: "Kasrkin" },
    { id: 12, userId: 93, displayNameSnapshot: "Proxy", isProxy: true, faction: "Pathfinders" }
  ];
  const history = render.teamRosterHistory([{ id: 44, name: "Club", members }]);
  assert.match(history, /#\/players\/91"/);
  assert.match(history, /#\/stats\/team\/Kommandos"/);
  assert.doesNotMatch(history, /Kasrkin|#\/players\/93"/);
  const list = render.teamMemberCards([members[0], { ...members[1], endedAt: "2026" }], {}, false);
  assert.match(list, /#\/players\/91"[^>]*>Alpha<\/a>/);
  assert.match(list, /#\/players\/92"[^>]*>Beta<\/a>/);
  assert.match(render.profileTeamsMarkup([{ slug: "wolves", name: "Wolves" }]), /href="\/teams\/wolves"[^>]*>Wolves<\/a>/);
});

test("all account forms are grouped together in the owner's settings", () => {
  const state = { me: { id: 1, name: "Player" } };
  const render = new Function("state", "t", "escapeHtml", "avatarMarkup", "emailProfileMarkup", "window",
    `${extract("profileSettingsMarkup")}; return profileSettingsMarkup;`)(state, key => messages[key] || key, String,
    () => "AVATAR", () => "EMAIL_ACCESS", { KTTelegram: { markup: () => "TELEGRAM_SETTINGS" } });
  const html = render();
  for (const form of ["name", "contact", "bcp", "password"]) assert.ok(html.includes(`data-profile-${form}-form`));
  for (const content of ["data-avatar-input", "EMAIL_ACCESS", "TELEGRAM_SETTINGS"]) assert.ok(html.includes(content));
  assert.ok(!html.includes("profile.matchmaking"));
});

test("both profile pages share one header with the registration year and escaped values", () => {
  for (const name of ["renderProfile", "renderPlayerProfile"]) assert.match(extract(name), /profileHeroMarkup\(/);
  const render = locale => {
    const dictionary = require(`../../public/i18n/${locale}.js`);
    return new Function("t", "i18n", "escapeHtml", "avatarMarkup", "playerRating", "adminLabel", `
      ${["profileInfoMarkup", "profileRatingsMarkup", "profileHeroMarkup"].map(extract).join("\n")}
      return profileHeroMarkup;
    `)((key, values = {}) => dictionary[key].replace(/\{(\w+)\}/g, (_, name) => values[name]),
      { formatDate: (date, options) => new Intl.DateTimeFormat(locale, options).format(date) },
      value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;"), () => "", () => 1060, ru => ru);
  };
  const user = { id: 12, name: "<Umbasador>", createdAt: "2026-07-06T12:00:00Z", registerNickname: "БРЭПСЕНЬ", telegramContact: "@<x>" };
  const own = render("ru")(user, { backAttribute: "data-profile-back", titleId: "profile-dashboard-title", admin: true });
  assert.match(own, /Администратор &middot; Игрок с 6 июля 2026</);
  assert.match(own, /<h2 id="profile-dashboard-title">&lt;Umbasador></);
  assert.match(own, /@&lt;x>/);
  const other = render("en")({ ...user, registerNickname: "", telegramContact: null }, { backAttribute: "data-player-back" });
  assert.match(other, /Player since July 6, 2026</);
  assert.match(other, /data-player-back/);
  assert.doesNotMatch(other, /profile-info-list|undefined|null| id=""/);
});
