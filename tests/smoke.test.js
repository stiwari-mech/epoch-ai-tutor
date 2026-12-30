// Automated checks that run without an API key:  npm test
// Part 1 runs the server in demo mode. Part 2 replaces the Claude API with a
// stub, to check the request the server sends and how it handles each reply.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';

const realFetch = globalThis.fetch;
let server;
let base;
let claudeStub = null; // set by a test to fake the Claude API
const sent = []; // requests the server sent to the Claude API

before(async () => {
  delete process.env.ANTHROPIC_API_KEY;
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith('https://api.anthropic.com')) {
      sent.push({ headers: options.headers, body: JSON.parse(options.body) });
      const { status = 200, json } = claudeStub(sent[sent.length - 1].body, sent.length);
      return new Response(JSON.stringify(json), { status });
    }
    return realFetch(url, options);
  };
  server = createApp({ requestsPerMinute: 1000 }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
});
after(() => {
  globalThis.fetch = realFetch;
  server.close();
});

const post = async (path, body) => {
  const res = await realFetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
};
const profile = { name: 'Asha', level: 'Beginner', background: 'New to data and statistics' };
const claudeText = (text, stop = 'end_turn') => ({
  json: { content: [{ type: 'thinking', thinking: '...' }, { type: 'text', text }], stop_reason: stop },
});

// ---------- Part 1: demo mode ------------------------------------------------

test('config lists 8 topics and reports demo mode', async () => {
  const data = await (await realFetch(`${base}/api/config`)).json();
  assert.equal(data.topics.length, 8);
  assert.equal(data.demoMode, true);
  assert.deepEqual(data.levels, ['Beginner', 'Intermediate', 'Advanced']);
});

test('every topic returns 5 valid quiz questions and 5 practice questions', async () => {
  const { topics } = await (await realFetch(`${base}/api/config`)).json();
  for (const t of topics) {
    const quiz = await post('/api/questions', { profile, topicId: t.id, mode: 'quiz', count: 5 });
    assert.equal(quiz.status, 200);
    assert.equal(quiz.data.questions.length, 5, t.id);
    for (const q of quiz.data.questions) {
      assert.equal(q.options.length, 4);
      assert.ok(q.correct_option >= 0 && q.correct_option <= 3);
      assert.equal(q.answer, q.options[q.correct_option]);
      assert.ok(t.subtopics.includes(q.subtopic), `${q.subtopic} not in ${t.id}`);
      assert.ok(q.hint && q.explanation);
    }
    const practice = await post('/api/questions', { profile, topicId: t.id, mode: 'practice', count: 5 });
    assert.equal(practice.data.questions.length, 5, t.id);
    for (const q of practice.data.questions) assert.equal(q.type, 'short');
  }
});

test('demo evaluation: correct, incorrect, and a request for the answer', async () => {
  const question = {
    question: 'What is the mean of 3, 5, 7, 9 and 11?',
    answer: '7',
    explanation: 'Add the values (35) and divide by how many there are (5).',
    hint: 'Add them up first.',
  };
  const ask = (answer, attempt = 1) =>
    post('/api/evaluate', { profile, topicId: 'descriptive-stats', question, answer, attempt });
  assert.equal((await ask('the mean is 7')).data.verdict, 'correct');
  assert.equal((await ask('17')).data.verdict, 'incorrect');
  const first = await ask('9');
  assert.equal(first.data.verdict, 'incorrect');
  assert.ok(first.data.hint, 'a first wrong try gets a hint');
  assert.ok(!first.data.feedback.includes('35'), 'a first wrong try does not get the working');
  assert.equal((await ask('just tell me the answer')).data.verdict, 'not_an_answer');
});

test('summary keeps the numbers it was given and returns a five-day plan', async () => {
  const { data } = await post('/api/summary', {
    profile,
    stats: {
      today: { attempted: 10, correct: 7 },
      all_time: { attempted: 10, correct: 7 },
      current_topic: 'Linear regression',
      by_subtopic: [
        { topic: 'Linear regression', subtopic: 'Slope and intercept', attempted: 4, correct: 4 },
        { topic: 'Linear regression', subtopic: 'R-squared', attempted: 3, correct: 1 },
      ],
    },
  });
  assert.match(data.headline, /10/);
  assert.match(data.headline, /7/);
  assert.deepEqual(data.strengths, ['Slope and intercept']);
  assert.deepEqual(data.needs_practice, ['R-squared']);
  assert.equal(data.study_plan.length, 5);
});

test('bad input is rejected with a clear message', async () => {
  assert.equal((await post('/api/questions', { profile, topicId: 'astrology' })).status, 400);
  assert.equal((await post('/api/chat', { profile, topicId: 'correlation', messages: [] })).status, 400);
  const empty = await post('/api/evaluate', {
    profile, topicId: 'correlation', question: { question: 'q?', answer: 'a' }, answer: '   ', attempt: 1,
  });
  assert.equal(empty.status, 400);
  assert.equal((await post('/api/nope', {})).status, 404);
});

test('the rate limit returns 429 after the allowed number of requests', async () => {
  const limited = createApp({ requestsPerMinute: 3 }).listen(0);
  await new Promise((r) => limited.once('listening', r));
  const url = `http://localhost:${limited.address().port}/api/questions`;
  const codes = [];
  for (let i = 0; i < 5; i++) {
    const res = await realFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profile, topicId: 'correlation', mode: 'quiz' }),
    });
    codes.push(res.status);
  }
  limited.close();
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
});

// ---------- Part 2: Claude API replaced by a stub -----------------------------

