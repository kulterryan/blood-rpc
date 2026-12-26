// Express benchmark server. Run with `node servers/express.mjs`.
// Implements the shared CRUD RPC benchmark contract.
import express from 'express'

const PORT = 4111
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

const app = express()
app.disable('etag')
app.disable('x-powered-by')

function badInput(res) {
	return res.status(422).json({ error: 'invalid input' })
}

function notFound(res) {
	return res.status(404).json({ error: 'not found' })
}

app.get('/rpc/todos.list', (req, res) => {
	const input = parseInputObject(req.query.input)
	if (!input) return badInput(res)
	const result = listTodos(input)
	if (result === null) return badInput(res)
	return res.json(result)
})

app.get('/rpc/todos.get', (req, res) => {
	const input = parseInputObject(req.query.input)
	if (!input || !isValidId(input.id)) return badInput(res)
	const todo = getTodo(input)
	if (todo === null) return notFound(res)
	return res.json(todo)
})

app.post('/rpc/todos.watch', express.json(), (req, res) => {
	const body = req.body
	if (!isPlainObject(body)) return badInput(res)
	const done = body.done
	if (done !== undefined && done !== null && typeof done !== 'boolean') return badInput(res)
	const items = typeof done === 'boolean' ? todos.filter((todo) => todo.done === done) : todos
	res.status(200)
	res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
	res.setHeader('Cache-Control', 'no-cache')
	for (const todo of items) {
		res.write(`event: item\ndata: ${JSON.stringify(todo)}\n\n`)
	}
	res.end()
})

app.post('/rpc/todos.add', express.json(), (req, res) => {
	const body = req.body
	if (!isPlainObject(body) || !isValidTitle(body.title)) return badInput(res)
	return res.json(addTodo(body.title))
})

app.post('/rpc/todos.finish', express.json(), (req, res) => {
	const body = req.body
	if (!isPlainObject(body) || !isValidId(body.id)) return badInput(res)
	const todo = finishTodo(body.id)
	if (todo === null) return notFound(res)
	return res.json(todo)
})

app.post('/rpc/todos.reset', express.json(), (req, res) => {
	return res.json(resetState())
})

// Malformed JSON (and other body-parser failures) must answer 422 JSON, not Express's default HTML error page.
app.use((err, _req, res, _next) => {
	badInput(res)
})

app.listen(PORT, '127.0.0.1', () => {
	console.error(`express listening on http://127.0.0.1:${PORT}`)
})
