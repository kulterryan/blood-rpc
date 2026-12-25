# blood-bench results

Generated: 2026-12-25T22:02:47.688Z

## Environment

- **CPU:** Apple M4 Pro (14 logical cores)
- **Memory:** 48 GB
- **OS:** darwin 25.5.0 (arm64)
- **Blood:** blood 0.0.23 (#d1b78d0b, store vintage #ce5d0f30)
- **Bun:** 1.4.4
- **Runner:** bun 1.4.4
- **Elysia:** 1.4.34
- **Hono:** 5.0.5
- **oha:** oha 1.16.0
- **Commit:** 6544afd

## Method

- 64 keep-alive connections, 5s measured per scenario, 2s warmup, median of 3 independent server runs.
- `oha` runs with 2 worker threads to leave CPU for the server.
- Bun.serve, Elysia and Hono run on Bun; blood-rpc is a native release binary built with `--release`.
- All targets answer identical requests: valid input returns 200 JSON, an empty name returns 422.
- Load generator `oha` runs on the same machine; treat numbers as comparative, not maximum capacity.

## Throughput and latency (median)

### POST /rpc/greet (JSON body)

| Target | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |
|---|---:|---:|---:|---:|---:|---:|---:|
| blood-rpc | 196,423 | 0.303 | 0.575 | 0.707 | 0.938 | 4.68 | 100% |
| Bun.serve | 116,933 | 0.533 | 0.832 | 1.118 | 1.428 | 2.79 | 100% |
| Elysia | 113,401 | 0.547 | 0.858 | 1.170 | 1.562 | 2.70 | 100% |
| Hono | 112,384 | 0.556 | 0.865 | 1.167 | 1.488 | 2.68 | 100% |

<details><summary>Run spread</summary>

| Target | Min req/s | Median req/s | Max req/s |
|---|---:|---:|---:|
| blood-rpc | 190,279 | 196,423 | 197,624 |
| Bun.serve | 115,585 | 116,933 | 119,524 |
| Elysia | 111,817 | 113,401 | 117,016 |
| Hono | 104,575 | 112,384 | 114,145 |

</details>

### GET /rpc/hello (JSON query)

| Target | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |
|---|---:|---:|---:|---:|---:|---:|---:|
| blood-rpc | 193,596 | 0.307 | 0.586 | 0.726 | 0.919 | 4.62 | 100% |
| Bun.serve | 126,378 | 0.500 | 0.763 | 1.040 | 1.263 | 3.01 | 100% |
| Elysia | 125,008 | 0.502 | 0.809 | 1.068 | 1.383 | 2.98 | 100% |
| Hono | 128,893 | 0.492 | 0.763 | 1.030 | 1.283 | 3.07 | 100% |

<details><summary>Run spread</summary>

| Target | Min req/s | Median req/s | Max req/s |
|---|---:|---:|---:|
| blood-rpc | 186,555 | 193,596 | 201,241 |
| Bun.serve | 123,419 | 126,378 | 131,227 |
| Elysia | 116,227 | 125,008 | 128,499 |
| Hono | 121,385 | 128,893 | 130,778 |

</details>

## Process overhead (median)

| Target | Startup to first 200 (ms) | Peak RSS (MB) | RSS after run (MB) |
|---|---:|---:|---:|
| blood-rpc | 6.5 | 2.4 | 2.4 |
| Bun.serve | 12.7 | 40.5 | 40.5 |
| Elysia | 40.9 | 59.3 | 59.3 |
| Hono | 14.8 | 50.5 | 50.5 |

Peak RSS is sampled every 200 ms while the process serves warmup and measured traffic. Startup includes process launch and the first successful contract request.

