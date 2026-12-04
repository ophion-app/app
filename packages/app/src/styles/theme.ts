import { highlightThemes } from '@ophion/highlight';
import { deriveSurfaceStates } from './derive-colors';

export type ColorScheme = 'light' | 'dark';
export type NeutralPalette = 'zinc' | 'gray';
export type AccentPalette = 'blue' | 'green' | 'red' | 'violet' | 'amber';

type Neutral = {
  background: string;
  surface0: string;
  surface1: string;
  surface2: string;
  foreground: string;
  foregroundMuted: string;
  border: string;
  input: string;
  overlay: string;
};

type Accent = {
  primary: string;
  primaryForeground: string;
  destructive: string;
  destructiveForeground: string;
  positive: string;
  warning: string;
  info: string;
};

const neutrals: Record<NeutralPalette, Record<ColorScheme, Neutral>> = {
  zinc: {
    light: {
      background: '#ffffff',
      surface0: '#fafafa',
      surface1: '#f4f4f5',
      surface2: '#e4e4e7',
      foreground: '#18181b',
      foregroundMuted: '#52525b',
      border: '#e4e4e7',
      input: '#d4d4d8',
      overlay: 'rgba(9, 9, 11, 0.5)',
    },
    dark: {
      background: '#09090b',
      surface0: '#18181b',
      surface1: '#27272a',
      surface2: '#3f3f46',
      foreground: '#fafafa',
      foregroundMuted: '#a1a1aa',
      border: '#27272a',
      input: '#3f3f46',
      overlay: 'rgba(0, 0, 0, 0.6)',
    },
  },
  gray: {
    light: {
      background: '#ffffff',
      surface0: '#f9fafb',
      surface1: '#f3f4f6',
      surface2: '#e5e7eb',
      foreground: '#111827',
      foregroundMuted: '#4b5563',
      border: '#e5e7eb',
      input: '#d1d5db',
      overlay: 'rgba(17, 24, 39, 0.5)',
    },
    dark: {
      background: '#0b0d10',
      surface0: '#16181d',
      surface1: '#1f2229',
      surface2: '#2a2e36',
      foreground: '#f9fafb',
      foregroundMuted: '#9ca3af',
      border: '#1f2229',
      input: '#2a2e36',
      overlay: 'rgba(0, 0, 0, 0.6)',
    },
  },
};

const accents: Record<AccentPalette, Accent> = {
  blue: {
    primary: '#1d4ed8',
    primaryForeground: '#ffffff',
    destructive: '#b91c1c',
    destructiveForeground: '#ffffff',
    positive: '#15803d',
    warning: '#b45309',
    info: '#1d4ed8',
  },
  green: {
    primary: '#15803d',
    primaryForeground: '#ffffff',
    destructive: '#b91c1c',
    destructiveForeground: '#ffffff',
    positive: '#15803d',
    warning: '#b45309',
    info: '#1d4ed8',
  },
  red: {
    primary: '#b91c1c',
    primaryForeground: '#ffffff',
    destructive: '#b91c1c',
    destructiveForeground: '#ffffff',
    positive: '#15803d',
    warning: '#b45309',
    info: '#1d4ed8',
  },
  violet: {
    primary: '#6d28d9',
    primaryForeground: '#ffffff',
    destructive: '#b91c1c',
    destructiveForeground: '#ffffff',
    positive: '#15803d',
    warning: '#b45309',
    info: '#1d4ed8',
  },
  amber: {
    primary: '#92400e',
    primaryForeground: '#ffffff',
    destructive: '#b91c1c',
    destructiveForeground: '#ffffff',
    positive: '#15803d',
    warning: '#b45309',
    info: '#1d4ed8',
  },
};

export type Theme = {
  scheme: ColorScheme;
  colors: Neutral &
    Accent & {
      surfaceHover: string;
      surfaceSelected: string;
      surfacePressed: string;
      primaryHover: string;
      ring: string;
      code: (typeof highlightThemes)[ColorScheme];
    };
  spacing: typeof spacing;
  fontFamily: typeof fontFamily;
  fontSize: typeof fontSize;
  lineHeight: typeof lineHeight;
  radius: typeof radius;
  iconSize: typeof iconSize;
  contentMaxWidth: number;
};

const spacing = {
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
  16: 64,
} as const;

const fontFamily = {
  ui: 'ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
} as const;

const fontSize = { xs: 12, sm: 13, md: 14, lg: 16, xl: 20, xxl: 24 } as const;
const lineHeight = { xs: 16, sm: 18, md: 20, lg: 24, xl: 28, xxl: 32 } as const;
const radius = { none: 0, sm: 6, md: 8, lg: 12, full: 9999 } as const;
const iconSize = { sm: 16, md: 18, lg: 20 } as const;

const buildTheme = (
  scheme: ColorScheme,
  neutralName: NeutralPalette,
  accentName: AccentPalette,
): Theme => {
  const neutral = neutrals[neutralName][scheme];
  const accent = accents[accentName];
  const states = deriveSurfaceStates(neutral);
  return {
    scheme,
    colors: {
      ...neutral,
      ...states,
      ...accent,
      primaryHover: '#1e40af',
      ring: accent.primary,
      code: highlightThemes[scheme],
    },
    spacing,
    fontFamily,
    fontSize,
    lineHeight,
    radius,
    iconSize,
    contentMaxWidth: 768,
  };
};

export const lightTheme = buildTheme('light', 'zinc', 'blue');
export const darkTheme = buildTheme('dark', 'zinc', 'blue');

export const REGISTERED_THEMES = {
  light: lightTheme,
  dark: darkTheme,
};

export type ThemeName = keyof typeof REGISTERED_THEMES;

export const THEME_OPTIONS = [
  { name: 'system', label: 'System' },
  { name: 'light', label: 'Light' },
  { name: 'dark', label: 'Dark' },
] as const;

export type ThemePreference = (typeof THEME_OPTIONS)[number]['name'];

export const isThemePreference = (value: string): value is ThemePreference =>
  THEME_OPTIONS.some((option) => option.name === value);
