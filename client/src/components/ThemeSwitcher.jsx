import { useEffect, useState } from "react";

const THEMES = [
  { id: "ghana", label: "Ghana / Kente" },
  { id: "white", label: "Light" },
  { id: "blue", label: "Blue" },
  { id: "midnight", label: "Midnight / Dark" },
];

const STORAGE_KEY = "quizbowl-theme";

function applyTheme(theme) {
  const root = document.documentElement;
  if (!theme || theme === "ghana") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", theme);
  }
}

export default function ThemeSwitcher({ className = "" }) {
  const [theme, setTheme] = useState("ghana");

  useEffect(() => {
    const saved = window.localStorage.getItem(STORAGE_KEY) || "ghana";
    const valid = THEMES.some((t) => t.id === saved) ? saved : "ghana";
    setTheme(valid);
    applyTheme(valid);
  }, []);

  function handleSelect(nextTheme) {
    setTheme(nextTheme);
    applyTheme(nextTheme);
    try {
      window.localStorage.setItem(STORAGE_KEY, nextTheme);
    } catch {
      // ignore storage errors in restricted browsing modes
    }
  }

  return (
    <div className={`theme-switcher ${className}`.trim()} role="group" aria-label="Theme switcher">
      {THEMES.map((t) => (
        <button
          key={t.id}
          type="button"
          data-t={t.id}
          aria-label={t.label}
          aria-pressed={theme === t.id}
          title={t.label}
          className={`swatch ${theme === t.id ? "on" : ""}`}
          onClick={() => handleSelect(t.id)}
        />
      ))}
    </div>
  );
}
