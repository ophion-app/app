# Visual Components

Templates for the `modern` and `terminal` style presets. Every component is optional: include it only when the scan supports it, and every URL must resolve for the actual owner/repo/package.

Markdown rule of thumb: plain sections stay portable markdown; HTML tables, `<div align="center">`, and `<details>` are GitHub-only presentation — acceptable because the target is GitHub.

---

## 1. Hero block

Primary: Capsule Render gradient wave.

```markdown
<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=gradient&customColorList={PALETTE}&height=200&text={PROJECT_NAME}&fontSize=50&fontAlignY=35&desc={TAGLINE}&descAlignY=55&fontColor=ffffff" width="100%" />

</div>
```

Palettes by personality:

| Personality | `customColorList` | Feel |
|---|---|---|
| CLI tool | `0,1` | dark terminal blues/greens |
| Web app | `6,11,20` | vibrant gradient |
| Library/SDK | `2,3` | calm blues |
| API/backend | `12,13,14` | professional purples/blues |
| DevOps/infra | `15,16` | orange/amber |
| Data/ML | `4,5` | teal/violet |

`type`: `waving` (default), `rect` (minimal), `transparent` (terminal).

Tagline source: manifest description, existing README intro, or the user's answer in the interview. Keep the same palette for the footer.

### Fallback: ASCII art

Only if the project is a CLI or the user chose `terminal`. Generate with pyfiglet, then verify the render — some fonts emit characters that break markdown.

```bash
python3 -c "import pyfiglet; print(pyfiglet.figlet_format('{PROJECT}', font='slant'))" 2>/dev/null \
  || echo "install pyfiglet, or hand-draw with box characters"
```

Fonts: `slant`/`big`/`banner3-D` for CLI, `standard`/`doom` for web, `small`/`mini` for libraries, `slant` generic.

```markdown
<div align="center">

```
    ____               _           __
   / __ \_________    (_)__  _____/ /_
  / /_/ / ___/ __ \  / / _ \/ ___/ __/
 / ____/ /  / /_/ / / /  __/ /__/ /_
/_/   /_/   \____/_/ /\___/\___/\__/

```

> **One compelling sentence here**

</div>
```

Last resort when pyfiglet is unavailable:

```
╔══════════════════════════════════╗
║         PROJECT NAME             ║
║   Your tagline goes here         ║
╚══════════════════════════════════╝
```

---

## 2. Badge bar

Use the user's badge style (`flat`, `flat-square`, `for-the-badge`, `plastic`; default `flat-square`). Curate: one or two rows, only badges the repo can back.

**Status row** (include only what exists):

```markdown
![Build](https://img.shields.io/github/actions/workflow/status/{owner}/{repo}/{workflow}?style={style}&logo=githubactions&logoColor=white)
![Coverage](https://img.shields.io/codecov/c/github/{owner}/{repo}?style={style}&logo=codecov&logoColor=white)
![Version](https://img.shields.io/npm/v/{package}?style={style}&logo=npm)
![License](https://img.shields.io/github/license/{owner}/{repo}?style={style})
```

Other package registries: `https://img.shields.io/pypi/v/{pkg}`, `https://img.shields.io/crates/v/{pkg}`, `https://img.shields.io/github/v/release/{owner}/{repo}`.

**Tech stack row** — skillicons.dev:

```markdown
<p align="center">
  <img src="https://skillicons.dev/icons?i={tech1},{tech2},{tech3}&theme=dark" alt="Tech Stack" />
</p>
```

Slug map: TypeScript `ts`, JavaScript `js`, Python `py`, Rust `rust`, Go `go`, React `react`, Vue `vue`, Svelte `svelte`, Next.js `nextjs`, Node `nodejs`, Deno `deno`, Bun `bun`, PostgreSQL `postgres`, MySQL `mysql`, Redis `redis`, MongoDB `mongodb`, Docker `docker`, Kubernetes `kubernetes`, AWS `aws`, GCP `gcp`, Tailwind `tailwind`, Prisma `prisma`, GraphQL `graphql`, Terraform `terraform`.

**Social proof row** (public GitHub repos only, and only when meaningful):

```markdown
![Stars](https://img.shields.io/github/stars/{owner}/{repo}?style={style}&logo=github)
![Forks](https://img.shields.io/github/forks/{owner}/{repo}?style={style})
![Issues](https://img.shields.io/github/issues/{owner}/{repo}?style={style})
![Last Commit](https://img.shields.io/github/last-commit/{owner}/{repo}?style={style})
```

Wrap generated badge groups in `<!-- readme-gen:start:badges -->` … `<!-- readme-gen:end:badges -->` so update mode can refresh them (see `update-and-monorepo.md`).

---

## 3. Visual dividers

Thin gradient separator between major sections; reuse the hero palette.

```markdown
<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList={PALETTE}&height=1" width="100%" />
```

