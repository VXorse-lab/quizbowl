import { pool } from './db.js';

export const DEFAULT_FILTER = Object.freeze({
  categories: [], // empty = every category
  excludedSubcategories: [],
  difficulties: [], // empty = every difficulty
});

const MAX_ITEMS = 100;
const MAX_LEN = 80;

const cleanList = (v) =>
  Array.isArray(v)
    ? [...new Set(v.filter((x) => typeof x === 'string').map((x) => x.slice(0, MAX_LEN)))].slice(0, MAX_ITEMS)
    : [];

/** Never trust a client-supplied filter: coerce to the exact shape we expect. */
export function sanitizeFilter(input) {
  const f = input && typeof input === 'object' ? input : {};
  return {
    categories: cleanList(f.categories),
    excludedSubcategories: cleanList(f.excludedSubcategories),
    difficulties: cleanList(f.difficulties),
  };
}

/**
 * Build the WHERE clause:
 *   category IN (selected) AND subcategory NOT IN (excluded) AND difficulty IN (selected)
 * All values are bound parameters, never interpolated.
 */
export function buildWhere(filter, seenIds = []) {
  const clauses = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    clauses.push(sql.replace('$$', `$${params.length}`));
  };
  if (filter.categories.length) add('category = ANY($$::text[])', filter.categories);
  if (filter.excludedSubcategories.length) add('subcategory <> ALL($$::text[])', filter.excludedSubcategories);
  if (filter.difficulties.length) add('difficulty = ANY($$::text[])', filter.difficulties);
  if (seenIds.length) add('id <> ALL($$::bigint[])', seenIds);
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

/**
 * Draw random questions that satisfy the filter. This runs on the server, so
 * excluded questions never reach any client.
 */
export async function drawQuestions(filter, seenIds = [], n = 20) {
  const { where, params } = buildWhere(filter, seenIds);
  params.push(n);
  const { rows } = await pool.query(
    `SELECT id, category, subcategory, difficulty, question, answer, tournament, year, round, num
       FROM questions ${where}
      ORDER BY random()
      LIMIT $${params.length}`,
    params,
  );
  return rows;
}

let subjectCache = { at: 0, value: null };
let inflight = null;

async function buildSubjectTree() {
  const { rows } = await pool.query(
    `SELECT category, subcategory, count(*)::int AS n FROM questions GROUP BY 1, 2 ORDER BY 1, 2`,
  );
  const byCat = new Map();
  for (const r of rows) {
    if (!byCat.has(r.category)) byCat.set(r.category, { name: r.category, count: 0, subcategories: [] });
    const c = byCat.get(r.category);
    c.count += r.n;
    if (r.subcategory) c.subcategories.push({ name: r.subcategory, count: r.n });
  }
  const diff = await pool.query(
    `SELECT difficulty AS name, count(*)::int AS count FROM questions WHERE difficulty <> '' GROUP BY 1 ORDER BY 2 DESC`,
  );
  return { categories: [...byCat.values()].filter((c) => c.name), difficulties: diff.rows };
}

/** Category -> subcategory tree with counts, for the Subject Filter UI. Cached 5 minutes; concurrent calls share one query. */
export async function getSubjectTree() {
  if (subjectCache.value && Date.now() - subjectCache.at < 5 * 60_000) return subjectCache.value;
  if (!inflight) {
    inflight = buildSubjectTree()
      .then((value) => {
        if (value.categories.length) subjectCache = { at: Date.now(), value };
        return value;
      })
      .finally(() => { inflight = null; });
  }
  return inflight;
}
