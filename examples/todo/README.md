# Todo example

A todo server with validation, a token guard, a Blood client and in-memory tests. The canonical wire is JSON-RPC 2.0 over `POST /rpc`.

From the repository root:

```sh
blood run todo.main          # server on http://127.0.0.1:7373
blood run todo.client.main   # client, in another terminal
blood test todo.todo_tests   # tests, no sockets
```

## JSON-RPC 2.0

Success returns a Response object with the same `id`:

```sh
curl -sS http://127.0.0.1:7373/rpc \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","method":"todos.add","params":{"title":"buy milk"},"id":1}'
# {"jsonrpc":"2.0","result":{"id":1,"title":"buy milk","done":false},"id":1}
```

A request without `id` is a notification: the handler still runs, but the answer is `204 No Content` with an empty body and handler errors are suppressed.

```sh
curl -i -sS http://127.0.0.1:7373/rpc \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","method":"todos.finish","params":{"id":1}}'
# HTTP/1.1 204 No Content
```

A batch is an array of Request objects; only non-notifications get responses, in order.

```sh
curl -sS http://127.0.0.1:7373/rpc \
  -H 'Content-Type: application/json' \
  -d '[{"jsonrpc":"2.0","method":"todos.add","params":{"title":"buy eggs"}},{"jsonrpc":"2.0","method":"todos.list","params":{},"id":"all"},{"jsonrpc":"2.0","method":"todos.get","params":{"id":9},"id":2}]'
# [{"jsonrpc":"2.0","result":[{"id":1,"title":"buy milk","done":true},{"id":2,"title":"buy eggs","done":false}],"id":"all"},
#  {"jsonrpc":"2.0","error":{"code":-32004,"message":"no todo 9","data":{"code":"not_found","message":"no todo 9"}},"id":2}]
```

Errors are HTTP 200 Response objects with a standard JSON-RPC `code` and the domain `rpc.Error` in `data`:

```sh
curl -sS http://127.0.0.1:7373/rpc \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","method":"todos.get","params":{"id":9},"id":3}'
# {"jsonrpc":"2.0","error":{"code":-32004,"message":"no todo 9","data":{"code":"not_found","message":"no todo 9"}},"id":3}

curl -sS http://127.0.0.1:7373/rpc \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","method":"todos.add","params":{"title":""},"id":4}'
# {"jsonrpc":"2.0","error":{"code":-32602,"message":"Invalid params","data":{"code":"invalid_input","message":"..."}},"id":4}
```

Other codes: `-32700` parse error, `-32600` invalid request, `-32601` method not found, `-32603` internal error; auth and domain codes include `-32001` unauthorized, `-32003` forbidden and `-32004` not found. `admin.clear` needs `Authorization: Bearer secret` (or `ADMIN_TOKEN`). The server calls `rpc.load_env()`, so `ADMIN_TOKEN` may come from the process environment or from `.env`, `.dev.vars`, or `.env.local` in the working directory; the loaded file is logged to standard error.

## Streaming

`todos.watch` is a streaming procedure. Call it through JSON-RPC with `POST /rpc`; the answer is a Server-Sent Events stream as a documented extension (not a JSON-RPC Response envelope). Errors raised before streaming starts are still ordinary JSON-RPC errors.

```sh
curl -sS -N http://127.0.0.1:7373/rpc \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","method":"todos.watch","params":{},"id":"w"}'
# event: item
# data: {"id":1,"title":"buy milk","done":true}
# ...
```

Streaming procedures can't appear in a batch. The native convenience endpoints (`GET /rpc/{name}?input=...`, `POST /rpc/{name}`) and `GET /openapi.json` remain available.
