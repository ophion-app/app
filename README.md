# ophion · app

ophion is a planned learning app for desktop and mobile. Its first course is built around a question: after getting help with a mistake, can you solve a different problem on your own, and still do it at the next review?

**Current status:** a runnable Expo starter with one shared UI SDK screen. The first course’s subject has not been chosen.

## Run the starter

From this repository root:

```sh
npm ci
npm start         # Expo dev server for mobile and web
npm run desktop   # export the web renderer, then open it in Electron
npm run build     # type-check and export production bundles for iOS, Android, and web
```

Use an Expo SDK 57-compatible mobile client. The production export writes bundles to `packages/app/dist`; it does not produce signed installers or phone binaries. UI SDK uses the browser DOM on desktop and an embedded Expo DOM component on mobile. See [AGENTS.md](AGENTS.md) before adding controls.

## Find your workspace

| If you are working on… | Start here |
|---|---|
| The shared learning interface | [`packages/app`](packages/app) |
| Desktop integration | [`packages/desktop`](packages/desktop) |
| The learning host and connected clients | [`server`](packages/server), [`client`](packages/client), [`protocol`](packages/protocol), [`relay`](packages/relay) |
| Extensions | [`packages/plugin`](packages/plugin) for the plugin interface; [`plugins`](plugins) for built-ins |

From the repository root, list the package names without installing dependencies:

```sh
npm pkg get name --workspaces
```

The root [package manifest](package.json) defines the workspaces. For learner-facing requirements, open the **hub** repository.

## Set up coding-agent skills

Shared development skills come from [ophion-app/skills](https://github.com/ophion-app/skills). The `ui-sdk` skill comes directly from `vercel-labs/ui` and is installed only in this repository. From `app/`:

```sh
npm ci
npm run skills:install   # restore .agents/skills from skills-lock.json
npm run skills:update    # fetch the latest skills and refresh the lock
npm run skills:check     # fail when an update or a local edit is pending
```

`.agents/skills/` is generated and ignored, except for the project-owned `references-graph` skill. `skills-lock.json` records the source commit and the content hash of every installed skill, so a restore is reproducible. The skills repository is private, so contributors need access to it. These instructions are for contributors; skills are not a runtime dependency of the learning app.
