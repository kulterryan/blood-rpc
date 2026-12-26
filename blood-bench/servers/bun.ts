// Bun.serve baseline for the todo CRUD JSON-RPC 2.0 contract. Run with `bun run servers/bun.ts`.
const PORT = 4104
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
			if (!validId(params.id)) return invalidParams()
			const todo = todos.find((item) => item.id === params.id)
			if (!todo) return notFound()
			return { ok: true, result: todo }
		}
		case 'todos.add': {
			if (!validTitle(params.title)) return invalidParams()
			const id = nextId++
			const todo: Todo = { id, title: params.title, done: false }
			if (todos.length < MAX_TODOS) todos.push(todo)
			else todos[(id - 1) % MAX_TODOS] = todo
			return { ok: true, result: todo }
		}
		case 'todos.finish': {
			if (!validId(params.id)) return invalidParams()
			const todo = todos.find((item) => item.id === params.id)
			if (!todo) return notFound()
			todo.done = true
			return { ok: true, result: todo }
		}
		case 'todos.reset':
			return { ok: true, result: { count: reset() } }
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

function json(value: unknown, status = 200): Response {
	return Response.json(value, { status })
}

function sseResponse(items: Todo[]): Response {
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

Bun.serve({
	port: PORT,
	hostname: '127.0.0.1',
	async fetch(req) {
		const url = new URL(req.url)
		if (req.method !== 'POST' || url.pathname !== '/rpc') {
			return json({ error: 'not found' }, 404)
		}

		let root: unknown
		try {
			root = JSON.parse(await req.text())
		} catch {
			return json(rpcErrorBody(null, PARSE_ERROR, 'Parse error'))
		}

		const parsed = parseRpcRequest(root)
		if (parsed === null) {
			return json(rpcErrorBody(null, INVALID_REQUEST, 'Invalid Request'))
		}

		const outcome = dispatch(parsed.method, parsed.params)

		if (!parsed.idPresent) {
			return new Response(null, { status: 204 })
		}

		if (!outcome.ok) {
			return json(rpcErrorBody(parsed.id, outcome.code, outcome.message))
		}
		if (outcome.stream) {
			return sseResponse(outcome.stream)
		}
		return json(rpcResultBody(parsed.id, outcome.result))
	}
})

console.error(`bun.serve listening on http://127.0.0.1:${PORT}`)
