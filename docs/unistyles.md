# Styling with Unistyles

The app uses [Unistyles v3](https://www.unistyl.es/). There is no Tailwind, NativeWind, styled-components, Tamagui or gluestack. Screens, layout, typography, and the primitives in `src/components/ui` are React Native views styled through Unistyles. The only exception is the practice panel, which is a `'use dom'` web surface with its own CSS (see [AGENTS.md](../AGENTS.md)).

## Configure once

`src/styles/unistyles.ts` registers the two themes and the `xs`–`xl` breakpoints, with adaptive themes on. It is imported before Expo Router starts in `index.ts`. Changing a breakpoint or theme name there updates every screen.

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

## Dynamic geometry

For measured or high-churn values (drag transforms, pointer position, measured heights), keep the ordinary styles on the component and wrap only the dynamic object with `inlineUnistylesStyle` from `src/styles/unistyles-inline-style`:

```tsx
<View style={[styles.thumb, inlineUnistylesStyle({ height, transform: [{ translateY }] })]} />;
```

On web the helper marks the object so Unistyles leaves it in React Native's inline style path instead of generating a CSS rule per value. On native it is a no-op. Use it for geometry, not for ordinary themed values.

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

`src/styles/theme.ts` builds both themes from a neutral palette (`zinc`, `gray`), an accent palette (`blue`, `green`, `red`, `violet`, `amber`), spacing, typography, radii, icon sizes, and a content width. Hover, selected, and pressed surface colors come from `derive-colors.ts` instead of being hand-picked per component. Code highlighting colors come from the `@ophion/highlight` workspace package.

Add a token to the `Theme` type and both palettes, then use it through `theme.<group>.<token>`. Do not read raw hex values in components.

## Primitives

`src/components/ui` holds the shared primitives: buttons, checkboxes, alerts, floating surfaces, dropdown menus, context menus, and the combobox. They use the headless libraries in the package manifest (Floating UI placement, Gesture Handler long-press) and Lucide icons. Prefer extending a primitive over styling a new `Pressable` in a screen.
