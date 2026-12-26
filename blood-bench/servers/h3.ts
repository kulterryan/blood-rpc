// h3 v2 benchmark server. Run with `bun run servers/h3.ts`.
// Mirrors the Blood JSON-RPC 2.0 CRUD contract so every framework receives the same requests:
// POST /rpc with a JSON-RPC Request object. In-memory state is seeded with 100 todos and capped at 200.
import { EventStream, H3, readBody, setResponseStatus } from 'h3'
import type { H3Event } from 'h3'

const PORT = 4107
const SEED_COUNT = 100
const MAX_TODOS = 200

const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const NOT_FOUND = -32004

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

function isValidTitle(value: unknown): value is string {
	return typeof value === 'string' && value.length >= 1 && value.length <= 100
}

const hasOwn = (value: object, key: string): boolean =>
	Object.prototype.hasOwnProperty.call(value, key)

function rpcResultBody(id: unknown, result: unknown) {
	return { jsonrpc: '2.0', result, id }
}

function rpcErrorBody(id: unknown, code: number, message: string) {
	return { jsonrpc: '2.0', error: { code, message }, id }
}

type ParsedRequest = {
	idPresent: boolean
	id: unknown
	method: string
	params: Record<string, unknown>
}

function parseRpcRequest(value: unknown): ParsedRequest | null {
	if (!isRecord(value)) return null
	if (value.jsonrpc !== '2.0') return null
	if (typeof value.method !== 'string') return null
	if (hasOwn(value, 'params') && !isRecord(value.params)) return null
	if (hasOwn(value, 'id')) {
		const id = value.id
		if (id !== null && typeof id !== 'string' && typeof id !== 'number') return null
	}
	return {
		idPresent: hasOwn(value, 'id'),
		id: value.id,
		method: value.method,
		params: hasOwn(value, 'params') ? (value.params as Record<string, unknown>) : {}
	}
}

type FilterResult = { ok: true; done: boolean | null } | { ok: false }

function parseFilter(params: Record<string, unknown>): FilterResult {
	const done = params.done
	if (done === undefined || done === null) return { ok: true, done: null }
	if (typeof done === 'boolean') return { ok: true, done }
	return { ok: false }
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
			if (!isId(params.id)) return invalidParams()
			const todo = todos.find((item) => item.id === params.id)
			if (todo === undefined) return notFound()
			return { ok: true, result: todo }
		}
		case 'todos.add': {
			if (!isValidTitle(params.title)) return invalidParams()
			const todo: Todo = { id: nextId, title: params.title, done: false }
			nextId++
			if (todos.length < MAX_TODOS) todos.push(todo)
			else todos[(todo.id - 1) % MAX_TODOS] = todo
			return { ok: true, result: todo }
		}
		case 'todos.finish': {
			if (!isId(params.id)) return invalidParams()
			const todo = todos.find((item) => item.id === params.id)
			if (todo === undefined) return notFound()
			todo.done = true
			return { ok: true, result: todo }
		}
		case 'todos.reset':
			return { ok: true, result: reset() }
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

function json(event: H3Event, body: unknown) {
	setResponseStatus(event, 200)
	return body
}

const app = new H3()

app.post('/rpc', async (event) => {
	let body: unknown
	try {
		body = await readBody(event)
	} catch {
		return json(event, rpcErrorBody(null, PARSE_ERROR, 'Parse error'))
	}

	const parsed = parseRpcRequest(body)
	if (parsed === null) {
		return json(event, rpcErrorBody(null, INVALID_REQUEST, 'Invalid Request'))
	}

	const outcome = dispatch(parsed.method, parsed.params)

	if (!parsed.idPresent) {
		return new Response(null, { status: 204 })
	}

	if (!outcome.ok) {
		return json(event, rpcErrorBody(parsed.id, outcome.code, outcome.message))
	}
	if (outcome.stream) {
		setResponseStatus(event, 200)
		const stream = new EventStream(event)
		void (async () => {
			for (const todo of outcome.stream) {
				await stream.push({ event: 'item', data: JSON.stringify(todo) })
			}
			await stream.close()
		})()
		return stream
	}
	return json(event, rpcResultBody(parsed.id, outcome.result))
})

Bun.serve({ port: PORT, hostname: '127.0.0.1', fetch: app.fetch })

console.error(`h3 listening on http://127.0.0.1:${PORT}`)
