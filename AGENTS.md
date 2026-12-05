# Working in the ophion app

## Styling

- Use Unistyles v3 only: `StyleSheet.create((theme) => ...)` with tokens from `src/shared/theme`. No Tailwind, styled-components, Tamagui, or inline theme colors.
- Never call `useUnistyles()`, materialize or cache styles at module scope, or register one Unistyles style inside another. Use `withUnistyles(Leaf, (theme) => ...)` for third-party props such as icon colors.
- Read [docs/unistyles.md](docs/unistyles.md) before adding a screen or primitive.
- Use the [Paseo design-system skill](.agents/skills/paseo-design-system/SKILL.md) before adding or restyling UI. Start with the [reference index](docs/paseo/README.md); reuse Paseo components and behavior with ophion's own theme.

## Structure

- Expo Router reads `src/app/routes/`; route files import pages through each slice's `index.ts`. App-wide initialization lives in `src/app/`. Desktop loads the same web export from `packages/app/dist`.
- Put page UI, Reatom models, and page-specific backend requests in `src/pages/<slice>/{ui,model,api}` as needed. Use the `reatom-reatom` skill for Reatom changes.
- Shared primitives and theme infrastructure live in `src/shared/` and expose public entry points. Pages do not import other pages.

## End-to-end tests

- Write Playwright E2E tests using the [Page Object Model](docs/testing.md#page-object-model). Keep locators and reusable UI actions in page objects; keep scenarios and outcome assertions in specs.

## Checks

Run these from `app/`:

```sh
npm run build     # type-check, then export web, iOS, and Android bundles
npm run desktop   # export web, then open it in Electron
```

Exercise changed screens in Electron and, when a device is available, in the Expo development build. Unistyles needs a development build; Expo Go cannot load it.
