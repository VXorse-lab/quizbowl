import express from 'express';
import { createServer } from 'node:http';
import { existsSync, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';

import { pool, ensureSchema, questionCount, waitForDb } from './db.js';
import { importDump } from './importer.js';
import { getSubjectTree, sanitizeFilter } from './filters.js';
import { Room } from './room.js';
import { corsMiddleware, parseOrigins, isAllowed } from './cors.js';
import { registerVoice, leave as leaveVoice, voiceMembers } from './voice.js';

const PORT = Number(process.env.PORT) || 3001;
const DUMP_PATH = process.env.DUMP_PATH || '/data/dump.json.xz';
const CLIENT_DIST = process.env.CLIENT_DIST || fileURLToPath(new URL('../../client/dist', import.meta.url));
const ROOM_RE = /^[a-z0-9-]{1,32}$/i;

const app = express();
const httpServer = createServer(app);
const ORIGINS = parseOrigins(process.env.CORS_ORIGIN);
const io = new Server(httpServer, {
  // Same-origin by default. Set CORS_ORIGIN="https://your-site.vercel.app" if the client is hosted elsewhere.
  cors: ORIGINS.length ? { origin: (origin, cb) => cb(null, !origin || isAllowed(origin, ORIGINS)) } : undefined,
});

const status = { importing: false, importError: null };

/* ---------- REST ---------- */

app.use('/api', corsMiddleware(ORIGINS));

app.get('/healthz', (_req, res) => res.json({ ok: true, ...status }));

app.get('/api/subjects', async (_req, res) => {
  try {
    res.json(await getSubjectTree());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load subjects' });
  }
});

// ICE servers are read at runtime so TURN credentials can change without rebuilding the client.
app.get('/api/config', (_req, res) => {
  const iceServers = [{ urls: (process.env.STUN_URLS || 'stun:stun.l.google.com:19302').split(',') }];
  if (process.env.TURN_URL) {
    iceServers.push({
      urls: process.env.TURN_URL.split(','),
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL,
    });
  }
  res.json({ iceServers });
});

if (existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST));
  app.get('*', (req, res, next) => (req.path.startsWith('/api') || req.path.startsWith('/socket.io') ? next() : res.sendFile('index.html', { root: CLIENT_DIST })));
}

/* ---------- rooms ---------- */

const rooms = new Map();
const reapTimers = new Map();

function getRoom(id) {
  let room = rooms.get(id);
  if (!room) rooms.set(id, (room = new Room(id, io)));
  clearTimeout(reapTimers.get(id));
  return room;
}

function scheduleReap(room) {
  clearTimeout(reapTimers.get(room.id));
  reapTimers.set(
    room.id,
    setTimeout(() => {
      if (room.empty) {
        room.destroy();
        rooms.delete(room.id);
      }
    }, 5 * 60_000),
  );
}

const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 24) || 'Anonymous';
const cleanKey = (k) => (typeof k === 'string' && /^[\w-]{8,64}$/.test(k) ? k : null);

