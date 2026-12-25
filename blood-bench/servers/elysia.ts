// Elysia benchmark server. Run with `bun run servers/elysia.ts`.
// Mirrors the Blood RPC contract so every framework receives the same requests.
import { Elysia, t } from 'elysia'

const PORT = 4102

const Name = t.String({ minLength: 1, maxLength: 64 })

function parseGreetInput(raw: string | undefined): string | null {
	try {
		const parsed: unknown = JSON.parse(raw ?? '')
		if (
			parsed !== null &&
			typeof parsed === 'object' &&
			'name' in parsed &&
			typeof parsed.name === 'string' &&
			parsed.name.length >= 1 &&
			parsed.name.length <= 64
		) {
			return parsed.name
		}
	} catch {
		// fall through to the 422 below
	}
	return null
}

const app = new Elysia()
	.post('/rpc/greet', ({ body }) => ({ message: `hello ${body.name}` }), {
		body: t.Object({ name: Name })
	})
	.get(
		'/rpc/hello',
		({ query }) => {
			const name = parseGreetInput(query.input)
			if (name === null) {
				return new Response(JSON.stringify({ error: 'invalid input' }), {
					status: 422,
					headers: { 'content-type': 'application/json' }
				})
			}
			return { message: `hello ${name}` }
		},
		{ query: t.Object({ input: t.String() }) }
	)
	.listen(PORT)

console.error(`elysia listening on http://127.0.0.1:${PORT}`)
