'use strict';

// Each verified administrator session owns one dedicated worker. Its termination
// discards the personal credential and cancels active provider requests.
const gateway = 'https://killteamcompanion.com/portal-model';
let personal = null;

class ProviderError extends Error {}
function fail(code) { throw new ProviderError(code); }

function isPublicHost(host) {
  if (host.startsWith('[')) {
    // The URL parser canonicalizes IPv6. Accept global unicast, excluding
    // documentation, transition and protocol-assignment prefixes.
    return /^\[[23][a-f\d]{3}:/.test(host) && !/^\[(?:2001:(?:[0-1]?[a-f\d]{0,2}|db8):|2002:|3fff:)/.test(host);
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b, c] = host.split('.').map(Number);
    return a > 0 && a < 224 && a !== 10 && a !== 127 && !(a === 100 && b >= 64 && b < 128) &&
      !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b < 32) &&
      !(a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) &&
      !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) && !(a === 203 && b === 0 && c === 113);
  }
  return host.includes('.') && host.length <= 253 && host.split('.').every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(label)) &&
    !/(?:^|\.)(?:localhost|local|internal|intranet|lan|corp|home|localdomain|arpa|onion|test|invalid|example)$/.test(host);
}

function personalEndpoint(value) {
  if (typeof value !== 'string' || value.length > 1024 || !/^https:\/\//i.test(value) || /[\s\\?#]/.test(value)) fail('invalidEndpoint');
  let url;
  try { url = new URL(value); } catch { fail('invalidEndpoint'); }
  const host = url.hostname.replace(/\.$/, '').toLowerCase();
  const blocked = ['openai.com', 'ktcompanion.ru', 'killteamcompanion.com', self.location.hostname.replace(/\.$/, '').toLowerCase()];
  const authority = value.split('/')[2];
  if (!authority || url.username || url.password || authority.includes('@') || !isPublicHost(host) ||
      blocked.some(domain => host === domain || host.endsWith('.' + domain))) fail('invalidEndpoint');
  url.hostname = host;
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path.endsWith('/chat/completions') ? path : path + '/chat/completions';
  return url;
}

const officialKey = /^sk-(?:proj|svcacct|admin)-/i;
function containsCredential(text, key = '') {
  return /sk-(?:proj|svcacct|admin)-[a-z\d_-]{8,}/i.test(text) || (key.length >= 8 && text.includes(key));
}
function configure({ baseUrl, model, key }) {
  const previous = personal;
  personal = null;
  const endpoint = personalEndpoint(baseUrl);
  if (typeof model !== 'string' || !model || model.length > 200 || /[\s\x00-\x1f\x7f]/.test(model)) fail('invalidModel');
  const credential = key || (previous?.url === endpoint.href ? previous.key : '');
  if (typeof credential !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(credential)) fail('invalidKey');
  if (officialKey.test(credential)) fail('officialKey');
  if (containsCredential(baseUrl, credential) || containsCredential(model, credential)) fail('privateText');
  personal = { url: endpoint.href, model, key: credential };
  return { host: endpoint.host };
}

// Read a limited number of decoded response bytes, including chunked replies.
async function readJson(response, limit) {
  const reader = response.body?.getReader();
  if (!reader) fail('invalidReply');
  const decoder = new TextDecoder();
  let size = 0, text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        fail('invalidReply');
      }
      text += decoder.decode(value, { stream: true });
    }
    try { return JSON.parse(text + decoder.decode()); } catch { fail('invalidReply'); }
  } finally { reader.releaseLock(); }
}

async function requestJson(url, options, { custom = false, limit = 65536, timeout = 45000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      ...options, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
      mode: 'cors', targetAddressSpace: 'public', signal: controller.signal
    });
    if (response.ok) return await readJson(response, limit);
    if (!custom && response.status === 400) fail('invalidProfile');
    if (!custom && [403, 409, 422, 502].includes(response.status)) {
      const error = await readJson(response, 2048).catch(() => null);
      if (['providerModel', 'providerAuth', 'providerBalance'].includes(error?.code)) fail(error.code);
      if (error?.code === 'region_unavailable') fail('regionUnavailable');
      if (['invalid_grant', 'grant_used'].includes(error?.code)) fail('officialAuth');
      if (error?.code === 'invalid_model_response') fail('invalidReply');
    } else if (response.body) {
      void response.body.cancel().catch(() => {});
    }
    if (response.status === 429) fail('providerLimit');
    if (custom && [401, 403].includes(response.status)) fail('providerAuth');
    if (custom && response.status === 402) fail('providerBalance');
    if (custom && [400, 404, 405, 422].includes(response.status)) fail('providerModel');
    if (!custom && response.status === 401) fail('officialAuth');
    fail(custom ? 'providerUnavailable' : 'officialUnavailable');
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (controller.signal.aborted) fail('providerTimeout');
    fail(custom ? 'providerNetwork' : 'officialUnavailable');
  } finally { clearTimeout(timer); }
}

