import pg from 'pg';
import { readFile } from 'node:fs/promises';

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://quiz:quiz@localhost:5432/quiz',
  max: 10,
});

export async function ensureSchema() {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await pool.query(sql);
}

export async function questionCount() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM questions');
  return rows[0].n;
}

/** Retry until Postgres accepts connections (useful when containers start together). */
export async function waitForDb(attempts = 30, delayMs = 1000) {
  for (let i = 0; i < attempts; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (i === attempts - 1) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
