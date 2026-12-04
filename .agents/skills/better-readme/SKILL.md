---
name: better-readme
description: Create, improve, audit, or visually upgrade README.md for GitHub projects. Use when the user asks for a README, README rewrite, README quality/accuracy audit, modern landing-page README with badges and diagrams, README refresh after refactor, or monorepo READMEs. Grounded in the source code, not templates.
license: MIT
compatibility: Agent Skills clients including Codex, OpenCode, Pi, Gemini CLI, Claude Code, Cursor.
references:
  - references/anatomy.md
  - references/quality-checklist.md
  - references/anti-patterns.md
  - references/examples.md
  - references/visual-components.md
  - references/update-and-monorepo.md
  - references/cloudflare.md
metadata:
  version: "1.0.0"
  sources: "adewale/good-readme (MIT), Sheshiyer/readme-skill (MIT)"
---

# better-readme

## Philosophy

A README is the front door: it must answer **what is this, why should I care, how do I use it** in under 30 seconds. It is also a **landing page that lives in a git repo** — visual structure helps, but only when it carries real information.

- **Grounded** — every claim, import, command, flag, and config key traces to source or a manifest. Never invent features, badges, benchmarks, or compatibility.
- **Scannable** — headers, short paragraphs, copy-pasteable examples, no walls of text.
- **Honest** — state what the project does *and* what it does not do. A README that lies is worse than none.
- **Right-sized** — a two-file CLI does not need an architecture diagram. Every section earns its place; empty sections are worse than absent ones.
- **Ecosystem-aware** — npm projects look different from Rust crates, Go modules, Python packages, and Cloudflare Workers.
- **Maintained** — regenerated or merged when the code drifts, not left to rot.

## Modes

| Mode | When | Outcome |
|------|------|---------|
| **Create** | No README, or user wants one from scratch | README drafted from a repo scan + interview |
| **Improve** | Existing README needs fixing | Audit with 100-point score, drift report, then targeted edits |
| **Update** | README already generated here, code changed | Merge generated sections, or regenerate after a refactor |
| **Monorepo** | Workspace configs detected | Root overview README + optional per-package READMEs |

Update and monorepo mechanics: [references/update-and-monorepo.md](references/update-and-monorepo.md).

## Phase 1 — Scan the repo before writing a single line

Read files; do not guess.

**Identity** — `package.json`, `Cargo.toml`, `go.mod`, `pyproject.toml`/`setup.py`/`setup.cfg`, `*.gemspec`, `composer.json`: name, description, version, keywords, license, homepage, repository. Also `LICENSE`, `.github/FUNDING.yml`, existing README intent.

**Tech stack** — primary/secondary languages by file extension; frameworks and databases from imports and dependencies; lockfiles for the package manager; `Dockerfile`, compose, Terraform, K8s manifests.

**Health** — CI configs (`.github/workflows/`, `.gitlab-ci.yml`, `Jenkinsfile`, `.circleci/`), test framework and test count, coverage config, linters/formatters, type-checking (`tsconfig.json` strict, mypy), security policy.

**Structure** — entry points, `docs/`, `examples/`, existing `CONTRIBUTING.md`/`CODE_OF_CONDUCT.md`/`CHANGELOG.md`, `.env.example`, workspace configs (`pnpm-workspace.yaml`, `lerna.json`, `nx.json`, `turbo.json`, Cargo `[workspace]`, `go.work`).

**Git** — remote URL (owner/repo), tags, last commit, contributor count, branch strategy.

**Facts list** — before writing, record: package name, entrypoints, exported functions/classes, CLI commands and flags, config keys, required runtime versions. Verify each against current source or manifests. Source beats memory.

## Phase 2 — Classify project personality

| Personality | Signals | Visual direction |
|---|---|---|
| CLI tool | binary, argparse/clap/cobra, no frontend | ASCII hero, monospace, restrained badges |
| Web app | React/Vue/Svelte, routes, CSS | gradient hero, screenshots, colorful stack badges |
| API/backend | Express/FastAPI/Gin, routes, no frontend | minimal hero, sequence/architecture diagram, endpoint tables |
| Library/SDK | published to npm/PyPI/crates, mostly exports | clean hero, install tabs, API reference |
| DevOps/infra | Terraform/Docker/K8s dominant | architecture diagram and deployment first |
| Monorepo | workspace config, multiple packages | package table + dependency graph |
| Data/ML | notebooks, model/dataset files | results tables, model/pipeline diagrams |

The classification drives hero style, badge choices, and section order.

## Phase 3 — Interview (3-4 questions, once)

Show a scan summary first (name, personality, stack, health, structure), then ask at most four questions derived from what the scan could not resolve. Number them, give defaults in brackets, accept "defaults are fine".

Ask only what is missing:

- No or generic manifest description → "What's the one-line pitch?"
- Ambiguous audience → "Developers integrating this, end users, or both?"
- Visual style not chosen yet → "`modern`, `terminal`, or `minimal`? [modern]"
- Existing images/assets → include a screenshots section?
- Multiple apps/entrypoints → cover all or focus on one?
- Deploy config without docs → deployment section?
- Monorepo → root only, or per-package READMEs too?
- No `CONTRIBUTING.md` → generate one?
- Refactor detected → confirm regenerate + backup.

Wait for answers before composing. If the user delegates ("just do it"), proceed with defaults and say which ones you chose.

## Phase 4 — Compose

