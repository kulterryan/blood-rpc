# Contributing to blood-rpc

Thanks for helping. blood-rpc is a small, early pre-alpha framework, so clear issues, focused pull requests and tests are worth more than big rewrites. For a new feature or a breaking change, open an issue first so the API shape can be agreed before code lands.

## 🩸 Set up

The repository pins its Blood toolchain in [`workspace.blood`](workspace.blood). In a fresh clone:

```sh
sh install.sh        # installs the pinned Blood version when you don't have it
blood pkg fetch      # fetches the workspace dependencies once
blood check
blood test
```

If you already have a matching toolchain, `blood pkg fetch` is enough.

## 🗂️ Layout

| Path | What lives there |
|---|---|
| [`rpc/`](rpc) | The framework package: procedures, router, HTTP server/client, loopback transport, OpenAPI and schema tests |
| [`examples/todo/`](examples/todo) | The full example: shared API, server, client and in-memory tests |
| [`apps/site/`](apps/site) | The Blood-generated landing page and guide |
| [`blood-bench/`](blood-bench) | The HTTP benchmark harness and framework servers |
| [`workspace.blood`](workspace.blood) | Workspace members, capability grants and the pinned Blood version |
| [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | CI: check, test, keep the committed site current and exercise the todo server over a socket |

## 🛠️ Everyday commands

Run these from the repository root:

```sh
blood check                    # typecheck the workspace
blood test                     # run every test

blood run todo.main            # todo server on http://127.0.0.1:7373
blood run todo.client.main     # todo client, in another terminal

blood run site.main            # rebuild the committed website in dist/
blood run site.preview.main    # build and serve it on http://127.0.0.1:4321

cd blood-bench && bun install && bun run bench   # benchmark suite, separate from CI
```

Dependency updates are deliberate changes: use `blood pkg update` only when you mean to update `package.lock` (for example, after changing the pinned toolchain), and commit the lockfile with the change.

## ✍️ Code guidelines

- **Keep the shared `const` model.** A procedure is declared once and used by both server and client. Don't add code generation or duplicate wire types.
- **Types are the validator.** Use `std.Json` + `rpc.Type` derives and refined types where possible; handlers should use recoverable failures (`get_view`, `checked_add`) instead of operations that trap.
- **Keep the public surface small.** New helpers stay `priv` unless users need them; document exported items with `///` comments. Match the surrounding Blood naming and style.
- **Keep plugins install-once.** A plugin is identified by its name and installed with `r.plugin(name) { mut r => ... }?`; duplicate names are skipped within a pass and nested installs stay cycle-safe. Plugins run as part of `routes`, so they use the app's `needs`/`fails` rather than declaring their own.
- **Keep the JSON-RPC 2.0 wire.** `POST /rpc` takes JSON-RPC Request objects and batches, returns JSON-RPC Response objects with integer error codes, and suppresses responses to notifications. Domain `rpc.Error` details travel in `error.data`; the native `/rpc/{name}` endpoints are convenience extensions. `rpc.Http` / `rpc.Http.Cors` need an `rpc.Observer` layer (`rpc.Observer.Noop` in tests, `rpc.Observer.Stderr` in servers); every typed/protocol error and suppressed notification must be reported to it. Keep the protocol tests in `rpc/rpc_tests.blood` aligned when changing HTTP or error handling.
- **Errors cross the wire.** `rpc.Error.message` is sent to clients, so never put secrets in it. Use the existing `rpc.bad_request`, `not_found`, `internal_error`, etc. helpers; use `rpc.internal_cause(detail)` or `.with_detail(...)` for server-side detail that must not reach clients, and `rpc.app_error` / `.with_data(...)` for custom codes and structured data.
- **Tests come with behavior.** Most tests belong under `rpc/rpc_tests.blood` or `examples/todo/todo_tests.blood`. Use `rpc.Call.Loopback` to exercise the HTTP exchange without sockets; add a live socket check when transport framing matters.

### Streaming changes

Streaming is Server-Sent Events (`text/event-stream`) with one `event: item` per output item and JSON in `data`. Keep these pieces aligned when changing it:

- Server: `rpc.stream` / `rpc.StreamProc` / `rpc.Emitter` (including `Emitter.fail` → terminal `event: error` frame), `Router.stream`, and the `rpc.Http` / `rpc.Http.Cors` exchange layers.
- Client: `Client.stream`, `Client.collect` and the shared private `EventStream` reader (it raises `event: error` payloads as the domain `rpc.Error`).
- Wire contract: OpenAPI describes the canonical JSON-RPC `/rpc` envelopes and lists stream procedures under `text/event-stream`; batches reject streams; pre-stream failures are ordinary JSON-RPC error responses, and `out.fail(err)` after items emits `event: error` with a JSON-RPC error Response as data.
- Known v0.3.0 scope: this is buffered SSE. Handlers emit all their items before the response starts, then the items are sent as a chunked SSE stream. There are no live producers, subscriptions or client-to-server streams yet. Update the README caveat if this changes.

### Documentation and the website

[`README.md`](README.md) is the source of the guide and several code samples on the website. If you change a README sample that the landing page or guide uses, update the matching template or `apps/site/pages.blood` placeholder and run `blood test` (site tests fail when a required sample is missing).

For user-facing changes, update the README, rebuild the site and commit `dist/` with the change:

```sh
blood run site.main
```

`dist/` is committed and deployed as-is, so Cloudflare needs no compiler or build step. CI builds the site and fails if `dist/` is out of date.

Release versions appear in `rpc/package.blood`, the README install snippet and the site templates; keep them in sync when preparing a release.

## 🔀 Pull requests

1. Branch from `main` and keep each pull request focused.
2. Include tests for new behavior and for any changed edge cases.
3. Update docs and site copy when the public API or workflow changes.
4. Run `blood check`, `blood test` and `blood run site.main`, and commit `dist/` if it changed, before pushing.
5. Describe what changed, why, and how you verified it. CI must pass before merge.

For bugs, include the Blood version (`blood --version`), a minimal reproduction (a procedure, handler or failing test) and the expected vs actual result. Don't paste tokens or other secrets into issues.
