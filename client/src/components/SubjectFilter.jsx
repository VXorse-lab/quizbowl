import React, { useEffect, useMemo, useState } from 'react';

const sameCI = (a, b) => a.toLowerCase() === b.toLowerCase();

/**
 * Subject Filter. Draft state is edited locally and sent with "Apply" so the room's
 * question queue is rebuilt once, not on every checkbox.
 *
 * Model (matches the server query):  category IN categories  AND  subcategory NOT IN excludedSubcategories
 */
export default function SubjectFilter({ tree, status = 'ready', error = '', onRetry, filter, onApply }) {
  const allCats = useMemo(() => tree?.categories?.map((c) => c.name) ?? [], [tree]);
  const [cats, setCats] = useState(new Set());
  const [excluded, setExcluded] = useState(new Set());
  const [diffs, setDiffs] = useState(new Set());
  const [open, setOpen] = useState({});

  // Sync the draft from the room's current filter (empty list on the server means "all").
  useEffect(() => {
    if (!tree || !filter) return;
    setCats(new Set(filter.categories.length ? filter.categories : allCats));
    setExcluded(new Set(filter.excludedSubcategories));
    setDiffs(new Set(filter.difficulties));
  }, [tree, filter, allCats]);

  if (!tree && status === 'loading') {
    return <p className="muted">Loading subjects… the server may be waking up, which can take up to a minute.</p>;
  }
  if (!tree) {
    return (
      <div className="error-box">
        <p className="error">Couldn’t load subjects: {error || 'no answer from the server'}.</p>
        <button type="button" onClick={onRetry}>Try again</button>
      </div>
    );
  }
  if (!tree.categories.length) return <p className="muted">No questions are in the database yet. Import the dump, then reload.</p>;

  const toggle = (set, setter, v) => {
    const n = new Set(set);
    n.has(v) ? n.delete(v) : n.add(v);
    setter(n);
  };

  const matching = tree.categories
    .filter((c) => cats.has(c.name))
    .reduce((sum, c) => sum + c.count - c.subcategories.filter((s) => excluded.has(s.name)).reduce((a, s) => a + s.count, 0), 0);

  /** Preset: Science on; Biology / Chemistry / Math stay active; Physics excluded. */
  const scienceNoPhysics = () => {
    const sci = tree.categories.find((c) => sameCI(c.name, 'Science'));
    if (!sci) return;
    const physics = sci.subcategories.filter((s) => sameCI(s.name, 'Physics')).map((s) => s.name);
    setCats(new Set([sci.name]));
    setExcluded(new Set(physics));
    setOpen({ [sci.name]: true });
  };

  const apply = () =>
    onApply({
      categories: cats.size === allCats.length ? [] : [...cats],
      excludedSubcategories: [...excluded],
      difficulties: diffs.size === tree.difficulties.length ? [] : [...diffs],
    });

  return (
    <div className="subject-filter">
      <div className="row between">
        <h3>Subject Filter</h3>
        <span className="muted small">≈ {matching.toLocaleString()} questions (before difficulty)</span>
      </div>

      <div className="row wrap gap">
        <button type="button" onClick={() => { setCats(new Set(allCats)); setExcluded(new Set()); }}>All subjects</button>
        <button type="button" onClick={scienceNoPhysics}>Science without Physics</button>
        <button type="button" onClick={() => setCats(new Set())}>Clear</button>
      </div>

      <ul className="cat-list">
        {tree.categories.map((c) => {
          const on = cats.has(c.name);
          return (
            <li key={c.name}>
              <div className="row between">
                <label className="check">
                  <input type="checkbox" checked={on} onChange={() => toggle(cats, setCats, c.name)} />
                  <b>{c.name}</b> <span className="muted small">{c.count.toLocaleString()}</span>
                </label>
                {c.subcategories.length > 0 && (
                  <button type="button" className="link" onClick={() => setOpen((o) => ({ ...o, [c.name]: !o[c.name] }))}>
                    {open[c.name] ? 'hide' : 'refine'}
                  </button>
                )}
              </div>
              {open[c.name] && (
                <div className="sub-grid">
                  {c.subcategories.map((s) => (
                    <label key={s.name} className={`check ${on ? '' : 'disabled'}`}>
                      <input type="checkbox" disabled={!on} checked={!excluded.has(s.name)} onChange={() => toggle(excluded, setExcluded, s.name)} />
                      {s.name} <span className="muted small">{s.count.toLocaleString()}</span>
                    </label>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="muted small">Unchecking a subcategory excludes that name everywhere it appears.</p>

      {tree.difficulties.length > 0 && (
        <>
          <h4>Difficulty</h4>
          <div className="row wrap gap">
            {tree.difficulties.map((d) => (
              <label key={d.name} className="check">
                <input type="checkbox" checked={diffs.size === 0 || diffs.has(d.name)} onChange={() => {
                  const base = diffs.size === 0 ? new Set(tree.difficulties.map((x) => x.name)) : new Set(diffs);
                  base.has(d.name) ? base.delete(d.name) : base.add(d.name);
                  setDiffs(base);
                }} />
                {d.name}
              </label>
            ))}
          </div>
        </>
      )}

      <button className="primary" type="button" disabled={cats.size === 0} onClick={apply}>Apply to room</button>
    </div>
  );
}
