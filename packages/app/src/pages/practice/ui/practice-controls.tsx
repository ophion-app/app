import {
  useRef, useState, type ComponentProps, type ComponentRef, type ComponentType,
} from 'react';
import { Platform, Pressable, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import { withUnistyles } from 'react-native-unistyles';
import type { ChoiceOption } from '@ophion/learning';
import { styles } from './practice-styles';

type ButtonProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  selected?: boolean;
  ghost?: boolean;
  leading?: ComponentType<{ size: number; color?: string }>;
  trailing?: ComponentType<{ size: number; color?: string }>;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
};

function ButtonGlyph({ icon: Icon, color }: {
  icon: NonNullable<ButtonProps['leading']>;
  color?: string;
}) {
  return <Icon size={16} color={color} />;
}

const ButtonIcon = withUnistyles(ButtonGlyph, (theme) => ({ color: theme.colors.foreground }));
const PrimaryButtonIcon = withUnistyles(ButtonGlyph, (theme) => ({ color: theme.colors.primaryForeground }));

export function PracticeButton({
  label, onPress, disabled, primary, selected, ghost, leading, trailing, accessibilityLabel, style,
}: ButtonProps) {
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const Icon = primary ? PrimaryButtonIcon : ButtonIcon;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, selected }}
      aria-pressed={selected}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        ghost && styles.ghost,
        selected !== undefined && styles.segment,
        selected && styles.segmentSelected,
        primary && styles.primary,
        hovered && !disabled && (primary ? styles.primaryActive : styles.hover),
        pressed && (primary ? styles.primaryActive : styles.pressed),
        focused && styles.focused,
        disabled && styles.disabled,
        style,
      ]}
    >
      {leading && <Icon icon={leading} />}
      <Text style={[styles.labelButton, primary && styles.primaryLabel]}>{label}</Text>
      {trailing && <Icon icon={trailing} />}
    </Pressable>
  );
}

type ChoicesProps = {
  choices: readonly ChoiceOption[];
  value: string | undefined;
  onChange: (choiceId: string) => void;
  disabled?: boolean;
  label?: string;
};

type ChoiceKeyEvent = { key: string; preventDefault: () => void };

export function PracticeChoices({ choices, value, onChange, disabled = false, label = 'Варианты ответа' }: ChoicesProps) {
  const refs = useRef(new Map<string, ComponentRef<typeof Pressable>>());
  const [focused, setFocused] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const tabStop = value ?? choices[0]?.choiceId;

  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.stack}>
      {choices.map(({ choiceId, label }, index) => {
        const checked = value === choiceId;
        const keyboard = Platform.OS === 'web' ? {
          tabIndex: tabStop === choiceId ? 0 as const : -1 as const,
          onKeyDown: (event: ChoiceKeyEvent) => {
            if (disabled) return;
            if (event.key === ' ') {
              event.preventDefault();
              onChange(choiceId);
              return;
            }
            let step;
            switch (event.key) {
              case 'ArrowUp':
              case 'ArrowLeft': step = -1; break;
              case 'ArrowDown':
              case 'ArrowRight': step = 1; break;
              default: return;
            }
            event.preventDefault();
            const next = choices[(index + step + choices.length) % choices.length];
            refs.current.get(next.choiceId)?.focus();
            onChange(next.choiceId);
          },
        } : {};

        return (
          <Pressable
            key={choiceId}
            ref={(node) => {
              if (node) refs.current.set(choiceId, node);
              else refs.current.delete(choiceId);
            }}
            {...keyboard}
            accessibilityRole="radio"
            accessibilityState={{ checked, disabled }}
            accessibilityLabel={label}
            aria-checked={checked}
            aria-disabled={disabled}
            disabled={disabled}
            onPress={() => onChange(choiceId)}
            onFocus={() => setFocused(choiceId)}
            onBlur={() => setFocused(null)}
            onHoverIn={() => setHovered(choiceId)}
            onHoverOut={() => setHovered(null)}
            style={({ pressed }) => [
              styles.option,
              checked && styles.selected,
              hovered === choiceId && !checked && !disabled && styles.hover,
              pressed && styles.pressed,
              focused === choiceId && styles.focused,
              disabled && styles.disabled,
            ]}
          >
            <View style={styles.radio}>
              {checked && <View style={styles.radioDot} />}
            </View>
            <Text style={styles.optionText}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

type FieldProps = Pick<ComponentProps<typeof TextInput>,
  'value' | 'onChangeText' | 'secureTextEntry' | 'keyboardType' | 'multiline' | 'maxLength' |
  'autoCapitalize' | 'autoCorrect' | 'autoComplete'
> & {
  label: string;
  disabled?: boolean;
};

export function PracticeField({ label, disabled, ...input }: FieldProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.stack}>
      <Text style={styles.muted}>{label}</Text>
      <TextInput
        {...input}
        accessibilityLabel={label}
        editable={!disabled}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.input, input.multiline && styles.multiline, focused && styles.focused]}
      />
    </View>
  );
}
