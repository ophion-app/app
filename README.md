# ophion · app

ophion is a planned learning app for desktop and mobile. Its first course is built around a question: after getting help with a mistake, can you solve a different problem on your own, and still do it at the next review?

**Current status:** this repository contains the npm workspace layout, not a runnable application. There are no build or start scripts yet. The first course’s subject has not been chosen.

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

Check out the **skills** repository next to this one as `../skills`. From `app/`, run `npm ci`, then `npm run skills:add` to import the shared skills for Codex and Claude Code. `npm run skills:list` lists installed skills. These instructions are for contributors; they are not a runtime dependency of the learning app.
