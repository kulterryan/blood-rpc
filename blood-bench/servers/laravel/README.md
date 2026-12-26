# Laravel benchmark server (Octane + FrankenPHP, port 4114)

Laravel app served by **Laravel Octane** in **FrankenPHP worker mode** (1
long-lived worker), implementing the blood-bench CRUD JSON-RPC 2.0 contract on
`127.0.0.1:4114`.

## Contract

State is per Laravel Octane worker process: `App\Support\TodoBench` keeps the
todos and `nextId` in PHP **static properties**, so state persists across
requests handled by the same worker (no file/database persistence). HTTP routes
stay stateless: `bootstrap/app.php` mounts only `routes/api.php` with
`apiPrefix: ''`, so no session, cookie, or CSRF middleware runs.

- `SEED_COUNT=100`, `MAX_TODOS=200`.
- Seed: ids `1..100`, title `todo <id>`, `done = id % 2 === 0`, ascending;
  `nextId=101`.
- Todo JSON keys: exactly `id`, `title`, `done`.
- Single endpoint: `POST /rpc` with `Content-Type: application/json` and a
  JSON-RPC 2.0 Request object `{"jsonrpc":"2.0","method":"<name>","params":{...},"id":<number|string>}`.
  The response echoes the exact `id` value/type. Requests without `id` are
  notifications: the method executes and the response is `204` with an empty
  body.

| Method | Params | Response |
| --- | --- | --- |
| `todos.reset` | `{}` (or omitted) | `200` JSON-RPC result `{"count":100}`; state re-seeded, `nextId=101` |
| `todos.list` | `{}` / `{"done":null\|true\|false}`; missing/`null` `done` → all | `200` JSON-RPC result: array of todos |
| `todos.get` | `{"id":<int >=0>}` | `200` JSON-RPC result: todo |
| `todos.add` | `{"title":"..."}` (`strlen` 1..100) | `200` JSON-RPC result: created `{id,title,done:false}`; appends while `<200`, else overwrites index `(id-1) % 200` |
| `todos.finish` | `{"id":<int >=0>}` | `200` JSON-RPC result: updated todo (`done:true`) |
| `todos.watch` | `{}` / `{"done":null\|true\|false}` | `200 text/event-stream` with one raw `event: item` frame per matching todo (frames are not wrapped in a JSON-RPC envelope) |

Success responses are HTTP `200` `application/json`:
`{"jsonrpc":"2.0","result":<value>,"id":<id>}`.

Error responses are also HTTP `200` `application/json`:
`{"jsonrpc":"2.0","error":{"code":<integer>,"message":"<string>"},"id":<id| null>}`.
Codes: `-32700` Parse error (malformed JSON, `id:null`), `-32600` Invalid
Request (bad request object, `id:null`), `-32601` Method not found, `-32602`
Invalid params, `-32004` Not found (`get`/`finish` miss). `todos.watch` with
invalid params returns a `-32602` JSON-RPC error instead of an event stream.

JSON responses use Laravel `response()->json(...)` (`application/json`); `todos.watch` uses `response()->stream(...)` with `text/event-stream`.

## Files

Tracked (this directory):

