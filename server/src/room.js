import { drawQuestions, sanitizeFilter, DEFAULT_FILTER } from './filters.js';
import { checkAnswer, displayAnswer } from './answers.js';

export const SCORING = { POWER: 15, CORRECT: 10, NEG: -5 };
const ANSWER_MS = 10_000; // time a buzzer has to answer
const TAIL_MS = 5_000; // time to buzz after the last word before the question is dead
const DISCONNECT_GRACE_MS = 60_000;
const POWER_RE = /^\(\*\)$/;

const clampSpeed = (v) => Math.min(800, Math.max(40, Number(v) || 220));

/**
 * One quizbowl room. All game state lives here, on the server. Clients only ever
 * receive the words that have been revealed so far; the answer is sent on reveal.
 * Voice chat is deliberately NOT referenced anywhere in this file.
 */
export class Room {
  constructor(id, io, { draw = drawQuestions } = {}) {
    this.id = id;
    this.io = io;
    this.draw = draw; // injectable so the engine can be tested without a database
    this.players = new Map(); // key -> player
    this.settings = { msPerWord: 220, filter: { ...DEFAULT_FILTER } };

    this.phase = 'idle'; // idle | reading | tail | buzzed | revealed
    this.paused = false;
    this.current = null; // { q, words, powerIndex }
    this.idx = 0; // number of words revealed
    this.buzzer = null; // player key
    this.buzzFrom = null; // 'reading' | 'tail'
    this.buzzIdx = 0;
    this.promptUsed = false;
    this.deadline = null;
    this.lastResult = null;
    this.chatLog = []; // last 100 finished chat messages
    this.live = new Map(); // key -> text currently being typed in chat

    this.timer = null; // reading / tail timer
    this.answerTimer = null;
    this.queue = [];
    this.seen = new Set();
    this.filterGen = 0;
    this.loading = false;
  }

  emit(event, payload) {
    this.io.to(this.id).emit(event, payload);
  }

  /* ---------- players ---------- */

  join(socket, key, name) {
    let p = this.players.get(key);
    if (p) {
      clearTimeout(p.dropTimer);
      p.dropTimer = null;
      p.socketId = socket.id;
      p.online = true;
      if (name) p.name = name;
    } else {
      p = { key, name, socketId: socket.id, online: true, score: 0, correct: 0, power: 0, neg: 0, buzzed: false, dropTimer: null };
      this.players.set(key, p);
    }
    this.emit('players', this.publicPlayers());
    return p;
  }

  leave(socketId) {
    const p = [...this.players.values()].find((x) => x.socketId === socketId);
    if (!p) return;
    p.online = false;
    p.socketId = null;
    if (this.phase === 'buzzed' && this.buzzer === p.key) this.judge(p.key, '', true);
    p.dropTimer = setTimeout(() => {
      this.players.delete(p.key);
      this.emit('players', this.publicPlayers());
      this.maybeEndIfNobodyCanBuzz();
    }, DISCONNECT_GRACE_MS);
    this.emit('players', this.publicPlayers());
  }

  playerBySocket(socketId) {
    return [...this.players.values()].find((p) => p.socketId === socketId) || null;
  }

  get empty() {
    return ![...this.players.values()].some((p) => p.online);
  }

  rename(key, name) {
    const p = this.players.get(key);
    if (!p) return;
    p.name = name;
    this.emit('players', this.publicPlayers());
  }

  publicPlayers() {
    return [...this.players.values()]
      .map((p) => ({
        key: p.key, name: p.name, socketId: p.socketId, online: p.online,
        score: p.score, correct: p.correct, power: p.power, neg: p.neg,
      }))
      .sort((a, b) => b.score - a.score);
  }

  /* ---------- state snapshot for (re)joining clients ---------- */

  snapshot() {
    const q = this.current;
    return {
      id: this.id,
      settings: this.settings,
      players: this.publicPlayers(),
      phase: this.phase,
      paused: this.paused,
      buzzer: this.buzzer,
      msLeft: this.msLeft(),
      question: q
        ? {
            info: this.info(),
            totalWords: q.words.length,
            // Only words already revealed. Never the rest, never the answer (unless revealed).
            words: this.phase === 'revealed' ? q.words : q.words.slice(0, this.idx),
            revealedCount: this.phase === 'revealed' ? q.words.length : this.idx,
            answer: this.phase === 'revealed' ? displayAnswer(q.q.answer) : null,
          }
        : null,
      lastResult: this.lastResult,
      chat: this.chatLog,
      live: Object.fromEntries(this.live),
    };
  }

