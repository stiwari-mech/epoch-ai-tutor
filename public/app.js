// Epoch AI Tutor: front end. Plain JavaScript, no build step.
// The page keeps two kinds of state:
//   store   - progress saved in this browser (localStorage)
//   session - what is on screen right now (lost on reload)

import { barChart, lineChart } from './charts.js';

// ---------- Small helpers ----------------------------------------------------

const $ = (selector, root = document) => root.querySelector(selector);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (correct, attempted) => (attempted ? Math.round((correct / attempted) * 100) : 0);
const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `The server returned an error (${res.status}).`);
  return data;
}

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 4500);
}

// A small, safe Markdown renderer: bold, italic, code, lists, tables, paragraphs.
function inline(text) {
  return esc(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*(?!\s)([^*\n]+?)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
}
function markdown(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  const out = [];
  let i = 0;
  const isRow = (l) => /^\s*\|.*\|\s*$/.test(l);
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (isRow(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && isRow(lines[i])) rows.push(cells(lines[i++]));
      out.push(
        `<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`
      );
      continue;
    }
    const bullet = /^\s*[-*•]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || numbered.test(line)) {
      const kind = bullet.test(line) ? bullet : numbered;
      const items = [];
      while (i < lines.length && kind.test(lines[i])) items.push(lines[i++].replace(kind, ''));
      const tag = kind === bullet ? 'ul' : 'ol';
      out.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</${tag}>`);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !isRow(lines[i]) && !bullet.test(lines[i]) && !numbered.test(lines[i]))
      para.push(lines[i++].replace(/^#+\s*/, ''));
    out.push(`<p>${para.map(inline).join('<br>')}</p>`);
  }
  return out.join('');
}

// ---------- Saved progress ---------------------------------------------------

const STORE_KEY = 'epoch-tutor-v1';
const blankStore = () => ({
  profile: null,
  subtopics: {}, // "topicId::subtopic" -> { a: attempted, c: correct }
  days: {}, // "2026-01-31" -> { a, c }
  rounds: [], // finished practice sets and quizzes
  badges: {}, // badge id -> date earned
  mistakes: [], // recent misconception labels
  seen: {}, // topicId -> recent question texts, so new sets differ
  totals: { a: 0, c: 0 },
  run: 0,
  bestRun: 0,
});

function loadStore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY));
    if (saved && typeof saved === 'object') return { ...blankStore(), ...saved };
  } catch {
    /* storage unavailable or corrupted: start fresh */
  }
  return blankStore();
}
function saveStore() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    /* private browsing: progress lasts for this page only */
  }
}

let store = loadStore();
let config = null;

const session = {
  mode: 'learn',
  topicId: null,
  chats: {}, // topicId -> [{role, content}]
  chatBusy: false,
  chatDraft: '',
  practice: { status: 'idle' },
  quiz: { status: 'idle' },
  summary: { status: 'idle' },
  window: [], // recent first-try results, used to adapt difficulty
};

const topic = () => config.topics.find((t) => t.id === session.topicId) || config.topics[0];
const topicById = (id) => config.topics.find((t) => t.id === id);

// ---------- Scoring, streak, strengths, badges ------------------------------

function streak() {
  const d = new Date();
  if (!store.days[dayKey(d)]?.a) d.setDate(d.getDate() - 1);
  let n = 0;
  while (store.days[dayKey(d)]?.a) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

function topicStats(id) {
  let a = 0;
  let c = 0;
  for (const [key, v] of Object.entries(store.subtopics)) {
    if (key.startsWith(`${id}::`)) {
      a += v.a;
      c += v.c;
    }
  }
  return { a, c };
}

function subtopicRows() {
  return Object.entries(store.subtopics).map(([key, v]) => {
    const [id, subtopic] = key.split('::');
    return { topicId: id, topic: topicById(id)?.title || id, subtopic, attempted: v.a, correct: v.c };
  });
}
// Strong: at least 2 attempts and 75% or more correct. Needs practice: under 60%.
const strongAreas = () => subtopicRows().filter((r) => r.attempted >= 2 && r.correct / r.attempted >= 0.75);
const weakAreas = () => subtopicRows().filter((r) => r.attempted >= 1 && r.correct / r.attempted < 0.6);

const BADGES = [
  { id: 'first-step', name: 'First step', how: 'Answer your first question', test: () => store.totals.a >= 1 },
  { id: 'three-run', name: 'Three in a row', how: 'Get three answers right in a row', test: () => store.bestRun >= 3 },
  { id: 'second-wind', name: 'Second wind', how: 'Get a question right on the second try', test: (e) => e?.secondTry },
  { id: 'clean-quiz', name: 'Clean sheet', how: 'Score full marks in a quiz', test: (e) => e?.quizPerfect },
  {
    id: 'explorer',
    name: 'Explorer',
    how: 'Answer questions in four topics',
    test: () => config.topics.filter((t) => topicStats(t.id).a > 0).length >= 4,
  },
  {
    id: 'full-map',
    name: 'Full map',
    how: 'Answer questions in all eight topics',
    test: () => config.topics.every((t) => topicStats(t.id).a > 0),
  },
  { id: 'streak-3', name: 'Three-day streak', how: 'Study three days running', test: () => streak() >= 3 },
  { id: 'streak-7', name: 'Seven-day streak', how: 'Study seven days running', test: () => streak() >= 7 },
  { id: 'fifty', name: 'Fifty up', how: 'Answer fifty questions', test: () => store.totals.a >= 50 },
];

function checkBadges(event) {
  for (const badge of BADGES) {
    if (!store.badges[badge.id] && badge.test(event)) {
      store.badges[badge.id] = dayKey();
      toast(`Badge earned: ${badge.name}`);
    }
  }
}

// Record one finished question and adapt the difficulty to recent results.
function record({ topicId, subtopic, correct, firstTry, secondTry, misconception }) {
  const key = `${topicId}::${subtopic}`;
  const sub = (store.subtopics[key] ||= { a: 0, c: 0 });
  const day = (store.days[dayKey()] ||= { a: 0, c: 0 });
  sub.a++;
  day.a++;
  store.totals.a++;
  if (correct) {
    sub.c++;
    day.c++;
    store.totals.c++;
    store.run++;
    store.bestRun = Math.max(store.bestRun, store.run);
  } else {
    store.run = 0;
    if (misconception) store.mistakes = [...store.mistakes, `${subtopic}: ${misconception}`].slice(-12);
  }
  session.summary = { status: 'idle' };
  checkBadges({ secondTry });
  adaptLevel(firstTry);
  saveStore();
}

function adaptLevel(firstTry) {
  session.window.push(Boolean(firstTry));
  const levels = config.levels;
  const at = levels.indexOf(store.profile.level);
  const last3 = session.window.slice(-3);
  const last2 = session.window.slice(-2);
  if (last3.length === 3 && last3.every(Boolean) && at < levels.length - 1) {
    store.profile.level = levels[at + 1];
    session.window = [];
    toast(`Three right first time. Your next questions move up to ${store.profile.level}.`);
  } else if (last2.length === 2 && last2.every((v) => !v) && at > 0) {
    store.profile.level = levels[at - 1];
    session.window = [];
    toast(`Let's slow down. Your next questions move to ${store.profile.level}.`);
  }
}

