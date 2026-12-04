import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { FloatingSurface } from './floating-surface';
import { useAnchoredSurface } from './use-anchored-surface';

export type ContextMenuItem = { id: string; label: string; onSelect: () => void };

type ContextMenuProps = {
  children: ReactNode;
  label: string;
  items: ContextMenuItem[];
};

export function ContextMenu({ children, label, items }: ContextMenuProps) {
  const { open, setOpen, referenceRef, floatingRef, floatingStyles } =
    useAnchoredSurface();

  return (
    <View style={styles.root}>
      <View ref={referenceRef} collapsable={false}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onLongPress={() => setOpen(!open)}
          onPress={() => setOpen(!open)}
          delayLongPress={350}
          style={[styles.trigger, open && styles.triggerOpen]}
        >
          {children}
        </Pressable>
      </View>
      {open ? (
        <View ref={floatingRef} style={floatingStyles}>
          <FloatingSurface label={label}>
            {items.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="menuitem"
                onPress={() => {
                  item.onSelect();
                  setOpen(false);
                }}
                style={styles.item}
              >
                <Text style={styles.itemLabel}>{item.label}</Text>
              </Pressable>
            ))}
          </FloatingSurface>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: { position: 'relative', zIndex: 1 },
  trigger: { borderRadius: theme.radius.md },
  triggerOpen: { backgroundColor: theme.colors.surfaceSelected },
  item: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.radius.sm,
  },
  itemLabel: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.md,
    lineHeight: theme.lineHeight.md,
  },
}));
