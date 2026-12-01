const https = require('node:https');

const ENDPOINT = 'https://api.openai.com/v1/responses';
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

async function generate({ apiKey, model, grant, signal, request = https.request }) {
  const body = JSON.stringify({
    model,
    input: grant.messages.map(({ role, content }) => ({ role, content })),
    store: false,
    tools: [],
    tool_choice: 'none',
    max_output_tokens: 1500,
    text: { format: { type: 'json_schema', name: 'portal_help_answer', strict: true, schema } }
  });
  const options = {
    method: 'POST',
    agent: false,
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body)
    }
  };
  try {
    // Node HTTPS uses the fixed TLS endpoint directly and never follows HTTP redirects.
    const response = await new Promise((resolve, reject) => {
      const req = request(ENDPOINT, options, resolve);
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
        const details = await readResponse(response);
        if (details?.error?.code === 'unsupported_country_region_territory') return regionUnavailable;
      } else response.destroy();
      return unavailable;
    }
    const reply = completedAnswer(await readResponse(response), grant.sourceCount);
    return reply ? { status: 200, body: reply } : invalidReply;
  } catch {
    return unavailable;
  }
}

module.exports = { generate };
