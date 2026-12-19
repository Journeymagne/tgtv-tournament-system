const http = require('node:http');
const path = require('node:path');
const { verifyGrant } = require('../../src/portal-help/grant');
const { createCountryLookup, publicAddress, providerCountries } = require('./countries');
const { createAdmission } = require('./limits');
const { generate } = require('./openai');

const { parseProfile, profileStore } = require('./profile');
const SETTINGS = '/portal-model/settings';
const ACCESS = '/portal-model/access';
const ANSWER = '/portal-model/answer';
const origins = new Set(['https://ktcompanion.ru', 'https://killteamcompanion.com']);
const maxBodyBytes = 65536 + 32;

function single(req, name) {
  const values = req.headersDistinct[name];
  return values?.length === 1 ? values[0] : undefined;
}

function reply(res, status, body) {
  if (res.destroyed || res.writableEnded) return;
  res.statusCode = status;
  if (body === undefined) return res.end();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function preflight(req, res, method) {
  const requested = single(req, 'access-control-request-method');
  const headerValues = req.headersDistinct['access-control-request-headers'] || [];
  const headers = headerValues.join(',').toLowerCase().split(',').map(value => value.trim()).filter(Boolean);
  if (requested !== method || headers.some(name => method !== 'POST' || name !== 'content-type')) {
    return reply(res, 403, { code: 'invalid_preflight' });
  }
  res.setHeader('Access-Control-Allow-Methods', method);
  if (method === 'POST') res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '300');
  return reply(res, 204);
}

async function readGrant(req, settings) {
  if (Number(req.headers['content-length']) > maxBodyBytes) {
    req.resume();
    return { error: 413 };
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) {
      req.resume();
      return { error: 413 };
    }
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data && typeof data.grant === 'string' && Object.keys(data).every(key => key === 'grant' || (settings && key === 'profile'))) {
      return { token: data.grant, profile: data.profile };
    }
  } catch {}
  return { error: 400 };
}

