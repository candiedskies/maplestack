import { useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { getTheme, saveTheme, type Theme } from '../lib/theme';

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => getTheme());
  const nextTheme: Theme = theme === 'dark' ? 'light' : 'dark';
  const label =
    nextTheme === 'dark' ? 'Switch to dark mode' : 'Switch to light mode';

  function toggleTheme() {
    saveTheme(nextTheme);
    setTheme(nextTheme);
  }

  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={toggleTheme}
      aria-label="Dark mode"
      title={label}
      aria-pressed={theme === 'dark'}
    >
      {theme === 'dark' ? (
        <Sun size={17} strokeWidth={2.2} aria-hidden="true" />
      ) : (
        <Moon size={17} strokeWidth={2.2} aria-hidden="true" />
      )}
    </button>
  );
}
