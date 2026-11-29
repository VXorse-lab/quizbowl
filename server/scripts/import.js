#!/usr/bin/env node
// Usage:
//   node scripts/import.js <dump.json.xz|.jsonl|.gz> [--reset] [--inspect]
//
//   --inspect  print sample records + field frequencies and exit (no DB needed)
//   --reset    TRUNCATE the questions table first
import { pool, ensureSchema, waitForDb, questionCount } from '../src/db.js';
import { importDump, inspectDump } from '../src/importer.js';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) {
  console.error('Usage: node scripts/import.js <dump file> [--reset] [--inspect]');
  process.exit(1);
}

if (args.includes('--inspect')) {
  await inspectDump(file);
  process.exit(0);
}

await waitForDb();
await ensureSchema();
console.log(`Importing ${file} ...`);
const t0 = Date.now();
const stats = await importDump(pool, file, { reset: args.includes('--reset') });
console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`, stats);
console.log(`Questions now in database: ${await questionCount()}`);
await pool.end();
