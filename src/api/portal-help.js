const { HttpError, ValidationError, clientKey } = require('../http/io');
const { TRUST_PROXY } = require('../config');
const { siteOrigin } = require('../http/sites');
const { answerQuestion, MAX_ISSUE_LENGTH } = require('../portal-help/assistant');
const { issueGrant, issueSettingsGrant } = require('../portal-help/grant');

function cleanMessage(value, limit = 800) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) {
    throw new ValidationError('portalHelp.invalidMessage');
  }
  return value.trim();
}

async function ask({ client, req, user, body }) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Use application/json');
  const origin = req.headers.origin;
  if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && !matchesOrigin(req, origin))) {
    throw new HttpError(403, 'Invalid request origin');
  }
  if (!body || !['ru', 'en'].includes(body.locale)) throw new ValidationError('portalHelp.invalidLocale');
  if (body.expectedAccountId !== undefined && body.expectedAccountId !== user.id && body.expectedAccountId !== String(user.id)) {
    return { status: 409, body: { code: 'account_changed', error: 'Your account changed. Reopen the portal assistant.' } };
  }
  const message = cleanMessage(body.message);
  const previous = body.history === undefined ? [] : body.history;
  if (!Array.isArray(previous) || previous.length > 4) throw new ValidationError('portalHelp.invalidHistory');
  const history = previous.map(turn => {
    if (typeof turn === 'string') return cleanMessage(turn);
    if (!turn || !['user', 'assistant'].includes(turn.role)) throw new ValidationError('portalHelp.invalidHistory');
    return { role: turn.role, content: cleanMessage(turn.content, turn.role === 'user' ? 800 : 1200) };
  });
  const previousIssue = body.previousIssue === undefined ? '' : cleanMessage(body.previousIssue, MAX_ISSUE_LENGTH);
  const result = await answerQuestion(client, { message, history, locale: body.locale, previousIssue });
  if (result.kind === 'generate') {
    const grant = issueGrant({ userId: user.id, origin: siteOrigin(req), clientIp: clientKey(req, TRUST_PROXY),
      locale: body.locale, messages: result.messages, sourceCount: result.sources.length }, process.env.PORTAL_HELP_GRANT_SECRET);
    if (grant) result.grant = grant;
  }
  return {
    body: result,
    headers: { 'Cache-Control': 'no-store' }
  };
}

function matchesOrigin(req, value) {
  const configured = siteOrigin(req);
  if (configured) return value === configured;
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol) && parsed.origin === value && parsed.host === req.headers.host;
  } catch { return false; }
}

// Only an action and the expected account travel through accounts. The browser
// sends provider credentials directly to the Dutch service.
function settingsGrant({ req, user, body }) {
  const origin = req.headers.origin;
  if (!user?.isSuperAdmin || !origin || origin !== siteOrigin(req) || req.headers['sec-fetch-site'] === 'cross-site') {
    throw new HttpError(403, 'Forbidden');
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '') ||
      !body || Object.keys(body).length !== 2 || !['read', 'test', 'save', 'disable'].includes(body.action)) {
    throw new HttpError(400, 'Invalid request');
  }
  if (body.expectedAccountId !== String(user.id)) {
    return { status: 409, body: { code: 'account_changed' } };
  }
  const grant = issueSettingsGrant({ userId: user.id, origin, clientIp: clientKey(req, TRUST_PROXY),
    action: body.action }, process.env.PORTAL_HELP_GRANT_SECRET);
  if (!grant) throw new HttpError(503, 'Settings unavailable');
  return { body: { grant }, headers: { 'Cache-Control': 'no-store' } };
}

module.exports = { ask, settingsGrant };
