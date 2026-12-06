import { reatomComponent, useWrap } from '@reatom/react';
import { Link } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native-unistyles';
import { appearance, THEME_OPTIONS } from '@/shared/theme';
import { DropdownMenu } from '@/shared/ui';

export const HomeScreen = reatomComponent(function HomeScreen() {
  const preference = appearance.preference();
  const selectTheme = useWrap(appearance.select);
  const appearanceLabel = THEME_OPTIONS.find(
    (option) => option.name === preference,
  )?.label ?? 'System';

  return (
    <SafeAreaView style={{ flex: 1 }}>
      <View style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <View style={styles.container}>
            <View style={styles.header}>
              <View style={styles.heading}>
                <Text style={styles.eyebrow}>ophion</Text>
                <Text style={styles.title}>Today</Text>
              </View>
              <DropdownMenu
                label="Appearance"
                triggerLabel={appearanceLabel}
                items={THEME_OPTIONS.map(({ name, label }) => ({
                  id: name,
                  label,
                  selected: name === preference,
                  onSelect: () => selectTheme(name),
                }))}
              />
            </View>

            <View style={styles.links}>
              <Link href="/practice" style={styles.link}>
                Курсы
              </Link>
              <Link href="/settings" style={styles.link}>
                Appearance settings
              </Link>
            </View>
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
});

const styles = StyleSheet.create((theme) => ({
  safe: { flex: 1, backgroundColor: theme.colors.background },
  scroll: { flexGrow: 1, padding: theme.spacing[4] },
  container: {
    width: '100%',
    maxWidth: theme.contentMaxWidth,
    marginHorizontal: 'auto',
    gap: theme.spacing[4],
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing[3],
    flexWrap: 'wrap',
  },
  heading: { gap: theme.spacing[1] },
  eyebrow: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.xs,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
  },
  title: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.xxl,
    lineHeight: theme.lineHeight.xxl,
    fontWeight: '700',
  },
  links: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing[4],
    paddingTop: theme.spacing[2],
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  link: {
    color: theme.colors.primary,
    fontSize: theme.fontSize.md,
    paddingVertical: theme.spacing[2],
  },
}));
