// Hono benchmark server. Run with `bun run servers/hono.ts`.
// Mirrors the Blood RPC contract so every framework receives the same requests.
import { Hono } from 'hono'

const PORT = 4103

function validName(value: unknown): value is string {
	return typeof value === 'string' && value.length >= 1 && value.length <= 64
}

const app = new Hono()

app.post('/rpc/greet', async (c) => {
	let body: unknown
	try {
		body = await c.req.json()
	} catch {
		return c.json({ error: 'invalid json' }, 400)
	}
	if (
		body === null ||
		typeof body !== 'object' ||
		!('name' in body) ||
		!validName(body.name)
	) {
		return c.json({ error: 'invalid input' }, 422)
	}
	return c.json({ message: `hello ${body.name}` })
})

app.get('/rpc/hello', (c) => {
	try {
		const parsed: unknown = JSON.parse(c.req.query('input') ?? '')
		if (
			parsed === null ||
			typeof parsed !== 'object' ||
			!('name' in parsed) ||
			!validName(parsed.name)
		) {
			return c.json({ error: 'invalid input' }, 422)
		}
		return c.json({ message: `hello ${parsed.name}` })
	} catch {
		return c.json({ error: 'invalid input' }, 422)
	}
})

Bun.serve({ port: PORT, fetch: app.fetch })

console.error(`hono listening on http://127.0.0.1:${PORT}`)