  get questionId() {
    return this.current?.q.id ?? null;
  }

  msLeft() {
    return this.deadline ? Math.max(0, this.deadline - Date.now()) : null;
  }

  info() {
    const q = this.current.q;
    return {
      category: q.category, subcategory: q.subcategory, difficulty: q.difficulty,
      tournament: q.tournament, year: q.year, round: q.round, num: q.num,
    };
  }

  /* ---------- chat (live as you type, like Protobowl) ---------- */

  /** Broadcast the in-progress chat line so others see it appear as it is typed. */
  chatTyping(key, text) {
    const p = this.players.get(key);
    if (!p) return;
    const t = String(text || '').slice(0, 300);
    if (t) this.live.set(key, t);
    else this.live.delete(key);
    this.emit('chat:live', { key, name: p.name, text: t });
  }

  /** Enter pressed: commit the line to the log. */
  chatSend(key, text) {
    const p = this.players.get(key);
    const t = String(text || '').trim().slice(0, 300);
    this.live.delete(key);
    if (!p) return;
    this.emit('chat:live', { key, name: p.name, text: '' });
    if (!t) return;
    const msg = { key, name: p.name, text: t, at: Date.now() };
    this.chatLog.push(msg);
    if (this.chatLog.length > 100) this.chatLog.shift();
    this.emit('chat:msg', msg);
  }

  /** The buzzer's answer box is mirrored to everyone else as they type. */
  answerTyping(key, text) {
    if (this.phase !== 'buzzed' || this.buzzer !== key) return;
    this.emit('answer:typing', { key, text: String(text || '').slice(0, 200) });
  }

  /* ---------- settings ---------- */

  updateSettings(patch) {
    if (patch.msPerWord !== undefined) this.settings.msPerWord = clampSpeed(patch.msPerWord);
    if (patch.filter !== undefined) {
      this.settings.filter = sanitizeFilter(patch.filter);
      this.filterGen++; // invalidate in-flight draws
      this.queue = [];
      this.seen.clear();
    }
    this.emit('settings', this.settings);
  }

  /* ---------- question flow ---------- */

  async refill() {
    const gen = this.filterGen;
    let rows = await this.draw(this.settings.filter, [...this.seen], 20);
    if (!rows.length && this.seen.size) {
      this.seen.clear(); // exhausted the pool: start over
      rows = await this.draw(this.settings.filter, [], 20);
    }
    if (gen !== this.filterGen) return; // filter changed while we were querying
    this.queue.push(...rows);
  }

  async nextQuestion() {
    if (this.loading || this.phase === 'buzzed') return;
    this.loading = true;
    try {
      this.clearTimers();
      if (this.queue.length === 0) await this.refill();
      const q = this.queue.shift();
      if (!q) {
        this.phase = 'idle';
        this.current = null;
        this.emit('error:msg', 'No questions match the current subject filter (or the database is empty).');
        this.emit('state', this.snapshot());
        return;
      }
      if (this.queue.length < 4) this.refill().catch(() => {});
      this.seen.add(String(q.id));
      if (this.seen.size > 5000) this.seen = new Set([...this.seen].slice(-2500));

      const words = q.question.split(/\s+/).filter(Boolean);
      this.current = { q, words, powerIndex: words.findIndex((w) => POWER_RE.test(w)) };
      this.idx = 0;
      this.phase = 'reading';
      this.paused = false;
      this.buzzer = null;
      this.promptUsed = false;
      this.deadline = null;
      this.lastResult = null;
      for (const p of this.players.values()) p.buzzed = false;

      this.emit('question:start', { info: this.info(), totalWords: words.length, hasPower: this.current.powerIndex >= 0 });
      this.timer = setTimeout(() => this.tick(), 400);
    } finally {
      this.loading = false;
    }
  }

