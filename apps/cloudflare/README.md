# blood-rpc on Cloudflare Workers with WebAssembly

A blood-rpc app compiled to `wasm32-unknown-unknown` and served by a Worker's `fetch` handler, with
no WASI and no host imports. `rpc.Http` / `rpc.Http.Cors` run unchanged; Cloudflare's request is
bridged into the `http` package's in-memory HTTP/1.1 pipeline instead of `rpc.serve` (Workers
cannot listen on sockets).

## Layout

- [`main.blood`](main.blood): the adapter. It defines the app (`App.Live`), compiles its routes once
  into an `http.TestServer` stored behind a `std.hot` box (`cf_init`), and handles one framed HTTP
  request per call (`cf_call`).
- [`cloudflare_tests.blood`](cloudflare_tests.blood): in-memory tests for JSON-RPC, SSE, OpenAPI,
  CORS preflight, bad frames, and stale handles.
- [`worker/index.mjs`](worker/index.mjs): the JavaScript `fetch` bridge. It packs the request into
  wasm memory, calls `cf_call`, frees buffers, and turns the response frame into a `Response`.
- [`wrangler.toml`](wrangler.toml): Worker config. Wrangler bundles `.wasm` imports as
  `CompiledWasm` modules by default.

## Build and run

Building the wasm needs a wasm32-capable Clang and `wasm-ld`:

```sh
# macOS
brew install llvm lld
export PATH="/opt/homebrew/opt/llvm/bin:/opt/homebrew/opt/lld/bin:$PATH"

# Debian/Ubuntu CI
# sudo apt-get install -y clang lld
```

From the repository root:

```sh
blood test apps/cloudflare
blood build cloudflare.main --target wasm32-unknown-unknown --emit cdylib \
  -o apps/cloudflare/worker/blood_rpc.wasm
```

Then from this directory:

```sh
npx wrangler dev                                # local Workers runtime (workerd)
npx wrangler deploy --dry-run --outdir bundle   # check the bundle
npx wrangler deploy                             # publish as worker `blood-rpc-api`
```

Put it on a route or custom domain in `wrangler.toml` (or `wrangler.jsonc`) as usual. It is a
separate Worker from the docs site (`blood-rpc-web`).

`@export` requires the manifest's `ffi: Ffi { symbols: ["cf_*"] }`; the wasm exports
`cf_init`, `cf_call`, `memory`, `blood_alloc`, `blood_free`, and `__wasm_call_ctors` (plus Blood's
trap helpers). `blood_alloc`/`blood_free` are scratch buffers with no zeroing guarantee; call
`__wasm_call_ctors()` once after instantiation. `cf_init` returns a `u64` handle `std.hot` box
(JS sees a `BigInt`).

## Wire frames

Both integers are little-endian; strings and bodies are UTF-8 bytes.

Request frame (`req: [u8]`):

```
u8  method          0 GET, 1 POST, 2 OPTIONS, 3 HEAD, 4 PUT, 5 PATCH, 6 DELETE
u16 path_len        path + query
    path
u16 header_count
    (u16 name_len | name | u16 value_len | value)*
u32 body_len
    body
```

Response frame (`out: [u8]`):

```
u16 status
u16 header_count
    (u16 name_len | name | u16 value_len | value)*
u32 body_len
    body
```

`cf_call` returns the number of bytes written, `-1` when `out` is too small, `-2` for a malformed
request frame, or `-3` for an invalid or stale handle. The Worker grows `out` and retries on `-1`.

## Verified behavior (Wrangler 4.177 / Blood 0.0.23)

Tested end-to-end in `wrangler dev` on workerd:

| Request | Result |
| --- | --- |
| `POST /rpc` (`greet` JSON-RPC) | `200`, `{"jsonrpc":"2.0","result":"hi ada","id":1}` |
| `POST /rpc` (`ticks` stream) | `200 text/event-stream`, buffered SSE body |
| `GET /openapi.json` | `200`, OpenAPI 3.1 |
| `GET /rpc/greet?input=...` | `200`, native endpoint |
| `OPTIONS /rpc` (CORS preflight) | `204` with CORS headers |
| Parse error | `200`, JSON-RPC `-32700 Parse error` |
| Warm request latency | ~2–3 ms locally |
| Wasm size | ~763 KB raw / ~272 KB gzip; 0 imports |
| `wrangler deploy --dry-run` | 751.57 KiB upload / 268.18 KiB gzip |

## Cloudflare rules that matter

- **No runtime wasm compilation.** Workers blocks `WebAssembly.compile`, `new WebAssembly.Module(bytes)`,
  and `instantiateStreaming`. Import the `.wasm` (precompiled at deploy) and instantiate once per isolate.
- **Trap recovery.** Blood retires a wasm instance after a trap; any handle from `std.hot` is invalid
  after that. The Worker catches errors, drops its runtime, returns `500`, and the next request gets
  a fresh instance. `cf_call` bounds-checks frames so malformed input returns `-2` instead of trapping.
- **No threads.** Blood wasm is single-threaded (`Tasks.width() == 1`), matching Workers. The
  internal `Mutex`/atomics in `rpc.Http` work single-threaded; SIMD128 is supported.
- **Limits.** Current Workers limits: 64 MiB uncompressed Worker size, 128 MB memory per isolate
  (including wasm linear memory), 10 ms CPU on Free / 30 s default on Paid (up to 5 min), 1 s
  startup. The Worker caps request bodies at 1 MiB and responses at 8 MiB.
- **Headers.** The testkit HTTP/1.1 pipeline adds `Content-Length`, `Transfer-Encoding`,
  `Connection`, and a fixed `Date` (its clock-free test behavior). The Worker drops those and lets
  workerd frame the response. App-set headers and CORS headers pass through.
- **This is buffered SSE.** blood-rpc v0.2.0 runs a stream handler to completion before serving
  frames; the whole SSE body fits in one `Response`. Live streaming would need a JS
  `TransformStream` pulling chunks rather than a single `cf_call`; blood-rpc does not support live
  producers yet.

## Before using this for a stateful app

- **State does not persist by default.** Layers provided inside a call (for example an in-memory
  `Store.Memory`) are constructed fresh on every `cf_call`. `std.hot` boxes survive across calls
  only for the life of one isolate — good for a compiled router or per-isolate cache, not for
  durable user data. Workers isolates are ephemeral and replicated.
- **Durable state:** put the app in a **Durable Object** (single-threaded, SQLite-backed on Free
  and Paid). `ctx.storage.sql.exec(...)` in Durable Objects is synchronous, so it can be exposed to
  wasm as a synchronous `extern service` host import and called from handlers directly. Route
  requests to a DO key (one DO for a single store; shard by key to scale). D1 and KV are async and
  do not fit a synchronous wasm handler without prefetching state in JS or writing after the call.
- **`Observer.Stderr` is unavailable** (`std.sys.Stdio` is WASI-only). `Observer.Noop` is used here;
  a custom `Observer` can forward to JS via an `extern service` (which adds a wasm import).
- **Clock and randomness** need host imports too if app code needs them; `http.call_exchange` /
  `TestServer` themselves need no `Clock`.
- **No `rpc.Client` inside a Worker**: it uses socket-based `http.Client`. Use JS `fetch`, Service
  bindings, or DO RPC for callers.
- **CPU headroom:** routes are compiled once per isolate by `cf_init` (not per request). On the
  Free plan's 10 ms CPU limit, heavier handlers may need the Paid plan.
- **Fallback:** if durable stateful serving and host-import glue become unattractive, Cloudflare
  Containers can run the native Blood binary with `rpc.serve_on(http.ANY_ADDR, 7373)` instead.
