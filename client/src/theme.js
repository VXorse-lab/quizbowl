// Theme choice is stored in the browser and applied as <html data-theme="...">.
export const THEMES = [
  { id: 'ghana', label: 'Ghana (dark)' },
  { id: 'white', label: 'White' },
  { id: 'blue', label: 'Blue (Protobowl style)' },
  { id: 'midnight', label: 'Midnight blue' },
];

const KEY = 'qb-theme';
const valid = (id) => THEMES.some((t) => t.id === id);

export function getTheme() {
  try {
    const v = localStorage.getItem(KEY);
    if (valid(v)) return v;
  } catch { /* storage can be blocked; fall back to the default */ }
  return 'ghana';
}

export function applyTheme(id) {
  const theme = valid(id) ? id : 'ghana';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(KEY, theme); } catch { /* ignore */ }
  return theme;
}

export const initTheme = () => applyTheme(getTheme());
