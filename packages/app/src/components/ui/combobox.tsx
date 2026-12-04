import { ChevronsUpDown } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { StyleSheet, withUnistyles } from 'react-native-unistyles';
import { FloatingSurface } from './floating-surface';
import { useAnchoredSurface } from './use-anchored-surface';

const ThemedChevrons = withUnistyles(ChevronsUpDown, (theme) => ({
  color: theme.colors.foregroundMuted,
}));

const ThemedTextInput = withUnistyles(TextInput, (theme) => ({
  placeholderTextColor: theme.colors.foregroundMuted,
}));

export type ComboboxOption = { id: string; label: string };

type ComboboxProps = {
  label: string;
  placeholder: string;
  value: string;
  options: ComboboxOption[];
  onValueChange: (value: string) => void;
  onSelect: (option: ComboboxOption) => void;
  emptyLabel?: string;
};

export function Combobox({
  label,
  placeholder,
  value,
  options,
  onValueChange,
  onSelect,
  emptyLabel = 'No matches',
}: ComboboxProps) {
  const { open, setOpen, referenceRef, floatingRef, floatingStyles } =
    useAnchoredSurface();
  const [highlighted, setHighlighted] = useState(0);

  const choose = (option: ComboboxOption) => {
    onSelect(option);
    onValueChange(option.label);
    setOpen(false);
  };

  return (
    <View style={styles.root}>
      <View ref={referenceRef} collapsable={false}>
        <View style={[styles.field, open && styles.fieldFocused]}>
          <ThemedTextInput
            accessibilityLabel={label}
            placeholder={placeholder}
            value={value}
            onChangeText={(text) => {
              onValueChange(text);
              setHighlighted(0);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyPress={(event) => {
              const { key } = event.nativeEvent;
              if (key === 'ArrowDown') {
                setHighlighted((current) => Math.min(current + 1, options.length - 1));
                return;
              }
              if (key === 'ArrowUp') {
                setHighlighted((current) => Math.max(current - 1, 0));
                return;
              }
              if (key === 'Escape') {
                setOpen(false);
                return;
              }
              if (key === 'Enter' && options[highlighted]) {
                choose(options[highlighted]);
              }
            }}
            style={styles.input}
          />
          <ThemedChevrons size={16} />
        </View>
      </View>
      {open ? (
        <View ref={floatingRef} style={floatingStyles}>
          <FloatingSurface label={label}>
            {options.length === 0 ? (
              <Text style={styles.empty}>{emptyLabel}</Text>
            ) : (
              options.map((option, index) => (
                <Pressable
                  key={option.id}
                  accessibilityRole="menuitem"
                  accessibilityState={{ selected: index === highlighted }}
                  onPress={() => choose(option)}
                  style={[styles.option, index === highlighted && styles.optionHighlighted]}
                >
                  <Text style={styles.optionLabel}>{option.label}</Text>
                </Pressable>
              ))
            )}
          </FloatingSurface>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: { position: 'relative', zIndex: 2 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[2],
    height: 40,
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.input,
    backgroundColor: theme.colors.surface0,
  },
  fieldFocused: { borderColor: theme.colors.ring },
  input: {
    flex: 1,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.md,
    lineHeight: theme.lineHeight.md,
    paddingVertical: 0,
  },
  empty: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
  },
  option: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.radius.sm,
  },
  optionHighlighted: { backgroundColor: theme.colors.surfaceSelected },
  optionLabel: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.md,
    lineHeight: theme.lineHeight.md,
  },
}));
