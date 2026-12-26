// Koa benchmark server. Run with `node servers/koa.mjs`.
// Implements the shared JSON-RPC 2.0 CRUD benchmark contract on POST /rpc.
import Koa from 'koa'
import Router from '@koa/router'
import { bodyParser } from '@koa/bodyparser'
import { Readable } from 'node:stream'

const PORT = 4110
const SEED_COUNT = 100
const MAX_TODOS = 200

const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const NOT_FOUND = -32004

function seedTodos() {
	const todos = []
	for (let id = 1; id <= SEED_COUNT; id++) {
		todos.push({ id, title: `todo ${id}`, done: id % 2 === 0 })
	}
	return todos
}

let todos = seedTodos()
let nextId = SEED_COUNT + 1

function resetState() {
	todos = seedTodos()
	nextId = SEED_COUNT + 1
	return { count: SEED_COUNT }
}

function isPlainObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isValidId(value) {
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
	if (!isPlainObject(value)) return null
	if (value.jsonrpc !== '2.0') return null
	if (typeof value.method !== 'string') return null
	if (hasOwn(value, 'params') && !isPlainObject(value.params)) return null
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

function listTodos(done) {
	if (done === null) return todos.map((t) => ({ ...t }))
	return todos.filter((t) => t.done === done).map((t) => ({ ...t }))
}

function getTodo(id) {
	const todo = todos.find((t) => t.id === id)
	return todo ? { id: todo.id, title: todo.title, done: todo.done } : null
}

function addTodo(title) {
	const todo = { id: nextId, title, done: false }
	nextId++
	if (todos.length < MAX_TODOS) {
		todos.push(todo)
	} else {
		todos[(todo.id - 1) % MAX_TODOS] = todo
	}
	return { ...todo }
}

function finishTodo(id) {
	const todo = todos.find((t) => t.id === id)
	if (!todo) return null
	todo.done = true
	return { id: todo.id, title: todo.title, done: todo.done }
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
			return { ok: true, result: listTodos(filter.done) }
		}
		case 'todos.get': {
			if (!isValidId(params.id)) return invalidParams()
			const todo = getTodo(params.id)
			if (todo === null) return notFound()
			return { ok: true, result: todo }
		}
		case 'todos.add': {
			if (!isValidTitle(params.title)) return invalidParams()
			return { ok: true, result: addTodo(params.title) }
		}
		case 'todos.finish': {
			if (!isValidId(params.id)) return invalidParams()
			const todo = finishTodo(params.id)
			if (todo === null) return notFound()
			return { ok: true, result: todo }
		}
		case 'todos.reset':
			return { ok: true, result: resetState() }
		case 'todos.watch': {
			const filter = parseFilter(params)
			if (!filter.ok) return invalidParams()
			return { ok: true, stream: listTodos(filter.done) }
		}
		default:
			return { ok: false, code: METHOD_NOT_FOUND, message: 'Method not found' }
	}
}

const app = new Koa()
const router = new Router()

app.use(
	bodyParser({
		jsonStrict: false,
		onError(_err, ctx) {
			ctx.state.invalidBody = true
		}
	})
)

function sendJson(ctx, body) {
	ctx.status = 200
	ctx.body = body
}

function* sseFrames(items) {
	for (const todo of items) {
		yield `event: item\ndata: ${JSON.stringify(todo)}\n\n`
	}
}

router.post('/rpc', (ctx) => {
	if (ctx.state.invalidBody) {
		return sendJson(ctx, rpcErrorBody(null, PARSE_ERROR, 'Parse error'))
	}

	const parsed = parseRpcRequest(ctx.request.body)
	if (parsed === null) {
		return sendJson(ctx, rpcErrorBody(null, INVALID_REQUEST, 'Invalid Request'))
	}

	const outcome = dispatch(parsed.method, parsed.params)

	if (!parsed.idPresent) {
		ctx.status = 204
		return
	}

	if (!outcome.ok) {
		return sendJson(ctx, rpcErrorBody(parsed.id, outcome.code, outcome.message))
	}
	if (outcome.stream) {
		ctx.status = 200
		ctx.set('Content-Type', 'text/event-stream; charset=utf-8')
		ctx.set('Cache-Control', 'no-cache')
		ctx.body = Readable.from(sseFrames(outcome.stream))
		return
	}
	return sendJson(ctx, rpcResultBody(parsed.id, outcome.result))
})

app.use(router.routes())
app.use(router.allowedMethods())

app.listen(PORT, '127.0.0.1', () => {
	console.error(`koa listening on http://127.0.0.1:${PORT}`)
})