function createPortalServer({ secret, apiKey, countryDb, stateDir, countryRules, model = 'gpt-4.1-mini', now = Date.now, request }) {
  if (typeof secret !== 'string' || !/^[a-f0-9]{64}$/i.test(secret) ||
      typeof model !== 'string' || !/^[a-z0-9][a-z0-9._:/-]{0,199}$/i.test(model)) {
    throw new Error('Invalid portal inference configuration');
  }
  const profiles = profileStore(stateDir, apiKey, model);
  const countriesFor = providerCountries(countryRules);
  const management = createAdmission();
  const probes = createAdmission();
  const countryOf = createCountryLookup(countryDb && path.isAbsolute(countryDb) ? countryDb : null);
  const startedAt = now();
  const admission = createAdmission();

  async function handle(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Vary', 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers');
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
      return reply(res, 403, { code: 'untrusted_peer' });
    }
    const settings = req.url === SETTINGS;
    if (!settings && req.url !== ACCESS && req.url !== ANSWER) return reply(res, 404, { code: 'not_found' });
    const origin = single(req, 'origin');
    // Browsers omit Origin on same-origin GET. That response has no CORS permission.
    const originlessRead = req.method === 'GET' && req.url === ACCESS && !req.headersDistinct.origin;
    if (!origins.has(origin) && !originlessRead) return reply(res, 403, { code: 'invalid_origin' });
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
    const method = req.url === ACCESS ? 'GET' : 'POST';
    if (req.method === 'OPTIONS') return preflight(req, res, method);
    if (req.method !== method) return reply(res, 405, { code: 'invalid_method' });

    // nginx overwrites this one header with its TCP peer address. Country assertions and XFF are ignored.
    const ip = publicAddress(single(req, 'x-kt-client-ip'));
    if (req.url === ACCESS) {
      const directCountry = countryOf(ip, now(), countriesFor(profiles.current.baseUrl));
      if (!directCountry) return reply(res, 200, { official: false, reason: 'region_unavailable' });
      if (!profiles.current.enabled) return reply(res, 200, { official: false, reason: 'provider_unavailable' });
      return reply(res, 200, { official: true });
    }
    if (!settings && !countryOf(ip, now(), countriesFor(profiles.current.baseUrl))) {
      return reply(res, 403, { code: 'region_unavailable' });
    }
    if (!settings && !profiles.current.enabled) return reply(res, 503, { code: 'provider_unavailable' });
    if (!/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?$/i.test(single(req, 'content-type') || '') ||
        (req.headersDistinct['content-encoding'] && single(req, 'content-encoding') !== 'identity')) {
      return reply(res, 415, { code: 'invalid_content_type' });
    }
    const { token, error, profile } = await readGrant(req, settings);
    if (error) return reply(res, error, { code: 'invalid_request' });
    const nowMs = now();
    const grant = verifyGrant(token, secret, origin, nowMs, settings);
    // A token already valid at startup could have been spent by the previous process.
    // Use the issuer's verification rules so both checks allow the same amount of clock skew.
    if (!grant || verifyGrant(token, secret, origin, startedAt, settings)) return reply(res, 403, { code: 'invalid_grant' });
    // Recheck after reading the body. A slow upload can span a database replacement or expiry.
    const probe = settings && ['save', 'test'].includes(grant.action);
    const candidate = probe ? parseProfile(profile, profiles.current) : profiles.current;
    if (!candidate) return reply(res, 400, { code: 'invalid_profile' });
    if (!settings || probe) {
      const permitted = countriesFor(candidate.baseUrl);
      const country = countryOf(ip, nowMs, permitted);
      if (!country || countryOf(grant.clientIp, nowMs, permitted) !== country) {
        return reply(res, 403, { code: 'region_unavailable' });
      }
    }
    if (!ip) return reply(res, 403, { code: 'invalid_ip' });
    const limiter = !settings ? admission : probe ? probes : management;
    const rejection = limiter.claim(grant, ip, nowMs);
    if (rejection) {
      const status = rejection === 'grant_used' ? 409 : 429;
      return reply(res, status, { code: rejection });
    }
    const abort = new AbortController();
    res.once('close', () => { if (!res.writableEnded) abort.abort(); });
    try {
      if (res.destroyed) return;
      if (settings) {
        const previous = profiles.current;
        if (grant.action === 'read') return reply(res, 200, profiles.describe());
        if (grant.action === 'disable') {
          return reply(res, 200, previous.enabled ? profiles.save({ ...previous, enabled: false }) : profiles.describe());
        }
        const testGrant = { sourceCount: 1, messages: [
          { role: 'system', content: 'You are testing a help assistant. Return only JSON with three fields: kind "answer", answer "OK", sourceIds [1].' },
          { role: 'user', content: 'Source 1: OK. What is the status?' }
        ] };
        const result = await generate({ ...candidate, probe: true, grant: testGrant, signal: abort.signal, request });
        if (result.status !== 200) return reply(res, result.status, result.body);
        if (result.body.kind !== 'answer') return reply(res, 502, { code: 'invalid_model_response' });
        if (grant.action === 'test') return reply(res, 200, { tested: true });
        if (abort.signal.aborted || profiles.current !== previous) return reply(res, 409, { code: 'profile_changed' });
        return reply(res, 200, profiles.save({ ...candidate, enabled: true }));
      }
      if (!profiles.current.enabled) return reply(res, 503, { code: 'provider_unavailable' });
      const result = await generate({ ...profiles.current, grant, signal: abort.signal, request });
      return reply(res, result.status, result.body);
    } finally {
      limiter.release();
    }
  }

  const server = http.createServer({
    headersTimeout: 10000, requestTimeout: 15000, keepAliveTimeout: 5000,
    connectionsCheckingInterval: 1000, maxHeaderSize: 8192
  }, (req, res) => {
    handle(req, res).catch(() => reply(res, 503, { code: 'service_unavailable' }));
  });
  server.maxConnections = 128;
  server.maxRequestsPerSocket = 100;
  return server;
}

if (require.main === module) {
  try {
    const server = createPortalServer({
      secret: process.env.PORTAL_HELP_GRANT_SECRET,
      apiKey: process.env.OPENAI_API_KEY,
      stateDir: process.env.STATE_DIRECTORY,
      countryRules: process.env.PORTAL_HELP_PROVIDER_COUNTRIES,
      countryDb: process.env.PORTAL_HELP_COUNTRY_DB,
      model: process.env.PORTAL_HELP_MODEL || 'gpt-4.1-mini'
    });
    server.on('error', () => {
      process.stderr.write('Portal inference listener unavailable.\n');
      process.exitCode = 1;
    });
    server.listen(3049, '127.0.0.1');
    process.once('SIGTERM', () => server.close());
  } catch {
    process.stderr.write('Invalid portal inference configuration.\n');
    process.exitCode = 1;
  }
}

module.exports = { createPortalServer };
