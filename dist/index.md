---
title: "blood-rpc: typed JSON-RPC 2.0 and SSE for Blood"
description: "blood-rpc is a small typed RPC framework for Blood: JSON-RPC 2.0 over HTTP, typed SSE streams, one type shared by server and client, and no code generation."
image: "https://blood-rpc-web.workers.dev/og.png"
canonical: "https://blood-rpc-web.workers.dev/"
---

# blood-rpc

**Typed JSON-RPC 2.0 + SSE for Blood**

blood-rpc is a small typed RPC framework for [Blood](https://blood-lang.org). One type. Server and client. Same bloodline. It speaks JSON-RPC 2.0 with typed SSE streams and is benchmarked head to head against 13 other frameworks.

- [Install v0.3.1](https://blood-rpc-web.workers.dev/guide/#install)
- [Read the guide](https://blood-rpc-web.workers.dev/guide/)
- [View on GitHub](https://github.com/kulterryan/blood-rpc)

## Features

- **Shared DNA.** A procedure is a `const`. The server answers it and the client calls it, so they can't disagree, and nothing is generated.
- **Speaks JSON-RPC 2.0.** Standard method calls, batches, notifications and integer error codes, with the typed `rpc.Error` preserved in `error.data`.
- **Screened before transfusion.** The type system is the validator: `type Title = str where self.len() > 0` is checked before your handler runs.
- **Handlers are plain closures.** They can capture variables, use services and `fail`.
- **Plugins that install once.** A named plugin bundles procedures and guards, composes with other plugins, and never installs twice.
- **Lab tests need no socket.** The same client runs against the app in memory.
- **Streams with types.** A `stream` procedure emits typed items as Server-Sent Events.
- **Universal donor.** OpenAPI for every other language, at `/openapi.json`.

## First drop

This is the whole server. `GREET` is a `const` that holds a name, an input type and an output type. The server answers it and the client calls it, so they can't disagree. Nothing is generated: change `Hello` and the Blood compiler shows you every handler and call that no longer fits.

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


Call it from anywhere:

```sh
$ curl --json '{"jsonrpc":"2.0","method":"greet","params":{"name":"ada"},"id":1}' http://127.0.0.1:7373/rpc
{"jsonrpc":"2.0","result":"hi ada","id":1}
```


### One const, both ends

`GREET` is the whole contract. The server answers it and the client calls it, in the same type.

Server:

```blood
r.on(GREET) { who =>
    "hi ${who.name}"
}?
```


Client:

```blood
api.call(GREET, Hello {
    name: "ada"
})?
```


## Benchmarks

Fourteen targets run one todo API over JSON-RPC 2.0 at `POST /rpc`, with identical contracts checked before every run. Requests per second, higher is better. The load generator shares the machine, so read these as comparative, not as maximum capacity.

| Scenario | blood-rpc req/s | Elysia req/s | Hono req/s | blood-rpc p50 | blood-rpc p99 | blood-rpc peak RSS |
|---|---:|---:|---:|---:|---:|---:|
| `todos.get` | 227,519 | 138,940 | 145,360 | 0.247 ms | 0.615 ms | 2.5 MB |
| `todos.add` | 222,731 | 126,124 | 120,802 | 0.246 ms | 0.632 ms | 2.5 MB |
| `todos.finish` | 227,043 | 100,694 | 121,075 | 0.241 ms | 0.627 ms | 2.5 MB |
| `todos.list` | 112,731 | 102,511 | 101,248 | 0.529 ms | 1.173 ms | 2.5 MB |


Full methodology, all scenarios and raw results: [blood-bench](https://github.com/kulterryan/blood-rpc/tree/main/blood-bench).

## Screening before transfusion

The type system is the validator. Put the rule on the type, and bad input is turned away before your handler runs. Invalid input becomes JSON-RPC `-32602 Invalid params`, with the typed `rpc.Error` preserved in `error.data`.

```blood
type Title = str where self.len() >= 1 && self.len() <= 100
```


## Lab tests need no socket

Provide `rpc.Call.Loopback` and the same client runs against your app in memory. `rpc.Http` also wants an `rpc.Observer`; `Noop` keeps test logs quiet.

Failures keep their type too. What a handler raises with `fail rpc.not_found(..)` is the same `rpc.Error` the caller gets back, code and message included.

## One const, a stream of answers

Some answers don't fit in one value. A `stream` procedure shares its `const` the same way: the server emits typed items with `out.send(..)`, and the client reads them as Server-Sent Events.

`api.collect` waits for the whole stream; `api.stream` hands each item to a callback, and returning `false` stops early. The same `rpc.Error` travels in the JSON-RPC error's `data`, `out.fail(err)` ends a stream with a terminal `event: error`, and OpenAPI lists streams under `text/event-stream`. Handlers finish before the response opens, so streaming is buffered SSE for finite result sets: no live producers or subscriptions yet.

## Routes

- `POST /rpc` — Canonical JSON-RPC 2.0: one procedure, a batch, or a notification. Streams answer with Server-Sent Events.
- `POST /rpc/{name}` — Native convenience: the JSON body is the input.
- `GET /rpc/{name}?input={json}` — Native convenience: calls a query or stream. Mutations refuse `GET`.
- `GET /openapi.json` — OpenAPI 3.1 covering `/rpc` and the native path endpoints, ready for the OpenAPI tools of your language.

## FAQ

### What is blood-rpc?

blood-rpc is a small typed RPC framework for the Blood programming language, in the spirit of Elysia. A procedure is a `const` shared by the server and the client, so their types cannot disagree and no code generation is needed.

### Does blood-rpc speak JSON-RPC 2.0?

Yes. The canonical endpoint is `POST /rpc`, with standard method calls, batches, notifications and integer error codes. Typed `rpc.Error` details are preserved in `error.data`, and an OpenAPI 3.1 document is available at `/openapi.json`.

### Does blood-rpc support streaming?

Yes. A `stream` procedure emits typed items as Server-Sent Events (SSE). `api.collect` waits for the whole stream, while `api.stream` passes each item to a callback. Streaming is currently buffered for finite result sets; live producers and subscriptions are not supported yet.

### Can other languages call a blood-rpc server?

Yes. Blood clients share the procedure `const` directly. Any other language can call `POST /rpc` with JSON-RPC 2.0, use the native `/rpc/{name}` endpoints, or generate a client from the OpenAPI 3.1 document at `/openapi.json`.

### What do I need to run blood-rpc?

You need Blood 0.0.23 or later. blood-rpc is v0.3.1 and early pre-alpha, so it is not recommended for production yet.

### How does validation work?

The type system is the validator. Refined types such as `Title` are checked before a handler runs, and invalid input becomes JSON-RPC `-32602 Invalid params` with the typed `rpc.Error` preserved in `error.data`.

### Does blood-rpc support plugins?

Yes. Declare a `rpc.Plugin` with `rpc.plugin("name")` and install it with `r.plugin(PLUGIN) { mut r => ... }?`. Plugins can add procedures, use the app's services, capture configuration, guard groups with `r.calls(...)`, and compose with other plugins. Installing the same name twice in one routes pass is skipped, and plugin procedures appear in the contract and OpenAPI.

## Before you bleed

- You need Blood 0.0.23 or later.
- A runtime trap in a handler, like an index out of bounds or integer overflow, stops the whole server and cannot be caught by `rpc`. Use forms that fail instead (`get_view`, `checked_add`); `rpc.Observer` sees typed failures, not traps.
- `rpc.Http` needs an `rpc.Observer`: use `rpc.Observer.Stderr`, `rpc.Observer.Noop`, or your own layer.
- Streams are buffered server-to-client SSE; live producers and subscriptions are not there yet.
- Blood asks you to approve what the package may touch. The guide has the exact grants.
