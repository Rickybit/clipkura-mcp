import { Monitor, Moon, Sun } from 'lucide-react';
import type { ThemePreference } from '../hooks/useTheme';

/** Sun / Monitor / Moon for light / system / dark. */
export function ThemeIcon({ pref, size }: { pref: ThemePreference; size: number }) {
  if (pref === 'light') return <Sun size={size} />;
  if (pref === 'system') return <Monitor size={size} />;
  return <Moon size={size} />;
}
