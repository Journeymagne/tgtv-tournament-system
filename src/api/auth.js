const crypto = require("node:crypto");

const { SESSION_TTL_MS, SESSION_RENEW_AFTER_MS, INITIAL_RATING, COOKIE_SECURE } = require("../config");
const { HttpError, ValidationError, sessionToken, sessionCookie, clearedSessionCookie } = require("../http/io");
const users = require("../db/repositories/users");
const sessions = require("../db/repositories/sessions");
const access = require("../db/repositories/access");
const mail = require("../email/service");
const emailConfig = require("../email/config");
const emailSecurity = require("../email/security");
const challenges = require("../db/repositories/challenges");
const games = require("../db/repositories/games");
const teamMatches = require("../db/repositories/team-matches");
const { hashPassword, verifyPassword } = require("../domain/passwords");
const { requireName, normalizeName, profileText, requiredProfileText, validateAvatarData } = require("../domain/validation");
const { userSummary } = require("./views");
const {
  attachTournamentGameDetails,
  sortGameViews
} = require("./tournament-game-details");


async function loadUserFromRequest(client, req) {
  const token = sessionToken(req);
  if (!token) return null;
  const session = await sessions.findActiveSession(client, token);
  if (!session) return null;

  // Sliding expiry. Without it a session dies exactly SESSION_TTL_MS after
  // sign-in no matter how actively it is used, so a group that signed up
  // together is signed out together on a fixed date. Renewing only once a
  // session has burned through SESSION_RENEW_AFTER_MS keeps this off the hot
  // path: one UPDATE per session per day, not one per request. The cookie is
  // stashed on the request; the router turns it into a Set-Cookie header on
  // responses it actually completes, so a rolled-back transaction never ships
  // a renewal its UPDATE just lost.
  const remainingMs = new Date(session.expiresAt).getTime() - Date.now();
  if (remainingMs <= SESSION_TTL_MS - SESSION_RENEW_AFTER_MS) {
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await sessions.extend(client, token, expiresAt);
    req.renewedSessionCookie = sessionCookie(token, SESSION_TTL_MS, COOKIE_SECURE);
  }

  const user = await access.hydrate(client, session.user);
  access.assertActive(user);
  return user;
}

async function startSession(client, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await require('../resources/quotas').lock(client, userId);
  const limits = await require('../resources/quotas').limits(client, userId);
  await client.query('DELETE FROM sessions WHERE user_id=$1 AND expires_at<=NOW()', [userId]);
  await client.query(`DELETE FROM sessions WHERE token IN (SELECT token FROM sessions WHERE user_id=$1
    ORDER BY created_at DESC,token DESC OFFSET $2)`, [userId, limits.sessions - 1]);
  await sessions.create(client, { token, userId, expiresAt });
  return token;
}

async function buildUserSummary(client, user) {
  user = await access.hydrate(client, user);
  if (process.env.SERVICE_NAME === 'accounts') {
    const { passwordHash, ...identity } = user;
    return { user: { ...identity, emailAccount: await mail.summary(client, user.id) },
      hasAdmin: await users.hasAdmin(client), challenges: [], games: [], teamPairings: [] };
  }
  // A route-scoped pg Client executes one query at a time. Keep these reads
  // sequential so a busy dashboard refresh never overlaps operations on it.
  const userChallenges = await challenges.listForUser(client, user.id);
  const userGames = await games.listForUser(client, user.id);
  const teamPairings = await teamMatches.listActivePairingsForCaptain(client, user.id);

  const detailedGames = await attachTournamentGameDetails(client, userGames);

  const peopleIds = new Set([user.id]);
  for (const challenge of userChallenges) {
    peopleIds.add(challenge.fromUserId);
    peopleIds.add(challenge.toUserId);
  }
  for (const game of detailedGames) {
    for (const id of game.playerIds) peopleIds.add(id);
  }

  const people = await users.findByIds(client, [...peopleIds]);
  const hasAdmin = await users.hasAdmin(client);
  const result = userSummary({
    user,
    hasAdmin,
    challenges: userChallenges,
    games: sortGameViews(detailedGames),
    teamPairings,
    people
  });
  result.user.emailAccount = await mail.summary(client, user.id);
  return result;
}

