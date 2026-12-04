# Update Mode and Monorepos

## Config file

Store visual preferences once; read it on later runs.

`.readme-gen.json` at repo root:

```json
{
  "badgeStyle": "flat-square",
  "style": "modern",
  "lastGenerated": "2026-02-18T00:00:00Z"
}
```

CLI overrides (`--style`, `--badges`) win over the file. Ask the user only on first generation.

## Generated section markers

Every generated block is wrapped so update mode can refresh it without touching hand-written prose:

```html
<!-- readme-gen:start:badges -->
![Build](https://img.shields.io/...)
<!-- readme-gen:end:badges -->

<!-- readme-gen:start:tech-stack -->
<p align="center"><img src="https://skillicons.dev/icons?i=..." /></p>
<!-- readme-gen:end:tech-stack -->

<!-- readme-gen:start:architecture -->
```mermaid
graph LR ...
```
<!-- readme-gen:end:architecture -->

<!-- readme-gen:start:tree -->
...
<!-- readme-gen:end:tree -->

<!-- readme-gen:start:health -->
| Category | Status | Score |
...
<!-- readme-gen:end:health -->

<!-- readme-gen:start:footer -->
...
<!-- readme-gen:end:footer -->
```

Anything without markers is user-written and is never modified in merge mode. Prose sections (hook, features, usage) stay hand-written by design — refresh them only through an explicit improve/audit pass.

## Deciding merge vs regenerate

**Merge** — incremental evolution; structure still valid. All must hold:

- Markers from a previous generation exist.
- Top-level directories are unchanged (no renames or moves).
- Primary language and framework are unchanged.
- Single-package vs monorepo layout is unchanged.

Merge steps:

1. Read the current README completely.
2. Re-scan the repo (scan signals from `SKILL.md`).
3. Regenerate only marked sections: badges, tech stack, architecture, tree, health, footer.
4. Preserve everything else byte-for-byte.
5. Add newly justified sections outside markers (for example, Docker support appeared → deployment section), placed in the section order from `SKILL.md`.
6. Update `lastGenerated` in `.readme-gen.json`.

**Regenerate** — any one triggers it:

- Primary language changed (JS → TS, Python → Rust).
- Framework changed (Express → Fastify, CRA → Next.js).
- Project shape changed (flat → monorepo or back).
- More than half of top-level source directories renamed or reorganized.
- No markers (README written by hand or another tool).

Regenerate steps:

1. Back up to `README.old.md`.
2. Tell the user what changed and that the backup exists: "Detected major changes: {changes}. Regenerating; previous README is at `README.old.md`."
3. Run the full pipeline: scan → classify → interview → compose.
4. Write the new README with markers everywhere.

Never silently discard hand-written content. If the user wants to keep it, merge instead and add the new structure around it.

## Monorepo mode

Detection: `pnpm-workspace.yaml`, `lerna.json`, `nx.json`, `turbo.json`, `Cargo.toml` with `[workspace]`, `go.work`, or multiple `package.json` files under `packages/`/`apps/`/`crates/`.

### Root README

```
[hero — monorepo name + tagline]
[badges — aggregate CI, license, contributor count]
[hook paragraph — what the repo contains and why]

## Packages

| Package | Description | Version | Status |
|---------|-------------|---------|--------|
| [@scope/core](./packages/core) | Core engine | 2.1.0 | [build](url) |
| [@scope/cli](./packages/cli) | CLI interface | 1.3.0 | [build](url) |
| [@scope/ui](./apps/web) | Web dashboard | 0.9.0 | [build](url) |

[package dependency graph]
[aggregate health scorecard]
[contributing + license + footer]
```

Build the package table from each package's manifest: name, version, description, and the workflow that actually builds it. Link each row to its package directory.

### Package dependency graph

Derive edges from `dependencies`/`devDependencies` (JS), `[dependencies]` (Cargo), and `require`/import paths (Go workspaces).

````markdown
```mermaid
graph TD
    A["@scope/core"] --> B["@scope/cli"]
    A --> C["@scope/ui"]
    E["@scope/shared"] --> A
    E --> C
```
````

### Per-package READMEs

Ask during the interview. When generated, each package gets a `minimal`-style README:

- Simple heading + description (no capsule hero).
- Package-specific version/build badges.
- Install command for that package only.
- API reference if it is a library.
- Link back to the root README.

Run generation per package from its own directory; do not duplicate root-level content.

## Freshness hooks (optional)

Two mechanisms keep a README from silently drifting. Both are optional and workspace-specific; offer them, do not install them without consent.

**Push counter** — a post-command hook counts `git push` invocations per repo; every `README_PUSH_THRESHOLD` pushes (default 5) it nudges: "N pushes since the last README check — run the README update." Mention once, reset the counter, and stop if the user is uninterested.

**Scheduled check** — weekly (for example Monday 10:00) compare tags/releases, dependencies, top-level structure, and CI config against the last generation; suggest an update only when something material changed.

**Manual equivalent** — when asked whether a README is current, diff documented symbols and commands against source using the drift protocol in `SKILL.md`; do not rely on the generation timestamp alone.