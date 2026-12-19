const https = require('node:https');

const { publicLookup } = require('./profile');
const schema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: ['answer', 'clarify', 'off_topic'] },
    answer: { type: 'string' },
    sourceIds: { type: 'array', items: { type: 'integer' } }
  },
  required: ['kind', 'answer', 'sourceIds']
};
const unavailable = { status: 503, body: { code: 'model_unavailable' } };
const regionUnavailable = { status: 403, body: { code: 'region_unavailable' } };
const invalidReply = { status: 502, body: { code: 'invalid_model_response' } };

function validatedReply(data, sourceCount) {
  if (!data || Object.keys(data).length !== 3 || !['answer', 'clarify', 'off_topic'].includes(data.kind) ||
      typeof data.answer !== 'string' || !data.answer.trim() || data.answer.length > 2400 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(data.answer) || !Array.isArray(data.sourceIds)) return null;
  const ids = data.sourceIds;
  if (ids.length > sourceCount || new Set(ids).size !== ids.length ||
      !ids.every(id => Number.isInteger(id) && id >= 1 && id <= sourceCount)) return null;
  if ((data.kind === 'answer') !== (ids.length > 0)) return null;
  return { kind: data.kind, answer: data.answer.trim(), sourceIds: ids };
}

function completedAnswer(response, sourceCount) {
  if (response?.status !== 'completed' || !Array.isArray(response.output) ||
      response.output.some(item => !['message', 'reasoning'].includes(item?.type))) return null;
  const messages = response.output.filter(item => item.type === 'message');
  const message = messages[0];
  if (messages.length !== 1 || message.role !== 'assistant' || message.status !== 'completed' ||
      !Array.isArray(message.content) || message.content.length !== 1) return null;
  const part = message.content[0];
  if (part?.type !== 'output_text' || typeof part.text !== 'string') return null;
  try { return validatedReply(JSON.parse(part.text), sourceCount); }
  catch { return null; }
}

async function readResponse(response) {
  const chunks = [];
  let length = 0;
  for await (const chunk of response) {
    length += chunk.length;
    if (length > 128 * 1024) throw new Error('Response too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function chatAnswer(response, sourceCount) {
  const choice = response?.choices?.[0];
  const message = choice?.message;
  if (choice?.finish_reason !== 'stop' || message?.role !== 'assistant' ||
      message.tool_calls?.length || message.function_call || message.refusal ||
      typeof message.content !== 'string') return null;
  try { return validatedReply(JSON.parse(message.content), sourceCount); }
  catch { return null; }
}

async function generate({ apiKey, model, baseUrl, style, probe = false, grant, signal, request = https.request }) {
  const chat = style === 'chat_completions';
  const endpoint = baseUrl + (chat ? '/chat/completions' : '/responses');
  const messages = grant.messages.map(({ role, content }) => ({ role, content }));
  const body = JSON.stringify(chat ? {
    model, messages, stream: false,
    ...(new URL(baseUrl).hostname === 'api.openai.com'
      ? { max_completion_tokens: 2000, store: false, response_format: { type: 'json_schema', json_schema: { name: 'portal_help_answer', strict: true, schema } } }
      : { max_tokens: 2000 })
  } : {
    model,
    input: messages,
    store: false,
    tools: [],
    tool_choice: 'none',
    max_output_tokens: 1500,
    text: { format: { type: 'json_schema', name: 'portal_help_answer', strict: true, schema } }
  });
  const options = {
    method: 'POST',
    agent: false,
    lookup: publicLookup,
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body)
    }
  };
  try {
    const response = await new Promise((resolve, reject) => {
      const req = request(endpoint, options, resolve);
      req.on('error', reject);
      req.end(body);
    });
    if (response.statusCode === 451) {
      response.destroy();
      return regionUnavailable;
    }
    if (response.statusCode === 429) {
      response.destroy();
      return { status: 429, body: { code: 'rate_limited' } };
    }
    if (response.statusCode !== 200) {
      if ([400, 401, 403].includes(response.statusCode)) {
        const details = await readResponse(response).catch(() => null);
        if (details?.error?.code === 'unsupported_country_region_territory') return regionUnavailable;
      } else response.destroy();
      if (probe) {
        const code = { 400: 'providerModel', 401: 'providerAuth', 402: 'providerBalance', 403: 'providerAuth',
          404: 'providerModel', 422: 'providerModel' }[response.statusCode];
        if (code) return { status: 422, body: { code } };
      }
      return unavailable;
    }
    const reply = (chat ? chatAnswer : completedAnswer)(await readResponse(response), grant.sourceCount);
    if (reply && reply.answer.includes(apiKey)) return invalidReply;
    return reply ? { status: 200, body: reply } : invalidReply;
  } catch {
    return unavailable;
  }
}

module.exports = { generate };