- `setup.sh` — idempotent setup; builds everything under `blood-bench/.build/laravel/`.
- `start.sh` — starts the server (used by `bench.mjs` as the target command).
- `templates/routes_api.php` — copied to `<app>/routes/api.php`.
- `templates/TodoBench.php` — copied to `<app>/app/Support/TodoBench.php`
  (autoloaded as `App\Support\TodoBench` via Laravel's PSR-4 `App\` mapping).
- `templates/bootstrap_app.php` — copied to `<app>/bootstrap/app.php`.
- `templates/Caddyfile` — copied to `<app>/Caddyfile.bench`; reads `PORT`
  (default `4114`) and `APP_PUBLIC_PATH` from the environment.

Generated, gitignored (`blood-bench/.build/`):

- `.build/laravel/bin/frankenphp` — FrankenPHP v1.14.2 static binary (~212 MB).
- `.build/laravel/app/` — Laravel 13 project with `laravel/octane`, cached
  routes/config, `public/frankenphp-worker.php`, `Caddyfile.bench`.

## Prerequisites

`php` (8.2+) and `composer` on `PATH` (setup also checks `/opt/homebrew/bin` and
`/usr/local/bin`). On this machine they were installed with:

```sh
HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install php composer
# php 8.5.12, composer 2.11.2
```

FrankenPHP is downloaded by `setup.sh` from GitHub releases (network required).
Supported platform assets: macOS arm64/x86_64, Linux x86_64/aarch64.

## Setup and run

```sh
./blood-bench/servers/laravel/setup.sh           # copies templates, recaches routes/config
./blood-bench/servers/laravel/start.sh           # 127.0.0.1:4114
PORT=4199 ./blood-bench/servers/laravel/start.sh # custom port
```

Setup is idempotent: skips the FrankenPHP download, Composer installs, and
`octane:install` when already present, then always refreshes the route,
TodoBench, and bootstrap templates, `Caddyfile.bench`, and route/config caches.
Cold setup is ~75 s (network: 212 MB FrankenPHP + Composer packages); warm
re-run is **<1 s** (measured ~0.4-0.7 s).

Optional setup env: `FRANKENPHP_VERSION` (default `v1.14.2`), `LARAVEL_VERSION`
(pin `laravel/laravel`, default latest; verified with Laravel Framework
**13.49.0**, Octane **2.28.0**, FrankenPHP **v1.14.2** embedding PHP **8.6.1**).

`start.sh` runs, from `.build/laravel/app`:

```sh
env APP_ENV=production APP_DEBUG=false OCTANE_SERVER=frankenphp \
    APP_BASE_PATH=.build/laravel/app APP_PUBLIC_PATH=.build/laravel/app/public \
    PORT=4114 MAX_REQUESTS=10000000 \
    .build/laravel/bin/frankenphp run --config .build/laravel/app/Caddyfile.bench
```

Stop with `SIGTERM`; the port is released immediately.

For `bench.mjs` (not modified here), a target entry would be:

```js
laravel: {
  label: 'Laravel',
  port: 4114,
  spec: () => ({
    command: join(HERE, 'servers/laravel/start.sh'),
    args: [],
    cwd: HERE,
    env: { ...process.env, NODE_ENV: 'production', PORT: '4114' },
  }),
},
```

## Verified

Expected contract behavior on `127.0.0.1:4114` (templates pass `php -l`; run
`setup.sh` + `start.sh` to exercise these against a live worker):

- reset via `POST /rpc` method `todos.reset` → `{"count":100}`; list
  `{}`/omitted/`{"done":null}` → 100; `done:true` → 50; `done:false` → 50;
  `done:"yes"` → `-32602`.
- get 42 → JSON-RPC result `{"id":42,"title":"todo 42","done":true}`; missing →
  `-32004`; `-1`/`"abc"`/`1.5` → `-32602`.
- add `buy milk` → id 101, persists to subsequent requests; empty/101-char/
  non-string → `-32602`; 100-char → success; reset → add → id 101 again.
- finish 41 → `done:true`; missing → `-32004`; invalid → `-32602`.
- Capacity: after 100 adds → 200 todos; add → id 201 overwrites index 0
  (id 1 gone → get 1 returns `-32004`); state persists across requests and resets.
- Protocol: malformed JSON → `-32700` with `id:null` and HTTP 200; invalid
  Request/params envelope → `-32600`; unknown method → `-32601`; notifications
  (no `id`) → HTTP 204 empty body; string/number `id` echoed exactly.

## Caveats

- The FrankenPHP config sets `memory_limit=512M` so the long-lived worker can
  serve high-rate 100-todo list responses without hitting PHP's default 128M.
- Because state lives in worker-process statics, state is per worker. With
  `worker { num 1 }` there is exactly one state; running multiple workers or
  replicas would give each process its own state.
- `MAX_REQUESTS` is exported for parity with Hyper's runner, but the Caddyfile
  worker does not consume it (FrankenPHP logs `max_requests: 0`, unlimited).
  Add `max_requests N` inside the Caddyfile `worker {}` block if a recycle
  limit is wanted (note: that would also reset in-memory state on recycle).
- Route closures are cached via `route:cache`; works on Laravel 13. On older
  Laravel versions that reject closure routes, move handlers to a controller.
- Setup requires network access to GitHub releases and Packagist; no offline
  mode. Composer's generated `.env` (with random `APP_KEY`) lives only in
  `.build/laravel/app`.
