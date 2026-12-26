// Fastify benchmark server. Run with `node servers/fastify.mjs`.
// Mirrors the Blood RPC CRUD contract so every framework receives the same requests:
// todos.list / todos.get (GET ?input=<json>) and todos.add / todos.finish /
// todos.reset (POST JSON). In-memory state is seeded with 100 todos and capped at 200.
import Fastify from 'fastify'
import { Readable } from 'node:stream'

const PORT = 4109
const SEED_COUNT = 100
const MAX_TODOS = 200

function seed() {
	const list = []
	for (let id = 1; id <= SEED_COUNT; id++) {
		list.push({ id, title: `todo ${id}`, done: id % 2 === 0 })
	}
	return list
}

let todos = seed()
let nextId = SEED_COUNT + 1

function reset() {
	todos = seed()
	nextId = SEED_COUNT + 1
	return { count: SEED_COUNT }
}

function isRecord(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isId(value) {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function parseInput(raw) {
	if (typeof raw !== 'string') return null
	try {
		const parsed = JSON.parse(raw)
		return isRecord(parsed) ? parsed : null
	} catch {
		return null
	}
}

const app = Fastify({ logger: false })

app.setErrorHandler((error, _request, reply) => {
	const status = error.statusCode ?? 500
	if (status === 400 || status === 415) {
		return reply.code(422).send({ error: 'invalid input' })
	}
	return reply.code(status).send({ error: status === 500 ? 'internal error' : error.code ?? 'error' })
})

app.get('/rpc/todos.list', async (request, reply) => {
	const input = parseInput(request.query?.input)
	if (input === null) return reply.code(422).send({ error: 'invalid input' })
	const done = input.done
	if (done === undefined || done === null) return todos
	if (typeof done === 'boolean') return todos.filter((todo) => todo.done === done)
	return reply.code(422).send({ error: 'invalid input' })
})

app.get('/rpc/todos.get', async (request, reply) => {
	const input = parseInput(request.query?.input)
	if (input === null || !isId(input.id)) {
		return reply.code(422).send({ error: 'invalid input' })
	}
	const todo = todos.find((item) => item.id === input.id)
	if (todo === undefined) return reply.code(404).send({ error: 'not found' })
	return todo
})

function* sseFrames(items) {
	for (const todo of items) {
		yield `event: item\ndata: ${JSON.stringify(todo)}\n\n`
	}
}

app.post('/rpc/todos.watch', async (request, reply) => {
	const body = request.body
	if (!isRecord(body)) return reply.code(422).send({ error: 'invalid input' })
	const done = body.done
	if (done !== undefined && done !== null && typeof done !== 'boolean') {
		return reply.code(422).send({ error: 'invalid input' })
	}
	const items = typeof done === 'boolean' ? todos.filter((todo) => todo.done === done) : todos
	return reply
		.code(200)
		.header('Content-Type', 'text/event-stream; charset=utf-8')
		.header('Cache-Control', 'no-cache')
		.send(Readable.from(sseFrames(items)))
})

app.post('/rpc/todos.add', async (request, reply) => {
	const body = request.body
	if (
		!isRecord(body) ||
		typeof body.title !== 'string' ||
		body.title.length < 1 ||
		body.title.length > 100
	) {
		return reply.code(422).send({ error: 'invalid input' })
	}
	const todo = { id: nextId, title: body.title, done: false }
	nextId++
	if (todos.length < MAX_TODOS) todos.push(todo)
	else todos[(todo.id - 1) % MAX_TODOS] = todo
	return todo
})

app.post('/rpc/todos.finish', async (request, reply) => {
	const body = request.body
	if (!isRecord(body) || !isId(body.id)) {
		return reply.code(422).send({ error: 'invalid input' })
	}
	const todo = todos.find((item) => item.id === body.id)
	if (todo === undefined) return reply.code(404).send({ error: 'not found' })
	todo.done = true
	return todo
})

app.post('/rpc/todos.reset', async () => {
	return reset()
})

try {
	await app.listen({ port: PORT, host: '127.0.0.1' })
	console.error(`fastify listening on http://127.0.0.1:${PORT}`)
} catch (error) {
	console.error(error)
	process.exit(1)
}
