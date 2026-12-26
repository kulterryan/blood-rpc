<?php

use App\Support\TodoBench;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

// blood-bench CRUD RPC contract, mounted via bootstrap/app.php with apiPrefix: ''.
// Stateless HTTP layer: no session, cookie, or CSRF middleware runs on these
// routes. Todo state is held in TodoBench's static properties, which persist in
// the long-lived Octane worker process between requests.
$invalid = static fn () => response()->json(['error' => 'invalid input'], 422);
$notFound = static fn () => response()->json(['error' => 'not found'], 404);

Route::get('/rpc/todos.list', static function (Request $request) use ($invalid) {
    $raw = $request->query('input');

    if ($raw === null) {
        return response()->json(TodoBench::list(null));
    }

    if (! is_string($raw)) {
        return $invalid();
    }

    if ($raw === '') {
        return response()->json(TodoBench::list(null));
    }

    $input = json_decode($raw, true);

    if ($input === null && json_last_error() !== JSON_ERROR_NONE) {
        return $invalid();
    }

    // JSON `null` means "no filter".
    if ($input === null) {
        return response()->json(TodoBench::list(null));
    }

    if (! is_array($input)) {
        return $invalid();
    }

    $done = $input['done'] ?? null;

    if ($done !== null && ! is_bool($done)) {
        return $invalid();
    }

    return response()->json(TodoBench::list($done));
});

Route::get('/rpc/todos.get', static function (Request $request) use ($invalid, $notFound) {
    $raw = $request->query('input');
    $input = is_string($raw) ? json_decode($raw, true) : null;

    if (! is_array($input)) {
        return $invalid();
    }

    $id = $input['id'] ?? null;

    if (! is_int($id) || $id < 0) {
        return $invalid();
    }

    $todo = TodoBench::get($id);

    if ($todo === null) {
        return $notFound();
    }

    return response()->json($todo);
});

Route::post('/rpc/todos.add', static function (Request $request) use ($invalid) {
    $input = json_decode($request->getContent(), true);

    if (! is_array($input)) {
        return $invalid();
    }

    $title = $input['title'] ?? null;

    if (! is_string($title) || strlen($title) < 1 || strlen($title) > 100) {
        return $invalid();
    }

    return response()->json(TodoBench::add($title));
});

Route::post('/rpc/todos.finish', static function (Request $request) use ($invalid, $notFound) {
    $input = json_decode($request->getContent(), true);

    if (! is_array($input)) {
        return $invalid();
    }

    $id = $input['id'] ?? null;

    if (! is_int($id) || $id < 0) {
        return $invalid();
    }

    $todo = TodoBench::finish($id);

    if ($todo === null) {
        return $notFound();
    }

    return response()->json($todo);
});

Route::post('/rpc/todos.watch', static function (Request $request) use ($invalid) {
    $input = json_decode($request->getContent(), true);

    if (! is_array($input)) {
        return $invalid();
    }

    $done = $input['done'] ?? null;

    if ($done !== null && ! is_bool($done)) {
        return $invalid();
    }

    $todos = TodoBench::list($done);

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
});

Route::post('/rpc/todos.reset', static function () {
    return response()->json(TodoBench::reset());
});
