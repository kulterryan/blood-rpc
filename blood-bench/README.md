# 🩸 blood-bench

HTTP throughput and latency benchmark comparing **blood-rpc** with **Bun.serve**, **ElysiaJS** and **HonoJS** on identical, validated JSON endpoints.

Every target receives the exact same requests from the same load generator (`oha`), so differences come from the framework and runtime rather than route shape or payload size.

## What is compared

| Target | Example | Runtime | Validation |
|---|---|---|---|
| `blood-rpc` | [`servers/blood/`](servers/blood) | native release binary | `type Name = str where self.len() >= 1 && self.len() <= 64` checked by derived `rpc.Type` |
| `Bun.serve` | [`servers/bun.ts`](servers/bun.ts) | Bun | manual type guard (raw runtime baseline, no framework) |
| `Elysia` | [`servers/elysia.ts`](servers/elysia.ts) | Bun | Elysia `t.Object({ name: t.String({ minLength: 1, maxLength: 64 }) })` |
| `Hono` | [`servers/hono.ts`](servers/hono.ts) | Bun | manual type guard (zero extra dependencies) |

All four implement the same contract:

| Scenario | Request | Response |
|---|---|---|
| `post` | `POST /rpc/greet` with `{"name":"world"}` | `200 {"message":"hello world"}` |
| `get` | `GET /rpc/hello?input=%7B%22name%22%3A%22world%22%7D` | `200 {"message":"hello world"}` |
| invalid | `POST /rpc/greet` with `{"name":""}` | `422` |

The script verifies both the valid responses and the `422` rejection before measuring each server, and aborts if any measured request is not a 200.

## Run it

Prerequisites:

