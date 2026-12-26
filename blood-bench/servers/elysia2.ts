// Elysia 2 RC benchmark server for the todo CRUD RPC contract. Run with `bun run servers/elysia2.ts`.
// Uses the `elysia2` npm alias (elysia@2.0.0-rc.13) and the 2.0 (path, hook, handler) route order.
import { Elysia, sse, t } from 'elysia2'

const PORT = 4105
const SEED_COUNT = 100
const MAX_TODOS = 200

interface Todo {
	id: number
	title: string
	done: boolean
}

function seedTodos(): Todo[] {
	return Array.from({ length: SEED_COUNT }, (_, index) => {
		const id = index + 1
		return { id, title: `todo ${id}`, done: id % 2 === 0 }
	})
}

let todos = seedTodos()
let nextId = 101

function reset(): number {
	todos = seedTodos()
	nextId = 101
	return SEED_COUNT
}

function validId(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function parseInputObject(raw: string | undefined): Record<string, unknown> | null {
	if (raw === undefined) return null
	try {
		const parsed: unknown = JSON.parse(raw)
		return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null
	} catch {
		return null
	}
}

function errorResponse(status: number, message: string): Response {
	return new Response(JSON.stringify({ error: message }), {
		status,
		headers: { 'content-type': 'application/json' }
	})
}

function parseWatchBody(body: unknown): { done: boolean | null } | null {
	if (body === null || typeof body !== 'object' || Array.isArray(body)) return null
	const done = (body as Record<string, unknown>).done
	if (done === undefined || done === null) return { done: null }
	if (typeof done === 'boolean') return { done }
	return null
}

function* watchFrames(items: Todo[]) {
	for (const todo of items) yield sse({ event: 'item', data: todo })
}

const app = new Elysia()
	.get('/rpc/todos.list', ({ query }) => {
		const input = parseInputObject(query.input)
		if (input === null) return errorResponse(422, 'invalid input')
		const done = input.done
		if (done !== undefined && done !== null && typeof done !== 'boolean') {
			return errorResponse(422, 'invalid input')
		}
		return typeof done === 'boolean' ? todos.filter((todo) => todo.done === done) : todos
	})
	.get('/rpc/todos.get', ({ query }) => {
		const input = parseInputObject(query.input)
		if (input === null || !validId(input.id)) return errorResponse(422, 'invalid input')
		const todo = todos.find((item) => item.id === input.id)
		if (!todo) return errorResponse(404, 'not found')
		return todo
	})
	.post(
		'/rpc/todos.watch',
		{ body: t.Any() },
		({ body, set }) => {
			const filter = parseWatchBody(body)
			if (filter === null) return errorResponse(422, 'invalid input')
			const items = filter.done === null ? todos : todos.filter((todo) => todo.done === filter.done)
			set.headers['content-type'] = 'text/event-stream; charset=utf-8'
			set.headers['cache-control'] = 'no-cache'
			return sse(watchFrames(items))
		}
	)
	.post(
		'/rpc/todos.add',
		{ body: t.Object({ title: t.String({ minLength: 1, maxLength: 100 }) }) },
		({ body }) => {
			const id = nextId++
			const todo: Todo = { id, title: body.title, done: false }
			if (todos.length < MAX_TODOS) todos.push(todo)
			else todos[(id - 1) % MAX_TODOS] = todo
			return todo
		}
	)
	.post(
		'/rpc/todos.finish',
		{ body: t.Object({ id: t.Integer({ minimum: 0 }) }) },
		({ body }) => {
			const todo = todos.find((item) => item.id === body.id)
			if (!todo) return errorResponse(404, 'not found')
			todo.done = true
			return todo
		}
	)
	.post('/rpc/todos.reset', () => ({ count: reset() }))
	.listen(PORT)

console.error(`elysia 2 rc listening on http://127.0.0.1:${PORT}`)
