// Bun.serve baseline. Run with `bun run servers/bun.ts`.
// Mirrors the Blood RPC contract with no web framework on top of Bun.
const PORT = 4104

function validName(value: unknown): value is string {
	return typeof value === 'string' && value.length >= 1 && value.length <= 64
}

function json(value: unknown, status = 200): Response {
	return Response.json(value, { status })
}

Bun.serve({
	port: PORT,
	async fetch(req) {
		const url = new URL(req.url)

		if (req.method === 'POST' && url.pathname === '/rpc/greet') {
			let body: unknown
			try {
				body = await req.json()
			} catch {
				return json({ error: 'invalid json' }, 400)
			}
			if (
				body === null ||
				typeof body !== 'object' ||
				!('name' in body) ||
				!validName(body.name)
			) {
				return json({ error: 'invalid input' }, 422)
			}
			return json({ message: `hello ${body.name}` })
		}

		if (req.method === 'GET' && url.pathname === '/rpc/hello') {
			try {
				const parsed: unknown = JSON.parse(url.searchParams.get('input') ?? '')
				if (
					parsed === null ||
					typeof parsed !== 'object' ||
					!('name' in parsed) ||
					!validName(parsed.name)
				) {
					return json({ error: 'invalid input' }, 422)
				}
				return json({ message: `hello ${parsed.name}` })
			} catch {
				return json({ error: 'invalid input' }, 422)
			}
		}

		return json({ error: 'not found' }, 404)
	}
})

console.error(`bun.serve listening on http://127.0.0.1:${PORT}`)
