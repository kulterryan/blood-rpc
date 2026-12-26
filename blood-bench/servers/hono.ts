// Hono benchmark server for the todo CRUD RPC contract. Run with `bun run servers/hono.ts`.
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'

const PORT = 4103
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

function validTitle(value: unknown): value is string {
	return typeof value === 'string' && value.length >= 1 && value.length <= 100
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

async function readJsonObject(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown> | null> {
	try {
		const body = await c.req.json()
		return body !== null && typeof body === 'object' && !Array.isArray(body)
			? (body as Record<string, unknown>)
			: null
	} catch {
		return null
	}
}

const app = new Hono()

app.get('/rpc/todos.list', (c) => {
	const input = parseInputObject(c.req.query('input'))
	if (input === null) return c.json({ error: 'invalid input' }, 422)
	const done = input.done
	if (done !== undefined && done !== null && typeof done !== 'boolean') {
		return c.json({ error: 'invalid input' }, 422)
	}
	return c.json(typeof done === 'boolean' ? todos.filter((todo) => todo.done === done) : todos)
})

app.get('/rpc/todos.get', (c) => {
	const input = parseInputObject(c.req.query('input'))
	if (input === null || !validId(input.id)) return c.json({ error: 'invalid input' }, 422)
	const todo = todos.find((item) => item.id === input.id)
	if (!todo) return c.json({ error: 'not found' }, 404)
	return c.json(todo)
})

app.post('/rpc/todos.watch', async (c) => {
	const body = await readJsonObject(c)
	if (body === null) return c.json({ error: 'invalid input' }, 422)
	const done = body.done
	if (done !== undefined && done !== null && typeof done !== 'boolean') {
		return c.json({ error: 'invalid input' }, 422)
	}
	const items = typeof done === 'boolean' ? todos.filter((todo) => todo.done === done) : todos
	return streamSSE(c, async (stream) => {
		for (const todo of items) {
			await stream.writeSSE({ event: 'item', data: JSON.stringify(todo) })
		}
	})
})

app.post('/rpc/todos.add', async (c) => {
	const body = await readJsonObject(c)
	if (body === null || !validTitle(body.title)) return c.json({ error: 'invalid input' }, 422)
	const id = nextId++
	const todo: Todo = { id, title: body.title, done: false }
	if (todos.length < MAX_TODOS) todos.push(todo)
	else todos[(id - 1) % MAX_TODOS] = todo
	return c.json(todo)
})

app.post('/rpc/todos.finish', async (c) => {
	const body = await readJsonObject(c)
	if (body === null || !validId(body.id)) return c.json({ error: 'invalid input' }, 422)
	const todo = todos.find((item) => item.id === body.id)
	if (!todo) return c.json({ error: 'not found' }, 404)
	todo.done = true
	return c.json(todo)
})

app.post('/rpc/todos.reset', async (c) => {
	await c.req.text()
	return c.json({ count: reset() })
})

Bun.serve({ port: PORT, hostname: '127.0.0.1', fetch: app.fetch })

console.error(`hono listening on http://127.0.0.1:${PORT}`)