function readCredentials(body, minPasswordLength, tooShortMessage) {
  const password = String(body.password || "");
  const confirmPassword = String(body.confirmPassword || "");
  const registerNickname = profileText(body.registerNickname, "Register Nickname", 40);
  const telegramContact = requiredProfileText(body.telegramContact, "Telegram Contact", 80);
  const name = requireName(body.name);

  if (password.length < minPasswordLength) throw new ValidationError(tooShortMessage);
  if (password.length > 256) throw new ValidationError("Password must contain 6 to 256 characters");
  if (password !== confirmPassword) throw new ValidationError("Passwords do not match");

  const email = emailConfig.configuration().enabled ? emailSecurity.normalizeEmail(body.email) : null;
  return { name, password, registerNickname, telegramContact, email, locale: body.locale === "en" ? "en" : "ru" };
}

async function createAccount(client, credentials, isAdmin, req) {
  if (await users.isNameTaken(client, credentials.name)) throw new HttpError(409, "This name is already taken");

  const passwordHash = await hashPassword(credentials.password);
  let user;
  try {
    user = await users.insert(client, {
      name: credentials.name,
      passwordHash,
      avatarData: null,
      registerNickname: credentials.registerNickname,
      telegramContact: credentials.telegramContact,
      challengeCredits: [],
      rating: INITIAL_RATING,
      isAdmin
    });
  } catch (error) {
    // Both checks above can observe an unused name. The unique indexes decide
    // the winner; only the two username constraints are a registration conflict.
    if (error.code === "23505" && ["users_name_key", "users_name_key_key"].includes(error.constraint)) {
      throw new HttpError(409, "This name is already taken");
    }
    throw error;
  }

  await mail.beginRegistration(client, user, credentials.email, credentials.locale, req);
  const token = await startSession(client, user.id);
  return {
    status: 201,
    body: await buildUserSummary(client, user),
    headers: { "Set-Cookie": sessionCookie(token, SESSION_TTL_MS, COOKIE_SECURE) }
  };
}

async function myTeamPairings({ client, user }) {
  return { teamPairings: await teamMatches.listActivePairingsForCaptain(client, user.id) };
}

async function me({ client, user }) {
  if (!user) return { user: null, hasAdmin: await users.hasAdmin(client) };
  return buildUserSummary(client, user);
}

async function updateMe({ client, user, body, req }) {
  user = await require('./email').lockedUser(client, user.id, req);
  const patch = {};

  if (Object.prototype.hasOwnProperty.call(body, "name")) {
    const name = requireName(body.name);
    if (await users.isNameTaken(client, name, user.id)) throw new HttpError(409, "This name is already taken");
    patch.name = name;
  }
  if (Object.prototype.hasOwnProperty.call(body, "avatarData")) {
    patch.avatarData = validateAvatarData(body.avatarData);
  }
  if (Object.prototype.hasOwnProperty.call(body, "registerNickname")) {
    patch.registerNickname = profileText(body.registerNickname, "Register Nickname", 40);
  }
  if (Object.prototype.hasOwnProperty.call(body, "telegramContact")) {
    patch.telegramContact = requiredProfileText(body.telegramContact, "Telegram Contact", 80);
  }
  if (Object.prototype.hasOwnProperty.call(body, "bcpEmail")) {
    if (body.bcpEmail !== null && typeof body.bcpEmail !== "string") {
      throw new ValidationError("Enter a valid BCP email address");
    }
    const email = (body.bcpEmail || "").trim();
    try { patch.bcpEmail = email ? emailSecurity.normalizeEmail(email) : null; }
    catch { throw new ValidationError("Enter a valid BCP email address"); }
  }

  // Validate the password change (if any) before any write happens below,
  // so a wrong currentPassword can never leave a partially-applied patch.
  let newPasswordHash = null;
  if (body.currentPassword || body.newPassword) {
    const currentPassword = String(body.currentPassword || "");
    const newPassword = emailSecurity.password(body.newPassword);
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new HttpError(401, "Current password is incorrect");
    }
    if (newPassword.length < 6) throw new ValidationError("New password must be at least 6 characters");
    newPasswordHash = await hashPassword(newPassword);
  }

  let updated = Object.keys(patch).length ? await applyProfilePatch(client, user.id, patch) : user;
  if (newPasswordHash) {
    updated = await users.setPasswordHash(client, user.id, newPasswordHash);
    await mail.passwordChanged(client, updated, req ? sessionToken(req) : null, req);
  }

  return buildUserSummary(client, updated);
}

