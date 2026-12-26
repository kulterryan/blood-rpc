# 🩸 blood-bench

HTTP throughput and latency benchmark comparing **blood-rpc** with the frameworks [Hyper](https://hyperjs.ai/) compares against — **Bun.serve, Elysia 1.4, Elysia 2 RC, Hono, h3, Hyper, Fastify, Koa, Express, Nest, Laravel, Gin and Echo** — on the same realistic todo CRUD + SSE streaming JSON-RPC 2.0 API over `POST /rpc`.

Every target receives the exact same requests from the same load generator (`oha`), backed by the same seeded, bounded in-memory store, so differences come from the framework and runtime rather than route shape, payload or logic.

## What is being tested right now

A small todo service, mirroring the domain of [`examples/todo`](../examples/todo), exposed over the canonical JSON-RPC 2.0 wire: every request is `POST /rpc` with `Content-Type: application/json` and a JSON-RPC 2.0 Request object, for example `{"jsonrpc":"2.0","method":"todos.get","params":{"id":42},"id":1}`. `id` may be a number or string and is echoed exactly.

Success responses are HTTP `200 application/json` with `{"jsonrpc":"2.0","result":<value>,"id":<id>}`. Errors are also HTTP `200 application/json` with `{"jsonrpc":"2.0","error":{"code":<integer>,"message":"<string>"},"id":<id>}` (Blood also includes the domain error in `error.data`).

| Operation | Request `params` | Result / error |
|---|---|---|
| `todos.list` | `{}` or `{"done":true\|false\|null}` | array of matching todos in the store |
| `todos.get` | `{"id":42}` | one todo; missing todo -> error `-32004` |
| `todos.add` | `{"title":"buy milk"}` | created todo with `id` starting at `101` |
| `todos.finish` | `{"id":41}` | updated todo with `done:true`; missing todo -> error `-32004` |
| `todos.watch` | `{}` or `{"done":true\|false\|null}` | `200 text/event-stream`, one `event: item` per matching todo in the store (raw todo JSON, not a JSON-RPC envelope) |
| `todos.reset` | `{}` | result `{"count":100}` (not measured; resets state) |

Todo JSON shape: `{"id":<number>,"title":"...","done":<bool>}`.

State and protocol rules shared by every server:

- **Seed:** 100 todos, ids `1..100`, title `"todo <id>"`, `done = (id % 2 === 0)`, ascending order.
- **Add:** title must be a string of length 1..100; `nextId` starts at `101`; if the store has fewer than 200 items it appends, otherwise it overwrites slot `(id - 1) % 200`. This ring buffer keeps memory bounded during long write runs.
- **Validation:** invalid params/validation returns JSON-RPC error `-32602` at HTTP `200 application/json`; a missing todo on `get`/`finish` returns `-32004`; an unknown method returns `-32601`; an invalid request returns `-32600`; malformed JSON returns `-32700`. `todos.watch` uses the same `Filter` params and rejects a non-boolean `done` with JSON-RPC error `-32602` at HTTP `200 application/json` (not an SSE stream). Error messages are short; contract checks assert codes (and optionally Blood's domain `error.data`), not exact message text.
- **Stream extension:** `todos.watch` responds to a JSON-RPC request at `POST /rpc` with `Accept: text/event-stream` as HTTP `200 text/event-stream`, writing the same raw `event: item\ndata: <todo JSON>\n\n` frames as before rather than wrapping each item in a JSON-RPC response. Streams are called as a single Request, not inside a batch.
- **Notifications and batches:** a Request without `id` is a notification and answers `204 No Content` after running the procedure; a batch Array answers with an Array of Response objects, one per non-notification.
- **Reset:** the benchmark calls `todos.reset` before each scenario's warmup/measurement so every scenario starts from the same seed state (for `todos.add` the warmup and measured windows share one run as usual).

Before measuring each server on every run, `bench.mjs` verifies the full contract: JSON-RPC result envelopes with id echo (including a string id), seeded list (all, `done:true`, `done:false`), `watch` SSE (all/filtered items in order, `text/event-stream`, invalid filter error `-32602`), `get` hit/miss (`-32004`)/invalid id (`-32602`)/missing id param (`-32602`), unknown method (`-32601`), `add` valid/empty/101-char/100-char title, `finish` update/miss/invalid id/negative id, and that `reset` restores the seed.

Measured scenarios (each target gets the same JSON-RPC requests):

- **`list`** — `todos.list` over `POST /rpc`: reads 100 todos and returns a ~4 KB JSON array inside a JSON-RPC result envelope (large read payload)
- **`get`** — `todos.get` over `POST /rpc`: reads one todo via JSON-RPC params (small read payload)
- **`add`** — `todos.add` over `POST /rpc`: validates and creates a todo in the bounded store (small write payload)
- **`update`** (`todos.finish`) — `todos.finish` over `POST /rpc`: validates and mutates an existing todo (small write payload)
- **`stream`** (`todos.watch`) — `todos.watch` over `POST /rpc` with `Accept: text/event-stream`: streams the matching todos as Server-Sent Events (100 `event: item` frames for the seed state, ~6 KB total)

Metrics collected with `oha`:

- **Throughput:** requests/second and response payload MB/s
- **Latency:** p50, p95, p99, p99.9 (min/max/mean in raw JSON)
- **Reliability:** non-200s/errors; any failure aborts that target (or use `--keep-going`)
- **Process cost:** startup time to the first 200, peak RSS sampled every 200 ms after readiness

The report is the **median of 3 independent server process runs**; target/scenario order rotates between runs and short cooldowns are applied. Raw runs are kept in `results/latest.json`.

**Not covered right now:** Hyper's TechEmpower-style raw routes (`/plaintext`, `/json`, `/users/:id`, `POST /users`), pipelining, WebSockets, live SSE producers/subscriptions (shipped streaming is finite buffered SSE), multipart uploads, lifecycle hooks/plugins, OpenAPI docs, DB work, TLS, parameterized routes, multi-worker pools, mixed concurrent read/write traffic, or JS bundle size.

## Targets

| Target | Example | Runtime | Validation / style |
|---|---|---|---|
| `blood-rpc` | [`servers/blood/`](servers/blood) | Blood native (`blood build --release`, port 4101) | `Title` 1..100, `ById` u64, `Filter` Option\<bool\>, derived `rpc.Type`; `Store.Memory` service; `rpc.Http` canonical JSON-RPC 2.0 |
| `Bun.serve` | [`servers/bun.ts`](servers/bun.ts) | Bun (4104) | manual JSON-RPC dispatch + guards (raw runtime baseline) |
| `Elysia` | [`servers/elysia.ts`](servers/elysia.ts) | Bun (4102) | Elysia 1.4 TypeBox schema on `add`/`finish`; manual JSON-RPC dispatch |
| `Elysia 2 RC` | [`servers/elysia2.ts`](servers/elysia2.ts) | Bun (4105) | Elysia 2.0 RC schema via `elysia2` alias, `(path, hook, handler)` order; manual JSON-RPC dispatch |
| `Hono` | [`servers/hono.ts`](servers/hono.ts) | Bun (4103) | manual JSON-RPC dispatch + guards |
| `h3` | [`servers/h3.ts`](servers/h3.ts) | Bun (4107) | manual JSON-RPC dispatch + guards; h3 v2 `H3` + `readBody` |
| `Hyper` | [`servers/hyper.ts`](servers/hyper.ts) | Bun (4113) | valibot Standard Schema on `params`/bodies; manual JSON-RPC dispatch; `MINIMAL_SECURITY` |
| `Fastify` | [`servers/fastify.mjs`](servers/fastify.mjs) | Node.js (4109) | manual JSON-RPC dispatch + guards |
| `Koa` | [`servers/koa.mjs`](servers/koa.mjs) | Node.js (4110) | manual JSON-RPC dispatch + guards; `@koa/router` + `@koa/bodyparser` |
| `Express` | [`servers/express.mjs`](servers/express.mjs) | Node.js (4111) | manual JSON-RPC dispatch + guards; `etag`/`x-powered-by` disabled |
| `Nest` | [`servers/nest.mjs`](servers/nest.mjs) | Node.js (4112) | manual JSON-RPC dispatch + guards; Express adapter |
| `Laravel` | [`servers/laravel/`](servers/laravel) | PHP via Octane + FrankenPHP (4114) | `TodoBench` static state service + manual JSON-RPC dispatch/validation; stateless API route |
| `Gin` | [`servers/gin/main.go`](servers/gin/main.go) | Go (4106) | Gin binding on `add`; manual JSON checks on other methods; mutex-protected store |
| `Echo` | [`servers/echo/main.go`](servers/echo/main.go) | Go (4108) | manual JSON validation; mutex-protected store |

Every target also serves `todos.watch` for a JSON-RPC request to `POST /rpc` with `Accept: text/event-stream`, writing one `event: item` frame per matching todo (raw todo JSON, not a JSON-RPC envelope). An invalid filter returns a JSON-RPC `-32602` error at HTTP `200 application/json` instead of opening the stream. Blood uses `rpc.stream` / `r.stream` (buffered SSE); the other targets use their native streaming response or SSE helper while keeping the same wire format and filter semantics.

## Hyper parity

Hyper's published benchmark compares 12 frameworks: Hyper (minimal), Hono, Elysia v2 RC, Elysia, h3, Fastify, Gin, Express, Koa, Nest, Echo and Laravel. `blood-bench` includes **all 12**, plus `blood-rpc` and the raw `Bun.serve` baseline.

Important differences from Hyper's published table:

- Hyper measures TechEmpower-style routes (`GET /plaintext`, `GET /json`, `GET /users/:id?name=ada`, `POST /users`) with pipeline depth 16 for plaintext. `blood-bench` instead runs a **realistic todo CRUD + SSE JSON-RPC 2.0 suite** over the shared `POST /rpc` wire contract so **blood-rpc can participate without special-casing**; results are comparative across these 14 targets, not directly comparable to Hyper's published numbers.
- Hyper's published data uses Bun 1.5.0 with AOT-compiled binaries (`bun compile --production --trim`). Here the Bun family runs via `bun run` (JIT) on Bun 1.4.4.
- Hyper's `realWorldRps` is the average of Params+query and JSON POST; not a separate measurement here. We report per-operation throughput, latency percentiles, startup and peak RSS; bundle size is not tracked.
- Hyper runs Go targets with `GOMAXPROCS=1`; we do the same for Gin and Echo. Hyper uses `MINIMAL_SECURITY` for Hyper; our Hyper target does too.
- `@hyper/core` is not published on npm, so Hyper `v1.5.0` core source is vendored under [`vendor/hyper-core/`](vendor/hyper-core) from tag `v1.5.0` (MIT).

## Current versions

- **Elysia:** `1.4.34`
- **Elysia 2 RC:** `2.0.0-rc.13` (`npm:elysia@2.0.0-rc.13`, aliased as `elysia2`)
- **Hono:** `5.0.5`
- **h3:** `2.1.2`
- **Hyper:** `1.5.0` (vendored core, `MINIMAL_SECURITY`)
- **Fastify:** `5.12.10`
- **Koa:** `3.3.1` (`@koa/router` 16.0.0, `@koa/bodyparser` 6.1.0)
- **Express:** `5.3.0`
- **Nest:** `12.7.6` (`@nestjs/platform-express`)
- **Gin:** `v1.12.0` (Go module requires Go 1.25+)
- **Echo:** `v4.16.0` (Go module requires Go 1.25+)
- **Laravel:** framework `v13.49.0`, Octane `v2.28.0`, FrankenPHP `v1.14.2` (embedded PHP 8.6.1)
- **Blood:** `0.0.23`
- **Bun:** `1.4.4`
- **Node.js:** tested with `v26.15.1`
- **Go:** tested with `go1.26.6`
- **PHP / Composer (setup):** PHP `8.5.12`, Composer `2.11.2`
- **oha:** `1.16.0`

## Run it

Prerequisites:

- [Blood](https://blood-lang.org) 0.0.23 (pinned in [`../workspace.blood`](../workspace.blood)); run `sh install.sh` from the repository root if needed.
- [Bun](https://bun.sh) 1.2+ (also used as the benchmark runner)
- [Node.js](https://nodejs.org) 20+ (real Node binary for Fastify/Koa/Express/Nest)
- [Go](https://go.dev) 1.25+ (Gin/Echo)
- PHP 8.2+ and Composer for Laravel: `brew install php composer` (or skip Laravel; see below). Laravel setup downloads FrankenPHP and Composer packages (~212 MB + packages) on first use.
- [`oha`](https://github.com/hatoo/oha) load generator: `brew install oha` or `cargo install oha`

```sh
cd blood-bench
bun install          # once
bun run bench        # full run: 14 targets x 3 runs x 5 scenarios x (3s measured + 1s warmup), ~15+ min
```

The default run:

1. Builds the Blood server (`blood build bench.main --release`) and Go servers (`go build`), and runs [`servers/laravel/setup.sh`](servers/laravel/setup.sh) if Laravel is selected and not yet prepared.
2. For each run, starts each server in its own process (ports `4101`–`4114`), measures startup to the first `POST /rpc` 200, verifies the full JSON-RPC contract, then for each scenario resets state and runs `oha` warmup + measurement while sampling RSS every 200 ms.
3. Rotates target/scenario order between runs and writes [`results/latest.md`](results/latest.md) and [`results/latest.json`](results/latest.json).

If PHP/Composer are missing, Laravel is skipped automatically when using the default target list. To run without it explicitly:

```sh
bun bench.mjs --targets blood,bun,elysia,elysia2,hono,h3,hyper,fastify,koa,express,nest,gin,echo
```

Useful options (run `bun bench.mjs --help` for all):

```sh
bun bench.mjs --duration 5 --connections 128 --runs 5
bun bench.mjs --targets blood,elysia,elysia2,hyper --scenarios list,add
bun bench.mjs --targets gin,echo,laravel
bun bench.mjs --oha-threads 4
bun bench.mjs --keep-going --no-files
```

`--keep-going` records a failed target and continues the rest (partial JSON/Markdown is still written; exit code is 1). `--skip-build` reuses the existing Blood/Gin/Echo binaries and prepared Laravel app. `oha` runs with 2 worker threads by default so it does not consume every core and starve the server under test.

> **Historical snapshot:** The sample results below were generated before the benchmark migrated to the canonical JSON-RPC 2.0 wire (`POST /rpc`), so their scenario labels and contract-check notes still describe the older `GET/POST /rpc/{name}` endpoints and HTTP `404`/`422` errors. The measurements are kept unchanged; [`results/latest.md`](results/latest.md) and [`results/latest.json`](results/latest.json) also predate the migration. Re-run `bun run bench` to regenerate both.

<!-- SAMPLE_RESULTS_START -->

Snapshot from [`results/latest.md`](results/latest.md) — generated `2026-12-25T22:43:14.448Z` on the machine described below.

### Environment

- **CPU:** Apple M4 Pro (14 logical cores)
- **Memory:** 48 GB
- **OS:** darwin 25.5.0 (arm64)
- **Blood:** blood 0.0.23 (#d1b78d0b, store vintage #ce5d0f30)
- **Bun:** 1.4.4
- **Node:** v26.15.1
- **Runner:** bun 1.4.4
- **Elysia:** 1.4.34
- **Elysia 2 RC:** 2.0.0-rc.13
- **Hono:** 5.0.5
- **h3:** 2.1.2
- **Hyper:** 1.5.0
- **Fastify:** 5.12.10
- **Koa:** 3.3.1
- **Express:** 5.3.0
- **Nest:** 12.7.6
- **Gin:** v1.12.0
- **Echo:** v4.16.0
- **Go:** go version go1.26.6 darwin/arm64
- **Laravel:** v13.49.0 (Octane v2.28.0)
- **FrankenPHP:** FrankenPHP v1.14.2 PHP 8.6.1 Caddy v2.11.9 h1:bhZtcRKQOq0fuLvEgCdPYvUxXyGn9kzjG4lh2332DTE=
- **PHP:** PHP 8.5.12 (cli) (built: Oct 19 2026 17:02:46) (NTS)
- **Composer:** Composer version 2.11.2 2026-11-10 10:09:37
- **oha:** oha 1.16.0
- **Commit:** ecd5f4e

### Method

- 64 keep-alive connections, 3s measured per scenario, 1s warmup, median of 3 independent server runs.
- `oha` runs with 2 worker threads to leave CPU for the server.
- Bun (JIT via `bun run`): Bun.serve, Elysia, Elysia 2 RC, Hono, h3, Hyper (MINIMAL_SECURITY). Node.js: Fastify, Koa, Express, Nest. Native: blood-rpc (Blood `--release`), Gin and Echo (`go build`, GOMAXPROCS=1). PHP: Laravel (Octane + FrankenPHP worker).
- Contract checks before each run: seeded todo list/get/filter, add + finish writes, 100-char title boundary, 422 invalid input, 404 missing todo, and reset restore.
- Load generator `oha` runs on the same machine; treat numbers as comparative, not maximum capacity.

### Throughput and latency (median)

#### todos.list — GET /rpc/todos.list (100-todo JSON array)

| Target | Runtime | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| blood-rpc | Blood native | 112,731 | 0.529 | 0.740 | 1.173 | 1.340 | 433.80 | 100% |
| Bun.serve | Bun | 105,964 | 0.607 | 0.858 | 1.238 | 1.442 | 407.76 | 100% |
| Elysia | Bun | 102,511 | 0.615 | 0.888 | 1.251 | 1.519 | 394.47 | 100% |
| Elysia 2 RC | Bun | 106,665 | 0.600 | 0.864 | 1.230 | 1.460 | 410.46 | 100% |
| Hono | Bun | 101,248 | 0.621 | 0.872 | 1.264 | 1.484 | 389.61 | 100% |
| h3 | Bun | 99,641 | 0.631 | 0.901 | 1.288 | 1.538 | 383.43 | 100% |
| Hyper | Bun | 98,799 | 0.638 | 0.923 | 1.301 | 1.555 | 380.19 | 100% |
| Fastify | Node.js | 77,609 | 0.805 | 0.924 | 1.634 | 1.782 | 298.64 | 100% |
| Koa | Node.js | 58,288 | 1.058 | 1.251 | 2.136 | 2.386 | 224.30 | 100% |
| Express | Node.js | 56,062 | 1.092 | 1.306 | 2.239 | 2.495 | 215.73 | 100% |
| Nest | Node.js | 45,006 | 1.376 | 1.654 | 2.767 | 3.161 | 173.19 | 100% |
| Laravel | PHP (FrankenPHP) | 2,881 | 22.09 | 23.66 | 25.33 | 25.79 | 11.09 | 100% |
| Gin | Go | 54,864 | 1.157 | 1.820 | 1.999 | 2.339 | 211.12 | 100% |
| Echo | Go | 58,906 | 1.083 | 1.601 | 1.789 | 2.224 | 226.73 | 100% |

<details><summary>Run spread</summary>

| Target | Min req/s | Median req/s | Max req/s |
|---|---:|---:|---:|
| blood-rpc | 111,646 | 112,731 | 113,580 |
| Bun.serve | 104,257 | 105,964 | 108,691 |
| Elysia | 99,900 | 102,511 | 102,711 |
| Elysia 2 RC | 105,442 | 106,665 | 106,904 |
| Hono | 101,178 | 101,248 | 101,600 |
| h3 | 99,284 | 99,641 | 101,623 |
| Hyper | 97,703 | 98,799 | 99,732 |
| Fastify | 76,905 | 77,609 | 80,732 |
| Koa | 57,661 | 58,288 | 59,493 |
| Express | 54,816 | 56,062 | 56,629 |
| Nest | 44,641 | 45,006 | 45,168 |
| Laravel | 2,809 | 2,881 | 2,885 |
| Gin | 54,792 | 54,864 | 55,111 |
| Echo | 58,165 | 58,906 | 58,909 |

</details>

#### todos.get — GET /rpc/todos.get (single todo)

| Target | Runtime | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| blood-rpc | Blood native | 227,519 | 0.247 | 0.486 | 0.615 | 0.754 | 8.46 | 100% |
| Bun.serve | Bun | 142,378 | 0.470 | 0.637 | 0.970 | 1.077 | 5.30 | 100% |
| Elysia | Bun | 138,940 | 0.480 | 0.680 | 0.998 | 1.246 | 5.17 | 100% |
| Elysia 2 RC | Bun | 144,193 | 0.467 | 0.631 | 0.968 | 1.373 | 5.36 | 100% |
| Hono | Bun | 145,360 | 0.468 | 0.624 | 0.965 | 1.082 | 5.41 | 100% |
| h3 | Bun | 138,316 | 0.483 | 0.668 | 0.996 | 1.218 | 5.14 | 100% |
| Hyper | Bun | 132,331 | 0.496 | 0.727 | 1.018 | 1.252 | 4.92 | 100% |
| Fastify | Node.js | 111,277 | 0.577 | 0.700 | 1.185 | 1.557 | 4.14 | 100% |
| Koa | Node.js | 78,902 | 0.789 | 0.930 | 1.590 | 1.818 | 2.93 | 100% |
| Express | Node.js | 79,340 | 0.785 | 0.912 | 1.582 | 1.746 | 2.95 | 100% |
| Nest | Node.js | 59,852 | 1.018 | 1.250 | 2.093 | 2.347 | 2.23 | 100% |
| Laravel | PHP (FrankenPHP) | 3,019 | 21.01 | 22.96 | 23.69 | 24.15 | 0.11 | 100% |
| Gin | Go | 105,250 | 0.588 | 0.979 | 1.224 | 1.405 | 3.91 | 100% |
| Echo | Go | 106,132 | 0.593 | 0.914 | 1.075 | 1.238 | 4.05 | 100% |

<details><summary>Run spread</summary>

| Target | Min req/s | Median req/s | Max req/s |
|---|---:|---:|---:|
| blood-rpc | 226,377 | 227,519 | 231,573 |
| Bun.serve | 141,787 | 142,378 | 147,282 |
| Elysia | 135,411 | 138,940 | 140,286 |
| Elysia 2 RC | 143,539 | 144,193 | 144,627 |
| Hono | 143,074 | 145,360 | 145,952 |
| h3 | 134,889 | 138,316 | 143,410 |
| Hyper | 131,484 | 132,331 | 133,384 |
| Fastify | 109,757 | 111,277 | 112,951 |
| Koa | 78,733 | 78,902 | 79,597 |
| Express | 78,091 | 79,340 | 80,528 |
| Nest | 59,244 | 59,852 | 60,725 |
| Laravel | 2,980 | 3,019 | 3,046 |
| Gin | 104,949 | 105,250 | 105,804 |
| Echo | 105,821 | 106,132 | 106,485 |

</details>

#### todos.add — POST /rpc/todos.add (create todo)

| Target | Runtime | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| blood-rpc | Blood native | 222,731 | 0.246 | 0.504 | 0.632 | 0.760 | 9.56 | 100% |
| Bun.serve | Bun | 132,698 | 0.499 | 0.699 | 1.039 | 1.176 | 5.69 | 100% |
| Elysia | Bun | 126,124 | 0.515 | 0.759 | 1.071 | 1.372 | 5.41 | 100% |
| Elysia 2 RC | Bun | 131,384 | 0.502 | 0.716 | 1.046 | 1.412 | 5.64 | 100% |
| Hono | Bun | 120,802 | 0.531 | 0.776 | 1.092 | 1.331 | 5.18 | 100% |
| h3 | Bun | 122,705 | 0.532 | 0.780 | 1.097 | 1.317 | 5.27 | 100% |
| Hyper | Bun | 114,008 | 0.560 | 0.826 | 1.149 | 1.383 | 4.89 | 100% |
| Fastify | Node.js | 95,170 | 0.662 | 0.785 | 1.340 | 1.467 | 4.08 | 100% |
| Koa | Node.js | 67,140 | 0.913 | 1.097 | 1.860 | 2.127 | 2.87 | 100% |
| Express | Node.js | 70,480 | 0.871 | 1.042 | 1.763 | 2.015 | 3.01 | 100% |
| Nest | Node.js | 55,777 | 1.084 | 1.383 | 2.221 | 2.611 | 2.38 | 100% |
| Laravel | PHP (FrankenPHP) | 3,108 | 20.51 | 22.00 | 23.31 | 24.08 | 0.13 | 100% |
| Gin | Go | 99,227 | 0.625 | 1.056 | 1.285 | 1.457 | 4.26 | 100% |
| Echo | Go | 104,544 | 0.601 | 0.929 | 1.093 | 1.280 | 4.59 | 100% |

<details><summary>Run spread</summary>

| Target | Min req/s | Median req/s | Max req/s |
|---|---:|---:|---:|
| blood-rpc | 222,162 | 222,731 | 229,518 |
| Bun.serve | 131,073 | 132,698 | 132,722 |
| Elysia | 124,093 | 126,124 | 127,551 |
| Elysia 2 RC | 130,183 | 131,384 | 132,127 |
| Hono | 120,149 | 120,802 | 124,529 |
| h3 | 119,382 | 122,705 | 122,870 |
| Hyper | 113,833 | 114,008 | 116,783 |
| Fastify | 95,055 | 95,170 | 95,738 |
| Koa | 66,983 | 67,140 | 67,761 |
| Express | 70,162 | 70,480 | 71,377 |
| Nest | 54,633 | 55,777 | 56,079 |
| Laravel | 3,090 | 3,108 | 3,181 |
| Gin | 99,175 | 99,227 | 99,577 |
| Echo | 103,799 | 104,544 | 104,782 |

</details>

#### todos.finish — POST /rpc/todos.finish (mark todo done)

| Target | Runtime | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| blood-rpc | Blood native | 227,043 | 0.241 | 0.499 | 0.627 | 0.764 | 8.44 | 100% |
| Bun.serve | Bun | 131,178 | 0.504 | 0.695 | 1.038 | 1.135 | 4.88 | 100% |
| Elysia | Bun | 100,694 | 0.621 | 0.915 | 1.285 | 1.557 | 3.75 | 100% |
| Elysia 2 RC | Bun | 130,105 | 0.507 | 0.717 | 1.053 | 1.405 | 4.84 | 100% |
| Hono | Bun | 121,075 | 0.534 | 0.769 | 1.096 | 1.278 | 4.50 | 100% |
| h3 | Bun | 120,175 | 0.538 | 0.791 | 1.109 | 1.333 | 4.47 | 100% |
| Hyper | Bun | 116,394 | 0.553 | 0.822 | 1.143 | 1.361 | 4.33 | 100% |
| Fastify | Node.js | 95,541 | 0.661 | 0.783 | 1.339 | 1.479 | 3.55 | 100% |
| Koa | Node.js | 67,253 | 0.912 | 1.084 | 1.849 | 2.048 | 2.50 | 100% |
| Express | Node.js | 70,537 | 0.872 | 1.039 | 1.773 | 1.980 | 2.62 | 100% |
| Nest | Node.js | 55,399 | 1.101 | 1.363 | 2.260 | 2.567 | 2.06 | 100% |
| Laravel | PHP (FrankenPHP) | 3,035 | 20.98 | 22.72 | 23.44 | 24.23 | 0.11 | 100% |
| Gin | Go | 100,487 | 0.618 | 1.040 | 1.271 | 1.439 | 3.74 | 100% |
| Echo | Go | 103,787 | 0.607 | 0.930 | 1.098 | 1.280 | 3.96 | 100% |

<details><summary>Run spread</summary>

| Target | Min req/s | Median req/s | Max req/s |
|---|---:|---:|---:|
| blood-rpc | 224,915 | 227,043 | 227,710 |
| Bun.serve | 131,034 | 131,178 | 132,473 |
| Elysia | 99,730 | 100,694 | 100,705 |
| Elysia 2 RC | 127,521 | 130,105 | 132,244 |
| Hono | 120,235 | 121,075 | 123,752 |
| h3 | 119,112 | 120,175 | 120,957 |
| Hyper | 113,742 | 116,394 | 116,880 |
| Fastify | 93,404 | 95,541 | 96,761 |
| Koa | 66,650 | 67,253 | 68,264 |
| Express | 70,167 | 70,537 | 70,998 |
| Nest | 55,177 | 55,399 | 56,357 |
| Laravel | 2,995 | 3,035 | 3,055 |
| Gin | 99,378 | 100,487 | 100,507 |
| Echo | 103,584 | 103,787 | 104,553 |

</details>

### Process overhead (median)

| Target | Runtime | Startup to first 200 (ms) | Peak RSS (MB) | RSS after run (MB) |
|---|---|---:|---:|---:|
| blood-rpc | Blood native | 7.5 | 2.5 | 2.5 |
| Bun.serve | Bun | 14.4 | 48.4 | 48.4 |
| Elysia | Bun | 50.0 | 101.9 | 101.9 |
| Elysia 2 RC | Bun | 47.6 | 70.3 | 70.3 |
| Hono | Bun | 19.1 | 51.8 | 51.8 |
| h3 | Bun | 19.7 | 60.4 | 60.4 |
| Hyper | Bun | 26.2 | 60.1 | 60.1 |
| Fastify | Node.js | 131.3 | 124.3 | 124.3 |
| Koa | Node.js | 126.9 | 130.9 | 130.9 |
| Express | Node.js | 82.2 | 138.7 | 138.7 |
| Nest | Node.js | 242.5 | 164.7 | 159.7 |
| Laravel | PHP (FrankenPHP) | 455.6 | 251.3 | 251.3 |
| Gin | Go | 40.7 | 21.6 | 21.6 |
| Echo | Go | 21.5 | 16.7 | 16.7 |

Peak RSS is sampled every 200 ms from the main server process after readiness while it serves warmup and measured traffic; multi-process workers are not summed. Startup is process launch to the first 200 response (before contract verification).

<!-- SAMPLE_RESULTS_END -->

## Run an example server by hand

From the repository root, with `blood-bench` dependencies installed:

```sh
# Blood RPC (from the repository root)
blood run bench.main

# Bun-based servers (from blood-bench/)
cd blood-bench
bun run serve:bun
bun run serve:elysia
bun run serve:elysia2
bun run serve:hono
bun run serve:h3
bun run serve:hyper

# Node.js servers (from blood-bench/)
bun run serve:fastify
bun run serve:koa
bun run serve:express
bun run serve:nest

# Laravel (Octane + FrankenPHP; run setup.sh once first)
bash servers/laravel/setup.sh
bun run serve:laravel

# Go servers
bun run serve:gin
bun run serve:echo
```

Ports: blood `4101`, Elysia `4102`, Hono `4103`, Bun.serve `4104`, Elysia 2 RC `4105`, Gin `4106`, h3 `4107`, Echo `4108`, Fastify `4109`, Koa `4110`, Express `4111`, Nest `4112`, Hyper `4113`, Laravel `4114`.

```sh
curl --json '{"jsonrpc":"2.0","method":"todos.reset","params":{},"id":1}' http://127.0.0.1:4101/rpc
curl --json '{"jsonrpc":"2.0","method":"todos.list","params":{},"id":2}' http://127.0.0.1:4101/rpc
curl --json '{"jsonrpc":"2.0","method":"todos.get","params":{"id":42},"id":3}' http://127.0.0.1:4101/rpc
curl --json '{"jsonrpc":"2.0","method":"todos.add","params":{"title":"buy milk"},"id":4}' http://127.0.0.1:4101/rpc
curl --json '{"jsonrpc":"2.0","method":"todos.finish","params":{"id":41},"id":5}' http://127.0.0.1:4113/rpc
curl -N --json '{"jsonrpc":"2.0","method":"todos.watch","params":{},"id":6}' -H 'Accept: text/event-stream' http://127.0.0.1:4101/rpc
```

A JSON-RPC error response also has HTTP status `200`, for example:

```sh
curl --json '{"jsonrpc":"2.0","method":"todos.get","params":{"id":999999},"id":7}' http://127.0.0.1:4101/rpc
# {"jsonrpc":"2.0","error":{"code":-32004,"message":"no todo 999999","data":{"code":"not_found","message":"no todo 999999"}},"id":7}
```

## Fairness notes

- **Runtime differences are real and intentional:** Bun targets run on Bun 1.4.4 (`bun run`, JIT), Node targets on real Node.js 26, Go targets as native binaries with `GOMAXPROCS=1`, Laravel on Octane + FrankenPHP worker mode, and blood-rpc as a native release binary. Elysia 2 RC is a pre-release (`2.0.0-rc.13`).
- **Validation differs by framework idiom:** every target accepts the same JSON-RPC 2.0 `POST /rpc` Request object and returns the same response envelopes and error codes. Blood derives `rpc.Type` from type constraints; Elysia/Elysia 2 use TypeBox schemas on `add`/`finish`; Hyper uses valibot Standard Schema; Gin uses binding validation on `add` and manual JSON checks elsewhere; Hono, h3, Bun.serve, Fastify, Koa, Express, Nest, Echo and Laravel use manual JSON-RPC dispatch/guards. All enforce the same 1..100 title bound and non-negative integer ids on the benchmark payloads (ASCII).
- **State semantics:** every server keeps the same seeded 100-todo store with 200-item ring overflow and a per-worker in-memory store. Laravel's Octane runs one worker, so its static state stays consistent. The benchmark is a single-process comparison, not multi-worker scaling.
- **Errors and extension coverage:** `bench.mjs` asserts JSON-RPC error codes `-32602` (invalid params), `-32004` (missing todo) and `-32601` (unknown method) at HTTP `200 application/json`. Parse error (`-32700`), invalid request (`-32600`), notifications (`204 No Content`), batches and string/numeric id echo are covered by [`servers/blood/bench_tests.blood`](servers/blood/bench_tests.blood) and the shared contract; malformed JSON is not part of the per-target oracle checks.
- **Memory:** peak RSS is sampled every 200 ms for the main server process only; multi-process workers are not summed. Hyper reports post-load RSS summed over workers. Startup is measured to the first 200 response, before contract verification.
- **Bun JIT vs Hyper AOT:** Hyper's published numbers use AOT-compiled Bun 1.5 binaries; these results use JIT on Bun 1.4.4. Compare within this table, not against Hyper's site numbers.
- `oha` shares the machine with the servers. Use a dedicated load-generator host for absolute capacity numbers; use this setup for apples-to-apples comparison.

## Files

```
blood-bench/
├── bench.mjs                 # orchestrator: build, spawn, verify, reset, load, aggregate, report
├── package.json              # JS framework deps (Bun/Node)
├── servers/
│   ├── blood/                # Blood RPC CRUD API (4101): api, store, server, contract test
│   ├── bun.ts                # Bun.serve (4104)
│   ├── elysia.ts             # Elysia 1.4 on Bun (4102)
│   ├── elysia2.ts            # Elysia 2.0 RC on Bun (4105)
│   ├── hono.ts               # Hono on Bun (4103)
│   ├── h3.ts                 # h3 v2 on Bun (4107)
│   ├── hyper.ts              # Hyper 1.5.0 minimal on Bun (4113)
│   ├── fastify.mjs           # Fastify on Node.js (4109)
│   ├── koa.mjs               # Koa on Node.js (4110)
│   ├── express.mjs           # Express on Node.js (4111)
│   ├── nest.mjs              # Nest on Node.js (4112)
│   ├── gin/                  # Gin on Go (4106)
│   ├── echo/                 # Echo on Go (4108)
│   └── laravel/              # Laravel Octane + FrankenPHP setup/start (4114)
├── vendor/hyper-core/        # vendored @hyper/core v1.5.0 source (MIT)
└── results/
    ├── latest.md             # generated markdown summary
    └── latest.json           # generated summary + raw runs
```
