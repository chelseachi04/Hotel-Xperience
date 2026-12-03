import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import './ThemeToggle.css';

export default function ThemeToggle({ variant = 'icon', className = '' }) {
  const { isDark, toggleTheme } = useTheme();
  const label = isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode';

  if (variant === 'row') {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        className={`hx-theme-toggle hx-theme-toggle--row ${className}`.trim()}
        aria-label={label}
        aria-pressed={isDark}
        title={label}
      >
        <span className="hx-theme-toggle__icon">
          {isDark ? <Sun size={17} /> : <Moon size={17} />}
        </span>
        <span className="hx-theme-toggle__text">
          <strong>{isDark ? 'Dark Mode' : 'Light Mode'}</strong>
          <small>{isDark ? 'Tap to switch to Light Mode' : 'Tap to switch to Dark Mode'}</small>
        </span>
        <span className={`hx-theme-toggle__pill ${isDark ? 'hx-theme-toggle__pill--dark' : ''}`}>
          {isDark ? 'Dark' : 'Light'}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className={`hx-theme-toggle hx-theme-toggle--icon ${className}`.trim()}
      aria-label={label}
      aria-pressed={isDark}
      title={label}
    >
      {isDark ? <Sun size={18} strokeWidth={1.9} /> : <Moon size={18} strokeWidth={1.9} />}
    </button>
  );
}
