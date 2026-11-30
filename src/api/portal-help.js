const { HttpError, ValidationError } = require('../http/io');
const { siteOrigin } = require('../http/sites');
const { answerQuestion, MAX_ISSUE_LENGTH } = require('../portal-help/assistant');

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
  if (!Array.isArray(previous) || previous.length > 2) throw new ValidationError('portalHelp.invalidHistory');
  const history = previous.map(text => cleanMessage(text));
  const previousIssue = body.previousIssue === undefined ? '' : cleanMessage(body.previousIssue, MAX_ISSUE_LENGTH);
  return {
    body: await answerQuestion(client, { message, history, locale: body.locale, previousIssue }),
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

module.exports = { ask };