async function availability() {
  const result = await requestJson(gateway + '/access', { method: 'GET' }, { limit: 2048, timeout: 10000 });
  if (typeof result?.official !== 'boolean') fail('officialUnavailable');
  if (!result.official && result.reason && result.reason !== 'region_unavailable') fail('officialUnavailable');
  return { official: result.official };
}

const controlChars = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/;
const linkOrMarkup = /(?:[a-z][a-z\d+.-]*:\/\/|(?:^|\s)\/\/|www\.|\b(?:javascript|mailto|data|file|blob):|\[[^\]]*\]\s*\(|<\/?[\p{L}!][^>]*>|```)/iu;
function isClarifyingQuestion(text) {
  return text.length <= 240 && /^[\p{L}\d][\p{L}\p{M}\d ,:‘’'"«»“”()‐‑–—-]+\?$/u.test(text) &&
    /^(?:(?:в |на |о |с |для |из |по |к )?(?:как|чт[оа]|чем|како|каки|где|куд|когд|кто|сколько)|вы |речь |имеете в виду|хотите |(?:what|which|where|when|how|who|are|did|do|does|is|was|were|would)\b)/iu.test(text) &&
    !/(?:нажм|щ[её]лкн|введит|укажит|вставь|открой|отправь|сообщит|перейди|запустит|выполнит|скопируй|удалит[е]|парол|токен|секрет|ключ|\b(?:click|paste|enter|submit|send|run|execute|please|password|secret|token|key)\b)/iu.test(text);
}

function validatedReply(value, sourceCount, key = '') {
  if (!value || Object.keys(value).length !== 3 || !['answer', 'clarify', 'off_topic'].includes(value.kind) || typeof value.answer !== 'string' ||
      !value.answer.trim() || value.answer.length > 2400 || !Array.isArray(value.sourceIds) || value.sourceIds.length > sourceCount ||
      new Set(value.sourceIds).size !== value.sourceIds.length || (value.kind === 'answer') !== (value.sourceIds.length > 0) ||
      value.sourceIds.some(id => !Number.isInteger(id) || id < 1 || id > sourceCount)) fail('invalidReply');
  const { kind } = value;
  if (kind === 'off_topic') return { kind, answer: '', sourceIds: [] };
  const text = value.answer.trim();
  const unsafe = controlChars.test(text) || linkOrMarkup.test(text) || containsCredential(text, key);
  if (kind === 'clarify') return { kind, answer: !unsafe && isClarifyingQuestion(text) ? text : '', sourceIds: [] };
  if (unsafe) fail('invalidReply');
  return { kind, answer: text, sourceIds: value.sourceIds };
}

async function generate({ mode, messages, sourceCount, grant }) {
  if (!Number.isInteger(sourceCount) || sourceCount < 0 || sourceCount > 8) fail('invalidReply');
  if (mode === 'official') {
    if (!(await availability()).official) fail('regionUnavailable');
    if (typeof grant !== 'string' || !grant || grant.length > 65536) fail('officialUnavailable');
    const result = await requestJson(gateway + '/answer', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grant })
    });
    return validatedReply(result, sourceCount);
  }
  if (mode !== 'personal' || !personal) fail('providerSetup');
  if (!Array.isArray(messages) || messages.length !== 2 ||
      messages.some((message, i) => message?.role !== ['system', 'user'][i] || typeof message.content !== 'string' || !message.content.trim()) ||
      new TextEncoder().encode(JSON.stringify(messages)).length > 24576) fail('invalidReply');
  const { url, key, model } = personal;
  if (messages.some(message => containsCredential(message.content, key))) fail('privateText');
  const body = { model, messages: messages.map(({ role, content }) => ({ role, content })), max_tokens: 2000 };
  if (new URL(url).hostname === 'api.deepseek.com' && model === 'deepseek-flash') {
    body.reasoning_effort = 'none';
    body.response_format = { type: 'json_object' };
  }
  const result = await requestJson(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify(body)
  }, { custom: true });
  const choice = result?.choices?.[0], message = choice?.message;
  const content = message?.content;
  if ((choice?.finish_reason && choice.finish_reason !== 'stop') || (message?.role && message.role !== 'assistant') ||
      message?.tool_calls?.length || message?.function_call || message?.refusal || typeof content !== 'string' || content.length > 8192) fail('invalidReply');
  let value;
  try { value = JSON.parse(content); } catch { fail('invalidReply'); }
  return validatedReply(value, sourceCount, key);
}

self.onmessage = async ({ data }) => {
  if (!Number.isSafeInteger(data?.id)) return;
  const { id, op } = data;
  try {
    let result;
    if (op === 'settings') {
      result = await requestJson(gateway + '/settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grant: data.grant, profile: data.profile })
      }, { limit: 4096 });
    } else if (op === 'configure') result = configure(data);
    else if (op === 'containsCredential' && Array.isArray(data.texts)) {
      result = { present: data.texts.some(text => typeof text === 'string' && containsCredential(text, personal?.key)) };
    }
    else if (op === 'access') result = await availability();
    else if (op === 'generate') result = await generate(data);
    else fail('providerUnavailable');
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: error instanceof ProviderError ? error.message : 'providerUnavailable' });
  }
};
