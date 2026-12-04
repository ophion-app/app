import { Check, ChevronDown } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';
import { StyleSheet, withUnistyles } from 'react-native-unistyles';
import type { ControlSize } from './control-size';
import { controlGeometry } from './control-size';
import { FloatingSurface } from './floating-surface';
import { useAnchoredSurface } from './use-anchored-surface';

const ThemedChevronDown = withUnistyles(ChevronDown, (theme) => ({
  color: theme.colors.foregroundMuted,
}));
const ThemedCheck = withUnistyles(Check, (theme) => ({ color: theme.colors.primary }));

export type MenuItem = {
  id: string;
  label: string;
  selected?: boolean;
  onSelect: () => void;
};

type DropdownMenuProps = {
  label: string;
  triggerLabel: string;
  items: MenuItem[];
  size?: ControlSize;
};

export function DropdownMenu({
  label,
  triggerLabel,
  items,
  size = 'md',
}: DropdownMenuProps) {
  const { open, setOpen, referenceRef, floatingRef, floatingStyles } =
    useAnchoredSurface();
  const sizeStyle = { sm: styles.sm, md: styles.md, lg: styles.lg }[size];
  const labelSizeStyle = {
    sm: styles.triggerLabelSm,
    md: styles.triggerLabelMd,
    lg: styles.triggerLabelLg,
  }[size];

  return (
    <View style={styles.root}>
      <View ref={referenceRef} collapsable={false}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={[styles.trigger, sizeStyle]}
        >
          <Text style={[styles.triggerLabel, labelSizeStyle]}>{triggerLabel}</Text>
          <ThemedChevronDown size={controlGeometry[size].iconSize} />
        </Pressable>
      </View>
      {open ? (
        <View ref={floatingRef} style={floatingStyles}>
          <FloatingSurface label={label}>
            {items.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="menuitem"
                accessibilityState={{ selected: item.selected }}
                onPress={() => {
                  item.onSelect();
                  setOpen(false);
                }}
                style={[styles.item, item.selected === true && styles.itemSelected]}
              >
                <Text style={styles.itemLabel}>{item.label}</Text>
                {item.selected ? <ThemedCheck size={16} /> : null}
              </Pressable>
            ))}
          </FloatingSurface>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: { position: 'relative', zIndex: 2 },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
  },
  sm: { height: controlGeometry.sm.height },
  md: { height: controlGeometry.md.height },
  lg: { height: controlGeometry.lg.height },
  triggerLabel: { color: theme.colors.foreground },
  triggerLabelSm: { fontSize: controlGeometry.sm.fontSize },
  triggerLabelMd: { fontSize: controlGeometry.md.fontSize },
  triggerLabelLg: { fontSize: controlGeometry.lg.fontSize },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing[3],
    minHeight: 36,
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.radius.sm,
  },
  itemSelected: { backgroundColor: theme.colors.surfaceSelected },
  itemLabel: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.md,
    lineHeight: theme.lineHeight.md,
  },
}));
