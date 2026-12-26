<div align="center">

# 🩸 blood-rpc 🩸

**Typed RPC that runs in your veins.** 🧛

A small RPC framework for [Blood](https://blood-lang.org), in the spirit of [Elysia](https://elysiajs.com).<br>
One type. Server and client. Same bloodline.

🩸 no codegen &nbsp;·&nbsp; 🧬 types end to end &nbsp;·&nbsp; 💉 validation built in &nbsp;·&nbsp; 🧪 tests without sockets

[![CI](https://github.com/kulterryan/blood-rpc/actions/workflows/ci.yml/badge.svg)](https://github.com/kulterryan/blood-rpc/actions/workflows/ci.yml)

</div>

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
    provide { std.sys.Host, App.Live, rpc.Http } { rpc.serve(7373)? }
}
```

```sh
$ curl --json '{"name": "ada"}' http://127.0.0.1:7373/rpc/greet
"hi ada"
```

- 🧬 **Shared DNA.** A procedure is a `const`. The server answers it and the client calls it, so they can't disagree, and nothing is generated.
- 💉 **Screened before transfusion.** The type system is the validator: `type Title = str where self.len() > 0` is checked before your handler runs.
- 🫀 **Handlers are plain closures.** They can capture variables, use services and `fail`.
- 🧪 **Lab tests need no socket.** The same client runs against the app in memory.
- 🌍 **Universal donor.** OpenAPI for every other language, at `/openapi.json`.

> [!WARNING]
> 🚑 Blood is early pre-alpha, and so is this. Don't use it in production, or you'll be the one bleeding.

## 💉 Install

You need Blood 0.0.22 or later. Start a project with `blood new hello && cd hello`, then make its `package.blood`:

```blood
Package {
    name: "hello"
    version: "0.1.0"
    entry: "hello.main"
    deps: [
        Dep {
            name: "rpc"
            source: .Git { url: "https://github.com/kulterryan/blood-rpc.git", tag: "v0.1.0", path: "rpc" }
            caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]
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

[`examples/todo`](examples/todo) is a todo server with validation, a token guard, a client and tests. In a clone of this repo:

```sh
blood pkg fetch              # once, for the dependencies
blood test
blood run todo.main          # the server
blood run todo.client.main   # in another terminal
blood run site.preview.main  # this project's website, at http://127.0.0.1:4321
```

The repo pins its Blood version in `workspace.blood`, and `blood` downloads that version if you don't have it. No Blood yet? Run `sh install.sh` in the clone.

## ⚖️ Benchmarks

[`blood-bench`](blood-bench) compares blood-rpc with the frameworks Hyper benchmarks — Bun.serve, ElysiaJS (1.4 and 2.0 RC), HonoJS, h3, Hyper, Fastify, Koa, Express, Nest, Laravel, Gin and Echo — on the same realistic todo CRUD RPC API (list, get, add, finish with validation and bounded in-memory state): throughput, p50/p95/p99 latency, startup time and peak RSS, measured with `oha`. See [`blood-bench/README.md`](blood-bench/README.md) for the current results, what is being tested, and how to reproduce them:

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

A `query` only reads, so it also answers `GET`. A `mutation` answers `POST` only. `rpc.Empty` means "nothing". Inputs and outputs derive `std.Json` and `rpc.Type`.

## 🫀 Handlers

```blood
r.on(ADD) { input => Store.add(input.title) }?
r.on(GET) { input => Store.find(input.id) ?? fail rpc.not_found("no todo ${input.id}") }?
```

Don't forget the `?`: it carries a handler's failure to the client. `routes` runs once per call and only the called procedure's handler runs, so keep work out of the space between handlers.

| To | Write |
|---|---|
| fail | `rpc.bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `invalid_input`, `too_many_requests`, `internal_error`, `unavailable` |
| read a header | `req.header("X-Name")`, `req.bearer()` |
| split up an app | a function: `fn todos(mut r: rpc.Router) needs { Store } fails { rpc.Error }`, called as `todos(mut r)?` |
| guard a group | `if r.calls("admin.") { require_admin(req)? }`, above the group |
| allow browsers | `rpc.Http.Cors(["https://app.example.com"])` instead of `rpc.Http` |
| listen beyond this machine | `rpc.serve_on(http.ANY_ADDR, 7373)?` |

## 📞 Calling

```blood
let api = rpc.Client.new("http://127.0.0.1:7373").with_bearer(token)
let todo = api.call(ADD, NewTodo { title: Title("buy milk") })?
```

A failed call raises the handler's own `rpc.Error`, with its `code` and `message`. [`client.blood`](examples/todo/client.blood) shows the layers a program provides. In a test, provide `http.Call.Loopback`:

```blood
test "a missing todo is a typed not_found" {
    provide { Store.Memory, App.Live, rpc.Http, http.Call.Loopback } {
        let r = try rpc.Client.new("http://local").call(GET, ById { id: 9 })
        assert r.err() == .Some(rpc.not_found("no todo 9"))
    }
}
```

## 🩸 In the bloodstream

| Request | Answer |
|---|---|
| `POST /rpc/{name}`, JSON input as the body | the output, or `{"error": {"code": "not_found", "message": ".."}}` with a matching status |
| `GET /rpc/{name}?input={json}` | the same, for queries |
| `POST /rpc`, `[{"name": "..", "input": ..}]` | `[{"data": ..}, {"error": ..}]`, up to 100 calls |
| `GET /openapi.json` | the API as OpenAPI 3.1 |

`POST` needs `Content-Type: application/json`, so another site can't call a mutation with a visitor's cookies.

## 🩹 Before you bleed

- A runtime trap in a handler, such as an index out of bounds or an integer overflow, stops the whole server. Use the forms that fail instead: `get_view`, `checked_add`.
- `rpc.Type` supports `@std.Json(rename: "..")` and `omit_empty` on fields. For other `@std.Json` options, write `impl rpc.Type` by hand.
- Two procedures with the same name keep the server from starting.
- There's no streaming and no subscriptions yet.

---

<div align="center">

🩸 Written in [Blood](https://blood-lang.org). Sweat and tears not included. 🩸

[MIT](LICENSE) licensed.

</div>
