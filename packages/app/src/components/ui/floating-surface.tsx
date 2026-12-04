import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

type FloatingSurfaceProps = {
  children: ReactNode;
  frameStyle?: StyleProp<ViewStyle>;
  label?: string;
};

export function FloatingSurface({ children, frameStyle, label }: FloatingSurfaceProps) {
  return (
    <View
      accessibilityLabel={label}
      style={[styles.surface, frameStyle]}
      testID="floating-surface"
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  surface: {
    position: 'absolute',
    minWidth: 200,
    padding: theme.spacing[1],
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    shadowColor: theme.colors.overlay,
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    zIndex: 10,
  },
}));