// MEDIUM 1: isNameTaken-then-write is a TOCTOU gap; map the resulting unique violation to 409, not 500.
async function applyProfilePatch(client, id, patch) {
  try {
    return await users.updateProfile(client, id, patch);
  } catch (err) {
    if (err.code === "23505") throw new HttpError(409, "This name is already taken");
    throw err;
  }
}

// Serializes the first-admin check-and-insert via a transaction-scoped lock.
// Must not open its own transaction: callers below are tx: true routes already inside one.
async function register({ client, body, req }) {
  if (req) {
    const { spendRate } = require('../resources/quotas');
    const address = require('../http/io').clientKey(req, require('../config').TRUST_PROXY) || 'unknown';
    await spendRate(client, 'registrationHour', address, 'Слишком много регистраций с одного IP. Повторите позже.');
    await spendRate(client, 'registrationDay', address, 'Слишком много регистраций с одного IP. Повторите позже.');
  }
  const credentials = readCredentials(body, 6, "Password must be at least 6 characters");
  return createAccount(client, credentials, false, req);
}

async function setupAdmin() {
  throw new HttpError(410, "Register an account, then initialize its owner role using the local setup command");
}

// Заглушка нужной длины: verifyPassword на ней всё равно считает scrypt, так что время ответа не выдаёт существование учётной записи.
const ABSENT_USER_HASH = `${"0".repeat(32)}:${"0".repeat(128)}`;

async function verifyCredentials(client, body) {
  const identifier = normalizeName(body.name);
  const email = identifier.includes("@") ? identifier.toLowerCase() : null;
  let user = email
    ? await users.findByVerifiedEmail(client, email)
    : await users.findByNameKey(client, identifier);
  if (user) user = (await users.lockByIds(client, [user.id]))[0] || null;
  if (user && email) {
    // Email changes lock the same user. Recheck after acquiring that lock so
    // a replaced address cannot start a session using an earlier lookup.
    const account = await mail.account(client, user.id);
    if (account?.email !== email || !account.verified_at) user = null;
  }
  const stored = user ? user.passwordHash : ABSENT_USER_HASH;
  const matches = await verifyPassword(String(body.password || ""), stored);
  if (!user || !matches) throw new HttpError(401, "Invalid name or password");

  access.assertActive(await access.hydrate(client, user));

  return user;
}

// Signing in and out change which account the browser acts for, so a page of
// another site must not be able to do either: signing a visitor into someone
// else's account, or out of their own. A browser names the page's site in
// Origin on every POST; clients that are not browsers send none and are served.
function assertOwnPage(req) {
  if (req) require("../http/request-guards").assertSameOrigin(req);
}

