import React, { useEffect, useState } from 'react';

const THEMES = [
  { id: 'kente', label: 'Kente' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

export default function ThemeSwitcher() {
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('quizbowl-theme') || 'kente';
    } catch {
      return 'kente';
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('quizbowl-theme', theme);
    } catch {
      // ignore storage errors in restricted contexts
    }
  }, [theme]);

  return (
    <div className="theme-switcher" role="group" aria-label="Theme switcher">
      {THEMES.map((t) => (
        <button
          key={t.id}
          type="button"
          className={theme === t.id ? 'theme-btn active' : 'theme-btn'}
          aria-pressed={theme === t.id}
          onClick={() => setTheme(t.id)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
