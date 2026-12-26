// Koa benchmark server. Run with `node servers/koa.mjs`.
// Implements the shared CRUD RPC benchmark contract.
import Koa from 'koa'
import Router from '@koa/router'
import { bodyParser } from '@koa/bodyparser'
import { Readable } from 'node:stream'

const PORT = 4110
const SEED_COUNT = 100
const MAX_TODOS = 200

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

function parseInputObject(raw) {
	if (typeof raw !== 'string') return null
	try {
		const parsed = JSON.parse(raw)
		return isPlainObject(parsed) ? parsed : null
	} catch {
		return null
	}
}

function listTodos(input) {
	if (!isPlainObject(input)) return null
	const done = input.done
	if (done === null || done === undefined) return todos.map((t) => ({ ...t }))
	if (typeof done === 'boolean') return todos.filter((t) => t.done === done).map((t) => ({ ...t }))
	return null
}

function getTodo(input) {
	if (!isPlainObject(input) || !isValidId(input.id)) return null
	const todo = todos.find((t) => t.id === input.id)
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

const app = new Koa()
const router = new Router()

app.use(
	bodyParser({
		onError(_err, ctx) {
			ctx.state.invalidBody = true
		}
	})
)

function badInput(ctx) {
	ctx.status = 422
	ctx.body = { error: 'invalid input' }
}

function notFound(ctx) {
	ctx.status = 404
	ctx.body = { error: 'not found' }
}

router.get('/rpc/todos.list', (ctx) => {
	const input = parseInputObject(ctx.query.input)
	if (!input) return badInput(ctx)
	const result = listTodos(input)
	if (result === null) return badInput(ctx)
	ctx.body = result
})

router.get('/rpc/todos.get', (ctx) => {
	const input = parseInputObject(ctx.query.input)
	if (!input || !isValidId(input.id)) return badInput(ctx)
	const todo = getTodo(input)
	if (todo === null) return notFound(ctx)
	ctx.body = todo
})

function* sseFrames(items) {
	for (const todo of items) {
		yield `event: item\ndata: ${JSON.stringify(todo)}\n\n`
	}
}

router.post('/rpc/todos.watch', (ctx) => {
	const body = ctx.request.body
	if (ctx.state.invalidBody || !isPlainObject(body)) return badInput(ctx)
	const done = body.done
	if (done !== undefined && done !== null && typeof done !== 'boolean') return badInput(ctx)
	const items = typeof done === 'boolean' ? todos.filter((todo) => todo.done === done) : todos
	ctx.status = 200
	ctx.set('Content-Type', 'text/event-stream; charset=utf-8')
	ctx.set('Cache-Control', 'no-cache')
	ctx.body = Readable.from(sseFrames(items))
})

router.post('/rpc/todos.add', (ctx) => {
	const body = ctx.request.body
	if (ctx.state.invalidBody || !isPlainObject(body) || !isValidTitle(body.title)) {
		return badInput(ctx)
	}
	ctx.body = addTodo(body.title)
})

router.post('/rpc/todos.finish', (ctx) => {
	const body = ctx.request.body
	if (ctx.state.invalidBody || !isPlainObject(body) || !isValidId(body.id)) {
		return badInput(ctx)
	}
	const todo = finishTodo(body.id)
	if (todo === null) return notFound(ctx)
	ctx.body = todo
})

router.post('/rpc/todos.reset', (ctx) => {
	if (ctx.state.invalidBody) return badInput(ctx)
	ctx.body = resetState()
})

app.use(router.routes())
app.use(router.allowedMethods())

app.listen(PORT, '127.0.0.1', () => {
	console.error(`koa listening on http://127.0.0.1:${PORT}`)
})
