import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, SCORING } from '../src/room.js';
import { buildWhere } from '../src/filters.js';

const Q = { id: 1, category: 'Science', subcategory: 'Biology', difficulty: 'College', tournament: 'T', year: 2011, round: '1', num: 1,
  question: 'This organelle makes ATP. (*) It has cristae.', answer: '{Mitochondria} [or mitochondrion]' };
const mk = () => {
  const events = [];
  const io = { to: () => ({ emit: (e, p) => events.push([e, p]) }) };
  const drawCalls = [];
  const draw = async (filter, seen, n) => { drawCalls.push(filter); return [{ ...Q }]; };
  const r = new Room('t', io, { draw });
  r.drawCalls = drawCalls;
  r.settings.msPerWord = 1;
  const sock = (id) => ({ id });
  r.join(sock('s1'), 'k1', 'Ann'); r.join(sock('s2'), 'k2', 'Bob');
  return { r, events };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (events, n) => events.filter(([e]) => e === n);

test('words are revealed incrementally; answer never leaks before reveal', async () => {
  const { r, events } = mk();
  await r.nextQuestion();
  const start = ev(events, 'question:start')[0][1];
  assert.equal(JSON.stringify(start).includes('Mitochondria'), false);
  await wait(60);
  assert.equal(JSON.stringify(r.snapshot()).includes('Mitochondria'), false);
  for (const [, p] of ev(events, 'word')) assert.equal(p.w.includes('Mitochondria'), false);
});

test('first buzz wins; second is rejected and reading halts', async () => {
  const { r, events } = mk();
  await r.nextQuestion(); await wait(10);
  assert.equal(r.buzz('k1'), true);
  assert.equal(r.buzz('k2'), false);
  const n = ev(events, 'word').length; await wait(30);
  assert.equal(ev(events, 'word').length, n); // halted
  assert.equal(r.phase, 'buzzed');
});

test('power correct = +15, then reveal', async () => {
  const { r } = mk();
  await r.nextQuestion(); await wait(8);
  r.buzz('k1'); r.submitAnswer('k1', 'mitochondrion');
  assert.equal(r.players.get('k1').score, SCORING.POWER);
  assert.equal(r.phase, 'revealed');
});

test('late correct = +10; wrong interrupt = -5 and question resumes for others', async () => {
  const { r, events } = mk();
  await r.nextQuestion(); await wait(8);
  r.buzz('k1'); r.submitAnswer('k1', 'ribosome');
  assert.equal(r.players.get('k1').score, SCORING.NEG);
  assert.equal(r.phase, 'reading');
  assert.equal(r.buzz('k1'), false); // can't buzz twice
  await wait(900); // 600ms resume delay, then read to the end (past the power mark)
  assert.equal(r.buzz('k2'), true); r.submitAnswer('k2', 'Mitochondria');
  assert.equal(r.players.get('k2').score, SCORING.CORRECT);
  assert.equal(ev(events, 'reveal').length, 1);
});

test('everyone wrong -> answer revealed; no buzz -> dead after tail', async () => {
  const { r, events } = mk();
  await r.nextQuestion(); await wait(8);
  r.buzz('k1'); r.submitAnswer('k1', 'x'); r.buzz('k2'); r.submitAnswer('k2', 'y');
  assert.equal(r.phase, 'revealed');
  const d = mk(); await d.r.nextQuestion(); await wait(700);
  assert.equal(d.r.phase, 'tail'); d.r.clearTimers(); d.r.end('dead');
  assert.equal(ev(d.events, 'reveal')[0][1].reason, 'dead');
  assert.equal([...d.r.players.values()].every((p) => p.score === 0), true);
});

test('filter SQL: category IN, subcategory NOT IN, parameterised', async () => {
  const { where, params } = buildWhere({ categories: ['Science'], excludedSubcategories: ['Physics'], difficulties: [] });
  assert.match(where, /category = ANY\(\$1::text\[\]\)/);
  assert.match(where, /subcategory <> ALL\(\$2::text\[\]\)/);
  assert.deepEqual(params, [['Science'], ['Physics']]);
  const { r } = mk();
  r.updateSettings({ filter: { categories: ['Science'], excludedSubcategories: ['Physics'] } });
  await r.nextQuestion();
  assert.deepEqual(r.drawCalls.at(-1), { categories: ['Science'], excludedSubcategories: ['Physics'], difficulties: [] });
});

test('chat: live typing is broadcast, Enter commits to the log, history is in the snapshot', () => {
  const { r, events } = mk();
  r.chatTyping('k1', 'hel');
  assert.deepEqual(ev(events, 'chat:live').at(-1)[1], { key: 'k1', name: 'Ann', text: 'hel' });
  assert.equal(r.snapshot().live.k1, 'hel');
  r.chatSend('k1', '  hello  ');
  assert.equal(ev(events, 'chat:msg')[0][1].text, 'hello');
  assert.equal(r.snapshot().chat.length, 1);
  assert.equal(r.snapshot().live.k1, undefined);
  r.chatSend('k2', '   '); // blank lines are not logged
  assert.equal(r.snapshot().chat.length, 1);
  for (let i = 0; i < 120; i++) r.chatSend('k1', 'm' + i);
  assert.equal(r.snapshot().chat.length, 100);
});

test('answer typing is mirrored only from the current buzzer', async () => {
  const { r, events } = mk();
  await r.nextQuestion(); await wait(8);
  r.answerTyping('k1', 'mito'); // nobody has buzzed yet
  assert.equal(ev(events, 'answer:typing').length, 0);
  r.buzz('k1');
  r.answerTyping('k2', 'cheat');
  assert.equal(ev(events, 'answer:typing').length, 0);
  r.answerTyping('k1', 'mito');
  assert.equal(ev(events, 'answer:typing')[0][1].text, 'mito');
});
