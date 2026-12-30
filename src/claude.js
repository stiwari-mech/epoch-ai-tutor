// A small client for the Claude Messages API. No SDK, just fetch.
// Docs: https://platform.claude.com/docs/en/api/messages/create

const API_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2026-10-21';

export function apiKey() {
  return (process.env.ANTHROPIC_API_KEY || '').trim();
}
export function modelName() {
  return (process.env.CLAUDE_MODEL || 'claude-sonnet-5-6').trim();
}
export function isDemoMode() {
  return apiKey() === '';
}

export class TutorError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(body) {
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey()}`,
        'anthropic-version': API_VERSION,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  } catch (err) {
    const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
    throw new TutorError(
      timedOut
        ? 'Claude took too long to reply. Try again.'
        : 'Could not reach the Claude API. Check the server\'s internet connection.',
      504
    );
  }
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* non-JSON error body */
  }
  return { status: res.status, data, text };
}

function friendlyError(status, data) {
  const detail = data?.error?.message || '';
  if (status === 401 || status === 403)
    return new TutorError('The Claude API key was rejected. Check ANTHROPIC_API_KEY on the server.', 502);
  if (status === 404)
    return new TutorError(`The model "${modelName()}" was not found. Check CLAUDE_MODEL on the server.`, 502);
  if (status === 429)
    return new TutorError('The Claude API rate limit was reached. Wait a few seconds and try again.', 503);
  if (status >= 500)
    return new TutorError('The Claude API is busy right now. Try again in a moment.', 503);
  return new TutorError(`The Claude API returned an error (${status}). ${detail}`.trim(), 502);
}

function textOf(data) {
  return (data?.content || [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();
}

// Pull a JSON object out of a reply even if it arrives wrapped in a code fence.
export function parseJsonLoose(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error('no JSON found');
  }
}

/**
 * Send one request to Claude.
 * - system: the system prompt
 * - messages: [{role: 'user' | 'assistant', content: string}]
 * - schema: optional JSON schema. When given, the reply is parsed and returned as an object.
 */
export async function askClaude({ system, messages, schema = null, maxTokens = 4000 }) {
  const body = { model: modelName(), max_tokens: maxTokens, system, messages };
  const effort = (process.env.CLAUDE_EFFORT || '').trim();
  if (schema) body.output_config = { format: { type: 'json_schema', schema } };
  if (effort) body.output_config = { ...(body.output_config || {}), effort };

  let result;
  for (let attempt = 1; attempt <= 2; attempt++) {
    result = await post(body);
    const retryable = result.status === 429 || result.status >= 500;
    if (!retryable || attempt === 2) break;
    await sleep(1500);
  }

  // If this account or model rejects the structured-output field, fall back to
  // asking for JSON in the prompt and parsing it ourselves.
  if (result.status === 400 && schema && /output_config|format|schema/i.test(result.text)) {
    const plain = {
      model: body.model,
      max_tokens: maxTokens,
      system,
      messages: [
        ...messages.slice(0, -1),
        {
          role: 'user',
          content: `${messages[messages.length - 1].content}\n\nReply with one JSON object only, no other text, matching this JSON schema:\n${JSON.stringify(schema)}`,
        },
      ],
    };
    result = await post(plain);
  }

  if (result.status !== 200) throw friendlyError(result.status, result.data);

  const { data } = result;
  if (data.stop_reason === 'refusal')
    throw new TutorError('The tutor declined to answer that. Try rephrasing your message.', 422);

  const text = textOf(data);
  if (!text) {
    throw new TutorError(
      data.stop_reason === 'max_tokens'
        ? 'The reply was cut off before it finished. Try again.'
        : 'The tutor sent an empty reply. Try again.',
      502
    );
  }
  if (!schema) return text;

  try {
    return parseJsonLoose(text);
  } catch {
    throw new TutorError('The tutor\'s reply could not be read. Try again.', 502);
  }
}
