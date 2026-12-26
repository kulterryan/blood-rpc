// NestJS (Express adapter) benchmark server. Run with `node servers/nest.mjs`.
// Implements the shared CRUD RPC benchmark contract.
// Decorators are applied manually in plain ESM JS, matching Hyper's benchmark style.
import 'reflect-metadata'
import {
	Body,
	Controller,
	Get,
	HttpCode,
	Module,
	NotFoundException,
	Post,
	Query,
	Res,
	UnprocessableEntityException
} from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import express from 'express'

const PORT = 4112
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

class AppController {
	todosList(input) {
		const parsed = parseInputObject(input)
		if (!parsed) throw new UnprocessableEntityException({ error: 'invalid input' })
		const result = listTodos(parsed)
		if (result === null) throw new UnprocessableEntityException({ error: 'invalid input' })
		return result
	}

	todosGet(input) {
		const parsed = parseInputObject(input)
		if (!parsed || !isValidId(parsed.id)) {
			throw new UnprocessableEntityException({ error: 'invalid input' })
		}
		const todo = getTodo(parsed)
		if (todo === null) throw new NotFoundException({ error: 'not found' })
		return todo
	}

	todosAdd(body) {
		if (!isPlainObject(body) || !isValidTitle(body.title)) {
			throw new UnprocessableEntityException({ error: 'invalid input' })
		}
		return addTodo(body.title)
	}

	todosFinish(body) {
		if (!isPlainObject(body) || !isValidId(body.id)) {
			throw new UnprocessableEntityException({ error: 'invalid input' })
		}
		const todo = finishTodo(body.id)
		if (todo === null) throw new NotFoundException({ error: 'not found' })
		return todo
	}

	todosWatch(body, res) {
		if (!isPlainObject(body)) {
			throw new UnprocessableEntityException({ error: 'invalid input' })
		}
		const done = body.done
		if (done !== undefined && done !== null && typeof done !== 'boolean') {
			throw new UnprocessableEntityException({ error: 'invalid input' })
		}
		const items = typeof done === 'boolean' ? todos.filter((todo) => todo.done === done) : todos
		res.status(200)
		res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
		res.setHeader('Cache-Control', 'no-cache')
		for (const todo of items) {
			res.write(`event: item\ndata: ${JSON.stringify(todo)}\n\n`)
		}
		res.end()
	}

	todosReset() {
		return resetState()
	}
}

const proto = AppController.prototype
Controller()(AppController)

Get('rpc/todos.list')(proto, 'todosList', Object.getOwnPropertyDescriptor(proto, 'todosList'))
Query('input')(proto, 'todosList', 0)

Get('rpc/todos.get')(proto, 'todosGet', Object.getOwnPropertyDescriptor(proto, 'todosGet'))
Query('input')(proto, 'todosGet', 0)

Post('rpc/todos.add')(proto, 'todosAdd', Object.getOwnPropertyDescriptor(proto, 'todosAdd'))
HttpCode(200)(proto, 'todosAdd', Object.getOwnPropertyDescriptor(proto, 'todosAdd'))
Body()(proto, 'todosAdd', 0)

Post('rpc/todos.finish')(proto, 'todosFinish', Object.getOwnPropertyDescriptor(proto, 'todosFinish'))
HttpCode(200)(proto, 'todosFinish', Object.getOwnPropertyDescriptor(proto, 'todosFinish'))
Body()(proto, 'todosFinish', 0)

Post('rpc/todos.watch')(proto, 'todosWatch', Object.getOwnPropertyDescriptor(proto, 'todosWatch'))
HttpCode(200)(proto, 'todosWatch', Object.getOwnPropertyDescriptor(proto, 'todosWatch'))
Body()(proto, 'todosWatch', 0)
Res()(proto, 'todosWatch', 1)

Post('rpc/todos.reset')(proto, 'todosReset', Object.getOwnPropertyDescriptor(proto, 'todosReset'))
HttpCode(200)(proto, 'todosReset', Object.getOwnPropertyDescriptor(proto, 'todosReset'))

class AppModule {}
Module({ controllers: [AppController] })(AppModule)

// Disable Nest's built-in body parser so we can register our own JSON parser with an
// error handler that turns malformed JSON into the contract's 422 JSON response,
// instead of Nest's default 400 Bad Request.
const app = await NestFactory.create(AppModule, { logger: false, bodyParser: false })

app.use(express.json())
app.use((err, _req, res, next) => {
	if (err && (err.type === 'entity.parse.failed' || err.status === 400 || err.statusCode === 400)) {
		res.status(422).json({ error: 'invalid input' })
		return
	}
	next(err)
})

await app.listen(PORT, '127.0.0.1')
console.error(`nest listening on http://127.0.0.1:${PORT}`)
