const fs = require('node:fs');
const path = require('node:path');
const dns = require('node:dns');
const { isIP } = require('node:net');
const { publicAddress } = require('./countries');

const defaultBase = 'https://api.openai.com/v1';

function baseAddress(value) {
  if (typeof value !== 'string' || value.length > 512 ||
      !/^https:\/\/[a-z\d.-]+(?:\/[a-z\d._~-]+)*\/?$/i.test(value)) return null;
  const url = new URL(value);
  if (isIP(url.hostname) || !url.hostname.includes('.') || url.hostname.length > 253 ||
      !url.hostname.split('.').every(part => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(part)) ||
      /\.(?:internal|local|localhost|lan|arpa)$/.test(url.hostname)) return null;
  return url.href.replace(/\/$/, '').replace(/\/(?:chat\/completions|responses)$/, '');
}

// Check the addresses used by the socket, including on subsequent requests.
// Keep the original hostname for TLS and never follow provider redirects.
function publicLookup(host, options, callback) {
  dns.lookup(host, { all: true }, (error, records) => {
    if (error || !records.length || records.some(r => !publicAddress(r.address))) {
      return callback(new Error('Unavailable provider address'));
    }
    if (options.all) return callback(null, records);
    callback(null, records[0].address, records[0].family);
  });
}

function parseProfile(input, previous) {
  if (!input || typeof input !== 'object') return null;
  const { style, model } = input;
  let baseUrl;
  try { baseUrl = baseAddress(input.baseUrl); } catch { return null; }
  if (!baseUrl || !['responses', 'chat_completions'].includes(style) ||
      typeof model !== 'string' || !/^[a-z\d][a-z\d._:/-]{0,199}$/i.test(model)) return null;
  const apiKey = input.apiKey || (previous?.baseUrl === baseUrl && previous.apiKey);
  if (typeof apiKey !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(apiKey) ||
      (apiKey.length >= 8 && (model.includes(apiKey) || baseUrl.includes(apiKey)))) return null;
  return { baseUrl, style, model, apiKey };
}

function profileStore(directory, apiKey, model) {
  const file = directory && path.join(directory, 'provider.json');
  const initial = { baseUrl: defaultBase, style: 'responses', model, apiKey: apiKey || '' };
  let current = { ...initial, enabled: Boolean(parseProfile(initial)) };
  if (file) {
    try {
      const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
      const profile = parseProfile(stored);
      if (!profile || typeof stored.enabled !== 'boolean') throw Error('Invalid provider profile');
      current = { ...profile, enabled: stored.enabled };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  function describe() {
    const { baseUrl, style, model, enabled } = current;
    return { baseUrl, style, model, enabled, configured: Boolean(current.apiKey) };
  }
  function save(next) {
    if (!file) throw Error('Missing state directory');
    const tmp = file + '.new';
    try {
      fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flush: true });
      fs.renameSync(tmp, file);
    } catch (error) {
      try { fs.unlinkSync(tmp); } catch {}
      throw error;
    }
    current = next;
    return describe();
  }
  return { describe, save, get current() { return current; } };
}

module.exports = { parseProfile, profileStore, publicLookup };
