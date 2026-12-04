import { Link } from 'expo-router';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native-unistyles';
import PracticeSurface from '@/components/practice-surface';

export default function PracticeScreen() {
  return (
    <SafeAreaView style={{ flex: 1 }}>
      <View style={styles.safe}>
        <View style={styles.container}>
          <Text style={styles.title}>Practice</Text>
          <Text style={styles.description}>
            The practice panel is a web surface. It renders the same way inside Electron and
            inside the app on iOS and Android.
          </Text>
          <PracticeSurface dom={{ scrollEnabled: false, matchContents: true }} />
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
