import { action, atom } from '@reatom/core';
import { UnistylesRuntime } from 'react-native-unistyles';
import type { ThemePreference } from '@/styles/theme';

const preference = atom<ThemePreference>('system', 'appearance.preference');

const select = action((next: ThemePreference) => {
  preference.set(next);
  UnistylesRuntime.setAdaptiveThemes(next === 'system');
  if (next !== 'system') UnistylesRuntime.setTheme(next);
}, 'appearance.select');

export const appearance = { preference, select };
