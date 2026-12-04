import { Pressable, Text } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { controlGeometry, type ControlSize } from './control-size';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';

type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ControlSize;
  disabled?: boolean;
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  disabled = false,
}: ButtonProps) {
  const variantStyle = {
    primary: styles.primary,
    secondary: styles.secondary,
    ghost: styles.ghost,
    destructive: styles.destructive,
  }[variant];
  const labelVariantStyle = {
    primary: styles.labelPrimary,
    secondary: styles.labelSecondary,
    ghost: styles.labelGhost,
    destructive: styles.labelDestructive,
  }[variant];
  const sizeStyle = { sm: styles.sm, md: styles.md, lg: styles.lg }[size];
  const labelSizeStyle = { sm: styles.labelSm, md: styles.labelMd, lg: styles.labelLg }[size];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.base, variantStyle, sizeStyle, disabled && styles.disabled]}
    >
      <Text style={[styles.label, labelVariantStyle, labelSizeStyle]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create((theme) => ({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  primary: { backgroundColor: theme.colors.primary },
  secondary: { backgroundColor: theme.colors.surface0, borderColor: theme.colors.border },
  ghost: { backgroundColor: 'transparent' },
  destructive: { backgroundColor: theme.colors.destructive },
  disabled: { opacity: 0.5 },
  sm: {
    height: controlGeometry.sm.height,
    paddingHorizontal: controlGeometry.sm.paddingX,
    gap: controlGeometry.sm.gap,
  },
  md: {
    height: controlGeometry.md.height,
    paddingHorizontal: controlGeometry.md.paddingX,
    gap: controlGeometry.md.gap,
  },
  lg: {
    height: controlGeometry.lg.height,
    paddingHorizontal: controlGeometry.lg.paddingX,
    gap: controlGeometry.lg.gap,
  },
  label: { fontWeight: '600' },
  labelPrimary: { color: theme.colors.primaryForeground },
  labelSecondary: { color: theme.colors.foreground },
  labelGhost: { color: theme.colors.foreground },
  labelDestructive: { color: theme.colors.destructiveForeground },
  labelSm: { fontSize: controlGeometry.sm.fontSize },
  labelMd: { fontSize: controlGeometry.md.fontSize },
  labelLg: { fontSize: controlGeometry.lg.fontSize },
}));
