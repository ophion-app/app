import { AlertTriangle, CheckCircle2, Info } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { StyleSheet, withUnistyles } from 'react-native-unistyles';

export type AlertVariant = 'info' | 'positive' | 'warning' | 'danger';

const ThemedInfo = withUnistyles(Info, (theme) => ({ color: theme.colors.info }));
const ThemedPositive = withUnistyles(CheckCircle2, (theme) => ({
  color: theme.colors.positive,
}));
const ThemedWarning = withUnistyles(AlertTriangle, (theme) => ({
  color: theme.colors.warning,
}));
const ThemedDanger = withUnistyles(AlertTriangle, (theme) => ({
  color: theme.colors.destructive,
}));

type AlertProps = {
  title: string;
  variant?: AlertVariant;
  children?: ReactNode;
};

export function Alert({ title, variant = 'info', children }: AlertProps) {
  const Icon = {
    info: ThemedInfo,
    positive: ThemedPositive,
    warning: ThemedWarning,
    danger: ThemedDanger,
  }[variant];
  const borderStyle = {
    info: styles.borderInfo,
    positive: styles.borderPositive,
    warning: styles.borderWarning,
    danger: styles.borderDanger,
  }[variant];

  return (
    <View style={[styles.container, borderStyle]} accessibilityRole="alert">
      <Icon size={18} style={styles.icon} />
      <View style={styles.body}>
        <Text style={styles.title}>{title}</Text>
        {children ? <Text style={styles.description}>{children}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: {
    flexDirection: 'row',
    gap: theme.spacing[3],
    padding: theme.spacing[3],
    borderRadius: theme.radius.md,
    borderWidth: 1,
    backgroundColor: theme.colors.surface0,
    borderColor: theme.colors.border,
  },
  borderInfo: { borderColor: theme.colors.info },
  borderPositive: { borderColor: theme.colors.positive },
  borderWarning: { borderColor: theme.colors.warning },
  borderDanger: { borderColor: theme.colors.destructive },
  icon: { marginTop: 1 },
  body: { flex: 1, gap: theme.spacing[1] },
  title: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.md,
    lineHeight: theme.lineHeight.md,
    fontWeight: '600',
  },
  description: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: theme.lineHeight.sm,
  },
}));