function finishRound(mode, results) {
  const attempted = results.length;
  if (!attempted) return;
  const correct = results.filter((r) => r.correct).length;
  store.rounds = [...store.rounds, { ts: Date.now(), mode, topicId: session.topicId, attempted, correct }].slice(-40);
  checkBadges({ quizPerfect: mode === 'quiz' && attempted >= 3 && correct === attempted });
  saveStore();
}

function rememberSeen(questions) {
  const list = store.seen[session.topicId] || [];
  store.seen[session.topicId] = [...list, ...questions.map((q) => q.question.slice(0, 140))].slice(-12);
  saveStore();
}

// ---------- Onboarding -------------------------------------------------------

function renderOnboarding() {
  const p = store.profile || {};
  $('#app').innerHTML = `
  <main class="welcome">
    <section class="welcome-copy">
      <p class="wordmark"><span class="mark" aria-hidden="true"></span>Epoch</p>
      <h1>A tutor for your first steps in data analytics and machine learning</h1>
      <p class="lede">Pick a topic and a level. Epoch explains the idea, asks you questions, checks your answers and tells you what to study next.</p>
      <svg class="hero-plot" viewBox="0 0 420 220" role="img" aria-label="A scatter plot with a line fitted through the points">
        <g class="plot-points">
          ${[[30, 180], [62, 150], [95, 163], [128, 128], [160, 136], [196, 104], [228, 110], [262, 76], [297, 88], [330, 52], [365, 60], [395, 30]]
            .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6"/>`)
            .join('')}
        </g>
        <line class="plot-fit" x1="20" y1="184" x2="405" y2="30" pathLength="1"/>
      </svg>
    </section>
    <form class="welcome-form" id="start-form">
      <h2>Set up your tutor</h2>
      ${config.demoMode ? `<p class="notice">Demo mode. The server has no API key, so answers come from a built-in question bank.</p>` : ''}
      <label for="f-name">Your first name</label>
      <input id="f-name" name="name" maxlength="40" required autocomplete="given-name" value="${esc(p.name || '')}">
      <label for="f-background">Where are you now?</label>
      <select id="f-background" name="background">
        ${config.backgrounds.map((b) => `<option ${p.background === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
      </select>
      <label for="f-topic">Topic to start with</label>
      <select id="f-topic" name="topic">
        ${config.topics.map((t) => `<option value="${t.id}">${esc(t.title)}</option>`).join('')}
      </select>
      <fieldset>
        <legend>Difficulty</legend>
        <div class="segmented">
          ${config.levels
            .map(
              (l, i) =>
                `<label><input type="radio" name="level" value="${l}" ${(p.level ? p.level === l : i === 0) ? 'checked' : ''}><span>${l}</span></label>`
            )
            .join('')}
        </div>
        <p class="help">The tutor moves this up or down as you answer.</p>
      </fieldset>
      <button class="primary" type="submit">Start learning</button>
    </form>
  </main>`;

  $('#start-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    store.profile = {
      name: String(form.get('name')).trim() || 'Learner',
      background: form.get('background'),
      level: form.get('level'),
    };
    session.topicId = form.get('topic');
    saveStore();
    renderShell();
  });
  $('#f-name').focus();
}