`terminal` style uses `---`; `minimal` uses nothing.

---

## 4. Hook paragraph

Two to three sentences. Problem first, then the solution. Not a feature list.

> Building APIs shouldn't require 500 lines of boilerplate. **ProjectName** gives you type-safe endpoints, auto-generated docs, and zero-config deployment — in under 50 lines of code.

Derive from manifest description, README intro, topics, and code analysis. If it needs a claim ("fastest", "zero config"), it needs evidence in the repo.

---

## 5. Features / highlights

Two-by-two HTML table in `modern`, bullet list in `terminal`/`minimal`. Only capabilities verified in source.

```markdown
<table>
<tr>
<td width="50%" valign="top">

### Lightning fast
Rust async runtime; handles high request volume without per-request allocation.

</td>
<td width="50%" valign="top">

### Type-safe
End-to-end TypeScript types from database to frontend.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Zero config
Sensible defaults; override only what you need.

</td>
<td width="50%" valign="top">

### Plugin system
Extend with community plugins or write your own.

</td>
</tr>
</table>
```

Skip emoji-in-heading if the project's tone is dry or the user asked for no decoration.

---

## 6. Quick start

Detect package managers from lockfiles and generate collapsible tabs; first tab `open`.

````markdown
<details open>
<summary><strong>npm</strong></summary>

```bash
npm install {package}
```

</details>

<details>
<summary><strong>pnpm</strong></summary>

```bash
pnpm add {package}
```

</details>
````

For applications:

````markdown
```bash
git clone https://github.com/{owner}/{repo}.git
cd {repo}
{install command}
{dev/start command}
```
````

Commands must come from manifest `scripts` or documented entrypoints, not invention. End with one minimal working example (3-5 lines) that uses the documented API.

---

## 7. Architecture diagram

Include when there are more than three source directories or a clear multi-service layout. Derive edges from real imports/services; label with intent.

````markdown
```mermaid
graph LR
    A["Client"] --> B["API layer"]
    B --> C["Auth"]
    B --> D["Core service"]
    D --> E[("Database")]
    D --> F[("Cache")]
```
````

Emoji labels (optional): frontend, API/router, auth, database, cache, queue, storage, external API. Verify the diagram against the actual directory tree before shipping.

---

## 8. Directory tree

Annotated, shallow (2-3 levels), only directories that help navigation.

```
project-root
├── src/
│   ├── api/          # HTTP endpoints
│   ├── core/         # business logic
│   ├── db/           # persistence
│   └── utils/        # shared helpers
├── tests/            # test suites
├── Dockerfile
└── docker-compose.yml
```

Wrap in `<!-- readme-gen:start:tree -->` markers if generated.

---

## 9. Repo health scorecard

Optional; useful for larger projects. Score each category 0-100 in steps of 20, render a 20-cell bar (`█` filled, `░` empty).

```markdown
## Project health

| Category | Status | Score |
|:---------|:------:|------:|
| Tests | ████████████████████ | 100% |
| CI/CD | ████████████████████ | 100% |
| Type safety | ████████████████░░░░ | 80% |
| Documentation | ████████████░░░░░░░░ | 60% |
| Coverage | ██████████████████░░ | 90% |

> **Overall: 86%** — healthy
```

Signals: tests exist / ten or more test files / tests run in CI; workflows exist / run on push / have a deploy step; strict TypeScript, mypy, or type annotations; README, API docs, inline docs; coverage config and CI reporting. Only show categories the repo can measure — an empty scorecard is noise.

---

## 10. Contributing

When `--contributing` is requested or no `CONTRIBUTING.md` exists and contributions are open, generate one, then link it:

```markdown
## Contributing

Contributions are welcome. See the [Contributing Guide](CONTRIBUTING.md).
```

`CONTRIBUTING.md` contents, all derived from the repo: getting started (clone/install/run from scripts), branch strategy (from branches), code style (detected linters/formatters), testing commands, PR process (link `.github/PULL_REQUEST_TEMPLATE.md` if present), code of conduct link if present.

---

## 11. Footer

```markdown
<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=gradient&customColorList={PALETTE}&height=100&section=footer" width="100%" />

Built by [contributors](https://github.com/{owner}/{repo}/graphs/contributors)

</div>
```

Palette must match the hero. Mark it generated (`readme-gen:start:footer`).

---

## 12. Resulting layout (`modern`, web app)

```
[hero wave — name + tagline]
[build] [coverage] [license] [version]
[tech icons]
[stars] [forks] [contributors]

> one-paragraph hook

[divider]

| feature | feature |
| feature | feature |

## Quick start
[tabs: npm / pnpm / yarn]
[3-line example]

[divider]

## Architecture
[mermaid]

## Project structure
[annotated tree]

## Health
[scorecard]

[divider]

## Contributing → CONTRIBUTING.md
## License → MIT

[footer wave]
```