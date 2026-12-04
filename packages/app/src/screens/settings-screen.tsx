import { Link } from 'expo-router';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native-unistyles';
import { ThemePicker } from '@/appearance/theme-picker';

export default function SettingsScreen() {
  return (
    <SafeAreaView style={{ flex: 1 }}>
      <View style={styles.safe}>
        <View style={styles.container}>
          <Text style={styles.title}>Appearance</Text>
          <Text style={styles.description}>
            The layout adapts to the window width. Colors follow the system unless you pick a
            theme here.
          </Text>
          <ThemePicker />
          <Link href="/" style={styles.link}>
            Back to today
          </Link>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create((theme) => ({
  safe: { flex: 1, backgroundColor: theme.colors.background },
  container: {
    width: '100%',
    maxWidth: theme.contentMaxWidth,
    marginHorizontal: 'auto',
    padding: theme.spacing[4],
    gap: theme.spacing[4],
  },
  title: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.xl,
    lineHeight: theme.lineHeight.xl,
    fontWeight: '700',
  },
  description: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.md,
    lineHeight: theme.lineHeight.md,
  },
  link: {
    color: theme.colors.primary,
    fontSize: theme.fontSize.md,
    paddingVertical: theme.spacing[2],
  },
}));
