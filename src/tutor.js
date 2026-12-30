// What the tutor can do. Each function either calls Claude or, in demo mode,
// answers from the built-in bank. The web server only passes requests through.

import { randomUUID } from 'node:crypto';
import { askClaude, isDemoMode, TutorError } from './claude.js';
import { getTopic, LEVELS, BACKGROUNDS } from './topics.js';
import {
  learnSystemPrompt,
  baseSystemPrompt,
  questionPrompt,
  questionSchema,
  evaluationPrompt,
  evaluationSchema,
  summaryPrompt,
  summarySchema,
} from './prompts.js';
import { BANK, bankQuestions, bankEvaluate } from './bank.js';

const clip = (value, max) => String(value ?? '').trim().slice(0, max);

// ---- Input checks ------------------------------------------------------------

export function cleanProfile(raw) {
  const name = clip(raw?.name, 40).replace(/[<>{}\n\r]/g, '') || 'Learner';
  const level = LEVELS.includes(raw?.level) ? raw.level : 'Beginner';
  const background = BACKGROUNDS.includes(raw?.background) ? raw.background : BACKGROUNDS[0];
  return { name, level, background };
}

export function requireTopic(id) {
  const topic = getTopic(id);
  if (!topic) throw new TutorError('Unknown topic.', 400);
  return topic;
}

// ---- Learn mode --------------------------------------------------------------

export async function chatReply({ profile, topic, messages }) {
  const history = (Array.isArray(messages) ? messages : [])
    .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && clip(m.content, 1))
    .slice(-12)
    .map((m) => ({ role: m.role, content: clip(m.content, 2000) }));

  // The API expects the conversation to start with the learner.
  while (history.length && history[0].role !== 'user') history.shift();
  if (!history.length || history[history.length - 1].role !== 'user')
    throw new TutorError('Send a message to the tutor first.', 400);

  if (isDemoMode()) return demoChat(topic, history);

  return askClaude({
    system: learnSystemPrompt(profile, topic),
    messages: history,
    maxTokens: 3000,
  });
}

function demoChat(topic, history) {
  const turns = history.filter((m) => m.role === 'user').length;
  if (turns === 1) return BANK[topic.id].intro;
  return `This server is in demo mode, so I can only show a fixed explanation of ${topic.title}. Add an API key on the server to ask your own questions. Meanwhile, Practice and Quiz work with a built-in question bank.`;
}

// ---- Question generation -----------------------------------------------------

function shuffleOptions(q) {
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return {
    ...q,
    options: order.map((i) => q.options[i]),
    correct_option: order.indexOf(q.correct_option),
  };
}

// Keep only questions that are complete and consistent.
function validQuestion(q, topic, mode) {
  if (!q || typeof q.question !== 'string' || q.question.trim().length < 8) return null;
  const item = {
    id: randomUUID(),
    type: mode === 'quiz' ? 'mcq' : 'short',
    subtopic: topic.subtopics.includes(q.subtopic) ? q.subtopic : topic.subtopics[0],
    question: clip(q.question, 800),
    options: [],
    correct_option: -1,
    answer: clip(q.answer, 800),
    explanation: clip(q.explanation, 1000),
    hint: clip(q.hint, 400),
  };
  if (mode === 'quiz') {
    const options = Array.isArray(q.options) ? q.options.map((o) => clip(o, 200)) : [];
    const unique = new Set(options.map((o) => o.toLowerCase()));
    const index = Number(q.correct_option);
    if (options.length !== 4 || unique.size !== 4) return null;
    if (!Number.isInteger(index) || index < 0 || index > 3) return null;
    return shuffleOptions({ ...item, options, correct_option: index, answer: options[index] });
  }
  if (!item.answer) return null;
  return item;
}

export async function generateQuestions({ profile, topic, mode, count, avoid, focus }) {
  const kind = mode === 'quiz' ? 'quiz' : 'practice';
  const n = Math.min(Math.max(Number(count) || 5, 1), 10);
  const fromBank = () =>
    bankQuestions(topic.id, kind, n)
      .map((q) => validQuestion(q, topic, kind))
      .filter(Boolean);

  if (isDemoMode()) return { questions: fromBank(), source: 'bank' };

  const seen = (Array.isArray(avoid) ? avoid : []).slice(-12).map((q) => clip(q, 160));
  const weak = (Array.isArray(focus) ? focus : []).filter((s) => topic.subtopics.includes(s));

  const data = await askClaude({
    system: baseSystemPrompt(profile, topic),
    messages: [
      {
        role: 'user',
        content: questionPrompt({ profile, topic, mode: kind, count: n, avoid: seen, focus: weak }),
      },
    ],
    schema: questionSchema(topic),
    maxTokens: 6000,
  });

  const questions = (Array.isArray(data?.questions) ? data.questions : [])
    .map((q) => validQuestion(q, topic, kind))
    .filter(Boolean)
    .slice(0, n);

  // If Claude's questions fail validation, use the bank so the learner is never stuck.
  if (questions.length === 0) return { questions: fromBank(), source: 'bank' };
  return { questions, source: 'claude' };
}

// ---- Answer evaluation -------------------------------------------------------

const VERDICTS = ['correct', 'partly_correct', 'incorrect', 'not_an_answer'];

