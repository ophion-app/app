---
name: references-graph
description: Navigate upstream reference sources in app/.references with the local Graphify index. Use when searching Paseo internals, tracing a symbol's imports/callers before copying code, deciding what to vendor for Ophion, or refreshing the pinned reference snapshot.
---

# Reference sources and the Graphify index

`.references/` holds git-ignored upstream checkouts used as read/copy sources. It is **not part of the repository**, so a fresh clone has no sources and no graph. Do not commit it, do not import from it, do not treat it as a dependency.

Current snapshot: `getpaseo/paseo` at `7924d86621f60b09444feb11cbe3f28e26df2ea6` (Apache-2.0). Product notes about what to take live in the sibling `hub` repository: `../hub/references/paseo.md`.

## Layout

| Path | Contents |
|---|---|
| `.references/paseo/` | Full Paseo source tree at the pinned commit |
| `.references/paseo/graphify-out/graph.json` | Code graph: 84,238 nodes, 238,085 edges, ~104 MB |
| `.references/paseo/graphify-out/.graphify_root` | Absolute path of the build root; stale after moving the checkout |
| `.references/paseo/graphify-out/cache/` | Extraction cache used by incremental updates |

Verify what you are reading:

```sh
git -C .references/paseo rev-parse HEAD
git -C .references/paseo log -1 --format='%h %cs %s'
```

## Query the graph

Run from `.references/paseo`: the CLI resolves `graphify-out/graph.json` relative to the working directory, and `uvx` uses the cached `graphifyy==0.9.126`. Keep the version pinned; a different release may emit a different schema.

```sh
cd app/.references/paseo
GRAPHIFY_QUERY_LOG_DISABLE=1 uvx --offline --from graphifyy==0.9.126 \
  graphify query 'PiCliRuntime' --seed PiCliRuntime --depth 1 --budget 600 | grep '^NODE '
```

Output shape — one line per node, paths repo-relative:

```
NODE PiCliRuntime [src=packages/server/src/server/agent/providers/pi/cli-runtime.ts loc=L43 community=]
EDGE pi/agent.ts --imports [EXTRACTED context=import]--> PiCliRuntime at=packages/server/src/server/agent/providers/pi/agent.ts:L88
```

| Need | Command |
|---|---|
| Find the exact indexed name first | `rg -n 'PiCliRuntime' packages --glob '*.ts'` |
| Symbol + neighbours | `graphify query '<text>' --seed <Symbol> --depth 1` |
| One node, all connections | `graphify explain <Symbol> [--all]` |
| How two things connect | `graphify path <A> <B> [--undirected]` |
| Skip tests / directories | add `--no-tests`, `--exclude 'packages/website/'` |
| Follow a call chain instead of neighbours | add `--dfs` |

Rules that keep answers small:

- `--depth 1` first. Raise it only when the one-hop answer names a symbol you then query directly.
- `--budget` is approximate. Once all nodes fit, edges are never dropped: an oversized answer means "lower the depth", not "raise the budget".
- Pipe through `grep '^NODE '` when you need names only; drop the grep only to inspect edges.
- Never read `graphify-out/graph.json` whole. It is 104 MB and will not fit in context.

## What the graph does and does not prove

Built with `--code-only` and no LLM (`GRAPHIFY_BACKEND=none`). It indexes static declarations, imports, containment and type references.

- It does not resolve dynamic imports, re-exports through barrels, runtime configuration, or package resolution.
- `EXTRACTED` means the edge came from source text, not from a type checker.
- It cannot tell whether copied code compiles standalone, which runtime dependencies it pulls in, or whether a provider is actually authenticated. Confirm with the source file, its `package.json`, and its test.
- Absence of a node is not absence of code: fall back to `rg`.

## Copying code out of the snapshot

- Vendor into `third_party/paseo/`, keep the Apache-2.0 `LICENSE`, keep copyright headers, record the commit sha and every modified file in `third_party/paseo/README.md`.
- Do not edit vendored files in place: wrap them in an adapter, so a refresh stays a small diff.
- `learnharness` is AGPL-3.0: read it for behaviour, never copy its code or prompt text.
- Adapter count in Paseo does not mean model availability. The list comes from the provider configured on the learning host.

## Refresh or rebuild

Re-pin the snapshot:

```sh
cd app
test -d .references/paseo/.git || git init -q .references/paseo
git -C .references/paseo remote add origin https://github.com/getpaseo/paseo.git 2>/dev/null || true
git -C .references/paseo fetch -q --depth 1 origin <commit-sha>
git -C .references/paseo checkout -q --detach FETCH_HEAD
```

Rebuild the index from scratch (several minutes, 4 workers):

```sh
cd app/.references/paseo
GRAPHIFY_BACKEND=none uvx --from graphifyy==0.9.126 \
  graphify extract . --code-only --max-workers 4 --no-cluster
```

Incremental after a re-pin, when the graph file already exists:

```sh
cd app/.references/paseo
GRAPHIFY_BACKEND=none uvx --from graphifyy==0.9.126 graphify update . --no-cluster
```

Add `--force` to `update` when a refactor removed code, otherwise a rebuild with fewer nodes is refused.

Adding a second upstream: clone it to `.references/<name>`, extract its own `graphify-out` there, query it in place. Use `graphify merge-graphs` only when tracing an edge across two repositories.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `uvx --offline` cannot find the package | Drop `--offline`; the cache is per user and per version |
| Paths in output point to a directory that no longer exists | The checkout moved; rebuild (`extract`) so `.graphify_root` is rewritten |
| `No node matching '<X>'` | Not indexed as a declaration (dynamic, generated, or misnamed); use `rg` |
| Answer far over `--budget` | Reduce `--depth`, add `--no-tests`/`--exclude`, or `graphify explain` the single node |
| Node count far below the previous build | `extract` hit an unreadable tree; rerun with `--force` and check the reported file count |