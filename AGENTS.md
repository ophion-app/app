# Working in the ophion app

## Styling

- Use Unistyles v3 only: `StyleSheet.create((theme) => ...)` with tokens from `src/styles/theme.ts`. No Tailwind, styled-components, Tamagui, or inline theme colors.
- Never call `useUnistyles()`, never materialize or cache styles at module scope, and never register one Unistyles style inside another. Use `withUnistyles(Leaf, (theme) => ...)` for third-party props such as icon colors, and `inlineUnistylesStyle` for measured or high-churn geometry.
- Read [docs/unistyles.md](docs/unistyles.md) before adding a screen or primitive.

## Structure

- Routes live in `app/` and use Expo Router. Desktop loads the same web export from `packages/app/dist`.
- Screen state lives in Reatom models under `src/view-models/`; React screens subscribe with `reatomComponent`. Keep async data resources in `src/api/`, not in components. Use the `reatom-reatom` skill for Reatom changes.
- Shared primitives live in `src/components/ui`. Extend one instead of restyling a raw `Pressable`.

## UI SDK practice surface

- Before using UI SDK, follow the `ui-sdk` skill if installed and read `node_modules/@ui-sdk/react/docs/llms.txt` from this repository root. Restore installed skills with `npm run skills:install`.
- For an existing component, read its page under `node_modules/@ui-sdk/react/docs/components/`. To build a new component, also search `node_modules/@ui-sdk/react/docs/core.md` by heading and read `node_modules/@ui-sdk/react/docs/rendering.md`.
- UI SDK controls and CSS are allowed only inside a `'use dom'` module such as `src/components/practice-surface.tsx`. That surface renders directly in Electron and inside a local WebView on iOS and Android. Do not mix it into React Native screens, and do not put React Native views inside it.
- The DOM entry imports `@ui-sdk/core/web.css` once. There is no Tailwind setup.

## Checks

Run these from `app/`:

```sh
npm run build     # type-check, then export web, iOS, and Android bundles
npm run desktop   # export web, then open it in Electron
```

Exercise changed screens in Electron and, when a device is available, in the Expo development build. Unistyles needs a development build; Expo Go cannot load it.