- [Blood](https://blood-lang.org) 0.0.23 (pinned in [`../workspace.blood`](../workspace.blood)); run `sh install.sh` from the repository root if needed.
- [Bun](https://bun.sh) 1.2+
- [`oha`](https://github.com/hatoo/oha) load generator: `brew install oha` or `cargo install oha`

```sh
cd blood-bench
bun install          # once
bun run bench        # full run: 3 runs x 5s measured + 2s warmup per scenario
```

Useful options (run `bun bench.mjs --help` for all):

```sh
bun bench.mjs --duration 10 --connections 128 --runs 5
bun bench.mjs --targets blood,elysia --scenarios post
bun bench.mjs --oha-threads 4
bun bench.mjs --no-files
```

The default run:

1. Builds the Blood server as an optimized native binary (`blood build bench.main --release`).
2. For each run, starts each server in its own process (`:4101` blood, `:4104` Bun.serve, `:4102` Elysia, `:4103` Hono), measures startup to its first validated 200, verifies the contract, then runs `oha` for warmup and for the measured window.
3. Rotates target and scenario order between runs, and samples process RSS every 200 ms.
4. Writes [`results/latest.md`](results/latest.md) and [`results/latest.json`](results/latest.json), reporting the **median of 3 independent server runs** (raw runs are kept in the JSON).

`oha` runs with 2 worker threads by default so it does not consume every core and starve the server under test; pass `--oha-threads` to change it.

## Sample results

From [`results/latest.md`](results/latest.md) on 2026-12-25 (UTC):

- **CPU:** Apple M4 Pro, 14 logical cores
- **Memory:** 48 GB
- **OS:** macOS 26.5.2 (darwin 25.5.0, arm64)
- **Versions:** Blood 0.0.23, Bun 1.4.4, Elysia 1.4.34, Hono 5.0.5, oha 1.16.0
- **Settings:** 64 keep-alive connections, 5s measured, 2s warmup, median of 3 runs, loopback HTTP/1.1, no TLS

### POST `/rpc/greet` (JSON body)

| Target | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |
|---|---:|---:|---:|---:|---:|---:|---:|
| blood-rpc | 196,423 | 0.303 | 0.575 | 0.707 | 0.938 | 4.68 | 100% |
| Bun.serve | 116,933 | 0.533 | 0.832 | 1.118 | 1.428 | 2.79 | 100% |
| Elysia | 113,401 | 0.547 | 0.858 | 1.170 | 1.562 | 2.70 | 100% |
| Hono | 112,384 | 0.556 | 0.865 | 1.167 | 1.488 | 2.68 | 100% |

### GET `/rpc/hello` (JSON query)

| Target | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |
|---|---:|---:|---:|---:|---:|---:|---:|
| blood-rpc | 193,596 | 0.307 | 0.586 | 0.726 | 0.919 | 4.62 | 100% |
| Bun.serve | 126,378 | 0.500 | 0.763 | 1.040 | 1.263 | 3.01 | 100% |
| Elysia | 125,008 | 0.502 | 0.809 | 1.068 | 1.383 | 2.98 | 100% |
| Hono | 128,893 | 0.492 | 0.763 | 1.030 | 1.283 | 3.07 | 100% |

### Process overhead

| Target | Startup to first 200 (ms) | Peak RSS (MB) | RSS after run (MB) |
|---|---:|---:|---:|
| blood-rpc | 6.5 | 2.4 | 2.4 |
| Bun.serve | 12.7 | 40.5 | 40.5 |
| Elysia | 40.9 | 59.3 | 59.3 |
| Hono | 14.8 | 50.5 | 50.5 |

Numbers are machine-specific and this is a single-host loopback test, not a claim of maximum capacity.

## Run an example server by hand

From the repository root, with `blood-bench` dependencies installed:

```sh
# Blood RPC (from the repository root)
blood run bench.main

# Bun.serve / Elysia / Hono (from blood-bench/)
cd blood-bench
bun run serve:bun
bun run serve:elysia
bun run serve:hono
```

Then (ports: blood `4101`, Elysia `4102`, Hono `4103`, Bun.serve `4104`):

```sh
curl --json '{"name":"world"}' http://127.0.0.1:4101/rpc/greet
curl 'http://127.0.0.1:4101/rpc/hello?input=%7B%22name%22%3A%22world%22%7D'
curl --json '{"name":"world"}' http://127.0.0.1:4104/rpc/greet
```

The Elysia example follows the API shown in [`elysiajs/elysia`](https://github.com/elysiajs/elysia) (its `example/` directory and README patterns). The Hono example uses the standard `Hono` + `Bun.serve` setup. The `Bun.serve` example is the raw runtime baseline: a single `fetch` handler, no router or framework.

## Fairness notes

- Bun.serve, Elysia and Hono all run on Bun so the JavaScript runtime is held constant; Bun.serve is the raw runtime floor, Elysia and Hono add routing and (for Elysia) schema validation. This avoids mixing a Node Hono result into a Bun-vs-native comparison; Hono also runs on Node, which this benchmark does not measure.
- Blood is measured as a native release binary; compile time is excluded from throughput and startup.
- Body validation is present on all four endpoints, but implemented idiomatically per framework (derived `rpc.Type`, Elysia TypeBox schema, manual guard for Hono and Bun.serve). Hono and Bun.serve have no schema library in this benchmark.
- `oha` shares the machine with the servers. Use a dedicated load-generator host for absolute capacity numbers; use this setup for apples-to-apples comparison.
- Peak RSS covers the whole process lifetime after startup, including warmup and both scenarios.

## Files

```
blood-bench/
├── bench.mjs                 # orchestrator: build, spawn, verify, load, aggregate, report
├── package.json              # Elysia + Hono deps (Bun)
├── servers/
│   ├── blood/
│   │   ├── package.blood
│   │   ├── api.blood         # shared procedures and validation types
│   │   ├── server.blood      # rpc.App + rpc.serve(4101)
│   │   └── bench_tests.blood # in-memory contract test
│   ├── bun.ts                # raw Bun.serve baseline on Bun (port 4104)
│   ├── elysia.ts             # Elysia on Bun (port 4102)
│   └── hono.ts               # Hono on Bun (port 4103)
└── results/
    ├── latest.md             # generated markdown summary
    └── latest.json           # generated summary + raw runs
```
