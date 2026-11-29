# Quizbowl Room — Protobowl replica + voice chat + subject filtering

Real-time multiplayer quizbowl on the real Protobowl question dump, with two additions:
**mesh WebRTC voice chat** and a **Subject Filter** (e.g. Science without Physics).

```
protobowl-voice/
├─ server/
│  ├─ scripts/import.js      CLI: stream a .json.xz / .jsonl / .gz dump into Postgres
│  ├─ src/importer.js        streaming JSONL parser (batched upserts, bad lines skipped)
│  ├─ src/schema.sql         questions table + indexes
│  ├─ src/filters.js         filter sanitising + parameterised SQL + subject tree for the UI
│  ├─ src/room.js            game engine: reveal, buzz lock, scoring, dead questions
│  ├─ src/answers.js         answer checker ({bold}, [accept/prompt/reject], typo tolerance)
│  ├─ src/voice.js           WebRTC signaling relay only (decoupled from the game)
│  ├─ src/index.js           Express + Socket.IO wiring, /api/subjects, /api/config, startup import
│  └─ test/                  answer checker + engine tests (node --test)
├─ client/src/
│  ├─ components/GameRoom.jsx      the game room (scoreboard, buzz UI, settings, voice)
│  ├─ components/SubjectFilter.jsx category / subcategory / difficulty filter
│  ├─ components/VoicePanel.jsx    join, mute, speaking indicators
│  ├─ hooks/useGame.js             socket + server-state mirror
│  └─ hooks/useVoice.js            RTCPeerConnection mesh + audio-level detection
├─ Dockerfile  docker-compose.yml  .env.example
```

## Run it

```bash
# 1. Put the dump at ./data/dump.json.xz (from the neotenic/database-dumps repo)
# 2. Check the dump matches the importer's field mapping (no DB needed):
cd server && npm install && node scripts/import.js ../data/dump.json.xz --inspect

# 3a. Docker (Postgres + app; imports automatically on first boot)
docker compose up --build            # http://localhost:3001

# 3b. Or local dev
docker compose up db -d
cd server && npm run import -- ../data/dump.json.xz && npm run dev    # API on :3001
cd client && npm install && npm run dev                              # UI on :5173
```

Tests: `cd server && npm test`. Open two browser tabs in the same room (`/r/<name>`) to try buzzing and voice.

## How the pieces work

- **Server-authoritative game.** Clients only receive words already revealed; the answer is sent on
  reveal. The first `game:buzz` to run flips the room to `buzzed` (Node is single-threaded, so there
  is no race); reading halts and everyone else's input locks. Wrong interrupt = −5, wrong after the
  last word = 0, power (before `(*)`) = +15, correct = +10. Others may continue the same question
  after a miss; if nobody buzzes within 5 s of the last word the question is **dead**.
- **Subject filter.** `category = ANY(selected) AND subcategory <> ALL(excluded)` (plus difficulty) is
  applied in SQL when questions are drawn, so excluded questions never leave the server. The
  “Science without Physics” preset keeps Biology, Chemistry and Math on. Subcategory exclusion is by
  name, matching your spec, so excluding a name excludes it under every category.
- **Voice.** Mesh WebRTC: whoever joins offers to everyone already in the channel; Socket.IO relays
  offer/answer/ICE only (max 8). Speaking indicators come from local `AnalyserNode` RMS. `voice.js`
  and `useVoice.js` never touch game state, so audio can't affect buzzing or reading.

## Deploying

Needs persistent WebSockets: a VPS (just `docker compose up -d` behind HTTPS), Railway, or Render
(Docker web service + managed Postgres). On PaaS hosts set `DATABASE_URL` and either mount the dump or
set `DUMP_URL`; the import runs once in the background when the table is empty. Browsers require
**HTTPS** for microphone access (localhost excepted). For voice across strict NATs, add a TURN server
(`TURN_URL`/`TURN_USERNAME`/`TURN_CREDENTIAL`); credentials are served from `/api/config`, so use
short-lived ones in production. Static client assets can go on a CDN if you set `CORS_ORIGIN`.

## Look and feel

Ghana-inspired dark theme in plain CSS (`client/src/styles.css`, no framework): a woven kente band that frames the page and doubles as the answer countdown, a layered backdrop (Adinkra-style ring lattice, ghosted black star, slow flag-colour glows, fine grain; see `Backdrop.jsx`), the black star mark, gold/red/green on forest-night, Bricolage Grotesque for the interface and Source Serif 4 for question text. Colors and fonts are CSS variables at the top of the file.

## Matches Protobowl

Shareable room links, Space to buzz/start, S/N/J skip-next, P/R pause-resume, C or / or Enter for chat,
live-as-you-type chat, the buzzer's answer shown to others as they type, a scoreboard with per-player
details (click a row), a working "Report this question" (saved to a `reports` table), +15/+10/−5 scoring.

## Known limits

- **Not run end to end in the environment where this was written** (no network): all client files
  compile, server files pass a syntax check, and 12 tests cover the answer checker, engine, chat and
  filter logic with a stubbed database. Run the steps above before relying on it.
- Field mapping follows the dump README (`category, subcategory, difficulty, tournament, year, round,
  num, question, answer, type`); confirm the file and fields with `--inspect`.
- The answer checker approximates Protobowl's matcher; there is no challenge/override UI.
- Not copied from Protobowl: bookmarks, the chat bot, single-player offline mode, and persistent
  per-player stats across sessions. Reading speed is a constant per-word rate with longer pauses at
  punctuation, not Protobowl's exact timing model.
- Rooms live in one Node process's memory (scaling out needs the Socket.IO Redis adapter plus sticky
  sessions). No auth. Mesh voice is comfortable to ~6–8 people; beyond that use an SFU such as Mediasoup.
