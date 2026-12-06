# ophion · app

ophion is a planned learning app for desktop and mobile. Its first course is built around a question: after getting help with a mistake, can you solve a different problem on your own, and still do it at the next review?

**Current status:** a runnable Expo and Electron test course with offline practice, paired-device sync, and an optional tutor. It is not the first release course; its subject has not been chosen.

## Run the app

From this repository root:

```sh
npm ci
npm start         # Expo dev server for mobile and web
npm run desktop   # export the web renderer, then open it in Electron
npm run build     # type-check and export production bundles for iOS, Android, and web
```

Use an Expo SDK 57-compatible development build on mobile. The production export writes bundles to `packages/app/dist`; it does not produce signed installers or phone binaries. See [AGENTS.md](AGENTS.md) before adding controls.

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

For host setup and device pairing, see the [learning host guide](packages/server/README.md). Run `npm run test:course` for the focused course regressions.

## Lint

Run `npm run lint` from the repository root, or `npm run lint -w @ophion/app`
for the Expo app alone. To add linting to another workspace, add
`@ophion/eslint-config` as a dev dependency and a `"lint": "eslint ."` script.
Start its `eslint.config.mjs` with the shared base, which includes SonarJS,
and add `/node` for Node.js workspaces. The Expo app declares Expo and
Feature-Sliced as its own dev dependencies and imports them directly.

Presets are standard flat configs: use `files` with `extends` to scope a preset
and put local `rules` overrides last. The [Expo app config](packages/app/eslint.config.mjs)
shows both, including where to pass options to the Feature-Sliced plugin.

## Set up coding-agent skills

Shared development skills come from [ophion-app/skills](https://github.com/ophion-app/skills). The `ui-sdk` skill comes directly from `vercel-labs/ui` and is installed only in this repository. From `app/`:

```sh
npm ci
npm run skills:install   # restore .agents/skills from skills-lock.json
npm run skills:update    # fetch the latest skills and refresh the lock
npm run skills:check     # fail when an update or a local edit is pending
```

`.agents/skills/` is generated and ignored, except for the project-owned `references-graph` skill. `skills-lock.json` records the source commit and the content hash of every installed skill, so a restore is reproducible. The skills repository is private, so contributors need access to it. These instructions are for contributors; skills are not a runtime dependency of the learning app.
