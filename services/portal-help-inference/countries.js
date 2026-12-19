const fs = require('node:fs');
const net = require('node:net');
const { Reader } = require('mmdb-lib');

// https://help.openai.com/en/articles/7947663-chatgpt-and-openai-api-supported-countries-and-territories
// Reviewed 2026-12-01. Ukraine has sub-country exceptions that Country Lite cannot distinguish.
const allowedCountries = new Set((
  'AD AE AF AG AL AM AO AR AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BR BS BT BW BZ ' +
  'CA CD CF CG CH CI CL CM CO CR CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FO FR ' +
  'GA GB GD GE GF GH GL GM GN GP GQ GR GT GW GY HN HR HT HU ID IE IL IN IQ IS IT JM JO JP ' +
  'KE KG KH KI KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ' +
  'ML MM MN MQ MR MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK ' +
  'PL PM PS PT PW PY QA RE RO RS RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV ' +
  'SZ TD TF TG TH TJ TL TM TN TO TR TT TV TW TZ UG US UY UZ VA VC VN VU WF WS YE YT ZA ZM ZW'
).split(' '));

const DAY_MS = 86400000;
const MAX_DB_AGE_MS = 45 * DAY_MS;
const excluded = new net.BlockList();
for (const [ip, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
]) excluded.addSubnet(ip, prefix, 'ipv4');
for (const [ip, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]
]) excluded.addSubnet(ip, prefix, 'ipv6');

function publicAddress(ip) {
  if (typeof ip !== 'string' || ip.includes('%')) return null;
  const family = net.isIP(ip);
  if (family === 4) return excluded.check(ip, 'ipv4') ? null : ip;
  if (family !== 6) return null;

  const canonical = new URL('http://[' + ip + ']').hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (mapped) {
    const hi = parseInt(mapped[1], 16);
    const lo = parseInt(mapped[2], 16);
    return publicAddress([hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'));
  }
  // Globally allocated IPv6 unicast space, excluding transition and documentation networks.
  if (!/^[23][0-9a-f]{3}:/.test(canonical) || excluded.check(canonical, 'ipv6')) return null;
  return canonical;
}

// Independent providers may have their own server-managed coverage. The
// browser cannot change this policy. Always keep the OpenAI list for OpenAI.
function providerCountries(value = '') {
  const rules = new Map();
  for (const entry of value.trim().split(/\s+/).filter(Boolean)) {
    const match = /^([a-z0-9.-]+)=([A-Z]{2}(?:,[A-Z]{2})*)$/.exec(entry);
    if (!match || /(^|\.)openai\.com$/.test(match[1]) || rules.has(match[1])) {
      throw Error('Invalid country policy');
    }
    rules.set(match[1], new Set(match[2].split(',')));
  }
  return baseUrl => rules.get(new URL(baseUrl).hostname) || allowedCountries;
}

function createCountryLookup(filename) {
  let revision;
  let reader;

  return function countryOf(address, nowMs, permitted = allowedCountries) {
    const ip = publicAddress(address);
    if (!ip || !filename) return null;
    try {
      // Detect atomic monthly replacements and missing files, including while the process stays up.
      const file = fs.statSync(filename, { bigint: true });
      if (!file.isFile() || !file.size || file.size > 128n * 1024n * 1024n) return null;
      const current = [file.dev, file.ino, file.size, file.ctimeNs, file.mtimeNs].join('/');
      if (current !== revision) {
        revision = current;
        reader = null;
        const candidate = new Reader(fs.readFileSync(filename));
        const metadata = candidate.metadata;
        if (metadata.binaryFormatMajorVersion === 2 && metadata.ipVersion === 6 &&
            /^dbip-country-lite$/i.test(metadata.databaseType)) reader = candidate;
      }
      if (!reader) return null;
      const age = nowMs - reader.metadata.buildEpoch.getTime();
      if (!Number.isFinite(age) || age < 0 || age > MAX_DB_AGE_MS) return null;
      const country = reader.get(ip)?.country?.iso_code;
      return permitted.has(country) ? country : null;
    } catch {
      return null;
    }
  };
}

module.exports = { createCountryLookup, publicAddress, providerCountries };
