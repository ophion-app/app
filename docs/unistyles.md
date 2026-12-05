# Styling with Unistyles

The app uses [Unistyles v3](https://www.unistyl.es/). Screens, layout, typography, and shared primitives are React Native views styled through Unistyles.

## Configure once

`src/app/styles/unistyles.ts` registers the two themes and the `xs`–`xl` breakpoints, with adaptive themes on. It is imported before Expo Router starts in `index.ts`. Changing a breakpoint or theme name there updates every screen.

## Style in one way

Use `StyleSheet.create((theme) => ({ ... }))`. The Babel plugin (`babel.config.js`) attaches style metadata so theme, breakpoint, and inset changes update tracked views through Unistyles, without a React re-render.

```tsx
const styles = StyleSheet.create((theme) => ({
  card: { padding: theme.spacing[4], backgroundColor: theme.colors.surface0 },
}));

<View style={styles.card} />;
```

## Two hard rules

**Never call `useUnistyles()`.** It subscribes a component to every runtime change and re-renders the subtree on each one. If a value is only used to build a `style` prop, use `StyleSheet.create` instead. If a third-party prop needs a theme value, wrap that leaf with `withUnistyles`.

**Never materialize styles at module scope.** Do not build arrays such as `const ROW = [styles.row, styles.rowBorder]`, cache style objects, or register one Unistyles style inside another `StyleSheet.create`. A module-level read can capture the theme that was active during import, and a flattened style loses its Unistyles metadata. Compose with array syntax at render time:

```tsx
<View style={[styles.row, styles.rowBorder]} />;
```

## Third-party props

Unistyles tracks the `style` prop of React Native components. Theme-dependent props on other components (`color` on an icon, `placeholderTextColor`, navigator options, sheet backgrounds) are React props, not styles. Wrap the leaf:

```tsx
const ThemedChevron = withUnistyles(ChevronDown, (theme) => ({
  color: theme.colors.foregroundMuted,
}));
```

That re-renders only the wrapped icon. Importing a concrete theme (`lightTheme`, `darkTheme`) is fine for static previews, never for live UI colors.

`contentContainerStyle` is the common trap: it is not the tracked prop on third-party scrollers. Put a themed background on a wrapper `View` and keep the scroller's content container theme-free.

## Tokens

`src/shared/theme` builds both themes from a neutral palette, an accent palette, spacing, typography, radii, icon sizes, and a content width. Hover, selected, and pressed surface colors come from `derive-colors.ts` instead of being hand-picked per component.

Add a token to the `Theme` type and both palettes, then use it through `theme.<group>.<token>`. Do not read raw hex values in components.

## Primitives

`src/shared/ui` exposes the dropdown menu, which uses Floating UI for placement and Lucide for icons.
