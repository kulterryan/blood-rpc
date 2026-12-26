// h3 v2 benchmark server. Run with `bun run servers/h3.ts`.
// Mirrors the Blood RPC CRUD contract so every framework receives the same requests:
// todos.list / todos.get (GET ?input=<json>) and todos.add / todos.finish /
// todos.reset (POST JSON). In-memory state is seeded with 100 todos and capped at 200.
import { EventStream, H3, getQuery, readBody, setResponseStatus } from 'h3'
import type { H3Event } from 'h3'

const PORT = 4107
const SEED_COUNT = 100
const MAX_TODOS = 200

interface Todo {
	id: number
	title: string
	done: boolean
}

function seed(): Todo[] {
	const list: Todo[] = []
	for (let id = 1; id <= SEED_COUNT; id++) {
		list.push({ id, title: `todo ${id}`, done: id % 2 === 0 })
	}
	return list
}

let todos: Todo[] = seed()
let nextId = SEED_COUNT + 1

function reset(): { count: number } {
	todos = seed()
	nextId = SEED_COUNT + 1
	return { count: SEED_COUNT }
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isId(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function parseInput(raw: unknown): Record<string, unknown> | null {
	if (typeof raw !== 'string') return null
	try {
		const parsed: unknown = JSON.parse(raw)
		return isRecord(parsed) ? parsed : null
	} catch {
		return null
	}
}

function fail(event: H3Event, status: number, error: string) {
	setResponseStatus(event, status)
	return { error }
}

function ok(event: H3Event, body: unknown) {
	setResponseStatus(event, 200)
	return body
}

const app = new H3()

app.get('/rpc/todos.list', (event) => {
	const input = parseInput(getQuery(event).input)
	if (input === null) return fail(event, 422, 'invalid input')
	const done = input.done
	if (done === undefined || done === null) return ok(event, todos)
	if (typeof done === 'boolean') {
		return ok(
			event,
			todos.filter((todo) => todo.done === done)
		)
	}
	return fail(event, 422, 'invalid input')
})

app.get('/rpc/todos.get', (event) => {
	const input = parseInput(getQuery(event).input)
	if (input === null || !isId(input.id)) return fail(event, 422, 'invalid input')
	const todo = todos.find((item) => item.id === input.id)
	if (todo === undefined) return fail(event, 404, 'not found')
	return ok(event, todo)
})

app.post('/rpc/todos.watch', async (event) => {
	let body: unknown
	try {
		body = await readBody(event)
	} catch {
		return fail(event, 422, 'invalid input')
	}
	if (!isRecord(body)) return fail(event, 422, 'invalid input')
	const done = body.done
	if (done !== undefined && done !== null && typeof done !== 'boolean') {
		return fail(event, 422, 'invalid input')
	}
	const items = typeof done === 'boolean' ? todos.filter((todo) => todo.done === done) : todos
	setResponseStatus(event, 200)
	const stream = new EventStream(event)
	void (async () => {
		for (const todo of items) {
			await stream.push({ event: 'item', data: JSON.stringify(todo) })
		}
		await stream.close()
	})()
	return stream
})

app.post('/rpc/todos.add', async (event) => {
	let body: unknown
	try {
		body = await readBody(event)
	} catch {
		return fail(event, 422, 'invalid input')
	}
	if (
		!isRecord(body) ||
		typeof body.title !== 'string' ||
		body.title.length < 1 ||
		body.title.length > 100
	) {
		return fail(event, 422, 'invalid input')
	}
	const todo: Todo = { id: nextId, title: body.title, done: false }
	nextId++
	if (todos.length < MAX_TODOS) todos.push(todo)
	else todos[(todo.id - 1) % MAX_TODOS] = todo
	return ok(event, todo)
})

app.post('/rpc/todos.finish', async (event) => {
	let body: unknown
	try {
		body = await readBody(event)
	} catch {
		return fail(event, 422, 'invalid input')
	}
	if (!isRecord(body) || !isId(body.id)) return fail(event, 422, 'invalid input')
	const todo = todos.find((item) => item.id === body.id)
	if (todo === undefined) return fail(event, 404, 'not found')
	todo.done = true
	return ok(event, todo)
})

app.post('/rpc/todos.reset', (event) => {
	return ok(event, reset())
})

Bun.serve({ port: PORT, hostname: '127.0.0.1', fetch: app.fetch })

console.error(`h3 listening on http://127.0.0.1:${PORT}`)
