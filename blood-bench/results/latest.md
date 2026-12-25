# blood-bench results

Generated: 2026-12-25T22:11:44.809Z

## Environment

- **CPU:** Apple M4 Pro (14 logical cores)
- **Memory:** 48 GB
- **OS:** darwin 25.5.0 (arm64)
- **Blood:** blood 0.0.23 (#d1b78d0b, store vintage #ce5d0f30)
- **Bun:** 1.4.4
- **Runner:** bun 1.4.4
- **Elysia:** 1.4.34
- **Elysia 2 RC:** 2.0.0-rc.13
- **Hono:** 5.0.5
- **Gin:** v1.12.0
- **Go:** go version go1.26.6 darwin/arm64
- **oha:** oha 1.16.0
- **Commit:** ae79819

## Method

- 64 keep-alive connections, 5s measured per scenario, 2s warmup, median of 3 independent server runs.
- `oha` runs with 2 worker threads to leave CPU for the server.
- Bun.serve, Elysia, Elysia 2 RC and Hono run on Bun; blood-rpc (Blood `--release`) and Gin (`go build`) are native binaries.
- All targets answer identical requests: valid input returns 200 JSON, an empty name returns 422.
- Load generator `oha` runs on the same machine; treat numbers as comparative, not maximum capacity.

## Throughput and latency (median)

### POST /rpc/greet (JSON body)

| Target | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |
|---|---:|---:|---:|---:|---:|---:|---:|
| blood-rpc | 203,295 | 0.289 | 0.549 | 0.681 | 0.807 | 4.85 | 100% |
| Bun.serve | 121,108 | 0.518 | 0.779 | 1.084 | 1.281 | 2.89 | 100% |
| Elysia | 118,106 | 0.528 | 0.823 | 1.116 | 1.372 | 2.82 | 100% |
| Elysia 2 RC | 120,816 | 0.518 | 0.826 | 1.096 | 1.465 | 2.88 | 100% |
| Hono | 115,268 | 0.541 | 0.826 | 1.127 | 1.376 | 2.75 | 100% |
| Gin | 141,165 | 0.393 | 0.987 | 1.362 | 1.725 | 3.37 | 100% |

<details><summary>Run spread</summary>

| Target | Min req/s | Median req/s | Max req/s |
|---|---:|---:|---:|
| blood-rpc | 202,018 | 203,295 | 207,167 |
| Bun.serve | 120,347 | 121,108 | 123,053 |
| Elysia | 116,398 | 118,106 | 118,841 |
| Elysia 2 RC | 120,587 | 120,816 | 121,051 |
| Hono | 112,364 | 115,268 | 115,287 |
| Gin | 141,112 | 141,165 | 141,561 |

</details>

### GET /rpc/hello (JSON query)

| Target | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |
|---|---:|---:|---:|---:|---:|---:|---:|
| blood-rpc | 200,189 | 0.293 | 0.567 | 0.697 | 0.885 | 4.77 | 100% |
| Bun.serve | 131,461 | 0.482 | 0.729 | 0.999 | 1.162 | 3.13 | 100% |
| Elysia | 128,688 | 0.493 | 0.778 | 1.034 | 1.271 | 3.07 | 100% |
| Elysia 2 RC | 132,606 | 0.478 | 0.775 | 1.010 | 1.416 | 3.16 | 100% |
| Hono | 132,110 | 0.482 | 0.728 | 1.003 | 1.202 | 3.15 | 100% |
| Gin | 144,594 | 0.392 | 0.903 | 1.297 | 1.660 | 3.45 | 100% |

<details><summary>Run spread</summary>

| Target | Min req/s | Median req/s | Max req/s |
|---|---:|---:|---:|
| blood-rpc | 199,398 | 200,189 | 207,487 |
| Bun.serve | 131,248 | 131,461 | 132,544 |
| Elysia | 127,908 | 128,688 | 130,034 |
| Elysia 2 RC | 131,066 | 132,606 | 133,521 |
| Hono | 131,704 | 132,110 | 132,583 |
| Gin | 144,556 | 144,594 | 144,965 |

</details>

## Process overhead (median)

| Target | Startup to first 200 (ms) | Peak RSS (MB) | RSS after run (MB) |
|---|---:|---:|---:|
| blood-rpc | 6.3 | 2.4 | 2.4 |
| Bun.serve | 12.5 | 40.6 | 40.6 |
| Elysia | 41.5 | 61.6 | 61.5 |
| Elysia 2 RC | 44.2 | 66.2 | 66.2 |
| Hono | 20.0 | 49.1 | 49.1 |
| Gin | 12.8 | 30.3 | 30.3 |

Peak RSS is sampled every 200 ms while the process serves warmup and measured traffic. Startup includes process launch and the first successful contract request.