### Section order (include only justified sections)

1. Title + one-line description (the hook — most important line)
2. Hero block / badges (create mode visual styles; see [visual-components.md](references/visual-components.md))
3. Hook paragraph: 2-3 sentences, problem → solution
4. Highlights/features — only real, source-verified capabilities
5. Quick start / installation (≤5 steps to "it works")
6. Usage / examples — real, tested, copy-pasteable
7. Architecture diagram (only if >3 source dirs or multi-service)
8. Directory tree (only if it aids navigation)
9. API reference (libraries/APIs only) or link to docs
10. Configuration (only if config files/env exist)
11. Health scorecard (optional, create mode)
12. Contributing (link or inline)
13. License
14. Footer (optional, matches hero palette)

Section-by-section guidance and common mistakes: [anatomy.md](references/anatomy.md). Patterns from strong projects: [examples.md](references/examples.md). Visual components: [visual-components.md](references/visual-components.md).

### Style presets

- **modern** (default) — hero image, curated badges, tech icons, feature grid, diagrams, health scorecard, palette-matched footer.
- **terminal** — ASCII-art hero, monochrome badges, `---` dividers, code-heavy, bullet features.
- **minimal** — `# Name` + tagline, one row of essential badges, install, usage, license. No decoration.

Per-package READMEs in a monorepo default to **minimal**.

### Improve mode: audit first

1. Read the whole README and the source it describes.
2. Score against [quality-checklist.md](references/quality-checklist.md) (22 criteria, /100).
3. Run the drift pass below; cite the file or manifest backing each correction.
4. Present a report before editing:

```
## README Quality Audit
**Project:** <name>   **Score:** 62/100   **Rating:** Adequate

| Category                | Score | Max |
|-------------------------|-------|-----|
| First Impressions       | 14    | 20  |
| Getting Started         | 12    | 20  |
| Usage & Examples        | 10    | 20  |
| Structure & Scannability| 11    | 15  |
| Accuracy & Maintenance  | 10    | 15  |
| Completeness            |  5    | 10  |

### Priority Improvements
1. Quick-start has no working example after install — add a 3-step quick-start
2. Examples omit imports — make them copy-pasteable
3. Description says what, not why — add the problem it solves

### Source checked (drift)
| README says | Current source | Evidence |
|---|---|---|
| `newClient()` | `createClient()` | `src/index.ts#L12` |
```

5. Then fix in order: factual errors → structure → clarity → remove boilerplate. Never "fix" prose while leaving stale code snippets.

## Source-grounded API drift protocol

Use whenever a README names functions, classes, imports, commands, flags, config keys, or examples.

1. **Extract** every documented symbol, import path, command, flag, option, and config key.
2. **Locate authoritative definitions** — manifest `exports`/`bin`/entrypoints, public export files (`index.ts`, `__init__.py`, `lib.rs`, module path in `go.mod`), CLI parsers, config schemas, type declarations.
3. **Confirm existence and signature** — definitions, not string matches. Check parameter names, required options, return/output shape, deprecation notes.
4. **Classify drift** — renamed, removed, moved, changed signature, undocumented, or ambiguous; attach the evidence path.
5. **Rewrite from source** — show the current API; mention old names only as migration/drift notes. Never invent wrappers, aliases, or compatibility claims.
6. **State uncertainty** — if source does not show the replacement, say so and ask or leave a maintainer note.
7. **Verify the snippet** — run the documented command/example when feasible; otherwise state exactly what was not run.

## Per-section checklist

```
[ ] Title is the project name, clear not clever
[ ] One-liner explains what + why in plain language
[ ] Quick-start reaches a working state in ≤5 steps
[ ] Code examples are real, tested, copy-pasteable (imports included)
[ ] Install instructions match the actual ecosystem and package manager
[ ] No orphan sections; nothing duplicated from docs/
[ ] Badges are accurate and curated, not decorative
[ ] License stated; CONTRIBUTING exists if contributions are accepted
[ ] Links resolve; screenshots exist; diagrams match the current structure
```

## Critical rules

1. Never invent features, metrics, badges, or benchmark numbers — describe what the code does.
2. Never include an empty or unjustified section.
3. Never dump 20+ badges; include only status indicators the repo actually has.
4. Verify badge URLs (owner/repo/workflow/package names) and diagram contents.
5. Use the detected license; do not guess.
6. Preserve hand-written content in update mode; only rewrite inside generated markers.
7. Every factual correction cites the source file or manifest that proves it.
8. On a refactor, back up the old README before regenerating.
9. Match hero and footer palette; center hero blocks.
10. Write the hook for humans: a great tweet, not a feature list.

## References

| File | Content |
|------|---------|
| [anatomy.md](references/anatomy.md) | Section-by-section guide for every README part |
| [quality-checklist.md](references/quality-checklist.md) | 22-criterion, 100-point scoring rubric |
| [anti-patterns.md](references/anti-patterns.md) | 15 common mistakes and fixes |
| [examples.md](references/examples.md) | Patterns from well-regarded open-source READMEs |
| [visual-components.md](references/visual-components.md) | Hero, badges, icons, dividers, grids, Mermaid, scorecard, footer |
| [update-and-monorepo.md](references/update-and-monorepo.md) | Merge vs regenerate, markers, config, monorepo layout, freshness hooks |
| [cloudflare.md](references/cloudflare.md) | Cloudflare-specific checks (deploy button, free tier, primitives) |