export async function evaluateAnswer({ profile, topic, question, studentAnswer, attempt }) {
  const q = {
    question: clip(question?.question, 800),
    answer: clip(question?.answer, 800),
    explanation: clip(question?.explanation, 1000),
    hint: clip(question?.hint, 400),
  };
  const answer = clip(studentAnswer, 1500);
  const tryNumber = Number(attempt) >= 2 ? 2 : 1;
  if (!q.question || !q.answer) throw new TutorError('The question is missing.', 400);
  if (!answer) throw new TutorError('Type an answer first.', 400);

  if (isDemoMode()) return bankEvaluate(q, answer, tryNumber);

  const data = await askClaude({
    system: baseSystemPrompt(profile, topic),
    messages: [
      {
        role: 'user',
        content: evaluationPrompt({ question: q, studentAnswer: answer, attempt: tryNumber }),
      },
    ],
    schema: evaluationSchema,
    maxTokens: 3000,
  });

  return {
    verdict: VERDICTS.includes(data?.verdict) ? data.verdict : 'incorrect',
    feedback: clip(data?.feedback, 1500) || 'I could not write feedback for that answer. Try again.',
    hint: clip(data?.hint, 400),
    misconception: clip(data?.misconception, 80),
  };
}

// ---- Session summary and study plan -----------------------------------------

function cleanStats(raw) {
  const num = (v) => Math.max(0, Math.min(100000, Math.round(Number(v) || 0)));
  const rows = (list) =>
    (Array.isArray(list) ? list : []).slice(0, 40).map((r) => ({
      topic: clip(r?.topic, 60),
      subtopic: clip(r?.subtopic, 60),
      attempted: num(r?.attempted),
      correct: num(r?.correct),
    }));
  return {
    today: { attempted: num(raw?.today?.attempted), correct: num(raw?.today?.correct) },
    all_time: { attempted: num(raw?.all_time?.attempted), correct: num(raw?.all_time?.correct) },
    current_topic: clip(raw?.current_topic, 60),
    by_subtopic: rows(raw?.by_subtopic),
    recent_mistakes: (Array.isArray(raw?.recent_mistakes) ? raw.recent_mistakes : [])
      .slice(-8)
      .map((m) => clip(m, 100)),
  };
}

export async function buildSummary({ profile, stats }) {
  const clean = cleanStats(stats);
  if (isDemoMode()) return demoSummary(profile, clean);

  const data = await askClaude({
    system: `You are Epoch, a tutor for data analytics and machine learning basics. You write short, specific progress notes for learners. You never change the numbers you are given.`,
    messages: [{ role: 'user', content: summaryPrompt({ profile, stats: clean }) }],
    schema: summarySchema,
    maxTokens: 4000,
  });

  const list = (v, max) => (Array.isArray(v) ? v : []).slice(0, max).map((s) => clip(s, 200));
  return {
    headline: clip(data?.headline, 300),
    strengths: list(data?.strengths, 3),
    needs_practice: list(data?.needs_practice, 3),
    next_lesson: {
      title: clip(data?.next_lesson?.title, 120),
      why: clip(data?.next_lesson?.why, 300),
    },
    study_plan: (Array.isArray(data?.study_plan) ? data.study_plan : []).slice(0, 5).map((d, i) => ({
      day: clip(d?.day, 20) || `Day ${i + 1}`,
      focus: clip(d?.focus, 120),
      activity: clip(d?.activity, 300),
      minutes: Math.max(5, Math.min(60, Math.round(Number(d?.minutes) || 15))),
    })),
  };
}

function demoSummary(profile, stats) {
  const rated = stats.by_subtopic.filter((r) => r.attempted > 0);
  const share = (r) => r.correct / r.attempted;
  const strong = rated.filter((r) => r.attempted >= 2 && share(r) >= 0.75).map((r) => r.subtopic);
  const weak = rated.filter((r) => share(r) < 0.6).map((r) => r.subtopic);
  const focus = weak[0] || stats.current_topic || 'the current topic';
  return {
    headline: `${profile.name}, today you attempted ${stats.today.attempted} questions and got ${stats.today.correct} correct.`,
    strengths: strong.slice(0, 3),
    needs_practice: weak.slice(0, 3),
    next_lesson: {
      title: weak.length ? `${stats.current_topic || 'Current topic'}: ${focus}` : stats.current_topic || 'Current topic',
      why: weak.length
        ? `Your results were weakest on ${focus}.`
        : 'There is little data yet, so continue with the current topic.',
    },
    study_plan: [
      { day: 'Day 1', focus, activity: `Learn mode: ask for a worked example on ${focus}.`, minutes: 15 },
      { day: 'Day 2', focus, activity: 'Practice mode: one set of five questions, using hints freely.', minutes: 20 },
      { day: 'Day 3', focus: weak[1] || focus, activity: 'Practice mode: one set without opening any hint.', minutes: 20 },
      { day: 'Day 4', focus: 'Revision', activity: 'Learn mode: explain the idea back to the tutor in your own words.', minutes: 10 },
      { day: 'Day 5', focus: 'Mixed check', activity: 'Quiz mode: one five-question quiz on this topic.', minutes: 15 },
    ],
  };
}
