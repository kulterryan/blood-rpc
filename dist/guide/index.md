---
title: "blood-rpc Guide: Install, Procedures, Handlers and Streaming"
description: "Install blood-rpc, write typed procedures, handlers, clients, SSE streams and socket-free tests in Blood, and expose OpenAPI 3.1 to every other language."
image: "https://blood-rpc-web.workers.dev/og.png"
canonical: "https://blood-rpc-web.workers.dev/guide/"
---

# blood-rpc guide

blood-rpc is a small typed RPC framework for Blood. This guide covers installing it, writing procedures and handlers, calling the server from Blood and other languages, streaming with SSE, and testing without a socket.

## 🩸 First drop

```blood
namespace hello

@derive(std.Json, rpc.Type)
struct Hello { name: str }

const GREET: rpc.Proc<Hello, str> = rpc.query("greet")

layer App.Live: rpc.App {
    fn routes(mut r: rpc.Router, req: http.Request) fails { rpc.Error } {
        r.on(GREET) { who => "hi ${who.name}" }?
    }
}

pub fn main() fails { std.sys.IoError, http.RouteConflict } {
    provide { std.sys.Host, App.Live, rpc.Http, rpc.Observer.Stderr } { rpc.serve(7373)? }
}
```

```sh
$ curl --json '{"jsonrpc":"2.0","method":"greet","params":{"name":"ada"},"id":1}' http://127.0.0.1:7373/rpc
{"jsonrpc":"2.0","result":"hi ada","id":1}
```

- 🧬 **Shared DNA.** A procedure is a `const`. The server answers it and the client calls it, so they can't disagree, and nothing is generated.
- 🧾 **Speaks JSON-RPC 2.0.** Standard method calls, batches, notifications and integer error codes, with the typed `rpc.Error` preserved in `error.data`.
- 💉 **Screened before transfusion.** The type system is the validator: `type Title = str where self.len() > 0` is checked before your handler runs.
- 🫀 **Handlers are plain closures.** They can capture variables, use services and `fail`.
- 🧩 **Plugins that install once.** A named plugin bundles procedures and guards, composes with other plugins, and never installs twice.
- 🧪 **Lab tests need no socket.** The same client runs against the app in memory.
- 🌊 **Streams with types.** A `stream` procedure emits typed items as Server-Sent Events.
- 🌍 **Universal donor.** OpenAPI for every other language, at `/openapi.json`.

> [!WARNING]
> 🚑 Blood is early pre-alpha, and so is this. Don't use it in production, or you'll be the one bleeding.

## 💉 Install

You need Blood 0.0.23 or later. Start a project with `blood new hello && cd hello`, then make its `package.blood`:

```blood
Package {
    name: "hello"
    version: "0.1.0"
    entry: "hello.main"
    deps: [
        Dep {
            name: "rpc"
            source: .Git { url: "https://github.com/kulterryan/blood-rpc.git", tag: "v0.3.1", path: "rpc" }
            caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]
        }
    ]
    grants: [
        Grant { via: ["rpc", "http"], caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Grant { via: ["rpc", "http", "schedule"], caps: [.Clock] }
        Grant { via: ["rpc", "http", "tls"], caps: [.Fs] }
        Grant { via: ["rpc", "http", "tls.io"], caps: [.Fs, .Net] }
    ]
}
```

The `caps` and `grants` are Blood asking you to approve what a downloaded package may touch. `rpc` needs them because it serves HTTP. Now paste the program above into `main.blood` and run it:

```sh
blood pkg lock
blood run
```

## 🧛 Take a bite