io.on('connection', (socket) => {
  const room = () => rooms.get(socket.data.roomId);
  const me = () => room()?.playerBySocket(socket.id);

  socket.on('room:join', (payload, ack) => {
    const roomId = String(payload?.room || '').toLowerCase();
    const key = cleanKey(payload?.key);
    if (!ROOM_RE.test(roomId) || !key) return ack?.({ ok: false, error: 'Invalid room or player key' });
    if (socket.data.roomId) return ack?.({ ok: false, error: 'Already in a room' });

    const r = getRoom(roomId);
    socket.data.roomId = roomId;
    socket.join(roomId);
    r.join(socket, key, cleanName(payload.name));
    ack?.({ ok: true, key, state: r.snapshot(), voice: voiceMembers(roomId) });
  });

  socket.on('player:rename', (name) => {
    const p = me();
    if (p) room().rename(p.key, cleanName(name));
  });

  socket.on('room:settings', (patch) => {
    if (patch && typeof patch === 'object') room()?.updateSettings({ msPerWord: patch.msPerWord, filter: patch.filter === undefined ? undefined : sanitizeFilter(patch.filter) });
  });

  socket.on('game:next', () => {
    const r = room();
    if (r && (r.phase === 'idle' || r.phase === 'revealed')) r.nextQuestion();
  });
  socket.on('game:skip', () => {
    const r = room();
    if (r && r.phase !== 'buzzed') r.nextQuestion();
  });
  socket.on('game:buzz', () => {
    const p = me();
    if (p && !room().buzz(p.key)) socket.emit('buzz:rejected');
  });
  socket.on('game:answer', (text) => {
    const p = me();
    if (p) room().submitAnswer(p.key, text);
  });
  socket.on('chat:typing', (text) => { const p = me(); if (p) room().chatTyping(p.key, text); });
  socket.on('chat:send', (text) => { const p = me(); if (p) room().chatSend(p.key, text); });
  socket.on('game:typing', (text) => { const p = me(); if (p) room().answerTyping(p.key, text); });
  socket.on('game:report', async ({ reason, detail } = {}, ack) => {
    const id = room()?.questionId;
    if (!id) return ack?.({ ok: false, error: 'No question to report' });
    const allowed = ['wrong answer', 'bad category', 'broken question', 'other'];
    try {
      await pool.query('INSERT INTO reports (question_id, reason, detail) VALUES ($1, $2, $3)', [
        id, allowed.includes(reason) ? reason : 'other', String(detail || '').slice(0, 500),
      ]);
      ack?.({ ok: true });
    } catch (e) {
      console.error(e);
      ack?.({ ok: false, error: 'Could not save report' });
    }
  });
  socket.on('game:pause', () => room()?.pause());
  socket.on('game:resume', () => room()?.resume());

  registerVoice(io, socket);

  socket.on('disconnect', () => {
    leaveVoice(io, socket);
    const r = room();
    if (r) {
      r.leave(socket.id);
      if (r.empty) scheduleReap(r);
    }
  });
});

/* ---------- startup ---------- */

async function main() {
  await waitForDb();
  await ensureSchema();
  httpServer.listen(PORT, () => {
    console.log(`Listening on :${PORT}`);
    console.log(ORIGINS.length ? `CORS allowed origins: ${ORIGINS.join(', ')}` : 'CORS_ORIGIN not set: /api allows any origin, Socket.IO is same-origin only');
    getSubjectTree().catch((e) => console.warn('Subject cache warm-up failed:', e.message)); // first user shouldn't pay for it
  });

  // "Load the JSONL dump into the database on initialization" — only when the table is empty.
  if ((await questionCount()) === 0) {
    status.importing = true;
    try {
      const file = await locateDump();
      if (!file) {
        console.warn(`Questions table is empty and no dump found at ${DUMP_PATH} (or DUMP_URL). Run: npm run import -- <file>`);
        return;
      }
      console.log(`Questions table is empty; importing ${file} in the background...`);
      console.log('Import finished', await importDump(pool, file));
    } catch (e) {
      status.importError = String(e.message || e);
      console.error('Import failed', e);
    } finally {
      status.importing = false;
    }
  }
}

/** Use DUMP_PATH if present; otherwise download DUMP_URL (handy on hosts with no volume to mount). */
async function locateDump() {
  if (existsSync(DUMP_PATH)) return DUMP_PATH;
  if (!process.env.DUMP_URL) return null;
  const ext = extname(new URL(process.env.DUMP_URL).pathname) || '.xz';
  const dest = join(tmpdir(), `qb-dump${ext}`);
  console.log(`Downloading dump from DUMP_URL to ${dest} ...`);
  const res = await fetch(process.env.DUMP_URL);
  if (!res.ok || !res.body) throw new Error(`Dump download failed: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
  return dest;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
