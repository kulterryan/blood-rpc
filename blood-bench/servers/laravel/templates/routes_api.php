<?php

use App\Support\TodoBench;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

// blood-bench CRUD JSON-RPC 2.0 contract on POST /rpc, mounted via bootstrap/app.php
// with apiPrefix: ''. Stateless HTTP layer: no session, cookie, or CSRF middleware runs
// on this route. Todo state is held in TodoBench's static properties, which persist in
// the long-lived Octane worker process between requests.
$rpcResponse = static fn (mixed $id, mixed $result) => response()->json([
    'jsonrpc' => '2.0',
    'result' => $result,
    'id' => $id,
], 200);

$rpcError = static fn (mixed $id, int $code, string $message) => response()->json([
    'jsonrpc' => '2.0',
    'error' => ['code' => $code, 'message' => $message],
    'id' => $id,
], 200);

$parseFilter = static function (object $params): array {
    if (! property_exists($params, 'done') || $params->done === null) {
        return ['ok' => true, 'done' => null];
    }

    if (is_bool($params->done)) {
        return ['ok' => true, 'done' => $params->done];
    }

    return ['ok' => false];
};

$parseId = static function (object $params): ?int {
    if (! property_exists($params, 'id')) {
        return null;
    }

    $id = $params->id;

    return is_int($id) && $id >= 0 ? $id : null;
};

$parseTitle = static function (object $params): ?string {
    if (! property_exists($params, 'title')) {
        return null;
    }

    $title = $params->title;

    if (! is_string($title) || strlen($title) < 1 || strlen($title) > 100) {
        return null;
    }

    return $title;
};

$dispatch = static function (string $method, object $params) use ($parseFilter, $parseId, $parseTitle): array {
    switch ($method) {
        case 'todos.list':
            $filter = $parseFilter($params);
            if (! $filter['ok']) {
                return ['ok' => false, 'code' => -32602, 'message' => 'Invalid params'];
            }

            return ['ok' => true, 'result' => TodoBench::list($filter['done'])];

        case 'todos.get':
            $id = $parseId($params);
            if ($id === null) {
                return ['ok' => false, 'code' => -32602, 'message' => 'Invalid params'];
            }

            $todo = TodoBench::get($id);
            if ($todo === null) {
                return ['ok' => false, 'code' => -32004, 'message' => 'Not found'];
            }

            return ['ok' => true, 'result' => $todo];

        case 'todos.add':
            $title = $parseTitle($params);
            if ($title === null) {
                return ['ok' => false, 'code' => -32602, 'message' => 'Invalid params'];
            }

            return ['ok' => true, 'result' => TodoBench::add($title)];

        case 'todos.finish':
            $id = $parseId($params);
            if ($id === null) {
                return ['ok' => false, 'code' => -32602, 'message' => 'Invalid params'];
            }

            $todo = TodoBench::finish($id);
            if ($todo === null) {
                return ['ok' => false, 'code' => -32004, 'message' => 'Not found'];
            }

            return ['ok' => true, 'result' => $todo];

        case 'todos.reset':
            return ['ok' => true, 'result' => TodoBench::reset()];

        case 'todos.watch':
            $filter = $parseFilter($params);
            if (! $filter['ok']) {
                return ['ok' => false, 'code' => -32602, 'message' => 'Invalid params'];
            }

            return ['ok' => true, 'stream' => TodoBench::list($filter['done'])];

        default:
            return ['ok' => false, 'code' => -32601, 'message' => 'Method not found'];
    }
};

Route::post('/rpc', static function (Request $request) use ($dispatch, $rpcResponse, $rpcError) {
    $root = json_decode($request->getContent(), false);

    if (json_last_error() !== JSON_ERROR_NONE) {
        return $rpcError(null, -32700, 'Parse error');
    }

    if (! is_object($root)) {
        return $rpcError(null, -32600, 'Invalid Request');
    }

    if (! property_exists($root, 'jsonrpc') || ! is_string($root->jsonrpc) || $root->jsonrpc !== '2.0') {
        return $rpcError(null, -32600, 'Invalid Request');
    }

    if (! property_exists($root, 'method') || ! is_string($root->method)) {
        return $rpcError(null, -32600, 'Invalid Request');
    }

    $params = new stdClass();

    if (property_exists($root, 'params')) {
        if (! is_object($root->params)) {
            return $rpcError(null, -32600, 'Invalid Request');
        }

        $params = $root->params;
    }

    $hasId = property_exists($root, 'id');
    $id = $hasId ? $root->id : null;

    if ($hasId && $id !== null && ! is_string($id) && ! is_int($id) && ! is_float($id)) {
        return $rpcError(null, -32600, 'Invalid Request');
    }

    $outcome = $dispatch($root->method, $params);

    if (! $hasId) {
        return response()->noContent(204);
    }

    if (! $outcome['ok']) {
        return $rpcError($id, $outcome['code'], $outcome['message']);
    }

    if (array_key_exists('stream', $outcome)) {
        $todos = $outcome['stream'];

        return response()->stream(static function () use ($todos) {
            foreach ($todos as $todo) {
                echo 'event: item'."\n".'data: '.json_encode($todo)."\n\n";

                if (ob_get_level() > 0) {
                    @ob_flush();
                }

                flush();
            }
        }, 200, [
            'Content-Type' => 'text/event-stream; charset=utf-8',
            'Cache-Control' => 'no-cache',
        ]);
    }

    return $rpcResponse($id, $outcome['result']);
});
