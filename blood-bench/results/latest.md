# blood-bench results

Generated: 2026-12-25T22:43:14.448Z

## Environment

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

## Method

- 64 keep-alive connections, 3s measured per scenario, 1s warmup, median of 3 independent server runs.
- `oha` runs with 2 worker threads to leave CPU for the server.
- Bun (JIT via `bun run`): Bun.serve, Elysia, Elysia 2 RC, Hono, h3, Hyper (MINIMAL_SECURITY). Node.js: Fastify, Koa, Express, Nest. Native: blood-rpc (Blood `--release`), Gin and Echo (`go build`, GOMAXPROCS=1). PHP: Laravel (Octane + FrankenPHP worker).
- Contract checks before each run: seeded todo list/get/filter, add + finish writes, 100-char title boundary, 422 invalid input, 404 missing todo, and reset restore.
- Load generator `oha` runs on the same machine; treat numbers as comparative, not maximum capacity.

## Throughput and latency (median)

### todos.list — GET /rpc/todos.list (100-todo JSON array)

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

### todos.get — GET /rpc/todos.get (single todo)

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

### todos.add — POST /rpc/todos.add (create todo)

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

### todos.finish — POST /rpc/todos.finish (mark todo done)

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

## Process overhead (median)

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

