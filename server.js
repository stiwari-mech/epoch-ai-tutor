// Epoch AI Tutor: web server.
// Serves the front end from /public and exposes four JSON endpoints that
// call the Claude API. The API key stays on the server and never reaches the browser.

import 'dotenv/config';
import express from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { isDemoMode, modelName, TutorError } from './src/claude.js';
import { SUBJECT, TOPICS, LEVELS, BACKGROUNDS } from './src/topics.js';
import {
  cleanProfile,
  requireTopic,
  chatReply,
  generateQuestions,
  evaluateAnswer,
  buildSummary,
} from './src/tutor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ requestsPerMinute = 30 } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '100kb' }));
  app.use(express.static(path.join(__dirname, 'public')));

  // A simple per-visitor limit so one browser cannot run up the API bill.
  const hits = new Map();
  app.use('/api', (req, res, next) => {
    if (req.method !== 'POST') return next();
    const now = Date.now();
    const recent = (hits.get(req.ip) || []).filter((t) => now - t < 60_000);
    if (recent.length >= requestsPerMinute) {
      return res
        .status(429)
        .json({ error: 'You are sending requests very quickly. Wait a minute and try again.' });
    }
    recent.push(now);
    hits.set(req.ip, recent);
    next();
  });

  const route = (handler) => async (req, res) => {
    try {
      res.json(await handler(req.body || {}));
    } catch (err) {
      const status = err instanceof TutorError ? err.status : 500;
      if (status >= 500) console.error(`[${req.path}]`, err.message);
      res.status(status).json({
        error: err instanceof TutorError ? err.message : 'Something went wrong on the server.',
      });
    }
  };

  app.get('/api/config', (req, res) => {
    res.json({
      subject: SUBJECT,
      topics: TOPICS,
      levels: LEVELS,
      backgrounds: BACKGROUNDS,
      demoMode: isDemoMode(),
      model: isDemoMode() ? null : modelName(),
    });
  });

  // Learn mode: one tutor reply for the conversation so far.
  app.post(
    '/api/chat',
    route(async (body) => ({
      reply: await chatReply({
        profile: cleanProfile(body.profile),
        topic: requireTopic(body.topicId),
        messages: body.messages,
      }),
    }))
  );

  // Practice and Quiz: a fresh set of questions.
  app.post(
    '/api/questions',
    route((body) =>
      generateQuestions({
        profile: cleanProfile(body.profile),
        topic: requireTopic(body.topicId),
        mode: body.mode,
        count: body.count,
        avoid: body.avoid,
        focus: body.focus,
      })
    )
  );

  // Practice: judge one typed answer.
  app.post(
    '/api/evaluate',
    route((body) =>
      evaluateAnswer({
        profile: cleanProfile(body.profile),
        topic: requireTopic(body.topicId),
        question: body.question,
        studentAnswer: body.answer,
        attempt: body.attempt,
      })
    )
  );

  // Progress: today's summary, next lesson and a five-day plan.
  app.post(
    '/api/summary',
    route((body) => buildSummary({ profile: cleanProfile(body.profile), stats: body.stats }))
  );

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  return app;
}

// Start the server when this file is run directly (not when imported by tests).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  createApp().listen(port, () => {
    console.log(`Epoch AI Tutor is running at http://localhost:${port}`);
    console.log(
      isDemoMode()
        ? 'Demo mode: no ANTHROPIC_API_KEY found, using the built-in question bank.'
        : `Using Claude model: ${modelName()}`
    );
  });
}
