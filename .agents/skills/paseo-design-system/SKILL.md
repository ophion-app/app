---
name: paseo-design-system
description: Find and reuse Paseo's React Native UI components in ophion. Use when adding or restyling a screen, choosing a primitive, tracing component dependencies with references-graph, or porting Paseo behavior to ophion's Unistyles theme.
---

# Paseo Design System for ophion

Use Paseo as the first source for components and interaction patterns. Keep ophion's visual identity: use its semantic colors, radii, and elevation rather than importing Paseo's palette or app shell. Start by reading [the design reference index](../../../docs/paseo/README.md) and [ophion's Unistyles rules](../../../docs/unistyles.md).

## Find the right source

1. Check ophion's `packages/app/src/shared/ui` before porting anything. Extend the existing local primitive rather than introducing a second implementation for the same role.
2. Use the reference index to pick the canonical Paseo component and guide. Read the `references-graph` skill at `../references-graph/SKILL.md` for the pinned checkout, Graphify version, and setup. The copied docs and checkout have separate revisions; inspect the source at the revision you will actually vendor.
3. For an obvious file, open it directly. For its dependencies and alternate implementations, query the graph at one hop. For example, from the ophion `app/` repo:

   ```sh
   (
     cd .references/paseo &&
       GRAPHIFY_QUERY_LOG_DISABLE=1 uvx --offline --from graphifyy==0.9.126 \
         graphify query 'Button from packages/app/src/components/ui/button.tsx' \
         --seed Button --depth 1 --budget 600
   )
   ```

   Check the returned file path: a name such as `Button` can resolve to multiple packages. Follow only relevant neighbors. Verify imports, barrel exports, platform variants, test cases, and dependencies in `packages/app/package.json` against source. Graph edges are leads, not proof of portability.
4. If the graph is unavailable or misses a symbol, search the pinned checkout under `packages/app/src` by filename and symbol. If the checkout is absent, use the index's pinned GitHub source link; use the setup in `references-graph` when a local index is useful. Never import from `.references/`.

## Port the component, not the app

- Identify the interaction contract and its evidence first: pressed/disabled/selected states, keyboard navigation and focus return, overlay dismissal, touch targets, accessibility labels, safe areas, or reduced motion where applicable. Read the upstream test and one real caller. Bring over platform variants and exercised helpers when they are part of the behavior.
- Vendor source into `third_party/paseo/` using the `references-graph` procedure. Record the source paths and commit, keep upstream license and notices, and check third-party assets and dependencies separately. Preserve the upstream copy; put ophion's integration in a local adapter. If a local derivative is needed because upstream imports cannot be injected, record the changed paths and adapt only those dependencies.
- Expose the local API through `packages/app/src/shared/ui` for shared primitives, or keep it in the owning slice's `ui` for feature-only components. Pass values and callbacks through props. Keep domain state and commands in the slice's Reatom `model`; do not import Paseo screens, stores, router or plugin context to make a component compile.
- Map surfaces, text, accent, focus, and status colors to ophion's tokens in `packages/app/src/shared/theme`. Keep compact versus pointer control geometry distinct from aesthetics. Use Unistyles `StyleSheet.create`; do not introduce a second styling system or paste colors into screen styles. Check contrast and focus visibility in both themes.
- Verify the changed surface in Expo web/Electron and exercise changed native behavior on iOS/Android when available. Run focused tests for the adopted behavior; report platforms not exercised.
