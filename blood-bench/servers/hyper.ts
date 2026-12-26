// Hyper benchmark server for the todo CRUD JSON-RPC 2.0 contract. Run with `bun run servers/hyper.ts`.
// Uses vendored @hyper/core v1.5.0 source and mirrors the Blood JSON-RPC contract.
import * as v from 'valibot'
import {
	Hyper,
	MINIMAL_SECURITY,
	type HyperError,
} from '../vendor/hyper-core/src/index.ts'

const PORT = 4113
const SEED_COUNT = 100
const MAX_TODOS = 200

const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const NOT_FOUND = -32004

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

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const hasOwn = (value: object, key: string): boolean =>
	Object.prototype.hasOwnProperty.call(value, key)

function rpcResultBody(id: unknown, result: unknown) {
	return { jsonrpc: '2.0', result, id }
}

function rpcErrorBody(id: unknown, code: number, message: string) {
	return { jsonrpc: '2.0', error: { code, message }, id }
}

type Outcome =
	| { ok: true; result: unknown; stream?: undefined }
	| { ok: true; stream: Todo[]; result?: undefined }
	| { ok: false; code: number; message: string }

function invalidParams(): Outcome {
	return { ok: false, code: INVALID_PARAMS, message: 'Invalid params' }
}

function notFound(): Outcome {
	return { ok: false, code: NOT_FOUND, message: 'Not found' }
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

const rpcRequestSchema = v.object({
	jsonrpc: v.literal('2.0'),
	method: v.string(),
	params: v.optional(v.custom<Record<string, unknown>>(isRecord)),
	id: v.optional(v.union([v.string(), v.number(), v.null()])),
})

const emptyParamsSchema = v.object({})

const idSchema = v.pipe(v.number(), v.integer(), v.minValue(0))

const filterParamsSchema = v.object({
	done: v.optional(v.nullable(v.boolean())),
})

const getParamsSchema = v.object({ id: idSchema })
const addParamsSchema = v.object({
	title: v.pipe(v.string(), v.minLength(1), v.maxLength(100)),
})
const finishParamsSchema = v.object({ id: idSchema })

function parseFilter(params: unknown): { ok: true; done: boolean | null } | { ok: false } {
	const parsed = v.safeParse(filterParamsSchema, params)
	if (!parsed.success) return { ok: false }
	const done = parsed.output.done
	return { ok: true, done: done === undefined || done === null ? null : done }
}

function dispatch(method: string, params: Record<string, unknown>): Outcome {
	switch (method) {
		case 'todos.list': {
			const filter = parseFilter(params)
			if (!filter.ok) return invalidParams()
			return {
				ok: true,
				result:
					filter.done === null
						? todos
						: todos.filter((todo) => todo.done === filter.done)
			}
		}
		case 'todos.get': {
			const parsed = v.safeParse(getParamsSchema, params)
			if (!parsed.success) return invalidParams()
			const todo = todos.find((item) => item.id === parsed.output.id)
			if (todo === undefined) return notFound()
			return { ok: true, result: todo }
		}
		case 'todos.add': {
			const parsed = v.safeParse(addParamsSchema, params)
			if (!parsed.success) return invalidParams()
			const todo: Todo = { id: nextId, title: parsed.output.title, done: false }
			nextId++
			if (todos.length < MAX_TODOS) todos.push(todo)
			else todos[(todo.id - 1) % MAX_TODOS] = todo
			return { ok: true, result: todo }
		}
		case 'todos.finish': {
			const parsed = v.safeParse(finishParamsSchema, params)
			if (!parsed.success) return invalidParams()
			const index = todos.findIndex((item) => item.id === parsed.output.id)
			if (index === -1) return notFound()
			const updated: Todo = { ...todos[index]!, done: true }
			todos[index] = updated
			return { ok: true, result: updated }
		}
		case 'todos.reset': {
			const parsed = v.safeParse(emptyParamsSchema, params)
			if (!parsed.success) return invalidParams()
			return { ok: true, result: reset() }
		}
		case 'todos.watch': {
			const filter = parseFilter(params)
			if (!filter.ok) return invalidParams()
			const items =
				filter.done === null ? todos : todos.filter((todo) => todo.done === filter.done)
			return { ok: true, stream: items }
		}
		default:
			return { ok: false, code: METHOD_NOT_FOUND, message: 'Method not found' }
	}
}

const app = new Hyper({
	security: MINIMAL_SECURITY,
	formatError(error: HyperError) {
		if (error.code === 'invalid_json') {
			return Response.json(rpcErrorBody(null, PARSE_ERROR, 'Parse error'))
		}
		if (error.code === 'validation_failed') {
			return Response.json(rpcErrorBody(null, INVALID_REQUEST, 'Invalid Request'))
		}
		return Response.json(
			{ error: error.code ?? error.message },
			{ status: error.status }
		)
	},
})

app.post('/rpc', { body: rpcRequestSchema }, ({ body }) => {
	const params = body.params ?? {}
	const outcome = dispatch(body.method, params)

	if (!hasOwn(body, 'id')) {
		return new Response(null, { status: 204 })
	}

	const id = body.id ?? null
	if (!outcome.ok) {
		return Response.json(rpcErrorBody(id, outcome.code, outcome.message))
	}
	if (outcome.stream) {
		return sseResponse(outcome.stream)
	}
	return Response.json(rpcResultBody(id, outcome.result))
})

app.listen({
	port: PORT,
	hostname: '127.0.0.1',
	development: false,
	banner: false,
})

console.error(`hyper listening on http://127.0.0.1:${PORT}`)
