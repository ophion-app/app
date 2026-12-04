import { reatomComponent, useWrap } from '@reatom/react';
import { useState } from 'react';
import { Link } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native-unistyles';
import { MoreHorizontal } from 'lucide-react-native';
import { withUnistyles } from 'react-native-unistyles';
import { catalog } from '@/api/catalog';
import { appearance } from '@/appearance/store';
import {
  Alert,
  Checkbox,
  Combobox,
  ContextMenu,
  DropdownMenu,
} from '@/components/ui';
import { reatomHome } from '@/view-models/home-view-model';
import { THEME_OPTIONS } from '@/styles/theme';
import { controlGeometry } from '@/components/ui/control-size';

const ThemedMore = withUnistyles(MoreHorizontal, (theme) => ({
  color: theme.colors.foregroundMuted,
}));

const HomeScreen = reatomComponent(function HomeScreen() {
  const [model] = useState(reatomHome);
  const items = model.items();
  const completed = model.completed();
  const { data, isPending, isRejected } = catalog.status();
  const preference = appearance.preference();
  const selectTheme = useWrap(appearance.select);
  const setFilter = useWrap(model.filter.set);
  const toggleCompleted = useWrap(model.completed.toggle);
  const appearanceLabel =
    THEME_OPTIONS.find((option) => option.name === preference)?.label ?? 'System';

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

            <Text style={styles.sectionTitle}>{data?.course ?? 'Course'}</Text>
            <Combobox
              label="Find a topic"
              placeholder="Search topics"
              value={model.filter()}
              options={model.suggestions()}
              onValueChange={setFilter}
              onSelect={(option) => setFilter(option.label)}
              emptyLabel="No topic matches that search"
            />

            {isRejected ? (
              <Alert title="The course catalog did not load" variant="danger">
                Check the bundled course content and reload the app.
              </Alert>
            ) : null}

            {isPending ? (
              <Text style={styles.muted}>Loading your plan…</Text>
            ) : null}

            <View style={styles.list}>
              {items.map((item) => (
                <View key={item.id} style={styles.row}>
                  <View style={styles.rowMain}>
                    <Checkbox
                      label={item.title}
                      description={item.note}
                      checked={completed.has(item.id)}
                      onChange={() => toggleCompleted(item.id)}
                    />
                  </View>
                  <ContextMenu
                    label={`Actions for ${item.title}`}
                    items={[
                      {
                        id: 'toggle',
                        label: completed.has(item.id) ? 'Mark as not done' : 'Mark as done',
                        onSelect: () => toggleCompleted(item.id),
                      },
                    ]}
                  >
                    <View style={styles.more}>
                      <ThemedMore size={18} />
                    </View>
                  </ContextMenu>
                </View>
              ))}
              {!isPending && items.length === 0 ? (
                <Text style={styles.muted}>Nothing matches that search.</Text>
              ) : null}
            </View>

            <View style={styles.links}>
              <Link href="/practice" style={styles.link}>
                How practice works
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

export default HomeScreen;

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
  sectionTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.lg,
    lineHeight: theme.lineHeight.lg,
    fontWeight: '600',
  },
  list: { gap: theme.spacing[1] },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing[2] },
  rowMain: { flex: 1 },
  more: {
    width: controlGeometry.md.height,
    height: controlGeometry.md.height,
    alignItems: 'center',
    justifyContent: 'center',
  },
  muted: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: theme.lineHeight.sm,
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
