/* ============================================================
   QUIZFORGE — script.js
   Live questions from the Open Trivia Database API
   https://opentdb.com/api.php
   ============================================================ */

"use strict";

/* ──────────────────────────────────────────
   API LAYER
   All network interaction is isolated here.
────────────────────────────────────────── */

/**
 * Open Trivia DB response codes:
 *   0 → Success
 *   1 → No Results (not enough questions for the query)
 *   2 → Invalid Parameter
 *   5 → Rate Limit (wait 5 s between requests)
 */
const OTDB_BASE = "https://opentdb.com/api.php";

const OTDB_RESPONSE_CODES = {
  SUCCESS:       0,
  NO_RESULTS:    1,
  INVALID_PARAM: 2,
  RATE_LIMIT:    5,
};

/**
 * Fetch questions from Open Trivia DB.
 *
 * @param {Object} opts
 * @param {number}  opts.amount     – number of questions (1–50)
 * @param {string}  opts.difficulty – "easy" | "medium" | "hard" | ""
 * @param {string}  opts.category   – numeric category id or ""
 * @returns {Promise<Array>}         – normalised question objects
 * @throws  {Error}                  – with a human-readable message
 */
async function fetchQuestions({ amount, difficulty, category }) {
  // Build URL with only the params that have values
  const params = new URLSearchParams({ amount, type: "multiple" });
  if (difficulty) params.set("difficulty", difficulty);
  if (category)   params.set("category",   category);

  const url = `${OTDB_BASE}?${params.toString()}`;

  let data;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch (err) {
    throw new Error("Network error — check your connection and try again.");
  }

  // Handle API-level error codes
  switch (data.response_code) {
    case OTDB_RESPONSE_CODES.SUCCESS:
      break; // All good
    case OTDB_RESPONSE_CODES.NO_RESULTS:
      throw new Error(
        "Not enough questions for those settings. Try a different category, difficulty, or fewer questions."
      );
    case OTDB_RESPONSE_CODES.RATE_LIMIT:
      throw new Error("Too many requests — please wait a moment and try again.");
    default:
      throw new Error(`Open Trivia DB error (code ${data.response_code}).`);
  }

  // Normalise raw OTDB results into our internal format.
  // OTDB returns HTML-encoded strings — decode them properly.
  return data.results.map(raw => {
    const allOptions = shuffleArray([
      raw.correct_answer,
      ...raw.incorrect_answers,
    ]);
    return {
      question:      decodeHTML(raw.question),
      options:       allOptions.map(decodeHTML),
      correctAnswer: allOptions.indexOf(raw.correct_answer),
      category:      decodeHTML(raw.category),
      difficulty:    raw.difficulty,
    };
  });
}

/**
 * Decode HTML entities (e.g. &amp; → &, &#039; → ')
 * Uses the browser's own DOMParser — zero dependencies, zero XSS risk.
 */
function decodeHTML(str) {
  const txt = document.createElement("textarea");
  txt.innerHTML = str;
  return txt.value;
}

/**
 * Shuffle an array in-place using Fisher-Yates and return it.
 */
function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/* ──────────────────────────────────────────
   STATE
────────────────────────────────────────── */
let questions       = [];   // Populated after API fetch
let currentQuestion = 0;
let score           = 0;
let answered        = false;
let timer           = null;
let timeLeft        = 15;
let highScore       = parseInt(localStorage.getItem("highScore")) || 0;

// Remember last settings so "Play Again" reuses them
let lastSettings    = { amount: "10", difficulty: "medium", category: "" };

const TIMER_DURATION = 15; // seconds per question
const LABELS         = ["A", "B", "C", "D"];

/* ──────────────────────────────────────────
   DOM REFERENCES
────────────────────────────────────────── */
const startScreen      = document.getElementById("start-screen");
const loadingScreen    = document.getElementById("loading-screen");
const errorScreen      = document.getElementById("error-screen");
const quizScreen       = document.getElementById("quiz-screen");
const resultsScreen    = document.getElementById("results-screen");

const startHsValue     = document.getElementById("start-hs-value");
const startBtn         = document.getElementById("start-btn");
const selAmount        = document.getElementById("sel-amount");
const selDifficulty    = document.getElementById("sel-difficulty");
const selCategory      = document.getElementById("sel-category");

const loadingSub       = document.getElementById("loading-sub");
const errorMsg         = document.getElementById("error-msg");
const retryBtn         = document.getElementById("retry-btn");

