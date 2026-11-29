import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { extname } from 'node:path';

const BATCH = 1000;

/**
 * Returns a readable stream of the decompressed bytes for .json.xz, .json.gz,
 * .jsonl or .json files. xz has no built-in Node decoder, so we stream through
 * the system `xz` binary (apt: xz-utils). Nothing is ever loaded fully into memory.
 */
function openDump(path) {
  const ext = extname(path).toLowerCase();
  if (ext === '.xz') {
    const child = spawn('xz', ['-dc', path], { stdio: ['ignore', 'pipe', 'inherit'] });
    child.on('error', (e) => {
      child.stdout.destroy(new Error(`Could not run "xz" (${e.message}). Install xz-utils.`));
    });
    return child.stdout;
  }
  if (ext === '.gz') return createReadStream(path).pipe(createGunzip());
  return createReadStream(path);
}

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Map one raw Protobowl record onto our row shape. Returns null if unusable. */
export function normalizeRecord(o) {
  const question = str(o.question);
  const answer = str(o.answer);
  if (!question || !answer) return null;
  const year = Number.parseInt(o.year, 10);
  return {
    fingerprint: createHash('md5').update(question).update('\u0000').update(answer).digest('hex'),
    category: str(o.category),
    subcategory: str(o.subcategory),
    difficulty: str(o.difficulty),
    question,
    answer,
    tournament: str(o.tournament),
    year: Number.isFinite(year) ? year : null,
    round: str(o.round),
    num: str(o.num),
  };
}

async function flush(pool, rows) {
  if (!rows.length) return 0;
  const col = (k) => rows.map((r) => r[k]);
  const res = await pool.query(
    `INSERT INTO questions
       (fingerprint, category, subcategory, difficulty, question, answer, tournament, year, round, num)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
                          $6::text[], $7::text[], $8::int[], $9::text[], $10::text[])
     ON CONFLICT (fingerprint) DO NOTHING`,
    [
      col('fingerprint'), col('category'), col('subcategory'), col('difficulty'), col('question'),
      col('answer'), col('tournament'), col('year'), col('round'), col('num'),
    ],
  );
  return res.rowCount;
}

/**
 * Stream a JSON Lines dump into Postgres.
 * Bad lines are counted and skipped, never fatal.
 */
export async function importDump(pool, path, { log = console.log, reset = false } = {}) {
  if (reset) await pool.query('TRUNCATE questions RESTART IDENTITY');
  const stats = { lines: 0, inserted: 0, skippedInvalid: 0, skippedBadJson: 0 };
  const rl = createInterface({ input: openDump(path), crlfDelay: Infinity });
  let batch = [];

  for await (const line of rl) {
    const text = line.trim();
    if (!text) continue;
    stats.lines++;
    let obj;
    try {
      obj = JSON.parse(text);
    } catch {
      stats.skippedBadJson++;
      continue;
    }
    // The dump has a `type` field that is "qb" for quizbowl; skip anything else if present.
    if (obj.type && obj.type !== 'qb') {
      stats.skippedInvalid++;
      continue;
    }
    const row = normalizeRecord(obj);
    if (!row) {
      stats.skippedInvalid++;
      continue;
    }
    batch.push(row);
    if (batch.length >= BATCH) {
      stats.inserted += await flush(pool, batch);
      batch = [];
      if (stats.lines % 20000 < BATCH) log(`  ...${stats.lines} lines read, ${stats.inserted} inserted`);
    }
  }
  stats.inserted += await flush(pool, batch);
  await pool.query('ANALYZE questions');
  return stats;
}

/** Print the first few raw records and field frequencies, to check the dump matches our mapping. */
export async function inspectDump(path, { sample = 3, scan = 2000, log = console.log } = {}) {
  const rl = createInterface({ input: openDump(path), crlfDelay: Infinity });
  const keyCounts = {};
  let n = 0;
  for await (const line of rl) {
    if (!line.trim()) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (n < sample) log(JSON.stringify(o, null, 2).slice(0, 1200));
    for (const k of Object.keys(o)) keyCounts[k] = (keyCounts[k] || 0) + 1;
    if (++n >= scan) break;
  }
  log(`\nField frequency over first ${n} records:`);
  for (const [k, c] of Object.entries(keyCounts).sort((a, b) => b[1] - a[1])) log(`  ${k.padEnd(16)} ${c}`);
  rl.close();
}
