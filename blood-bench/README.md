# 🩸 blood-bench

HTTP throughput and latency benchmark comparing **blood-rpc** with **Bun.serve**, **Elysia (1.4 and 2.0 RC)**, **HonoJS** and **Gin** on identical, validated JSON endpoints.

Every target receives the exact same requests from the same load generator (`oha`), so differences come from the framework and runtime rather than route shape or payload size.

## What is being tested right now

The benchmark measures two tiny validated JSON endpoints over HTTP/1.1 loopback, with no database, TLS, logging middleware or business logic:

| Scenario | Request | Expected response |
|---|---|---|
| `post` | `POST /rpc/greet` with `{"name":"world"}` | `200 {"message":"hello world"}` |
| `get` | `GET /rpc/hello?input=%7B%22name%22%3A%22world%22%7D` | `200 {"message":"hello world"}` |
| invalid | `POST /rpc/greet` with `{"name":""}` | `422` |

For each target and each run, `bench.mjs` verifies the valid responses and the `422` rejection, does a warmup, then measures with `oha`:

- **Throughput:** requests/second and response payload MB/s
- **Latency:** p50, p95, p99, p99.9 (and a min/max/mean in the raw JSON)
- **Reliability:** non-200s/errors; any failure aborts the run
- **Process cost:** startup time to first validated 200 and peak RSS sampled every 200 ms

It reports the **median of 3 independent server process runs**, rotating target/scenario order between runs. Raw runs are kept in `results/latest.json`.

What it does **not** cover yet: WebSockets/SSE, multipart uploads, middleware/hooks, plugins, OpenAPI/docs, database work, Node runtimes, TLS, or parameterized routes.

## Targets

| Target | Example | Runtime | Validation |
|---|---|---|---|
| `blood-rpc` | [`servers/blood/`](servers/blood) | native binary (`blood build --release`) | `type Name = str where self.len() >= 1 && self.len() <= 64` checked by derived `rpc.Type` |
| `Bun.serve` | [`servers/bun.ts`](servers/bun.ts) | Bun | manual type guard (raw runtime baseline, no framework) |
| `Elysia` | [`servers/elysia.ts`](servers/elysia.ts) | Bun | Elysia 1.4 `t.Object({ name: t.String({ minLength: 1, maxLength: 64 }) })` |
| `Elysia 2 RC` | [`servers/elysia2.ts`](servers/elysia2.ts) | Bun | Elysia 2.0 RC schema via `elysia2` npm alias (`(path, hook, handler)` route order) |
| `Hono` | [`servers/hono.ts`](servers/hono.ts) | Bun | manual type guard (zero extra dependencies) |
| `Gin` | [`servers/gin/main.go`](servers/gin/main.go) | native Go binary (`go build`) | Gin binding `required,min=1,max=64` on POST; manual name check on GET |

Current versions (see [`results/latest.md`](results/latest.md) for the full list):

- **Elysia:** `1.4.34`
- **Elysia 2 RC:** `2.0.0-rc.13` (`npm:elysia@2.0.0-rc.13`, aliased as `elysia2`)
- **Hono:** `5.0.5`
- **Gin:** `v1.12.0` (Go `1.25+` required; tested on Go `1.26.6`)
- **Blood:** `0.0.23`
- **Bun:** `1.4.4`
- **oha:** `1.16.0`

## Run it

Prerequisites:

