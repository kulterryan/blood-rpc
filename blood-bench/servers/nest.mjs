// NestJS (Express adapter) benchmark server. Run with `node servers/nest.mjs`.
// Implements the shared JSON-RPC 2.0 CRUD benchmark contract on POST /rpc.
// Decorators are applied manually in plain ESM JS, matching Hyper's benchmark style.
import 'reflect-metadata'
import { Body, Controller, HttpCode, Module, Post, Res } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import express from 'express'

const PORT = 4112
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

class AppController {
	rpc(body, res) {
		const parsed = parseRpcRequest(body)
		if (parsed === null) {
			res.status(200).json(rpcErrorBody(null, INVALID_REQUEST, 'Invalid Request'))
			return
		}

		const outcome = dispatch(parsed.method, parsed.params)

		if (!parsed.idPresent) {
			res.status(204).end()
			return
		}

		if (!outcome.ok) {
			res.status(200).json(rpcErrorBody(parsed.id, outcome.code, outcome.message))
			return
		}
		if (outcome.stream) {
			res.status(200)
			res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
			res.setHeader('Cache-Control', 'no-cache')
			for (const todo of outcome.stream) {
				res.write(`event: item\ndata: ${JSON.stringify(todo)}\n\n`)
			}
			res.end()
			return
		}
		res.status(200).json(rpcResultBody(parsed.id, outcome.result))
	}
}

const proto = AppController.prototype
Controller()(AppController)

Post('rpc')(proto, 'rpc', Object.getOwnPropertyDescriptor(proto, 'rpc'))
HttpCode(200)(proto, 'rpc', Object.getOwnPropertyDescriptor(proto, 'rpc'))
Body()(proto, 'rpc', 0)
Res()(proto, 'rpc', 1)

class AppModule {}
Module({ controllers: [AppController] })(AppModule)

// Disable Nest's built-in body parser so we can register our own JSON parser with an
// error handler that turns malformed JSON into the contract's JSON-RPC Parse error.
const app = await NestFactory.create(AppModule, { logger: false, bodyParser: false })

app.use(express.json({ strict: false }))
app.use((err, _req, res, next) => {
	if (
		err &&
		(err.type === 'entity.parse.failed' ||
			(err instanceof SyntaxError && err.status === 400))
	) {
		res.status(200).json(rpcErrorBody(null, PARSE_ERROR, 'Parse error'))
		return
	}
	next(err)
})

await app.listen(PORT, '127.0.0.1')
console.error(`nest listening on http://127.0.0.1:${PORT}`)