// ---------- App shell --------------------------------------------------------

const MODES = [
  { id: 'learn', label: 'Learn' },
  { id: 'practice', label: 'Practice' },
  { id: 'quiz', label: 'Quiz' },
  { id: 'progress', label: 'Progress' },
];

function renderShell() {
  const days = streak();
  $('#app').innerHTML = `
  <div class="shell">
    <aside class="rail">
      <p class="wordmark"><span class="mark" aria-hidden="true"></span>Epoch</p>
      <div class="learner">
        <p class="learner-name">${esc(store.profile.name)}</p>
        <p class="learner-meta">${esc(store.profile.background)}</p>
        <p class="streak" title="Days in a row with at least one answered question">
          <span class="flame" aria-hidden="true"></span>${days ? `${days}-day streak` : 'No streak yet'}
        </p>
      </div>
      <nav aria-label="Topics">
        <h2 class="rail-heading">Topics</h2>
        <ul class="topic-list">
          ${config.topics
            .map((t) => {
              const s = topicStats(t.id);
              const state = !s.a ? 'new' : s.a >= 4 && s.c / s.a >= 0.75 ? 'strong' : 'started';
              const note = !s.a ? 'not started' : `${pct(s.c, s.a)}% correct`;
              return `<li><button class="topic ${t.id === session.topicId ? 'is-current' : ''}" data-topic="${t.id}" ${t.id === session.topicId ? 'aria-current="true"' : ''}>
                <span class="dot dot-${state}" aria-hidden="true"></span>
                <span class="topic-title">${esc(t.title)}</span>
                <span class="topic-note">${note}</span>
              </button></li>`;
            })
            .join('')}
        </ul>
      </nav>
      <div class="rail-foot">
        <button class="link" data-action="edit-profile">Change name or level</button>
        <button class="link" data-action="reset">Reset progress</button>
      </div>
    </aside>

    <div class="stage">
      <header class="bar">
        <div class="tabs" role="tablist" aria-label="Learning modes">
          ${MODES.map(
            (m) =>
              `<button role="tab" class="tab ${m.id === session.mode ? 'is-active' : ''}" aria-selected="${m.id === session.mode}" data-mode="${m.id}">${m.label}</button>`
          ).join('')}
        </div>
        <label class="level-pick">Level
          <select id="level-select">
            ${config.levels.map((l) => `<option ${store.profile.level === l ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </label>
      </header>
      ${config.demoMode ? `<p class="notice banner">Demo mode: the server has no API key. Questions come from a built-in bank and answers are checked by keyword. Add ANTHROPIC_API_KEY on the server for the full tutor.</p>` : ''}
      <main id="view" class="view" tabindex="-1"></main>
    </div>
  </div>`;

  const app = $('#app');
  app.querySelectorAll('[data-topic]').forEach((b) =>
    b.addEventListener('click', () => {
      session.topicId = b.dataset.topic;
      session.practice = { status: 'idle' };
      session.quiz = { status: 'idle' };
      renderShell();
    })
  );
  app.querySelectorAll('[data-mode]').forEach((b) =>
    b.addEventListener('click', () => {
      session.mode = b.dataset.mode;
      renderShell();
    })
  );
  $('#level-select').addEventListener('change', (e) => {
    store.profile.level = e.target.value;
    session.window = [];
    saveStore();
    toast(`Level set to ${store.profile.level}.`);
  });
  $('[data-action="edit-profile"]').addEventListener('click', renderOnboardingKeepTopic);
  $('[data-action="reset"]').addEventListener('click', () => {
    if (!confirm('Delete your saved progress, badges and streak on this device?')) return;
    const profile = store.profile;
    store = { ...blankStore(), profile };
    saveStore();
    session.summary = { status: 'idle' };
    renderShell();
  });

  renderView();
}

function renderOnboardingKeepTopic() {
  const current = session.topicId;
  renderOnboarding();
  $('#f-topic').value = current;
}

function renderView() {
  const view = $('#view');
  if (session.mode === 'learn') renderLearn(view);
  else if (session.mode === 'practice') renderPractice(view);
  else if (session.mode === 'quiz') renderQuiz(view);
  else renderProgress(view);
}

const viewHead = (title, text) => `
  <div class="view-head">
    <h1>${esc(title)}</h1>
    <p>${esc(text)}</p>
  </div>`;

// ---------- Learn mode -------------------------------------------------------

function renderLearn(view) {
  const t = topic();
  const chat = (session.chats[t.id] ||= []);
  const starters = [
    `Explain ${t.title.toLowerCase()} from the start`,
    `Show me a worked example on ${t.subtopics[0].toLowerCase()}`,
    'Ask me one question to check my understanding',
  ];
  view.innerHTML = `
    ${viewHead(t.title, t.blurb)}
    <div class="chat" id="chat-log" role="log" aria-label="Conversation with the tutor">
      ${
        chat.length
          ? chat
              .map(
                (m) =>
                  `<div class="msg msg-${m.role}"><p class="who">${m.role === 'user' ? esc(store.profile.name) : 'Epoch'}</p><div class="bubble">${m.role === 'user' ? `<p>${esc(m.content)}</p>` : markdown(m.content)}</div></div>`
              )
              .join('')
          : `<div class="empty-chat">
               <p>Ask anything about ${esc(t.title.toLowerCase())}, or start with one of these.</p>
               <div class="chips">${starters.map((s) => `<button class="chip" data-starter="${esc(s)}">${esc(s)}</button>`).join('')}</div>
             </div>`
      }
      ${session.chatBusy ? `<div class="msg msg-assistant"><p class="who">Epoch</p><div class="bubble typing" aria-label="Epoch is writing"><span></span><span></span><span></span></div></div>` : ''}
      ${session.chatError ? `<p class="error" role="alert">${esc(session.chatError)}</p>` : ''}
    </div>
    <form class="composer" id="chat-form">
      <label class="sr-only" for="chat-input">Your message</label>
      <textarea id="chat-input" rows="2" maxlength="2000" placeholder="Type your question or your answer" ${session.chatBusy ? 'disabled' : ''}>${esc(session.chatDraft)}</textarea>
      <button class="primary" type="submit" ${session.chatBusy ? 'disabled' : ''}>Send</button>
    </form>`;

  const log = $('#chat-log');
  log.scrollTop = log.scrollHeight;
  const input = $('#chat-input');
  input.addEventListener('input', () => (session.chatDraft = input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('#chat-form').requestSubmit();
    }
  });
  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    sendChat(input.value);
  });
  view.querySelectorAll('[data-starter]').forEach((b) => b.addEventListener('click', () => sendChat(b.dataset.starter)));
  if (!session.chatBusy) input.focus();
}

async function sendChat(text) {
  const message = text.trim();
  if (!message || session.chatBusy) return;
  const t = topic();
  const chat = (session.chats[t.id] ||= []);
  chat.push({ role: 'user', content: message });
  session.chatDraft = '';
  session.chatBusy = true;
  session.chatError = '';
  renderView();
  try {
    const { reply } = await api('/api/chat', { profile: store.profile, topicId: t.id, messages: chat });
    chat.push({ role: 'assistant', content: reply });
  } catch (err) {
    chat.pop();
    session.chatDraft = message;
    session.chatError = err.message;
  }
  session.chatBusy = false;
  if (session.mode === 'learn' && topic().id === t.id) renderView();
}

// ---------- Practice mode ----------------------------------------------------

const VERDICT_LABEL = {
  correct: 'Correct',
  partly_correct: 'Partly correct',
  incorrect: 'Not yet',
  not_an_answer: 'Have a go first',
};

async function loadQuestions(mode) {
  const state = mode === 'quiz' ? session.quiz : session.practice;
  state.status = 'loading';
  renderView();
  try {
    const focus = weakAreas()
      .filter((r) => r.topicId === session.topicId)
      .map((r) => r.subtopic);
    const data = await api('/api/questions', {
      profile: store.profile,
      topicId: session.topicId,
      mode,
      count: 5,
      avoid: store.seen[session.topicId] || [],
      focus,
    });
    if (!data.questions?.length) throw new Error('No questions came back. Try again.');
    rememberSeen(data.questions);
    Object.assign(state, {
      status: 'active',
      level: store.profile.level,
      questions: data.questions,
      index: 0,
      results: [],
      attempt: 1,
      draft: '',
      feedback: null,
      hintShown: false,
      resolved: false,
      selected: null,
      busy: false,
      error: '',
    });
  } catch (err) {
    state.status = 'error';
    state.error = err.message;
  }
  renderView();
}

function startCard(mode, title, text, button) {
  const state = mode === 'quiz' ? session.quiz : session.practice;
  return `
    <div class="card start">
      <h2>${esc(title)}</h2>
      <p>${esc(text)}</p>
      ${state.status === 'error' ? `<p class="error" role="alert">${esc(state.error)}</p>` : ''}
      <button class="primary" data-start="${mode}" ${state.status === 'loading' ? 'disabled' : ''}>
        ${state.status === 'loading' ? 'Writing your questions…' : esc(button)}
      </button>
    </div>`;
}

function progressDots(state) {
  return `<ol class="steps" aria-label="Question ${state.index + 1} of ${state.questions.length}">
    ${state.questions
      .map((_, i) => {
        const r = state.results[i];
        const cls = r ? (r.correct ? 'done-right' : 'done-wrong') : i === state.index ? 'now' : '';
        return `<li class="${cls}"><span class="sr-only">Question ${i + 1}${r ? (r.correct ? ', correct' : ', not correct') : ''}</span></li>`;
      })
      .join('')}
  </ol>`;
}

function roundSummary(state, mode) {
  const correct = state.results.filter((r) => r.correct).length;
  const total = state.results.length;
  return `
    <div class="card done">
      <h2>${mode === 'quiz' ? 'Quiz finished' : 'Practice set finished'}</h2>
      <p class="score"><strong>${correct} of ${total}</strong> correct</p>
      <ul class="review">
        ${state.results
          .map(
            (r, i) => `<li class="${r.correct ? 'right' : 'wrong'}">
              <span class="tag">${r.correct ? 'Correct' : 'Not correct'}</span>
              <div><p>${esc(state.questions[i].question)}</p>
              <p class="muted">Answer: ${esc(state.questions[i].answer)}</p></div>
            </li>`
          )
          .join('')}
      </ul>
      <div class="actions">
        <button class="primary" data-start="${mode}">${mode === 'quiz' ? 'Take another quiz' : 'Start another set'}</button>
        <button class="secondary" data-goto="progress">See my progress</button>
      </div>
    </div>`;
}

function wireStartButtons(view) {
  view.querySelectorAll('[data-start]').forEach((b) => b.addEventListener('click', () => loadQuestions(b.dataset.start)));
  view.querySelectorAll('[data-goto]').forEach((b) =>
    b.addEventListener('click', () => {
      session.mode = b.dataset.goto;
      renderShell();
    })
  );
}

function renderPractice(view) {
  const t = topic();
  const state = session.practice;
  const head = viewHead(`Practice: ${t.title}`, 'Type your answer. You get a hint before the solution, and two tries per question.');

  if (state.status === 'idle' || state.status === 'loading' || state.status === 'error') {
    view.innerHTML = head + startCard('practice', 'A set of five questions', `Written for you at ${store.profile.level} level, with more weight on subtopics you have found hard.`, 'Start practice');
    wireStartButtons(view);
    return;
  }
  if (state.status === 'done') {
    view.innerHTML = head + roundSummary(state, 'practice');
    wireStartButtons(view);
    return;
  }

  const q = state.questions[state.index];
  const fb = state.feedback;
  view.innerHTML = `
    ${head}
    ${progressDots(state)}
    <div class="card question">
      <p class="subtopic">${esc(q.subtopic)}</p>
      <h2 class="q-text">${esc(q.question)}</h2>
      <form id="answer-form">
        <label for="answer" class="sr-only">Your answer</label>
        <textarea id="answer" rows="3" maxlength="1500" placeholder="Type your answer here" ${state.resolved || state.busy ? 'disabled' : ''}>${esc(state.draft)}</textarea>
        ${state.hintShown && !state.resolved && !fb?.hint ? `<p class="hint"><strong>Hint.</strong> ${esc(q.hint)}</p>` : ''}
        ${
          fb
            ? `<div class="feedback verdict-${fb.verdict}" role="status">
                <p class="verdict"><span class="verdict-icon" aria-hidden="true"></span>${VERDICT_LABEL[fb.verdict]}</p>
                ${markdown(fb.feedback)}
                ${fb.hint && !state.resolved ? `<p class="hint"><strong>Hint.</strong> ${esc(fb.hint)}</p>` : ''}
                ${state.resolved && fb.verdict !== 'correct' ? `<div class="solution"><p><strong>Model answer.</strong> ${esc(q.answer)}</p><p>${esc(q.explanation)}</p></div>` : ''}
              </div>`
            : ''
        }
        ${state.error ? `<p class="error" role="alert">${esc(state.error)}</p>` : ''}
        <div class="actions">
          ${
            state.resolved
              ? `<button class="primary" type="button" id="next-q">${state.index + 1 < state.questions.length ? 'Next question' : 'Finish set'}</button>`
              : `<button class="primary" type="submit" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Checking…' : state.attempt === 1 ? 'Check answer' : 'Check second try'}</button>
                 ${!state.hintShown ? `<button class="secondary" type="button" id="show-hint">Show a hint</button>` : ''}
                 <button class="link" type="button" id="skip-q">Skip and show the answer</button>`
          }
        </div>
      </form>
    </div>`;

  const input = $('#answer');
  input.addEventListener('input', () => (state.draft = input.value));
  $('#answer-form').addEventListener('submit', (e) => {
    e.preventDefault();
    checkAnswer();
  });
  $('#show-hint')?.addEventListener('click', () => {
    state.hintShown = true;
    renderView();
  });
  $('#skip-q')?.addEventListener('click', () => {
    resolvePractice(false, { verdict: 'incorrect', feedback: 'Skipped. Read the model answer, then try the next one.', hint: '', misconception: 'skipped' });
  });
  $('#next-q')?.addEventListener('click', nextPractice);
  if (state.resolved) $('#next-q')?.focus();
  else if (!state.busy) input.focus();
}

async function checkAnswer() {
  const state = session.practice;
  const answer = state.draft.trim();
  if (!answer || state.busy || state.resolved) return;
  const q = state.questions[state.index];
  state.busy = true;
  state.error = '';
  renderView();
  try {
    const fb = await api('/api/evaluate', {
      profile: { ...store.profile, level: state.level },
      topicId: session.topicId,
      question: q,
      answer,
      attempt: state.attempt,
    });
    state.busy = false;
    if (fb.verdict === 'correct') {
      resolvePractice(true, fb);
    } else if (fb.verdict === 'not_an_answer') {
      state.feedback = fb; // does not use up a try
      state.hintShown = true;
      renderView();
    } else if (state.attempt >= 2) {
      resolvePractice(false, fb);
    } else {
      state.feedback = fb;
      state.attempt = 2;
      renderView();
    }
  } catch (err) {
    state.busy = false;
    state.error = err.message;
    renderView();
  }
}

function resolvePractice(correct, fb) {
  const state = session.practice;
  const q = state.questions[state.index];
  state.feedback = fb;
  state.resolved = true;
  state.results[state.index] = { correct };
  record({
    topicId: session.topicId,
    subtopic: q.subtopic,
    correct,
    firstTry: correct && state.attempt === 1 && !state.hintShown,
    secondTry: correct && state.attempt === 2,
    misconception: fb.misconception,
  });
  renderShell();
}

function nextPractice() {
  const state = session.practice;
  if (state.index + 1 >= state.questions.length) {
    state.status = 'done';
    finishRound('practice', state.results);
    renderShell();
    return;
  }
  Object.assign(state, { index: state.index + 1, attempt: 1, draft: '', feedback: null, hintShown: false, resolved: false, error: '' });
  renderView();
}

// ---------- Quiz mode --------------------------------------------------------

function renderQuiz(view) {
  const t = topic();
  const state = session.quiz;
  const head = viewHead(`Quiz: ${t.title}`, 'Five multiple-choice questions. One try each, with the explanation after you answer.');

  if (state.status === 'idle' || state.status === 'loading' || state.status === 'error') {
    view.innerHTML = head + startCard('quiz', 'Check what has stuck', `Five questions at ${store.profile.level} level. Your score feeds your progress and study plan.`, 'Start quiz');
    wireStartButtons(view);
    return;
  }
  if (state.status === 'done') {
    view.innerHTML = head + roundSummary(state, 'quiz');
    wireStartButtons(view);
    return;
  }

  const q = state.questions[state.index];
  const answered = state.selected !== null;
  view.innerHTML = `
    ${head}
    ${progressDots(state)}
    <div class="card question">
      <p class="subtopic">${esc(q.subtopic)}</p>
      <h2 class="q-text" id="quiz-q">${esc(q.question)}</h2>
      <div class="options" role="radiogroup" aria-labelledby="quiz-q">
        ${q.options
          .map((opt, i) => {
            let cls = '';
            let note = '';
            if (answered && i === q.correct_option) { cls = 'is-right'; note = 'Correct answer'; }
            else if (answered && i === state.selected) { cls = 'is-wrong'; note = 'Your answer'; }
            return `<button class="option ${cls}" role="radio" aria-checked="${state.selected === i}" data-option="${i}" ${answered ? 'disabled' : ''}>
              <span class="letter" aria-hidden="true">${'ABCD'[i]}</span>
              <span class="opt-text">${esc(opt)}</span>
              ${note ? `<span class="opt-note">${note}</span>` : ''}
            </button>`;
          })
          .join('')}
      </div>
      ${
        answered
          ? `<div class="feedback verdict-${state.selected === q.correct_option ? 'correct' : 'incorrect'}" role="status">
               <p class="verdict"><span class="verdict-icon" aria-hidden="true"></span>${state.selected === q.correct_option ? 'Correct' : 'Not correct'}</p>
               <p>${esc(q.explanation)}</p>
             </div>
             <div class="actions"><button class="primary" id="next-quiz">${state.index + 1 < state.questions.length ? 'Next question' : 'Finish quiz'}</button></div>`
          : ''
      }
    </div>`;

  view.querySelectorAll('[data-option]').forEach((b) =>
    b.addEventListener('click', () => {
      state.selected = Number(b.dataset.option);
      const correct = state.selected === q.correct_option;
      state.results[state.index] = { correct };
      record({
        topicId: session.topicId,
        subtopic: q.subtopic,
        correct,
        firstTry: correct,
        secondTry: false,
        misconception: correct ? '' : `chose "${q.options[state.selected].slice(0, 50)}"`,
      });
      renderShell();
    })
  );
  $('#next-quiz')?.addEventListener('click', () => {
    if (state.index + 1 >= state.questions.length) {
      state.status = 'done';
      finishRound('quiz', state.results);
      renderShell();
      return;
    }
    state.index++;
    state.selected = null;
    renderView();
  });
  $('#next-quiz')?.focus();
}

// ---------- Progress ---------------------------------------------------------

function renderProgress(view) {
  const today = store.days[dayKey()] || { a: 0, c: 0 };
  const strong = strongAreas();
  const weak = weakAreas();
  const rounds = store.rounds.slice(-12);
  const topicRows = config.topics.map((t) => {
    const s = topicStats(t.id);
    return { label: t.title, value: s.a ? (s.c / s.a) * 100 : null, detail: `${s.c} of ${s.a} correct`, a: s.a, c: s.c };
  });
  const roundPoints = rounds.map((r, i) => ({
    label: `${i + 1}`,
    value: (r.correct / r.attempted) * 100,
    detail: `${r.mode === 'quiz' ? 'Quiz' : 'Practice'}, ${topicById(r.topicId)?.title || ''}: ${r.correct} of ${r.attempted}`,
    r,
  }));

  view.innerHTML = `
    ${viewHead('Your progress', 'Saved in this browser. Nothing here leaves your device except the summary request.')}

    <div class="tiles">
      <div class="tile"><p class="tile-label">Attempted today</p><p class="tile-value">${today.a}</p></div>
      <div class="tile"><p class="tile-label">Correct today</p><p class="tile-value">${today.c}</p></div>
      <div class="tile"><p class="tile-label">Accuracy, all time</p><p class="tile-value">${store.totals.a ? `${pct(store.totals.c, store.totals.a)}%` : 'n/a'}</p><p class="tile-note">${store.totals.c} of ${store.totals.a} questions</p></div>
      <div class="tile"><p class="tile-label">Streak</p><p class="tile-value">${streak()}</p><p class="tile-note">day${streak() === 1 ? '' : 's'} in a row</p></div>
    </div>

    <section class="card">
      <h2>Today's summary and study plan</h2>
      <div id="summary"></div>
    </section>

    <div class="two-col">
      <section class="card">
        <h2>Strong areas</h2>
        ${
          strong.length
            ? `<ul class="areas">${strong.map((r) => `<li><span class="area-mark good" aria-hidden="true"></span><div><p>${esc(r.subtopic)}</p><p class="muted">${esc(r.topic)}, ${r.correct} of ${r.attempted} correct</p></div></li>`).join('')}</ul>`
            : `<p class="muted">Get at least two questions right in a subtopic and it shows up here.</p>`
        }
      </section>
      <section class="card">
        <h2>Needs practice</h2>
        ${
          weak.length
            ? `<ul class="areas">${weak.map((r) => `<li><span class="area-mark warn" aria-hidden="true"></span><div><p>${esc(r.subtopic)}</p><p class="muted">${esc(r.topic)}, ${r.correct} of ${r.attempted} correct</p></div></li>`).join('')}</ul>`
            : `<p class="muted">Nothing flagged yet. Subtopics under 60% correct are listed here.</p>`
        }
      </section>
    </div>

    <div class="two-col">
      <section class="card">
        <h2>Accuracy by topic</h2>
        <p class="muted">Share of questions answered correctly, all time.</p>
        <div class="chart" id="chart-topics"></div>
        <details class="table-view"><summary>Show as a table</summary>
          <table><thead><tr><th>Topic</th><th>Attempted</th><th>Correct</th><th>Accuracy</th></tr></thead><tbody>
          ${topicRows.map((r) => `<tr><td>${esc(r.label)}</td><td>${r.a}</td><td>${r.c}</td><td>${r.a ? `${pct(r.c, r.a)}%` : 'n/a'}</td></tr>`).join('')}
          </tbody></table>
        </details>
      </section>
      <section class="card">
        <h2>Accuracy in each round</h2>
        <p class="muted">Your last ${rounds.length || 12} practice sets and quizzes, oldest first.</p>
        ${
          rounds.length
            ? `<div class="chart" id="chart-rounds"></div>
               <details class="table-view"><summary>Show as a table</summary>
               <table><thead><tr><th>Round</th><th>Mode</th><th>Topic</th><th>Score</th></tr></thead><tbody>
               ${roundPoints.map((p) => `<tr><td>${p.label}</td><td>${p.r.mode === 'quiz' ? 'Quiz' : 'Practice'}</td><td>${esc(topicById(p.r.topicId)?.title || '')}</td><td>${p.r.correct} of ${p.r.attempted}</td></tr>`).join('')}
               </tbody></table></details>`
            : `<p class="empty-note">Finish a practice set or a quiz to plot your first point.</p>`
        }
      </section>
    </div>

    <section class="card">
      <h2>Badges</h2>
      <ul class="badges">
        ${BADGES.map((b) => {
          const earned = store.badges[b.id];
          return `<li class="badge ${earned ? 'is-earned' : ''}">
            <span class="badge-mark" aria-hidden="true"></span>
            <div><p class="badge-name">${esc(b.name)}</p><p class="muted">${earned ? `Earned ${esc(earned)}` : esc(b.how)}</p></div>
          </li>`;
        }).join('')}
      </ul>
    </section>`;

  barChart($('#chart-topics'), topicRows);
  if (rounds.length) lineChart($('#chart-rounds'), roundPoints);
  renderSummary();
}

function renderSummary() {
  const box = $('#summary');
  if (!box) return;
  const s = session.summary;
  const today = store.days[dayKey()] || { a: 0, c: 0 };

  if (s.status === 'ready') {
    const d = s.data;
    box.innerHTML = `
      <p class="headline">${esc(d.headline)}</p>
      <dl class="facts">
        <div><dt>Questions attempted</dt><dd>${today.a}</dd></div>
        <div><dt>Correct</dt><dd>${today.c}</dd></div>
      </dl>
      <div class="two-col plain">
        <div><h3>Going well</h3>${d.strengths.length ? `<ul>${d.strengths.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">Not enough answers yet to say.</p>'}</div>
        <div><h3>Needs improvement</h3>${d.needs_practice.length ? `<ul>${d.needs_practice.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">Nothing flagged.</p>'}</div>
      </div>
      <div class="next-lesson">
        <h3>Recommended next lesson</h3>
        <p><strong>${esc(d.next_lesson.title)}</strong></p>
        <p>${esc(d.next_lesson.why)}</p>
      </div>
      <h3>Five-day study plan</h3>
      <div class="table-wrap"><table class="plan">
        <thead><tr><th>Day</th><th>Focus</th><th>What to do</th><th>Minutes</th></tr></thead>
        <tbody>${d.study_plan.map((p) => `<tr><td>${esc(p.day)}</td><td>${esc(p.focus)}</td><td>${esc(p.activity)}</td><td>${p.minutes}</td></tr>`).join('')}</tbody>
      </table></div>
      <div class="actions"><button class="secondary" id="make-summary">Write it again</button></div>`;
  } else {
    box.innerHTML = `
      <p class="muted">${
        store.totals.a
          ? 'The tutor reads your results and writes a short summary, a next lesson and a plan for the next five days.'
          : 'Answer a few practice or quiz questions first, so the tutor has something to go on.'
      }</p>
      ${s.status === 'error' ? `<p class="error" role="alert">${esc(s.error)}</p>` : ''}
      <div class="actions"><button class="primary" id="make-summary" ${s.status === 'loading' ? 'disabled' : ''}>${s.status === 'loading' ? 'Writing your summary…' : 'Write my summary and plan'}</button></div>`;
  }
  $('#make-summary')?.addEventListener('click', makeSummary);
}

async function makeSummary() {
  const today = store.days[dayKey()] || { a: 0, c: 0 };
  session.summary = { status: 'loading' };
  renderSummary();
  try {
    const data = await api('/api/summary', {
      profile: store.profile,
      stats: {
        today: { attempted: today.a, correct: today.c },
        all_time: { attempted: store.totals.a, correct: store.totals.c },
        current_topic: topic().title,
        by_subtopic: subtopicRows().map(({ topic: t, subtopic, attempted, correct }) => ({ topic: t, subtopic, attempted, correct })),
        recent_mistakes: store.mistakes,
      },
    });
    session.summary = { status: 'ready', data };
  } catch (err) {
    session.summary = { status: 'error', error: err.message };
  }
  renderSummary();
}

// ---------- Start ------------------------------------------------------------

async function start() {
  try {
    config = await api('/api/config');
  } catch (err) {
    $('#app').innerHTML = `<p class="boot error" role="alert">${esc(err.message)}</p>`;
    return;
  }
  session.topicId = config.topics[0].id;
  if (store.profile && !config.levels.includes(store.profile.level)) store.profile.level = config.levels[0];
  if (store.profile) renderShell();
  else renderOnboarding();
}

start();
