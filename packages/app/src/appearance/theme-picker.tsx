import { reatomComponent, useWrap } from '@reatom/react';
import { Pressable, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { THEME_OPTIONS, darkTheme, lightTheme, type ThemePreference } from '@/styles/theme';
import { appearance } from './store';

const previews: Record<ThemePreference, { background: string; surface: string; text: string }> = {
  system: {
    background: lightTheme.colors.background,
    surface: darkTheme.colors.background,
    text: lightTheme.colors.foreground,
  },
  light: {
    background: lightTheme.colors.background,
    surface: lightTheme.colors.surface1,
    text: lightTheme.colors.foreground,
  },
  dark: {
    background: darkTheme.colors.background,
    surface: darkTheme.colors.surface1,
    text: darkTheme.colors.foreground,
  },
};

export const ThemePicker = reatomComponent(function ThemePicker() {
  const preference = appearance.preference();
  const selectTheme = useWrap(appearance.select);

  return (
    <View accessibilityRole="radiogroup" style={styles.grid}>
      {THEME_OPTIONS.map((option) => {
        const selected = preference === option.name;
        const preview = previews[option.name];
        return (
          <Pressable
            key={option.name}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={option.label}
            onPress={() => selectTheme(option.name)}
            style={[styles.tile, selected && styles.tileSelected]}
          >
            <View
              style={[
                styles.preview,
                { backgroundColor: preview.background },
              ]}
            >
              <View style={[styles.previewBar, { backgroundColor: preview.surface }]} />
              <View style={[styles.previewLine, { backgroundColor: preview.text }]} />
              <View style={[styles.previewLine, { backgroundColor: preview.text, opacity: 0.4 }]} />
            </View>
            <View style={styles.caption}>
              <Text style={styles.label}>{option.label}</Text>
              {selected ? <Text style={styles.current}>Current</Text> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing[3],
  },
  tile: {
    flexGrow: 1,
    flexBasis: { xs: '100%', sm: '30%' },
    overflow: 'hidden',
    borderRadius: theme.radius.lg,
    borderWidth: 2,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
  },
  tileSelected: { borderColor: theme.colors.primary },
  preview: {
    aspectRatio: 16 / 9,
    padding: theme.spacing[3],
    gap: theme.spacing[2],
  },
  previewBar: {
    height: 10,
    width: '45%',
    borderRadius: theme.radius.sm,
  },
  previewLine: {
    height: 6,
    borderRadius: theme.radius.sm,
  },
  caption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  label: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.md,
    fontWeight: '600',
  },
  current: {
    color: theme.colors.primary,
    fontSize: theme.fontSize.xs,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
}));
