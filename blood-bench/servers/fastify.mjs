// Fastify benchmark server. Run with `node servers/fastify.mjs`.
// Mirrors the Blood JSON-RPC 2.0 CRUD contract on POST /rpc.
// In-memory state is seeded with 100 todos and capped at 200.
import Fastify from 'fastify'
import { Readable } from 'node:stream'

const PORT = 4109
const SEED_COUNT = 100
const MAX_TODOS = 200

const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const NOT_FOUND = -32004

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

function isValidTitle(value) {
	return typeof value === 'string' && value.length >= 1 && value.length <= 100
}

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key)

function rpcResultBody(id, result) {
	return { jsonrpc: '2.0', result, id }
}

function rpcErrorBody(id, code, message) {
	return { jsonrpc: '2.0', error: { code, message }, id }
}

function parseRpcRequest(value) {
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
		params: hasOwn(value, 'params') ? value.params : {}
	}
}

function parseFilter(params) {
	const done = params.done
	if (done === undefined || done === null) return { ok: true, done: null }
	if (typeof done === 'boolean') return { ok: true, done }
	return { ok: false }
}

function invalidParams() {
	return { ok: false, code: INVALID_PARAMS, message: 'Invalid params' }
}

function notFound() {
	return { ok: false, code: NOT_FOUND, message: 'Not found' }
}

function dispatch(method, params) {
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
			const todo = { id: nextId, title: params.title, done: false }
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

const app = Fastify({ logger: false })

app.setErrorHandler((error, _request, reply) => {
	const code = error.code
	if (
		code === 'FST_ERR_CTP_INVALID_JSON_BODY' ||
		code === 'FST_ERR_CTP_EMPTY_JSON_BODY' ||
		error instanceof SyntaxError
	) {
		return reply
			.code(200)
			.type('application/json')
			.send(rpcErrorBody(null, PARSE_ERROR, 'Parse error'))
	}
	const status = error.statusCode ?? 500
	return reply
		.code(status)
		.send({ error: status === 500 ? 'internal error' : code ?? 'error' })
})

function* sseFrames(items) {
	for (const todo of items) {
		yield `event: item\ndata: ${JSON.stringify(todo)}\n\n`
	}
}

app.post('/rpc', async (request, reply) => {
	const parsed = parseRpcRequest(request.body)
	if (parsed === null) {
		return reply.code(200).send(rpcErrorBody(null, INVALID_REQUEST, 'Invalid Request'))
	}

	const outcome = dispatch(parsed.method, parsed.params)

	if (!parsed.idPresent) {
		return reply.code(204).send()
	}

	if (!outcome.ok) {
		return reply.code(200).send(rpcErrorBody(parsed.id, outcome.code, outcome.message))
	}
	if (outcome.stream) {
		return reply
			.code(200)
			.header('Content-Type', 'text/event-stream; charset=utf-8')
			.header('Cache-Control', 'no-cache')
			.send(Readable.from(sseFrames(outcome.stream)))
	}
	return reply.code(200).send(rpcResultBody(parsed.id, outcome.result))
})

try {
	await app.listen({ port: PORT, host: '127.0.0.1' })
	console.error(`fastify listening on http://127.0.0.1:${PORT}`)
} catch (error) {
	console.error(error)
	process.exit(1)
}