const scoreDisplay     = document.getElementById("score-display");
const hsDisplay        = document.getElementById("hs-display");
const categoryTag      = document.getElementById("category-tag");
const difficultyPill   = document.getElementById("difficulty-pill");
const questionCounter  = document.getElementById("question-counter");
const timerDisplay     = document.getElementById("timer-display");
const timerVal         = document.getElementById("timer-val");
const progressBar      = document.getElementById("progress-bar");
const qNumber          = document.getElementById("q-number");
const questionText     = document.getElementById("question-text");
const optionsGrid      = document.getElementById("options-grid");
const nextBtn          = document.getElementById("next-btn");

const performanceMsg   = document.getElementById("performance-msg");
const ringFill         = document.getElementById("ring-fill");
const ringPct          = document.getElementById("ring-pct");
const statTotal        = document.getElementById("stat-total");
const statCorrect      = document.getElementById("stat-correct");
const statWrong        = document.getElementById("stat-wrong");
const newHsBanner      = document.getElementById("new-hs-banner");
const restartBtn       = document.getElementById("restart-btn");
const changeSettingsBtn= document.getElementById("change-settings-btn");

/* ──────────────────────────────────────────
   SCREEN SWITCHER
────────────────────────────────────────── */
const ALL_SCREENS = [startScreen, loadingScreen, errorScreen, quizScreen, resultsScreen];

function showScreen(screenEl) {
  ALL_SCREENS.forEach(s => s.classList.remove("active"));
  // Force reflow so re-entry always replays the fade-in animation
  void screenEl.offsetWidth;
  screenEl.classList.add("active");
}

/* ──────────────────────────────────────────
   HIGH SCORE
────────────────────────────────────────── */
function updateHighScoreDisplays() {
  hsDisplay.textContent    = highScore;
  startHsValue.textContent = highScore > 0
    ? `${highScore} / ${lastSettings.amount}`
    : "—";
}

/* ──────────────────────────────────────────
   TIMER
────────────────────────────────────────── */
function startTimer() {
  timeLeft = TIMER_DURATION;
  renderTimer();

  timer = setInterval(() => {
    timeLeft--;
    renderTimer();
    if (timeLeft <= 0) {
      clearInterval(timer);
      handleTimeout();
    }
  }, 1000);
}

function stopTimer() {
  clearInterval(timer);
  timer = null;
}

function renderTimer() {
  timerVal.textContent = `${timeLeft}s`;
  timerDisplay.classList.toggle("urgent", timeLeft <= 5);
}

function handleTimeout() {
  if (answered) return;
  answered = true;

  const buttons = optionsGrid.querySelectorAll(".option-btn");
  buttons.forEach((btn, i) => {
    btn.disabled = true;
    if (i === questions[currentQuestion].correctAnswer) {
      btn.classList.add("correct");
    }
  });

  nextBtn.hidden = false;
}

/* ──────────────────────────────────────────
   RENDER QUESTION
────────────────────────────────────────── */
function renderQuestion() {
  const q      = questions[currentQuestion];
  const total  = questions.length;
  const qIndex = currentQuestion + 1;

  // Progress
  questionCounter.textContent = `Question ${qIndex} of ${total}`;
  qNumber.textContent         = `Q${qIndex}`;
  questionText.textContent    = q.question;

  const pct = (qIndex / total) * 100;
  progressBar.style.width = `${pct}%`;
  progressBar.parentElement.setAttribute("aria-valuenow", qIndex);
  progressBar.parentElement.setAttribute("aria-valuemax", total);

  // Category & difficulty live tags (update per question in case of Any)
  categoryTag.textContent   = q.category || "";
  difficultyPill.textContent = capitalise(q.difficulty || "");
  difficultyPill.className  = `difficulty-pill diff-${q.difficulty}`;

  // Build option buttons
  optionsGrid.innerHTML = "";
  q.options.forEach((optionText, index) => {
    const btn = document.createElement("button");
    btn.className = "option-btn";
    btn.type      = "button";
    btn.setAttribute("aria-label", `Option ${LABELS[index]}: ${optionText}`);

    const labelSpan = document.createElement("span");
    labelSpan.className   = "option-label";
    labelSpan.textContent = LABELS[index];
    labelSpan.setAttribute("aria-hidden", "true");

    const textSpan = document.createElement("span");
    textSpan.className   = "option-text";
    textSpan.textContent = optionText;

    btn.appendChild(labelSpan);
    btn.appendChild(textSpan);
    btn.addEventListener("click", () => handleAnswer(index));
    optionsGrid.appendChild(btn);
  });

  // Reset per-question state
  answered       = false;
  nextBtn.hidden = true;
  timerDisplay.classList.remove("urgent");

  startTimer();
}