async function login({ client, body, req }) {
  assertOwnPage(req);
  const user = await verifyCredentials(client, body);

  await require('../resources/quotas').spend(client, user.id, 'loginMinute', 60);
  await require('../resources/quotas').spend(client, user.id, 'loginHour', 3600);
  const token = await startSession(client, user.id);
  return {
    status: 200,
    body: await buildUserSummary(client, user),
    headers: { "Set-Cookie": sessionCookie(token, SESSION_TTL_MS, COOKIE_SECURE) }
  };
}

async function logout({ client, req }) {
  assertOwnPage(req);
  await sessions.deleteByToken(client, sessionToken(req));
  require("../resources/admission").validatedSessions.forget("sid:" + sessionToken(req));
  return {
    status: 200,
    body: { ok: true },
    headers: { "Set-Cookie": clearedSessionCookie(COOKIE_SECURE) }
  };
}

// What would be left without its owner. The player settles it first: nobody else
// can hand over a team or an event, or free a place in a running tournament.
async function deletionObstacle(client, userId) {
  const { rows: [busy] } = await client.query(`SELECT
    EXISTS (SELECT 1 FROM tournament_providers WHERE owner_user_id=$1) AS organization,
    EXISTS (SELECT 1 FROM tournaments WHERE owner_user_id=$1 AND history_key IS NULL
      AND status NOT IN ('completed','cancelled')) AS organizer,
    EXISTS (SELECT 1 FROM player_teams WHERE leader_user_id=$1 AND archived_at IS NULL) AS leader,
    EXISTS (SELECT 1 FROM tournament_participants p JOIN tournaments t ON t.id=p.tournament_id
      WHERE p.user_id=$1 AND p.status NOT IN ('withdrawn','removed','finished','eliminated') AND t.status NOT IN ('completed','cancelled'))
    OR EXISTS (SELECT 1 FROM tournament_team_roster_members m JOIN tournaments t ON t.id=m.tournament_id
      WHERE m.user_id=$1 AND m.ended_at IS NULL AND t.status NOT IN ('completed','cancelled')) AS tournament,
    EXISTS (SELECT 1 FROM games g JOIN game_participants gp ON gp.game_id=g.id
      WHERE gp.user_id=$1 AND g.status IN ('open','pending_confirmation')) AS game`, [userId]);
  if (busy.organization) return "Transfer your organizations to another organizer before deleting the account";
  if (busy.organizer) return "Finish or transfer the tournaments you organize before deleting the account";
  if (busy.leader) return "Transfer or archive the teams you lead before deleting the account";
  if (busy.tournament) return "Withdraw from your current tournaments before deleting the account";
  if (busy.game) return "Finish or cancel your open games before deleting the account";
  return null;
}

// Completed games stay in the opponents' history with the rating of that moment, as
// when the platform owner removes an account. Tournaments keep the player's name.
async function deleteMe({ client, user, body, req }) {
  assertOwnPage(req);
  const [current] = await users.lockByIds(client, [user.id]);
  if (!current) throw new HttpError(401, "You need to sign in");
  if (!(await verifyPassword(String(body.password || ""), current.passwordHash))) {
    throw new HttpError(403, "Current password is incorrect");
  }
  if (await access.ownerId(client) === current.id) throw new HttpError(409, "The platform owner cannot be deleted");
  const obstacle = await deletionObstacle(client, current.id);
  if (obstacle) throw new HttpError(409, obstacle);
  await access.audit(client, current, "user_deleted", "user", current.id, { name: current.name }, null, "Deleted by the player");
  await users.remove(client, current.id);
  require("../resources/admission").validatedSessions.forget("sid:" + sessionToken(req));
  return { status: 200, body: { ok: true }, headers: { "Set-Cookie": clearedSessionCookie(COOKIE_SECURE) } };
}

module.exports = {
  deleteMe: require("../db/rating-write-lock").withRatingWriteLock(deleteMe),
  loadUserFromRequest,
  buildUserSummary,
  me,
  myTeamPairings,
  updateMe,
  applyProfilePatch,
  register,
  setupAdmin,
  verifyCredentials,
  login,
  logout
};
