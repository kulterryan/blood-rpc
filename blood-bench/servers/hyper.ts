// Hyper CRUD benchmark server. Run with `bun run servers/hyper.ts`.
// Uses vendored @hyper/core v1.5.0 source and mirrors the Blood RPC contract.
import * as v from 'valibot'
import {
	Hyper,
	MINIMAL_SECURITY,
	type HyperError,
} from '../vendor/hyper-core/src/index.ts'

const PORT = 4113
const SEED_COUNT = 100
const MAX_TODOS = 200

type Todo = {
	id: number
	title: string
	done: boolean
}

function seed(): Todo[] {
	const todos: Todo[] = []
	for (let id = 1; id <= SEED_COUNT; id++) {
		todos.push({ id, title: `todo ${id}`, done: id % 2 === 0 })
	}
	return todos
}

let todos = seed()
let nextId = SEED_COUNT + 1

function reset() {
	todos = seed()
	nextId = SEED_COUNT + 1
	return { count: SEED_COUNT }
}

function notFound() {
	return Response.json({ error: 'not found' }, { status: 404 })
}

function sseResponse(items: Todo[]) {
	const encoder = new TextEncoder()
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const todo of items) {
				controller.enqueue(encoder.encode(`event: item\ndata: ${JSON.stringify(todo)}\n\n`))
			}
			controller.close()
		}
	})
	return new Response(stream, {
		status: 200,
		headers: {
			'content-type': 'text/event-stream; charset=utf-8',
			'cache-control': 'no-cache'
		}
	})
}

function parseJsonInput(input: string): unknown {
	try {
		return JSON.parse(input) as unknown
	} catch {
		return null
	}
}

const idSchema = v.pipe(v.number(), v.integer(), v.minValue(0))

const listInputSchema = v.object({
	done: v.optional(v.nullable(v.boolean())),
})

const watchInputSchema = listInputSchema

const getInputSchema = v.object({ id: idSchema })
const addInputSchema = v.object({
	title: v.pipe(v.string(), v.minLength(1), v.maxLength(100)),
})
const finishInputSchema = v.object({ id: idSchema })

const listQuerySchema = v.pipe(
	v.object({ input: v.string() }),
	v.transform((query) => parseJsonInput(query.input)),
	listInputSchema,
)

const getQuerySchema = v.pipe(
	v.object({ input: v.string() }),
	v.transform((query) => parseJsonInput(query.input)),
	getInputSchema,
)

const app = new Hyper({
	security: MINIMAL_SECURITY,
	formatError(error: HyperError) {
		const status =
			error.code === 'validation_failed' || error.code === 'invalid_json'
				? 422
				: error.status
		const message = status === 422 ? 'invalid input' : error.message
		return Response.json({ error: message }, { status })
	},
})

app.get('/rpc/todos.list', { query: listQuerySchema }, ({ query }) => {
	const done = query.done
	if (done === undefined || done === null) return todos
	return todos.filter((todo) => todo.done === done)
})

app.get('/rpc/todos.get', { query: getQuerySchema }, ({ query }) => {
	const todo = todos.find((item) => item.id === query.id)
	if (todo === undefined) return notFound()
	return todo
})

app.post('/rpc/todos.watch', { body: watchInputSchema }, ({ body }) => {
	const done = body.done
	const items = done === undefined || done === null ? todos : todos.filter((todo) => todo.done === done)
	return sseResponse(items)
})

app.post('/rpc/todos.add', { body: addInputSchema }, ({ body }) => {
	const todo: Todo = { id: nextId, title: body.title, done: false }
	nextId++
	if (todos.length < MAX_TODOS) todos.push(todo)
	else todos[(todo.id - 1) % MAX_TODOS] = todo
	return todo
})

app.post('/rpc/todos.finish', { body: finishInputSchema }, ({ body }) => {
	const index = todos.findIndex((item) => item.id === body.id)
	if (index === -1) return notFound()
	const updated: Todo = { ...todos[index]!, done: true }
	todos[index] = updated
	return updated
})

app.post('/rpc/todos.reset', () => reset())

app.listen({
	port: PORT,
	hostname: '127.0.0.1',
	development: false,
	banner: false,
})

console.error(`hyper listening on http://127.0.0.1:${PORT}`)
