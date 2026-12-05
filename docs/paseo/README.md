# Paseo design-system reference

Paseo is ophion's source for cross-platform UI components and behavior. [Ophion's Unistyles rules](../unistyles.md) govern integration. Use ophion's theme and Reatom models; the upstream examples describe Paseo, not ophion.

## Design and interaction guides

These documents come from [`getpaseo/paseo@6e5f0bd`](https://github.com/getpaseo/paseo/tree/6e5f0bd8891fd2df8426b2d0d66da004f5510c45/docs). [Design](design.md) is a verbatim copy; the companion guides only retarget links to upstream files not included here. Copyright (c) 2025–present Mohamed Boudra. See [Paseo's license and third-party terms](LICENSE).

| Guide | Read when working on |
| --- | --- |
| [Design](design.md) | Tokens, typography, spacing, controls, responsive layouts, and canonical surfaces |
| [Unistyles](unistyles.md) | Theme construction, responsive styles, and platform-specific styling pitfalls |
| [Forms](forms.md) | Fields, labels, validation, and form layout |
| [Menus](menus.md) | Dropdown and context menu behavior, submenus, sheets, and focus |
| [Hover](hover.md) | Pointer and touch feedback, tooltips, and hover interactions |
| [Floating panels](floating-panels.md) | Overlay positioning, dismissal, layering, and safe areas |
| [Mobile panels](mobile-panels.md) | Compact layouts, sheets, and navigation |
| [Keyboard shortcuts](keyboard-shortcuts.md) | Desktop shortcuts, scoping, and labels |
| [Drag reorder](drag-reorder.md) | Reorder interactions on desktop and native |

## Component source map

The Graphify source snapshot is separate from the docs revision. Paths below are relative to [the pinned code snapshot](https://github.com/getpaseo/paseo/tree/7924d86621f60b09444feb11cbe3f28e26df2ea6), available locally at `.references/paseo/` after setup. If a guide mentions a newer path or API, use the code snapshot to verify what exists before porting it.

| Need | Start here in Paseo |
| --- | --- |
| Theme roles and density | `packages/app/src/styles/theme.ts`, `styles/settings.ts` (under the same `src/`) |
| Buttons and press feedback | `packages/app/src/components/ui/button.tsx`, `press-highlight.tsx` (under the same `ui/`) |
| Fields and search pickers | `packages/app/src/components/ui/form-field.tsx`, `combobox.tsx` (under the same `ui/`) |
| Menus and adaptive dialogs | `packages/app/src/components/ui/dropdown-menu.tsx`, `packages/app/src/components/adaptive-modal-sheet.tsx` |
| Titles, statuses, and alerts | `packages/app/src/components/headers/screen-title.tsx`, `packages/app/src/components/ui/status-badge.tsx`, `packages/app/src/components/ui/alert.tsx` |

Use the [Paseo design-system skill](../../.agents/skills/paseo-design-system/SKILL.md) for the adoption checklist, and [references-graph](../../.agents/skills/references-graph/SKILL.md) for local checkout and index setup. Neither the upstream checkout nor the graph is a runtime dependency.
