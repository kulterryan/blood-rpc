// Elysia 2 RC benchmark server. Run with `bun run servers/elysia2.ts`.
// Uses the `elysia2` npm alias (elysia@2.0.0-rc.13) next to stable `elysia`.
import { Elysia, t } from 'elysia2'

const PORT = 4105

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

// Elysia 2 RC takes (path, hook, handler); Elysia 1 used (path, handler, hook).
const app = new Elysia()
	.post('/rpc/greet', { body: t.Object({ name: Name }) }, ({ body }) => ({
		message: `hello ${body.name}`
	}))
	.get(
		'/rpc/hello',
		{ query: t.Object({ input: t.String() }) },
		({ query }) => {
			const name = parseGreetInput(query.input)
			if (name === null) {
				return new Response(JSON.stringify({ error: 'invalid input' }), {
					status: 422,
					headers: { 'content-type': 'application/json' }
				})
			}
			return { message: `hello ${name}` }
		}
	)
	.listen(PORT)

console.error(`elysia 2 rc listening on http://127.0.0.1:${PORT}`)