  tick() {
    if (this.phase !== 'reading' || this.paused) return;
    const { words } = this.current;
    if (this.idx >= words.length) return this.startTail();
    const word = words[this.idx];
    this.emit('word', { i: this.idx, w: word });
    this.idx++;
    let mult = 1;
    if (/[.?!]["')\]]?$/.test(word)) mult = 2.2;
    else if (/[,;:]["')\]]?$/.test(word)) mult = 1.5;
    this.timer = setTimeout(() => this.tick(), this.settings.msPerWord * mult);
  }

  startTail() {
    this.phase = 'tail';
    this.deadline = Date.now() + TAIL_MS;
    this.emit('phase', { phase: 'tail', msLeft: TAIL_MS });
    this.timer = setTimeout(() => this.end('dead'), TAIL_MS);
  }

  /* ---------- buzzing ---------- */

  buzz(key) {
    const p = this.players.get(key);
    const live = this.phase === 'reading' || this.phase === 'tail';
    if (!p || !live || this.paused || p.buzzed) return false;

    // Server-authoritative lock: the first call to get here wins; Node is single-threaded,
    // so no other buzz can interleave before the phase flips to 'buzzed'.
    this.clearTimers();
    this.buzzFrom = this.phase;
    this.buzzIdx = this.idx;
    this.phase = 'buzzed';
    this.buzzer = key;
    this.promptUsed = false;
    p.buzzed = true;
    this.deadline = Date.now() + ANSWER_MS;
    this.answerTimer = setTimeout(() => this.judge(key, '', true), ANSWER_MS);
    this.emit('buzz', { key, name: p.name, msLeft: ANSWER_MS, wordIndex: this.idx });
    return true;
  }

  submitAnswer(key, text) {
    if (this.phase !== 'buzzed' || this.buzzer !== key) return;
    this.judge(key, String(text || '').slice(0, 200), false);
  }

  judge(key, given, timedOut) {
    if (this.phase !== 'buzzed' || this.buzzer !== key) return;
    clearTimeout(this.answerTimer);
    const p = this.players.get(key);
    const verdict = timedOut ? 'wrong' : checkAnswer(given, this.current.q.answer);

    if (verdict === 'prompt' && !this.promptUsed) {
      this.promptUsed = true;
      this.deadline = Date.now() + ANSWER_MS;
      this.answerTimer = setTimeout(() => this.judge(key, '', true), ANSWER_MS);
      this.emit('prompt', { key, msLeft: ANSWER_MS });
      return;
    }

    if (verdict === 'correct') {
      const { powerIndex } = this.current;
      const isPower = powerIndex >= 0 && this.buzzIdx <= powerIndex;
      const points = isPower ? SCORING.POWER : SCORING.CORRECT;
      p.score += points;
      p.correct++;
      if (isPower) p.power++;
      this.lastResult = { key, name: p.name, given, correct: true, points, power: isPower, timedOut };
      this.emit('buzz:result', this.lastResult);
      this.emit('players', this.publicPlayers());
      this.end('correct');
      return;
    }

    // Wrong (or prompt after a prompt, or timeout). Interrupting the reading costs a neg.
    const points = this.buzzFrom === 'reading' ? SCORING.NEG : 0;
    p.score += points;
    if (points < 0) p.neg++;
    this.lastResult = { key, name: p.name, given, correct: false, points, power: false, timedOut };
    this.emit('buzz:result', this.lastResult);
    this.emit('players', this.publicPlayers());

    this.buzzer = null;
    if (this.nobodyLeftToBuzz()) return this.end('wrong');

    // Everyone else may continue the same question.
    this.phase = this.buzzFrom;
    this.deadline = null;
    this.emit('resume', { phase: this.phase });
    if (this.phase === 'reading') this.timer = setTimeout(() => this.tick(), 600);
    else this.startTail();
  }

  nobodyLeftToBuzz() {
    return ![...this.players.values()].some((p) => p.online && !p.buzzed);
  }

  maybeEndIfNobodyCanBuzz() {
    if ((this.phase === 'reading' || this.phase === 'tail') && this.nobodyLeftToBuzz() && this.players.size) this.end('dead');
  }

  end(reason) {
    this.clearTimers();
    this.phase = 'revealed';
    this.buzzer = null;
    this.deadline = null;
    this.emit('reveal', {
      reason, // correct | wrong | dead | (skipped never reveals; it moves on)
      answer: displayAnswer(this.current.q.answer),
      words: this.current.words,
    });
  }

  /* ---------- host-less controls (anyone, like Protobowl) ---------- */

  pause() {
    if (this.paused || (this.phase !== 'reading' && this.phase !== 'tail')) return;
    this.paused = true;
    this.clearTimers();
    this.emit('paused', true);
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.emit('paused', false);
    if (this.phase === 'reading') this.tick();
    else if (this.phase === 'tail') this.startTail();
  }

  clearTimers() {
    clearTimeout(this.timer);
    clearTimeout(this.answerTimer);
    this.timer = this.answerTimer = null;
  }

  destroy() {
    this.clearTimers();
    for (const p of this.players.values()) clearTimeout(p.dropTimer);
  }
}
