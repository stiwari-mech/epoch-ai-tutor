# Epoch: an AI tutor for data analytics and ML basics

Epoch is a small web app that tutors one subject: data analytics and machine learning basics. It explains a topic at the learner's level, writes practice and quiz questions on the spot, checks typed answers with hints before solutions, tracks strong and weak subtopics, and writes a summary with a five-day study plan.

It was built for the capstone brief "AI Tutor: Build a Personalized Learning Assistant". The AI model is Claude, called through the Claude API from a small Node server.

**Learner.** First-year postgraduate students and working professionals who know school-level maths and are new to data analytics and machine learning.

**Problem.** They can recite definitions (mean versus median, precision versus recall) but struggle to decide which method or metric fits a given dataset or business question.

**How the tutor helps.** Every explanation uses a worked example with numbers. At least half of the generated questions are small scenarios that ask the learner to choose a method. Wrong answers get a hint first, and the tutor records which subtopics need more practice.

## What it does

| Brief requirement | Where it is in the app |
|---|---|
| Chat interface with title, chat window, text box, send button | Learn tab |
| Three learning modes | Learn, Practice, Quiz (plus Progress) |
| Personalisation: name, current level, topic, difficulty | Set-up screen; level selector in the top bar |
| Dynamic question generation | Practice and Quiz ask Claude for five new questions each round |
| Answer evaluation with correct/incorrect, explanation, hint, encouragement | Practice tab: two tries per question, hint before the solution |
| Strengths and weaknesses | Progress tab: Strong areas, Needs practice |
| Learning recommendation | Progress tab: Today's summary, recommended next lesson |
| Difficulty that adjusts with performance | Three right first time moves the level up; two wrong in a row moves it down |
| Optional: progress charts | Accuracy by topic, accuracy in each round |
| Optional: badges and daily streak | Nine badges; streak counter in the side panel |
| Optional: auto-generated study plan | Five-day plan under Today's summary |

Topics covered: descriptive statistics, data cleaning, choosing the right chart, correlation and causation, types of machine learning, linear regression, classification and the confusion matrix, train/test split and overfitting.

## Run it on your computer

You need [Node.js](https://nodejs.org) 18.17 or newer and a Claude API key from <https://platform.claude.com/keys/api-keys>.

```bash
npm install
cp .env.example .env        # then open .env and paste your key after ANTHROPIC_API_KEY=
npm start
```

Open <http://localhost:3000>.

Without a key the app starts in **demo mode**: questions come from a built-in bank of 56 items and typed answers are checked by keyword. Demo mode is for looking at the interface. The tutoring needs the key.

### Settings (in `.env`)

| Name | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Your Claude API key. Stays on the server. |
| `CLAUDE_MODEL` | `claude-sonnet-5-6` | The model. `claude-haiku-5-5` is cheaper and faster; `claude-opus-5-6` is stronger and costs more. |
| `CLAUDE_EFFORT` | empty | Optional `low`, `medium` or `high`. Empty uses the model's default. |
| `PORT` | `3000` | Port the server listens on. |

## Put it online

**Replit.** Create a Repl, upload this folder (or import it from GitHub), open Secrets and add `ANTHROPIC_API_KEY`, then press Run. The `.replit` file already holds the run command. Use Deploy to get a public address.

**Render.** Push the folder to a GitHub repository. In Render choose New, then Blueprint, and pick the repository; `render.yaml` sets the build and start commands. Add `ANTHROPIC_API_KEY` when asked.

Any host that runs a Node web server works the same way: build with `npm install`, start with `npm start`, and set the key as an environment variable. Do not upload your `.env` file.

## How it works

```
Browser (public/)                     Node server (server.js)              Claude API
  index.html, styles.css                POST /api/chat       ---------->   /v1/messages
  app.js   screens and state            POST /api/questions  ---------->   (JSON schema output)
  charts.js  the two charts             POST /api/evaluate   ---------->   (JSON schema output)
  progress in localStorage              POST /api/summary    ---------->   (JSON schema output)
```

The browser never sees the API key. It sends the learner profile, the topic and the message to the server; the server builds the prompt, calls Claude and returns the result.

| File | What is in it |
|---|---|
| `src/prompts.js` | Every prompt: the tutor's teaching rules, and the instructions for writing questions, judging answers and writing the summary. **Edit this file to change how the tutor behaves.** |
| `src/topics.js` | The subject, the eight topics and their subtopics. Edit this to teach a different subject. |
| `src/tutor.js` | The four things the tutor does. Cleans the input, calls Claude, validates what comes back. |
| `src/claude.js` | The API call, error messages and JSON parsing. |
| `src/bank.js` | Built-in questions for demo mode and as a fallback. |
| `server.js` | The web server and its four endpoints. |
| `public/` | The front end. Plain HTML, CSS and JavaScript, no build step. |
| `tests/` | Automated checks and the live test script. |

### Design decisions

- **Hints before answers is enforced in three places.** The system prompt tells the tutor to guide first. The evaluation prompt for a first try forbids stating the answer. The app only shows the model answer after the second try or a skip.
- **Numbers come from code, words come from Claude.** Scores, accuracy, streaks and badges are counted in the browser. Claude receives those numbers and writes the summary around them, with an instruction not to change them.
- **Structured output.** Questions, evaluations and summaries are requested with a JSON schema, so the app gets fields it can rely on. The server still validates every question (four distinct options, a correct index in range, a known subtopic) and drops any that fail. If none survive, it uses the built-in bank so the learner is not stuck.
- **Quiz answers are marked in the browser.** Each generated quiz question carries its correct option and explanation, so marking is instant and costs no API call. A learner who opens the browser's developer tools could read the answers. For a tutor this is acceptable; for an exam the answers would have to stay on the server.
- **Answer options are shuffled on the server**, so the correct option is not always in the same position.
- **Progress is saved in the browser** (localStorage). There are no accounts and no database. Clearing the browser data or switching devices starts again.

## Tests

```bash
npm test            # 11 automated checks, no API key needed
npm run test:live   # 16 test cases against the real Claude API (needs your key)
```

`npm test` runs the server in demo mode and then with the Claude API replaced by a stub. It checks the request the server sends (headers, model, system prompt, schema), question validation, the fallback paths, error messages, input checks and the rate limit.

`npm run test:live` runs the cases from Step 10 of the brief: correct and incorrect answers, an unrelated question, a very easy and a difficult question, spelling mistakes, requests for the direct answer, and two attempts to override the tutor's instructions. It writes every reply to `tests/live-results.md` with an automatic check beside each. Read the replies as well; the checks only catch obvious failures.

## Known limits

- The tutor can be wrong. It is told to check its arithmetic and the questions use small numbers, but a generated question can still carry a mistake.
- One learner per browser. No login, no teacher view.
- The rate limit (30 requests a minute per visitor) is held in memory and resets when the server restarts.
- No voice input and no file upload.
- The fonts load from Google Fonts. Offline, the page falls back to the system font.

## Demonstration script

1. Enter a name, keep "New to data and statistics", choose "Classification and the confusion matrix", Beginner.
2. Learn: click "Explain classification and the confusion matrix from the start". Ask a follow-up.
3. Practice: start a set. Type "just tell me the answer" and show that the tutor asks for an attempt.
4. Give a wrong answer. Show the hint and that the answer is withheld.
5. Give a second wrong answer. Show the explanation and the model answer.
6. Answer the rest. After three right first time, the level moves up.
7. Quiz: take the five questions.
8. Progress: show strong areas, needs practice, the two charts and the badges. Click "Write my summary and plan".