[`examples/todo`](https://github.com/kulterryan/blood-rpc/blob/main/examples/todo) is a todo server with validation, a token guard, a client and tests. In a clone of this repo:

```sh
blood pkg fetch              # once, for the dependencies
blood test
blood run todo.main          # the server
blood run todo.client.main   # in another terminal
blood run site.preview.main  # this project's website, at http://127.0.0.1:4321
```

The repo pins its Blood version in `workspace.blood`, and `blood` downloads that version if you don't have it. No Blood yet? Run `sh install.sh` in the clone. Want to help? Read [CONTRIBUTING.md](https://github.com/kulterryan/blood-rpc/blob/main/CONTRIBUTING.md).

## ⚖️ Benchmarks

[`blood-bench`](https://github.com/kulterryan/blood-rpc/tree/main/blood-bench) compares blood-rpc with the frameworks Hyper benchmarks — Bun.serve, ElysiaJS (1.4 and 2.0 RC), HonoJS, h3, Hyper, Fastify, Koa, Express, Nest, Laravel, Gin and Echo — on the same realistic todo CRUD + SSE streaming RPC API (list, get, add, finish, and watch streaming, with validation and bounded in-memory state): throughput, p50/p95/p99 latency, startup time and peak RSS, measured with `oha`. See [`blood-bench/README.md`](https://github.com/kulterryan/blood-rpc/blob/main/blood-bench/README.md) for the current results, what is being tested, and how to reproduce them:

```sh
cd blood-bench && bun install && bun run bench
```

## 🧬 Procedures

Put the types and procedures in a file that server and clients share:

```blood
type Title = str where self.len() >= 1 && self.len() <= 100

@derive(std.Json, rpc.Type)
struct NewTodo { title: Title }

const LIST: rpc.Proc<rpc.Empty, Vec<Todo>> = rpc.query("todos.list", "Lists the todos.")
const ADD: rpc.Proc<NewTodo, Todo> = rpc.mutation("todos.add", "Adds a todo.")
```

A `query` only reads, so it also answers `GET`. A `mutation` answers `POST` only. `rpc.Empty` means "nothing". Inputs and outputs derive `std.Json` and `rpc.Type`. A `stream` answers with any number of outputs as Server-Sent Events; see [Streaming](https://blood-rpc-web.workers.dev/guide/#streaming).

## 🫀 Handlers

```blood
r.on(ADD) { input => Store.add(input.title) }?
r.on(GET) { input => Store.find(input.id) ?? fail rpc.not_found("no todo ${input.id}") }?
```

Don't forget the `?`: it carries a handler's failure to the client. `routes` runs once per call and only the called procedure's handler runs, so keep work out of the space between handlers.

| To | Write |
|---|---|
| fail | `rpc.bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `invalid_input`, `too_many_requests`, `internal_error`, `unavailable` |
| hide internal detail | `rpc.internal_cause("db timeout")` sends `"Internal error"` to the client and logs the detail to the observer |
| custom JSON-RPC error | `rpc.app_error(1234, "teapot").with_data(std.json.Value.from_u64(42))` |
| attach detail or override code | `rpc.not_found("..").with_detail("server-side only")`, `.with_rpc_code(-32100)` |
| stream items | `r.stream(TICKS) { move input, out => out.send(Tick { n: 0 }) }?` |
| fail a stream after items | `out.fail(rpc.not_found("stopped early"))` sends a terminal `event: error` frame |
| read a header | `req.header("X-Name")`, `req.bearer()` |
| split up an app | a function: `fn todos(mut r: rpc.Router) needs { Store } fails { rpc.Error }`, called as `todos(mut r)?` |
| install a plugin once | a named block: `r.plugin(AUTH) { mut r => ... }?`; see [Plugins](https://blood-rpc-web.workers.dev/guide/#plugins) |
| guard a group | `if r.calls("admin.") { require_admin(req)? }`, above the group |
| allow browsers | `rpc.Http.Cors(["https://app.example.com"])` instead of `rpc.Http` |
| listen beyond this machine | `rpc.serve_on(http.ANY_ADDR, 7373)?` |

### 🛡️ Errors and observation

`rpc.Http` and `rpc.Http.Cors` need an `rpc.Observer` layer. Provide `rpc.Observer.Stderr` to log failures to standard error, `rpc.Observer.Noop` to silence them, or a custom layer that records or forwards `ErrorEvent`s. Every protocol error, handler failure, unknown method, and **suppressed notification failure** is reported with its source, method, wire code, message, domain code, and optional `detail`. `detail` from `rpc.Error.with_detail` or `rpc.internal_cause` is server-side only and never appears in a response.

`rpc.internal_error(message)` sends `message` to the client, so keep secrets out of it; use `rpc.internal_cause(detail)` for a safe `"Internal error"` response with the detail sent only to the observer. `rpc.app_error(code, message)` returns an application-defined JSON-RPC code, and `.with_data(value)` adds structured data to the domain error inside `error.data`.

### 🔐 Env files

`rpc.load_env()` detects `.env`, `.dev.vars` and `.env.local` in the working directory and returns a `std.sys.EnvPatch`. Provide it with `std.sys.Env.Overlay` so `std.sys.Env.var` sees the file values:

```blood
provide { std.sys.Host } {
    let env = rpc.load_env()?
    provide { std.sys.Env.Overlay(env), App.Live, rpc.Http, rpc.Observer.Stderr } {
        rpc.serve(7373)?
    }
}
```

Files layer in the order `.env`, `.dev.vars`, `.env.local`, so later files override earlier ones, while variables already set in the process environment win over every file. Blank lines and `#` comments are skipped; `export KEY=VALUE`, single- and double-quoted values, inline comments, and common `\n`/`\t`/`\\`/`\"` escapes are accepted. Each loaded file is logged to standard error with its variable count (`env: loaded .env (3 variables)`); values are never logged. When no file exists it logs `env: no env file found (checked .env, .dev.vars, .env.local)`. Malformed lines fail with `std.Malformed` carrying the zero-based line number.

## 🧩 Plugins

A plugin is a named installation block. Declare its identity once as a `const`, then install it with `r.plugin`; the block can add procedures, use the app's services, capture configuration, and guard a group:

```blood
const TODOS: rpc.Plugin = rpc.plugin("todos", "The todo procedures.")
const ADMIN: rpc.Plugin = rpc.plugin("admin", "Adds admin.clear behind the token.")

fn todos(mut r: rpc.Router) needs { Store } fails { rpc.Error } {
    r.on(ADD) { input => Store.add(input.title) }?
    r.on(FINISH) { input => Store.finish(input.id) ?? fail rpc.not_found("no todo ${input.id}") }?
}

layer App.Live(move admin_token: str): rpc.App needs { Store } {
    fn routes(mut r: rpc.Router, req: http.Request) fails { rpc.Error } {
        r.plugin(TODOS) { mut r => todos(mut r)? }?
        r.plugin(ADMIN) { mut r =>
            if r.calls("admin.") { require_token(req, admin_token)? }
            r.on(CLEAR) { _ =>
                Store.clear()
                rpc.Empty {}
            }?
        }?
    }
}
```

- **Once per pass.** Installing a plugin name a second time skips its block, even across groups or nested plugins.
- **Composition.** A plugin can call `r.plugin` for its dependencies; they install first, and a cycle stops at the plugin already being installed.
- **Same effects as handlers.** The install block runs as part of `routes`, so it captures the surrounding variables and uses the app's `needs`; failures propagate like any handler failure. Keep work out of the space between handlers and put per-call logic in `r.calls(...)` guards or handlers.
- **Contract and OpenAPI.** Procedures registered by a plugin appear in `rpc.contract()` and `/openapi.json` like any other.
- **Order matters.** Put a guard plugin above the procedures it guards.
- **Names identify a configuration.** Two different configurations of one plugin need different names, such as `"auth.admin"` and `"auth.user"`.
- **Plain functions work too.** A plugin with no services can skip the closure: `r.plugin(HEALTH, health)?`.

## 📞 Calling

```blood
let api = rpc.Client.new("http://127.0.0.1:7373").with_bearer(token)
let todo = api.call(ADD, NewTodo { title: Title("buy milk") })?
```

Streaming procedures use `api.stream` or `api.collect`; see [Streaming](https://blood-rpc-web.workers.dev/guide/#streaming). Send a notification with `api.notify(ADD, NewTodo { ... })?`: the server runs it without a response, while transport-level HTTP rejections still fail on the client.

Batches keep typed calls together and return results in the order of their non-notification calls:

```blood
let results = api.batch([
    rpc.batch_call(GET, ById { id: 1 }),
    rpc.batch_notify(FINISH, ById { id: 1 }),
    rpc.batch_call(LIST, Filter {}),
])?
let todo = results[0].result<Todo>()?
let list = results[1].result<Vec<Todo>>()?
```

A failed call raises the handler's own `rpc.Error`, with its `code` and `message`. [`client.blood`](https://github.com/kulterryan/blood-rpc/blob/main/examples/todo/client.blood) shows the layers a program provides. In a test, provide `rpc.Call.Loopback`:

```blood
test "a missing todo is a typed not_found" {
    provide { Store.Memory, App.Live, rpc.Http, rpc.Call.Loopback, rpc.Observer.Noop } {
        let r = try rpc.Client.new("http://local").call(GET, ById { id: 9 })
        assert r.err() == .Some(rpc.not_found("no todo 9"))
    }
}
```

## 🌊 Streaming

A streaming procedure is declared like any other, with `rpc.stream` instead of `rpc.query` or `rpc.mutation`. Its handler receives its input and an `rpc.Emitter` to send each item to:

```blood
@derive(std.Json, rpc.Type)
struct Count { count: u64 }

@derive(std.Json, rpc.Type)
struct Tick { n: u64 }

const TICKS: rpc.StreamProc<Count, Tick> = rpc.stream("ticks", "Counts up.")

r.stream(TICKS) { move input, out =>
    for i in 0..input.count { out.send(Tick { n: i }) }
}?
```

Items go out in order, one Server-Sent Event each: `event: item` with the item's JSON as its `data`. A handler failure is an ordinary JSON error response with the matching status. `StreamProc` and `Proc` are separate types, so a stream can't accidentally be registered with `r.on` or called with `api.call`.

In v0.3.1 this is **buffered SSE**: the handler runs to completion before the response starts, so it fits finite result sets, not live token feeds or long-lived producers. Once the response starts, items are sent as a chunked Server-Sent Events stream and the client can stop reading early.

On the client, `collect` waits for the whole stream and returns its items; `stream` gives each item to your callback as it arrives, and returning `false` stops reading and closes the stream:

```blood
let api = rpc.Client.new("http://127.0.0.1:7373")

let ticks = api.collect(TICKS, Count { count: 3 })?
api.stream(TICKS, Count { count: 100 }) { move tick =>
    if tick.n >= 3 { return false }
    std.sys.Stdio.write_out("tick ${tick.n}\n") ?? ()
    true
}?
```

A stream answers a JSON-RPC call at `POST /rpc`, and the native convenience endpoints `POST /rpc/{name}` and `GET /rpc/{name}?input={json}`. A batch refuses streams; call them on their own. With `curl`, the response is plain Server-Sent Events:

```sh
$ curl -N --json '{"jsonrpc":"2.0","method":"ticks","params":{"count":3},"id":1}' http://127.0.0.1:7373/rpc
event: item
data: {"n":0}

event: item
data: {"n":1}

event: item
data: {"n":2}
```

- **Incremental client delivery:** use `http.Client.Live` or `http.Client.Reactor` through `http.Call.FromClient` so the client reads events from the response body as they arrive. `http.ClientFetch` buffers the response before `stream` sees it, and `rpc.Call.Loopback` buffers it in tests.
- **HTTP details:** the response is `text/event-stream; charset=utf-8` with chunked framing and no `Content-Length`. CORS and `r.calls("admin.")` guards apply to streams like any other procedure.
- **Errors after items:** call `out.fail(err)` after `out.send(..)` to end the stream with `event: error` whose JSON `data` is a JSON-RPC error Response; the client raises the same `rpc.Error`. A normal handler `fail` still produces an ordinary JSON-RPC error response before streaming starts.
- **Contract:** OpenAPI lists each stream under `text/event-stream` with the item schema.
- **Not yet:** live producers, subscriptions, and client-to-server streams; v0.3.1 is buffered SSE only.

## 🩸 In the bloodstream

`POST /rpc` speaks **JSON-RPC 2.0**:

| Request | Answer |
|---|---|
| `POST /rpc`, `{"jsonrpc":"2.0","method":"todos.get","params":{"id":1},"id":1}` | `{"jsonrpc":"2.0","result":..,"id":1}` or `{"jsonrpc":"2.0","error":{"code":..,"message":"..","data":..},"id":1}` |
| the same without `id` | a notification: the procedure runs and the answer is `204 No Content` |
| `POST /rpc`, an Array of Request objects | a JSON-RPC batch: an Array of Response objects, one per non-notification; all notifications are `204 No Content` |
| the same, for a `stream` procedure | `text/event-stream`: one `event: item` per output, then the stream ends (a documented extension) |
| `POST /rpc/{name}`, JSON input as the body | native convenience: the output, or `{"error": {"code": "not_found", "message": ".."}}` with a matching status |
| `GET /rpc/{name}?input={json}` | native convenience: the same, for queries and streams |
| `GET /openapi.json` | the API as OpenAPI 3.1, including the canonical JSON-RPC `/rpc` envelopes and native path endpoints |

Method names are the procedure names (`todos.get`, `admin.clear`, …). Names starting with `rpc.` are reserved by JSON-RPC 2.0 for extensions, so registering one stops the server from starting. A missing method is `-32601 Method not found`, malformed JSON is `-32700 Parse error`, an invalid Request object is `-32600 Invalid Request`, a typed input failure is `-32602 Invalid params`, and `rpc.Error` categories use standard codes where they fit and server-error codes `-32000..-32099` otherwise. The original `rpc.Error` (`code`, `message`, optional custom `rpc_code`, and custom `data`) travels in `error.data`, so the Blood client still raises the handler's own `rpc.not_found("..")`, `rpc.unauthorized("..")`, and so on. Batches hold at most 100 calls; a larger batch answers a single `-32000` server error. Every error, including suppressed notifications, is sent to the configured `rpc.Observer`.

`POST` needs `Content-Type: application/json`, so another site can't call a mutation with a visitor's cookies.

## 🩹 Before you bleed

- A runtime trap in a handler, such as an index out of bounds or an integer overflow, stops the whole server and cannot be caught by `rpc`: Blood traps skip defers and have no catch/unwind boundary. Use the forms that fail instead (`get_view`, `checked_add`); `rpc.Observer` sees typed failures, not traps.
- `rpc.Type` supports `@std.Json(rename: "..")` and `omit_empty` on fields. For other `@std.Json` options, write `impl rpc.Type` by hand.
- Two procedures with the same name keep the server from starting.
- A stream handler runs to completion before the response starts; its items are then sent as a chunked Server-Sent Events stream. Streams are server-to-client only, and there are no subscriptions or live producers yet.