- [Blood](https://blood-lang.org) 0.0.23 (pinned in [`../workspace.blood`](../workspace.blood)); run `sh install.sh` from the repository root if needed.
- [Bun](https://bun.sh) 1.2+
- [Go](https://go.dev) 1.25+ (for Gin)
- [`oha`](https://github.com/hatoo/oha) load generator: `brew install oha` or `cargo install oha`

```sh
cd blood-bench
bun install          # once
bun run bench        # full run: 3 runs x 5s measured + 2s warmup per scenario
```

Useful options (run `bun bench.mjs --help` for all):

```sh
bun bench.mjs --duration 10 --connections 128 --runs 5
bun bench.mjs --targets blood,elysia,elysia2,gin --scenarios post
bun bench.mjs --oha-threads 4
bun bench.mjs --no-files
```

The default run:

1. Builds the Blood server (`blood build bench.main --release`) and the Gin server (`go build`).
2. For each run, starts each server in its own process: `:4101` blood, `:4104` Bun.serve, `:4102` Elysia, `:4105` Elysia 2 RC, `:4103` Hono, `:4106` Gin.
3. Measures startup to the first validated 200, verifies the contract, then runs `oha` for warmup and the measured window.
4. Writes [`results/latest.md`](results/latest.md) and [`results/latest.json`](results/latest.json).

`oha` runs with 2 worker threads by default so it does not consume every core and starve the server under test; pass `--oha-threads` to change it.

## Sample results

From [`results/latest.md`](results/latest.md) on 2026-12-25 (UTC):

- **CPU:** Apple M4 Pro, 14 logical cores
- **Memory:** 48 GB
- **OS:** macOS 26.5.2 (darwin 25.5.0, arm64)
- **Versions:** Blood 0.0.23, Bun 1.4.4, Elysia 1.4.34, Elysia 2 RC 2.0.0-rc.13, Hono 5.0.5, Gin v1.12.0 (Go 1.26.6), oha 1.16.0
- **Settings:** 64 keep-alive connections, 5s measured, 2s warmup, median of 3 runs, loopback HTTP/1.1, no TLS

### POST `/rpc/greet` (JSON body)

| Target | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |
|---|---:|---:|---:|---:|---:|---:|---:|
| blood-rpc | 203,295 | 0.289 | 0.549 | 0.681 | 0.807 | 4.85 | 100% |
| Bun.serve | 121,108 | 0.518 | 0.779 | 1.084 | 1.281 | 2.89 | 100% |
| Elysia | 118,106 | 0.528 | 0.823 | 1.116 | 1.372 | 2.82 | 100% |
| Elysia 2 RC | 120,816 | 0.518 | 0.826 | 1.096 | 1.465 | 2.88 | 100% |
| Hono | 115,268 | 0.541 | 0.826 | 1.127 | 1.376 | 2.75 | 100% |
| Gin | 141,165 | 0.393 | 0.987 | 1.362 | 1.725 | 3.37 | 100% |

### GET `/rpc/hello` (JSON query)

| Target | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |
|---|---:|---:|---:|---:|---:|---:|---:|
| blood-rpc | 200,189 | 0.293 | 0.567 | 0.697 | 0.885 | 4.77 | 100% |
| Bun.serve | 131,461 | 0.482 | 0.729 | 0.999 | 1.162 | 3.13 | 100% |
| Elysia | 128,688 | 0.493 | 0.778 | 1.034 | 1.271 | 3.07 | 100% |
| Elysia 2 RC | 132,606 | 0.478 | 0.775 | 1.010 | 1.416 | 3.16 | 100% |
| Hono | 132,110 | 0.482 | 0.728 | 1.003 | 1.202 | 3.15 | 100% |
| Gin | 144,594 | 0.392 | 0.903 | 1.297 | 1.660 | 3.45 | 100% |

### Process overhead

| Target | Startup to first 200 (ms) | Peak RSS (MB) | RSS after run (MB) |
|---|---:|---:|---:|
| blood-rpc | 6.3 | 2.4 | 2.4 |
| Bun.serve | 12.5 | 40.6 | 40.6 |
| Elysia | 41.5 | 61.6 | 61.5 |
| Elysia 2 RC | 44.2 | 66.2 | 66.2 |
| Hono | 20.0 | 49.1 | 49.1 |
| Gin | 12.8 | 30.3 | 30.3 |

Numbers are machine-specific and this is a single-host loopback test, not a claim of maximum capacity.

## Run an example server by hand

From the repository root, with `blood-bench` dependencies installed:

```sh
# Blood RPC (from the repository root)
blood run bench.main

# JS servers (from blood-bench/)
cd blood-bench
bun run serve:bun
bun run serve:elysia
bun run serve:elysia2
bun run serve:hono

# Gin
cd servers/gin && go run .        # or: bun run serve:gin from blood-bench/
```

Then (ports: blood `4101`, Elysia `4102`, Hono `4103`, Bun.serve `4104`, Elysia 2 RC `4105`, Gin `4106`):

```sh
curl --json '{"name":"world"}' http://127.0.0.1:4101/rpc/greet
curl 'http://127.0.0.1:4101/rpc/hello?input=%7B%22name%22%3A%22world%22%7D'
curl --json '{"name":"world"}' http://127.0.0.1:4105/rpc/greet
curl --json '{"name":"world"}' http://127.0.0.1:4106/rpc/greet
```

The stable Elysia example follows the API shown in [`elysiajs/elysia`](https://github.com/elysiajs/elysia). Elysia 2 RC uses the new `(path, hook, handler)` route argument order from the 2.0 release candidate. The Hono example uses `Hono` + `Bun.serve`. The `Bun.serve` example is the raw runtime baseline: a single `fetch` handler, no router or framework. Gin uses `gin.New()` (no logger/recovery middleware) with `ShouldBindJSON`.

## Fairness notes

- Bun.serve, Elysia, Elysia 2 RC and Hono all run on Bun so the JavaScript runtime is held constant; Bun.serve is the raw runtime floor, Elysia/Elysia 2 RC/Hono add routing and validation layers. Elysia 2 RC is a pre-release (`2.0.0-rc.13`), not stable.
- Blood (`blood build --release`) and Gin (`go build`) are native binaries; compile time is excluded from throughput and startup.
- Validation is present on every endpoint, implemented idiomatically per framework: Blood derived `rpc.Type`, Elysia/Elysia 2 TypeBox schemas, Gin binding validator on POST (manual on GET), manual guards for Hono and Bun.serve.
- `oha` shares the machine with the servers. Use a dedicated load-generator host for absolute capacity numbers; use this setup for apples-to-apples comparison.
- Peak RSS covers the whole process lifetime after startup, including warmup and both scenarios.

## Files

```
blood-bench/
├── bench.mjs                 # orchestrator: build, spawn, verify, load, aggregate, report
├── package.json              # Elysia 1, Elysia 2 RC alias, Hono deps (Bun)
├── servers/
│   ├── blood/
│   │   ├── package.blood
│   │   ├── api.blood         # shared procedures and validation types
│   │   ├── server.blood      # rpc.App + rpc.serve(4101)
│   │   └── bench_tests.blood # in-memory contract test
│   ├── bun.ts                # raw Bun.serve baseline on Bun (port 4104)
│   ├── elysia.ts             # Elysia 1.4 on Bun (port 4102)
│   ├── elysia2.ts            # Elysia 2.0 RC on Bun (port 4105)
│   ├── hono.ts               # Hono on Bun (port 4103)
│   └── gin/
│       ├── go.mod            # gin v1.12.0, Go 1.25+
│       ├── go.sum
│       └── main.go           # Gin on Go (port 4106)
└── results/
    ├── latest.md             # generated markdown summary
    └── latest.json           # generated summary + raw runs
```