/* ──────────────────────────────────────────
   HANDLE ANSWER
────────────────────────────────────────── */
function handleAnswer(selectedIndex) {
  if (answered) return;
  answered = true;
  stopTimer();

  const correctIndex = questions[currentQuestion].correctAnswer;
  const buttons      = optionsGrid.querySelectorAll(".option-btn");

  buttons.forEach(btn => (btn.disabled = true));

  if (selectedIndex === correctIndex) {
    buttons[selectedIndex].classList.add("correct");
    score++;
    scoreDisplay.textContent = score;
  } else {
    buttons[selectedIndex].classList.add("wrong");
    buttons[correctIndex].classList.add("correct");
  }

  nextBtn.hidden = false;
}

/* ──────────────────────────────────────────
   ADVANCE QUESTION / END
────────────────────────────────────────── */
function advanceQuestion() {
  currentQuestion++;
  if (currentQuestion < questions.length) {
    renderQuestion();
  } else {
    showResults();
  }
}

/* ──────────────────────────────────────────
   RESULTS
────────────────────────────────────────── */
function showResults() {
  showScreen(resultsScreen);

  const total = questions.length;
  const wrong = total - score;
  const pct   = Math.round((score / total) * 100);

  statTotal.textContent   = total;
  statCorrect.textContent = score;
  statWrong.textContent   = wrong;
  ringPct.textContent     = `${pct}%`;

  // Animate score ring (circumference = 2π × 50 ≈ 314)
  const offset = 314 - (pct / 100) * 314;
  setTimeout(() => { ringFill.style.strokeDashoffset = offset; }, 100);

  // Performance message (text only, no emoji)
  let perfText = "Keep Practicing!";
  if      (pct >= 90) perfText = "Excellent!";
  else if (pct >= 70) perfText = "Great Job!";
  else if (pct >= 50) perfText = "Good Effort!";
  performanceMsg.textContent = perfText;

  // High score
  newHsBanner.hidden = true;
  if (score > highScore) {
    highScore = score;
    localStorage.setItem("highScore", highScore);
    newHsBanner.hidden = false;
    updateHighScoreDisplays();
  }
}

/* ──────────────────────────────────────────
   RESET STATE
────────────────────────────────────────── */
function resetState() {
  currentQuestion = 0;
  score           = 0;
  answered        = false;
  stopTimer();

  scoreDisplay.textContent = 0;
  hsDisplay.textContent    = highScore;
  ringFill.style.strokeDashoffset = 314;
}

/* ──────────────────────────────────────────
   FETCH + START FLOW
   1. Show loading screen
   2. Fetch questions from OTDB
   3a. Success → start quiz
   3b. Failure → show error screen
────────────────────────────────────────── */
async function fetchAndStart(settings) {
  lastSettings = { ...settings };
  resetState();
  showScreen(loadingScreen);
  loadingSub.textContent = "Connecting to Open Trivia DB…";

  try {
    loadingSub.textContent = "Downloading questions…";
    questions = await fetchQuestions(settings);
    loadingSub.textContent = "Shuffling answers…";

    // Brief pause so "Shuffling" is visible — also lets the CSS transition finish
    await sleep(400);

    showScreen(quizScreen);
    renderQuestion();
  } catch (err) {
    errorMsg.textContent = err.message;
    showScreen(errorScreen);
  }
}

/* ──────────────────────────────────────────
   HELPERS
────────────────────────────────────────── */
const sleep     = ms => new Promise(res => setTimeout(res, ms));
const capitalise = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : "";

function readSettings() {
  return {
    amount:     selAmount.value,
    difficulty: selDifficulty.value,
    category:   selCategory.value,
  };
}

/* ──────────────────────────────────────────
   EVENT LISTENERS
────────────────────────────────────────── */

// Start quiz from start screen
startBtn.addEventListener("click", () => {
  fetchAndStart(readSettings());
});

// Retry after error (use same settings)
retryBtn.addEventListener("click", () => {
  fetchAndStart(lastSettings);
});

// Next question
nextBtn.addEventListener("click", () => {
  nextBtn.hidden = true;
  advanceQuestion();
});

// Play Again — same settings, new fetch
restartBtn.addEventListener("click", () => {
  fetchAndStart(lastSettings);
});

// Change settings — return to start screen
changeSettingsBtn.addEventListener("click", () => {
  stopTimer();
  showScreen(startScreen);
  updateHighScoreDisplays();
});

// Keyboard: Enter / Space on focused option buttons
optionsGrid.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    const btn = e.target.closest(".option-btn");
    if (btn && !btn.disabled) {
      e.preventDefault();
      btn.click();
    }
  }
});

/* ──────────────────────────────────────────
   INIT
────────────────────────────────────────── */
function init() {
  updateHighScoreDisplays();
  showScreen(startScreen);
}

init();