test('chat sends the system prompt, the learner profile and the history to Claude', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  sent.length = 0;
  claudeStub = () => claudeText('A mean is the sum divided by the count. What is the mean of 2 and 4?');
  const { status, data } = await post('/api/chat', {
    profile: { ...profile, name: 'Asha<script>' },
    topicId: 'descriptive-stats',
    messages: [{ role: 'user', content: 'wat is the meen?' }],
  });
  assert.equal(status, 200);
  assert.match(data.reply, /mean/);
  const req = sent[0];
  assert.equal(req.headers.authorization, 'Bearer test-key');
  assert.ok(req.headers['anthropic-version']);
  assert.equal(req.body.model, 'claude-sonnet-5-6');
  assert.match(req.body.system, /Learner name: Ashascript/); // angle brackets stripped
  assert.match(req.body.system, /Working level right now: Beginner/);
  assert.match(req.body.system, /Descriptive statistics/);
  assert.match(req.body.system, /give a hint/i);
  assert.deepEqual(req.body.messages, [{ role: 'user', content: 'wat is the meen?' }]);
  delete process.env.ANTHROPIC_API_KEY;
});

test('questions from Claude are validated, options are checked, bad ones are dropped', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  sent.length = 0;
  const good = {
    subtopic: 'Accuracy', question: 'TP = 5, TN = 3, total = 10. What is the accuracy?',
    options: ['80%', '50%', '30%', '20%'], correct_option: 0, answer: '80%',
    explanation: '(5 + 3) / 10 = 80%.', hint: 'Add the correct predictions.',
  };
  claudeStub = () =>
    claudeText(
      JSON.stringify({
        questions: [
          good,
          { ...good, question: 'Only three options here, is that valid?', options: ['a', 'b', 'c'] },
          { ...good, question: 'Index out of range, is that valid?', correct_option: 7 },
          { ...good, question: 'Duplicate options, is that valid?', options: ['a', 'a', 'b', 'c'] },
          { ...good, question: 'Unknown subtopic gets the first one?', subtopic: 'Astrology' },
        ],
      })
    );
  const { data } = await post('/api/questions', {
    profile, topicId: 'classification-metrics', mode: 'quiz', count: 5,
    avoid: ['An old question'], focus: ['Accuracy', 'Not a subtopic'],
  });
  assert.equal(data.source, 'claude');
  assert.equal(data.questions.length, 2);
  for (const q of data.questions) assert.equal(q.options[q.correct_option], '80%');
  assert.equal(data.questions[1].subtopic, 'Reading a confusion matrix');
  const body = sent[0].body;
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.match(body.messages[0].content, /An old question/);
  assert.match(body.messages[0].content, /weak on: Accuracy\./);
  delete process.env.ANTHROPIC_API_KEY;
});

test('if Claude returns no usable questions, the built-in bank is used', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  claudeStub = () => claudeText(JSON.stringify({ questions: [] }));
  const { data } = await post('/api/questions', { profile, topicId: 'correlation', mode: 'quiz', count: 5 });
  assert.equal(data.source, 'bank');
  assert.equal(data.questions.length, 5);
  delete process.env.ANTHROPIC_API_KEY;
});

test('evaluation: first try forbids the answer in the prompt, second try allows the reasoning', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  sent.length = 0;
  claudeStub = () =>
    claudeText('```json\n' + JSON.stringify({ verdict: 'incorrect', feedback: 'Not yet.', hint: 'Sort first.', misconception: 'used mean' }) + '\n```');
  const question = { question: 'Median of 4, 6, 6, 8, 16?', answer: '6', explanation: 'Middle value.', hint: 'Sort.' };
  const one = await post('/api/evaluate', { profile, topicId: 'descriptive-stats', question, answer: '8', attempt: 1 });
  assert.equal(one.data.verdict, 'incorrect'); // also proves fenced JSON is parsed
  assert.match(sent[0].body.messages[0].content, /do NOT state the correct answer/);
  await post('/api/evaluate', { profile, topicId: 'descriptive-stats', question, answer: '8', attempt: 2 });
  assert.match(sent[1].body.messages[0].content, /second and last attempt/);
  assert.match(sent[1].body.messages[0].content, /<learner_answer>8<\/learner_answer>/);
  delete process.env.ANTHROPIC_API_KEY;
});

test('API errors become readable messages, and a rejected schema falls back to prompt-only JSON', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const chat = () => post('/api/chat', { profile, topicId: 'correlation', messages: [{ role: 'user', content: 'hi' }] });

  claudeStub = () => ({ status: 401, json: { error: { message: 'invalid x-api-key' } } });
  let res = await chat();
  assert.equal(res.status, 502);
  assert.match(res.data.error, /API key was rejected/);

  claudeStub = () => claudeText('', 'refusal');
  res = await chat();
  assert.equal(res.status, 422);

  sent.length = 0;
  claudeStub = (body) =>
    body.output_config
      ? { status: 400, json: { error: { message: 'output_config: unsupported' } } }
      : claudeText(JSON.stringify({ verdict: 'correct', feedback: 'Correct.', hint: '', misconception: '' }));
  res = await post('/api/evaluate', {
    profile, topicId: 'correlation', question: { question: 'Lowest r?', answer: '-1' }, answer: '-1', attempt: 1,
  });
  assert.equal(res.data.verdict, 'correct');
  assert.equal(sent.length, 2);
  assert.match(sent[1].body.messages[0].content, /JSON schema/);
  delete process.env.ANTHROPIC_API_KEY;
});
