import { StyleSheet } from 'react-native-unistyles';
import { REGISTERED_THEMES } from '@/shared/theme';

StyleSheet.configure({
  themes: REGISTERED_THEMES,
  breakpoints: { xs: 0, sm: 576, md: 600, lg: 992, xl: 1200 },
  settings: { adaptiveThemes: true },
});

type AppThemes = typeof REGISTERED_THEMES;

interface AppBreakpoints {
  xs: number;
  sm: number;
  md: number;
  lg: number;
  xl: number;
}

declare module 'react-native-unistyles' {
  export interface UnistylesThemes extends AppThemes {}
  export interface UnistylesBreakpoints extends AppBreakpoints {}
}
