// Bun.serve baseline for the todo CRUD RPC contract. Run with `bun run servers/bun.ts`.
const PORT = 4104
const SEED_COUNT = 100
const MAX_TODOS = 200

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

function parseInputObject(raw: string | null): Record<string, unknown> | null {
	if (raw === null) return null
	try {
		const parsed: unknown = JSON.parse(raw)
		return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null
	} catch {
		return null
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

		if (req.method === 'GET' && url.pathname === '/rpc/todos.list') {
			const input = parseInputObject(url.searchParams.get('input'))
			if (input === null) return json({ error: 'invalid input' }, 422)
			const done = input.done
			if (done !== undefined && done !== null && typeof done !== 'boolean') {
				return json({ error: 'invalid input' }, 422)
			}
			return json(typeof done === 'boolean' ? todos.filter((todo) => todo.done === done) : todos)
		}

		if (req.method === 'GET' && url.pathname === '/rpc/todos.get') {
			const input = parseInputObject(url.searchParams.get('input'))
			if (input === null || !validId(input.id)) return json({ error: 'invalid input' }, 422)
			const todo = todos.find((item) => item.id === input.id)
			if (!todo) return json({ error: 'not found' }, 404)
			return json(todo)
		}

		if (req.method === 'POST' && url.pathname === '/rpc/todos.watch') {
			let body: unknown
			try {
				body = await req.json()
			} catch {
				return json({ error: 'invalid input' }, 422)
			}
			if (body === null || typeof body !== 'object' || Array.isArray(body)) {
				return json({ error: 'invalid input' }, 422)
			}
			const done = (body as Record<string, unknown>).done
			if (done !== undefined && done !== null && typeof done !== 'boolean') {
				return json({ error: 'invalid input' }, 422)
			}
			const items = typeof done === 'boolean' ? todos.filter((todo) => todo.done === done) : todos
			return sseResponse(items)
		}

		if (req.method === 'POST' && url.pathname === '/rpc/todos.add') {
			let body: unknown
			try {
				body = await req.json()
			} catch {
				return json({ error: 'invalid input' }, 422)
			}
			if (body === null || typeof body !== 'object' || Array.isArray(body)) {
				return json({ error: 'invalid input' }, 422)
			}
			const title = (body as Record<string, unknown>).title
			if (!validTitle(title)) return json({ error: 'invalid input' }, 422)
			const id = nextId++
			const todo: Todo = { id, title, done: false }
			if (todos.length < MAX_TODOS) todos.push(todo)
			else todos[(id - 1) % MAX_TODOS] = todo
			return json(todo)
		}

		if (req.method === 'POST' && url.pathname === '/rpc/todos.finish') {
			let body: unknown
			try {
				body = await req.json()
			} catch {
				return json({ error: 'invalid input' }, 422)
			}
			if (body === null || typeof body !== 'object' || Array.isArray(body)) {
				return json({ error: 'invalid input' }, 422)
			}
			const id = (body as Record<string, unknown>).id
			if (!validId(id)) return json({ error: 'invalid input' }, 422)
			const todo = todos.find((item) => item.id === id)
			if (!todo) return json({ error: 'not found' }, 404)
			todo.done = true
			return json(todo)
		}

		if (req.method === 'POST' && url.pathname === '/rpc/todos.reset') {
			await req.text()
			return json({ count: reset() })
		}

		return json({ error: 'not found' }, 404)
	}
})

console.error(`bun.serve listening on http://127.0.0.1:${PORT}`)
