<?php

namespace App\Support;

/**
 * In-memory todo store for the blood-bench CRUD contract.
 *
 * State lives in PHP static properties, which persist for the lifetime of the
 * long-lived Laravel Octane (FrankenPHP) worker process across requests. No
 * file, database, or request-scoped persistence is involved.
 */
final class TodoBench
{
    public const SEED_COUNT = 100;

    public const MAX_TODOS = 200;

    /** @var list<array{id:int,title:string,done:bool}>|null */
    private static ?array $todos = null;

    private static int $nextId = 101;

    /**
     * Reset to the 100 seeded todos (ids 1..100) and nextId = 101.
     *
     * @return array{count:int}
     */
    public static function reset(): array
    {
        self::$todos = self::seed();
        self::$nextId = self::SEED_COUNT + 1;

        return ['count' => self::SEED_COUNT];
    }

    /**
     * @return list<array{id:int,title:string,done:bool}>
     */
    public static function list(?bool $done): array
    {
        self::ensureSeeded();

        if ($done === null) {
            return self::$todos;
        }

        return array_values(array_filter(
            self::$todos,
            static fn (array $todo): bool => $todo['done'] === $done,
        ));
    }

    /**
     * @return array{id:int,title:string,done:bool}|null
     */
    public static function get(int $id): ?array
    {
        self::ensureSeeded();

        foreach (self::$todos as $todo) {
            if ($todo['id'] === $id) {
                return $todo;
            }
        }

        return null;
    }

    /**
     * @return array{id:int,title:string,done:bool}
     */
    public static function add(string $title): array
    {
        self::ensureSeeded();

        $todo = ['id' => self::$nextId, 'title' => $title, 'done' => false];
        self::$nextId++;

        if (count(self::$todos) < self::MAX_TODOS) {
            self::$todos[] = $todo;
        } else {
            self::$todos[($todo['id'] - 1) % self::MAX_TODOS] = $todo;
        }

        return $todo;
    }

    /**
     * @return array{id:int,title:string,done:bool}|null
     */
    public static function finish(int $id): ?array
    {
        self::ensureSeeded();

        foreach (self::$todos as $index => $todo) {
            if ($todo['id'] === $id) {
                self::$todos[$index]['done'] = true;

                return self::$todos[$index];
            }
        }

        return null;
    }

    /**
     * @return list<array{id:int,title:string,done:bool}>
     */
    private static function seed(): array
    {
        $todos = [];

        for ($id = 1; $id <= self::SEED_COUNT; $id++) {
            $todos[] = [
                'id' => $id,
                'title' => 'todo '.$id,
                'done' => $id % 2 === 0,
            ];
        }

        return $todos;
    }

    private static function ensureSeeded(): void
    {
        if (self::$todos === null) {
            self::reset();
        }
    }
}
