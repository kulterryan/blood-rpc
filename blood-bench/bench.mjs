#!/usr/bin/env bun
// blood-bench: compare blood-rpc with Bun.serve, Elysia (1 and 2 RC), Hono, h3, Hyper,
// Fastify, Koa, Express, Nest, Laravel, Gin and Echo on the same todo CRUD + SSE RPC API.
//
// For each target the script builds/starts the server, verifies the shared contract,
// warms it up, then runs `oha` and records throughput, latency percentiles, RSS and
// startup time. Raw runs and a markdown summary are written to blood-bench/results/.

import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import net from 'node:net'
import os from 'node:os'
import { delimiter } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const BUILD_DIR = join(HERE, '.build')
const BLOOD_BINARY = join(BUILD_DIR, 'blood-bench-server')
const GIN_DIR = join(HERE, 'servers/gin')
const GIN_BINARY = join(BUILD_DIR, 'gin-server')
const ECHO_DIR = join(HERE, 'servers/echo')
const ECHO_BINARY = join(BUILD_DIR, 'echo-server')
const LARAVEL_DIR = join(HERE, 'servers/laravel')
const LARAVEL_START = join(LARAVEL_DIR, 'start.sh')
const LARAVEL_SETUP = join(LARAVEL_DIR, 'setup.sh')
const LARAVEL_BUILD = join(BUILD_DIR, 'laravel')
const NODE_TARGETS = ['fastify', 'koa', 'express', 'nest']
const GO_TARGETS = ['gin', 'echo']
const READY_TIMEOUT_MS = 20_000
const TARGET_COOLDOWN_MS = 750
const SCENARIO_COOLDOWN_MS = 200
const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms))

const JSON_HEADERS = { 'content-type': 'application/json' }
const TODOS_SEED_COUNT = 100

// Seeded on every server: ids 1..100, title "todo <id>", done = even ids.
const SEED_TODOS = Array.from({ length: TODOS_SEED_COUNT }, (_, index) => {
	const id = index + 1
	return { id, title: `todo ${id}`, done: id % 2 === 0 }
})

function rpcBody(method, params = {}, id = 1) {
	return JSON.stringify({ jsonrpc: '2.0', method, params, id })
}

function rpcInit(method, params = {}, id = 1, headers = JSON_HEADERS) {
	return {
		method: 'POST',
		path: '/rpc',
		headers,
		body: rpcBody(method, params, id),
		rpcId: id
	}
}

const SCENARIOS = {
	list: {
		label: 'todos.list — POST /rpc JSON-RPC (100-todo JSON array)',
		...rpcInit('todos.list', {})
	},
	get: {
		label: 'todos.get — POST /rpc JSON-RPC (single todo)',
		...rpcInit('todos.get', { id: 42 })
	},
	add: {
		label: 'todos.add — POST /rpc JSON-RPC (create todo)',
		...rpcInit('todos.add', { title: 'buy milk' })
	},
	update: {
		label: 'todos.finish — POST /rpc JSON-RPC (mark todo done)',
		...rpcInit('todos.finish', { id: 41 })
	},
	stream: {
		label: 'todos.watch — POST /rpc JSON-RPC + SSE (100-todo stream)',
		...rpcInit('todos.watch', {}, 1, { ...JSON_HEADERS, accept: 'text/event-stream' })
	}
}

const READY_REQUEST = rpcInit('todos.list', {})

const TARGETS = {
	blood: {
		label: 'blood-rpc',
		runtime: 'Blood native',
		port: 4101,
		spec: () => ({ command: BLOOD_BINARY, args: [], cwd: REPO })
	},
	bun: {
		label: 'Bun.serve',
		runtime: 'Bun',
		port: 4104,
		spec: ({ bun }) => ({
			command: bun,
			args: ['run', join(HERE, 'servers/bun.ts')],
			cwd: HERE,
			env: { ...process.env, NODE_ENV: 'production' }
		})
	},
	elysia: {
		label: 'Elysia',
		runtime: 'Bun',
		port: 4102,
		spec: ({ bun }) => ({
			command: bun,
			args: ['run', join(HERE, 'servers/elysia.ts')],
			cwd: HERE,
			env: { ...process.env, NODE_ENV: 'production' }
		})
	},
	elysia2: {
		label: 'Elysia 2 RC',
		runtime: 'Bun',
		port: 4105,
		spec: ({ bun }) => ({
			command: bun,
			args: ['run', join(HERE, 'servers/elysia2.ts')],
			cwd: HERE,
			env: { ...process.env, NODE_ENV: 'production' }
		})
	},
	hono: {
		label: 'Hono',
		runtime: 'Bun',
		port: 4103,
		spec: ({ bun }) => ({
			command: bun,
			args: ['run', join(HERE, 'servers/hono.ts')],
			cwd: HERE,
			env: { ...process.env, NODE_ENV: 'production' }
		})
	},
	h3: {
		label: 'h3',
		runtime: 'Bun',
		port: 4107,
		spec: ({ bun }) => ({
			command: bun,
			args: ['run', join(HERE, 'servers/h3.ts')],
			cwd: HERE,
			env: { ...process.env, NODE_ENV: 'production' }
		})
	},
	hyper: {
		label: 'Hyper',
		runtime: 'Bun',
		port: 4113,
		spec: ({ bun }) => ({
			command: bun,
			args: ['run', join(HERE, 'servers/hyper.ts')],
			cwd: HERE,
			env: { ...process.env, NODE_ENV: 'production' }
		})
	},
	fastify: {
		label: 'Fastify',
		runtime: 'Node.js',
		port: 4109,
		spec: ({ node }) => ({
			command: node,
			args: [join(HERE, 'servers/fastify.mjs')],
			cwd: HERE,
			env: { ...process.env, NODE_ENV: 'production' }
		})
	},
	koa: {
		label: 'Koa',
		runtime: 'Node.js',
		port: 4110,
		spec: ({ node }) => ({
			command: node,
			args: [join(HERE, 'servers/koa.mjs')],
			cwd: HERE,
			env: { ...process.env, NODE_ENV: 'production' }
		})
	},
	express: {
		label: 'Express',
		runtime: 'Node.js',
		port: 4111,
		spec: ({ node }) => ({
			command: node,
			args: [join(HERE, 'servers/express.mjs')],
			cwd: HERE,
			env: { ...process.env, NODE_ENV: 'production' }
		})
	},
	nest: {
		label: 'Nest',
		runtime: 'Node.js',
		port: 4112,
		spec: ({ node }) => ({
			command: node,
			args: [join(HERE, 'servers/nest.mjs')],
			cwd: HERE,
			env: { ...process.env, NODE_ENV: 'production' }
		})
	},
	laravel: {
		label: 'Laravel',
		runtime: 'PHP (FrankenPHP)',
		port: 4114,
		readyTimeoutMs: 60_000,
		spec: () => ({
			command: LARAVEL_START,
			args: [],
			cwd: HERE,
			env: { ...process.env, PORT: '4114' }
		})
	},
	gin: {
		label: 'Gin',
		runtime: 'Go',
		port: 4106,
		spec: () => ({ command: GIN_BINARY, args: [], cwd: HERE, env: { ...process.env, GOMAXPROCS: '1' } })
	},
	echo: {
		label: 'Echo',
		runtime: 'Go',
		port: 4108,
		spec: () => ({ command: ECHO_BINARY, args: [], cwd: HERE, env: { ...process.env, GOMAXPROCS: '1' } })
	}
}

const HELP = `
blood-bench — compare blood-rpc, Bun.serve, Elysia, Elysia 2 RC, Hono, h3, Hyper, Fastify, Koa, Express, Nest, Laravel, Gin and Echo

Usage:
  bun blood-bench/bench.mjs [options]

Options:
  --targets LIST       Comma list of: ${Object.keys(TARGETS).join(', ')} (default: all)
  --scenarios LIST     Comma list of: ${Object.keys(SCENARIOS).join(', ')} (default: all)
  --duration SECONDS   Measured load duration per scenario (default: 3)
  --warmup SECONDS     Warmup duration per scenario, 0 to skip (default: 1)
  --connections N      Concurrent keep-alive connections for oha (default: 64)
  --runs N             Independent server processes; median is reported (default: 3)
  --oha-threads N      oha worker threads (default: 2, leaves CPU for the server)
  --skip-build         Reuse existing Blood/Gin/Echo binaries in blood-bench/.build
  --json PATH          Raw results path (default: blood-bench/results/latest.json)
  --markdown PATH      Summary path (default: blood-bench/results/latest.md)
  --no-files           Do not write JSON or Markdown files
  --keep-going         Continue other targets/runs if one target fails (partial results kept)
  --verbose            Stream server output while running
  -h, --help           Show this help

Environment:
  BLOOD_BIN            Blood compiler binary (default: blood on PATH, then ~/.blood/bin/blood)
  BUN_BIN              Bun binary used for Bun-based frameworks (default: bun on PATH)
  NODE_BIN             Node binary used for Fastify/Koa/Express/Nest (default: real node on PATH)
  GO_BIN               Go toolchain used to build Gin/Echo (default: go on PATH)
  OHA_BIN              oha load generator binary (default: oha on PATH)

Prerequisites:
  blood (pinned in workspace.blood), bun, node (for Node frameworks), go (1.25+ for Gin/Echo),
  and oha (https://github.com/hatoo/oha). Run \`bun install\` in blood-bench/ first.
`.trim()

function parseArgs(argv) {
	const opts = {
		targets: Object.keys(TARGETS),
		scenarios: Object.keys(SCENARIOS),
		duration: 3,
		warmup: 1,
		connections: 64,
		runs: 3,
		ohaThreads: 2,
		skipBuild: false,
		json: null,
		markdown: null,
		writeFiles: true,
		keepGoing: false,
		targetsExplicit: false,
		verbose: false
	}
	const value = (i, flag) => {
		const next = argv[++i]
		if (next === undefined || next.startsWith('--')) {
			throw new Error(`${flag} needs a value`)
		}
		return next
	}
	const positiveInt = (raw, flag) => {
		const n = Number(raw)
		if (!Number.isInteger(n) || n <= 0) throw new Error(`${flag} must be a positive integer`)
		return n
	}
	const positiveNumber = (raw, flag) => {
		const n = Number(raw)
		if (!Number.isFinite(n) || n <= 0) throw new Error(`${flag} must be a positive number`)
		return n
	}
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]
		switch (arg) {
			case '-h':
			case '--help':
				console.log(HELP)
				process.exit(0)
			case '--targets':
				opts.targets = value(i++, arg).split(',').map((s) => s.trim()).filter(Boolean)
				opts.targetsExplicit = true
				break
			case '--scenarios':
				opts.scenarios = value(i++, arg).split(',').map((s) => s.trim()).filter(Boolean)
				break
			case '--duration':
				opts.duration = positiveNumber(value(i++, arg), arg)
				break
			case '--warmup': {
				const raw = Number(value(i++, arg))
				if (!Number.isFinite(raw) || raw < 0) throw new Error(`${arg} must be zero or positive`)
				opts.warmup = raw
				break
			}
			case '--connections':
				opts.connections = positiveInt(value(i++, arg), arg)
				break
			case '--runs':
				opts.runs = positiveInt(value(i++, arg), arg)
				break
			case '--oha-threads':
				opts.ohaThreads = positiveInt(value(i++, arg), arg)
				break
			case '--skip-build':
				opts.skipBuild = true
				break
			case '--json':
				opts.json = value(i++, arg)
				break
			case '--markdown':
				opts.markdown = value(i++, arg)
				break
			case '--no-files':
				opts.writeFiles = false
				break
			case '--keep-going':
				opts.keepGoing = true
				break
			case '--verbose':
				opts.verbose = true
				break
			default:
				throw new Error(`unknown option: ${arg}\nRun with --help for usage.`)
		}
	}
	for (const t of opts.targets) {
		if (!TARGETS[t]) throw new Error(`unknown target "${t}" (choose from ${Object.keys(TARGETS).join(', ')})`)
	}
	for (const s of opts.scenarios) {
		if (!SCENARIOS[s]) throw new Error(`unknown scenario "${s}" (choose from ${Object.keys(SCENARIOS).join(', ')})`)
	}
	if (opts.targets.length === 0) throw new Error('no targets selected')
	if (opts.scenarios.length === 0) throw new Error('no scenarios selected')
	return opts
}

function findOnPath(name) {
	if (!name) return null
	if (name.includes('/')) return existsSync(name) ? name : null
	for (const dir of (process.env.PATH ?? '').split(delimiter)) {
		if (!dir) continue
		const candidate = join(dir, name)
		if (existsSync(candidate)) return candidate
	}
	return null
}

function findRealNode() {
	const explicit = findOnPath(process.env.NODE_BIN)
	if (explicit) return explicit
	const dirs = (process.env.PATH ?? '').split(delimiter).filter((dir) => dir && !dir.includes('bun-node'))
	for (const dir of dirs) {
		const candidate = join(dir, 'node')
		if (!existsSync(candidate)) continue
		const version = capture(candidate, ['--version'])
		if (version?.startsWith('v')) return candidate
	}
	return null
}

function findToolWithFallback(envName, name) {
	return (
		findOnPath(process.env[envName]) ??
		findOnPath(name) ??
		(existsSync(join('/opt/homebrew/bin', name)) ? join('/opt/homebrew/bin', name) : null) ??
		(existsSync(join('/usr/local/bin', name)) ? join('/usr/local/bin', name) : null)
	)
}

function findLaravelPrereqs() {
	return {
		php: findToolWithFallback('PHP_BIN', 'php'),
		composer: findToolWithFallback('COMPOSER_BIN', 'composer')
	}
}

function findBins(needBlood, needGo, needNode, needLaravel) {
	const blood =
		findOnPath(process.env.BLOOD_BIN) ??
		findOnPath('blood') ??
		(existsSync(join(homedir(), '.blood/bin/blood')) ? join(homedir(), '.blood/bin/blood') : null)
	if (!blood && needBlood) {
		throw new Error(
			'Blood compiler not found. Run `sh install.sh` in the repository root, or set BLOOD_BIN.'
		)
	}
	const go = findOnPath(process.env.GO_BIN) ?? findOnPath('go')
	if (!go && needGo) {
		throw new Error('Go toolchain not found (Gin/Echo targets need Go 1.25+). Install Go or set GO_BIN.')
	}
	const bun =
		findOnPath(process.env.BUN_BIN) ??
		findOnPath('bun') ??
		(process.versions.bun && existsSync(process.execPath) ? process.execPath : null)
	if (!bun) {
		throw new Error('Bun not found. Install Bun (https://bun.sh), or set BUN_BIN.')
	}
	const node = findRealNode()
	if (!node && needNode) {
		throw new Error('Node.js not found (Fastify/Koa/Express/Nest targets need Node). Install Node or set NODE_BIN.')
	}
	const { php, composer } = findLaravelPrereqs()
	if (needLaravel && (!php || !composer)) {
		throw new Error(
			'Laravel target needs PHP 8.2+ and Composer. Install them (brew install php composer), or omit `laravel` via --targets.'
		)
	}
	const oha = findOnPath(process.env.OHA_BIN) ?? findOnPath('oha')
	if (!oha) {
		throw new Error(
			'oha load generator not found. Install it (https://github.com/hatoo/oha):\n' +
				'  brew install oha        # macOS / Linuxbrew\n' +
				'  cargo install oha       # with Rust\n' +
				'or set OHA_BIN to the binary.'
		)
	}
	return { blood, bun, go, node, php, composer, oha }
}

const JS_DEPS_BY_TARGET = {
	elysia: ['elysia'],
	elysia2: ['elysia2'],
	hono: ['hono'],
	h3: ['h3'],
	hyper: ['valibot'],
	fastify: ['fastify'],
	koa: ['koa', '@koa/router', '@koa/bodyparser'],
	express: ['express'],
	nest: ['@nestjs/core', '@nestjs/common', '@nestjs/platform-express', 'reflect-metadata', 'rxjs']
}

function checkJsDeps(targets) {
	const required = [...new Set(targets.flatMap((target) => JS_DEPS_BY_TARGET[target] ?? []))]
	const missing = required.filter((pkg) => !existsSync(join(HERE, 'node_modules', pkg, 'package.json')))
	if (missing.length > 0) {
		throw new Error(`Missing JavaScript dependencies (${missing.join(', ')}). Run \`bun install\` in blood-bench/.`)
	}
}

function checkPortFree(port) {
	return new Promise((resolvePromise, reject) => {
		const server = net.createServer()
		server.unref()
		server.once('error', (err) => {
			if (err.code === 'EADDRINUSE') {
				reject(new Error(`port ${port} is already in use; stop the process using it before benchmarking`))
			} else {
				reject(err)
			}
		})
		server.once('listening', () => server.close(() => resolvePromise()))
		server.listen(port, '127.0.0.1')
	})
}

function buildBlood(bloodBin) {
	mkdirSync(BUILD_DIR, { recursive: true })
	console.log('Building Blood RPC server (release)...')
	const result = spawnSync(bloodBin, ['build', 'bench.main', '--release', '-o', BLOOD_BINARY], {
		cwd: REPO,
		stdio: 'inherit',
		env: process.env
	})
	if (result.error) throw result.error
	if (result.status !== 0) throw new Error(`blood build failed with exit code ${result.status}`)
}

function buildGoServer(goBin, label, dir, binary) {
	mkdirSync(BUILD_DIR, { recursive: true })
	console.log(`Building ${label} server (go build)...`)
	const result = spawnSync(goBin, ['build', '-o', binary, '.'], {
		cwd: dir,
		stdio: 'inherit',
		env: { ...process.env, CGO_ENABLED: '0' }
	})
	if (result.error) throw result.error
	if (result.status !== 0) throw new Error(`go build for ${label} failed with exit code ${result.status}`)
}

function capture(bin, args, cwd = HERE) {
	const result = spawnSync(bin, args, { cwd, encoding: 'utf8', env: process.env })
	if (result.error || result.status !== 0) return null
	return result.stdout.trim()
}

let activeServer = null

async function stopServer(server) {
	if (!server || !server.child || server.exited) {
		if (activeServer === server) activeServer = null
		return
	}
	server.child.kill('SIGTERM')
	const exited = await Promise.race([
		server.exitPromise.then(() => true),
		SLEEP(3000).then(() => false)
	])
	if (!exited && !server.exited) {
		server.child.kill('SIGKILL')
		await Promise.race([server.exitPromise, SLEEP(1000)])
	}
	activeServer = null
}

async function waitForReady(server, base, scenario, output, timeoutMs = READY_TIMEOUT_MS) {
	const started = performance.now()
	const deadline = started + timeoutMs
	const url = base + scenario.path
	while (performance.now() < deadline) {
		if (server.exited) {
			const detail = server.exited.error
				? server.exited.error.message
				: `exit code ${server.exited.code}${server.exited.signal ? `, signal ${server.exited.signal}` : ''}`
			throw new Error(`server exited before becoming ready (${detail}):\n${output()}`)
		}
		try {
			const init = { method: scenario.method, headers: scenario.headers }
			if (scenario.body !== undefined) init.body = scenario.body
			const res = await fetch(url, { ...init, signal: AbortSignal.timeout(1000) })
			const text = await res.text()
			if (res.status === 200) return performance.now() - started
		} catch {
			// not listening yet
		}
		await SLEEP(5)
	}
	throw new Error(`timed out after ${timeoutMs}ms waiting for ${url}:\n${output()}`)
}

async function startServer(targetKey, bins, opts) {
	const target = TARGETS[targetKey]
	await checkPortFree(target.port)
	const spec = target.spec(bins)
	const child = spawn(spec.command, spec.args, {
		cwd: spec.cwd,
		env: spec.env ?? process.env,
		stdio: ['ignore', 'pipe', 'pipe']
	})
	let logOutput = ''
	const onData = (chunk) => {
		const text = chunk.toString()
		logOutput = (logOutput + text).slice(-8000)
		if (opts.verbose) process.stderr.write(`[${targetKey}] ${text}`)
	}
	child.stdout.on('data', onData)
	child.stderr.on('data', onData)
	const server = {
		child,
		exited: null,
		exitPromise: null,
		log: () => logOutput.slice(-4000)
	}
	server.exitPromise = new Promise((resolveExit) => {
		child.once('exit', (code, signal) => {
			server.exited = { code, signal }
			resolveExit()
		})
		child.once('error', (err) => {
			server.exited = { error: err }
			resolveExit()
		})
	})
	activeServer = server
	const base = `http://127.0.0.1:${target.port}`
	try {
		server.startupMs = await waitForReady(server, base, READY_REQUEST, server.log, target.readyTimeoutMs)
		return server
	} catch (err) {
		await stopServer(server)
		throw err
	}
}

async function requestJson(base, label, init, expectedStatus) {
	const res = await fetch(base + init.path, {
		method: init.method,
		headers: init.headers ?? {},
		body: init.body
	})
	const text = await res.text()
	const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
	if (res.status !== expectedStatus) {
		throw new Error(`${label}: expected ${expectedStatus}, got ${res.status}: ${text}`)
	}
	if (!contentType.includes('application/json') && !contentType.includes('+json')) {
		throw new Error(`${label}: expected a JSON content type, got ${JSON.stringify(contentType)}: ${text}`)
	}
	try {
		return JSON.parse(text)
	} catch {
		throw new Error(`${label}: response is not JSON: ${text}`)
	}
}

function isJsonObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseRequestId(init) {
	if (init.rpcId !== undefined) return init.rpcId
	if (typeof init.body !== 'string') return undefined
	try {
		const parsed = JSON.parse(init.body)
		if (isJsonObject(parsed) && Object.hasOwn(parsed, 'id')) return parsed.id
	} catch {
		// not a JSON-RPC request body
	}
	return undefined
}

function assertRpcEnvelope(parsed, label, init) {
	if (!isJsonObject(parsed)) {
		throw new Error(`${label}: expected a JSON-RPC response object, got ${JSON.stringify(parsed)}`)
	}
	if (parsed.jsonrpc !== '2.0') {
		throw new Error(`${label}: expected jsonrpc "2.0", got ${JSON.stringify(parsed.jsonrpc)}: ${JSON.stringify(parsed)}`)
	}
	const expectedId = parseRequestId(init)
	if (expectedId !== undefined) {
		if (!Object.hasOwn(parsed, 'id') || !isDeepStrictEqual(parsed.id, expectedId)) {
			throw new Error(`${label}: expected id ${JSON.stringify(expectedId)}, got ${JSON.stringify(parsed.id)}: ${JSON.stringify(parsed)}`)
		}
	}
}

async function expectRpcResult(base, label, init, expected) {
	const parsed = await requestJson(base, label, init, 200)
	assertRpcEnvelope(parsed, label, init)
	if (!Object.hasOwn(parsed, 'result') || Object.hasOwn(parsed, 'error')) {
		throw new Error(`${label}: expected a JSON-RPC result, got ${JSON.stringify(parsed)}`)
	}
	if (!isDeepStrictEqual(parsed.result, expected)) {
		throw new Error(`${label}: expected result ${JSON.stringify(expected)}, got ${JSON.stringify(parsed.result)}`)
	}
	return parsed.result
}

async function expectRpcError(base, label, init, expectedCode) {
	const parsed = await requestJson(base, label, init, 200)
	assertRpcEnvelope(parsed, label, init)
	if (!Object.hasOwn(parsed, 'error') || Object.hasOwn(parsed, 'result')) {
		throw new Error(`${label}: expected a JSON-RPC error, got ${JSON.stringify(parsed)}`)
	}
	const error = parsed.error
	if (!isJsonObject(error)) {
		throw new Error(`${label}: expected a JSON-RPC error object, got ${JSON.stringify(error)}`)
	}
	if (!Number.isInteger(error.code)) {
		throw new Error(`${label}: expected an integer JSON-RPC error code, got ${JSON.stringify(error.code)}`)
	}
	if (error.code !== expectedCode) {
		throw new Error(`${label}: expected JSON-RPC error code ${expectedCode}, got ${error.code}: ${JSON.stringify(parsed)}`)
	}
	if (typeof error.message !== 'string' || error.message.length === 0) {
		throw new Error(`${label}: expected a non-empty JSON-RPC error message, got ${JSON.stringify(error.message)}`)
	}
	return error
}

function parseSseItems(text, label) {
	if (!text.endsWith('\n\n')) {
		throw new Error(`${label}: SSE body did not end with a blank line: ${JSON.stringify(text.slice(-80))}`)
	}
	const items = []
	for (const block of text.slice(0, -2).split('\n\n')) {
		if (block === '') continue
		let eventName = null
		const dataLines = []
		for (const line of block.split('\n')) {
			if (line.startsWith('event:')) eventName = line.slice(6).trimStart()
			else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
			else if (line.startsWith(':')) continue
			else throw new Error(`${label}: unexpected SSE line ${JSON.stringify(line)}`)
		}
		if (eventName !== 'item') {
			throw new Error(`${label}: expected an "item" event, got ${JSON.stringify(eventName)}`)
		}
		try {
			items.push(JSON.parse(dataLines.join('\n')))
		} catch {
			throw new Error(`${label}: SSE item data is not JSON: ${JSON.stringify(dataLines.join('\n'))}`)
		}
	}
	return items
}

async function expectSse(base, label, init, expected) {
	const res = await fetch(base + init.path, {
		method: init.method,
		headers: init.headers ?? {},
		body: init.body
	})
	const text = await res.text()
	if (res.status !== 200) {
		throw new Error(`${label}: expected 200, got ${res.status}: ${text}`)
	}
	const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
	const media = contentType.split(';')[0].trim()
	if (media !== 'text/event-stream') {
		throw new Error(`${label}: expected a text/event-stream content type, got ${JSON.stringify(contentType)}: ${text}`)
	}
	const parsed = parseSseItems(text, label)
	if (!isDeepStrictEqual(parsed, expected)) {
		throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(parsed)}`)
	}
	return parsed
}

const listReq = (input = {}) => rpcInit('todos.list', input)
const getReq = (id, requestId = 1) => rpcInit('todos.get', { id }, requestId)
const watchReq = (input = {}) => rpcInit('todos.watch', input, 1, { ...JSON_HEADERS, accept: 'text/event-stream' })

async function resetState(base, label = 'todos.reset') {
	const parsed = await expectRpcResult(
		base,
		label,
		rpcInit('todos.reset', {}),
		{ count: TODOS_SEED_COUNT }
	)
	return parsed
}

async function verifyContract(base) {
	await resetState(base)
	// Reads: list (all + filter), get, JSON-RPC errors.
	await expectRpcResult(base, 'list all', listReq({}), SEED_TODOS)
	await expectRpcResult(base, 'list done=true', listReq({ done: true }), SEED_TODOS.filter((todo) => todo.done))
	await expectRpcResult(base, 'list done=false', listReq({ done: false }), SEED_TODOS.filter((todo) => !todo.done))
	await expectRpcResult(base, 'get 42 (string id echo)', getReq(42, 'verify-get-42'), SEED_TODOS[41])
	await expectRpcResult(base, 'get 41', getReq(41), SEED_TODOS[40])
	await expectRpcError(base, 'get missing', getReq(999999), -32004)
	await expectRpcError(base, 'get invalid id', getReq('x'), -32602)
	await expectRpcError(base, 'get missing id param', rpcInit('todos.get', {}), -32602)
	await expectRpcError(base, 'unknown method', rpcInit('todos.nope', {}, 99), -32601)
	// Stream: JSON-RPC POST /rpc SSE framing, ordering, filter and validation.
	await expectSse(base, 'watch all', watchReq({}), SEED_TODOS)
	await expectSse(base, 'watch done=true', watchReq({ done: true }), SEED_TODOS.filter((todo) => todo.done))
	await expectSse(base, 'watch done=false', watchReq({ done: false }), SEED_TODOS.filter((todo) => !todo.done))
	await expectRpcError(base, 'watch invalid done', watchReq({ done: 'yes' }), -32602)
	// Writes: add with validation + 100-char boundary.
	await expectRpcResult(base, 'add valid', rpcInit('todos.add', { title: 'buy milk' }), {
		id: 101,
		title: 'buy milk',
		done: false
	})
	await expectRpcError(base, 'add empty title', rpcInit('todos.add', { title: '' }), -32602)
	await expectRpcError(base, 'add 101-char title', rpcInit('todos.add', { title: 'a'.repeat(101) }), -32602)
	await expectRpcResult(base, 'add 100-char title', rpcInit('todos.add', { title: 'a'.repeat(100) }), {
		id: 102,
		title: 'a'.repeat(100),
		done: false
	})
	// Update + missing + invalid.
	await expectRpcResult(base, 'finish 41', rpcInit('todos.finish', { id: 41 }), {
		...SEED_TODOS[40],
		done: true
	})
	await expectRpcError(base, 'finish missing', rpcInit('todos.finish', { id: 999999 }), -32004)
	await expectRpcError(base, 'finish invalid id', rpcInit('todos.finish', { id: 'x' }), -32602)
	await expectRpcError(base, 'finish negative id', rpcInit('todos.finish', { id: -1 }), -32602)
	// Reset restores the seed state.
	await resetState(base, 'todos.reset (restore)')
	await expectRpcError(base, 'added todo cleared after reset', getReq(101), -32004)
	await expectRpcResult(base, 'finish undone after reset', getReq(41), SEED_TODOS[40])
}

function ohaArgs(scenario, url, seconds, opts) {
	const args = [
		'-z',
		`${seconds}s`,
		'-c',
		String(opts.connections),
		'--no-tui',
		'--output-format',
		'json',
		'--wait-ongoing-requests-after-deadline',
		'--connect-timeout',
		'5s',
		'-t',
		'10s',
		'-m',
		scenario.method
	]
	if (opts.ohaThreads > 0) args.push('--worker-threads', String(opts.ohaThreads))
	for (const [name, value] of Object.entries(scenario.headers)) {
		args.push('-H', `${name}: ${value}`)
	}
	if (scenario.body !== undefined) args.push('-d', scenario.body)
	args.push(url)
	return args
}

function runOha(ohaBin, scenario, url, seconds, opts) {
	return new Promise((resolvePromise, reject) => {
		const child = spawn(ohaBin, ohaArgs(scenario, url, seconds, opts), {
			env: { ...process.env, NO_COLOR: '1' },
			stdio: ['ignore', 'pipe', 'pipe']
		})
		let stdout = ''
		let stderr = ''
		child.stdout.on('data', (chunk) => {
			stdout += chunk
		})
		child.stderr.on('data', (chunk) => {
			stderr += chunk
		})
		child.once('error', reject)
		child.once('close', (code, signal) => {
			if (code !== 0) {
				reject(new Error(`oha failed (code ${code}, signal ${signal}): ${stderr.trim() || stdout.trim()}`))
				return
			}
			try {
				resolvePromise(JSON.parse(stdout))
			} catch {
				reject(new Error(`could not parse oha JSON output:\n${stdout.slice(0, 1000)}\n${stderr.slice(0, 1000)}`))
			}
		})
	})
}

function metricsFromOha(raw) {
	const statuses = raw.statusCodeDistribution ?? {}
	const errors = raw.errorDistribution ?? {}
	const sum = (obj) => Object.values(obj).reduce((a, b) => a + b, 0)
	const totalRequests = sum(statuses) + sum(errors)
	const okRequests = statuses['200'] ?? 0
	const latencySec = raw.latencyPercentiles ?? {}
	const metricsMs = raw.metrics?.latency_ms ?? {}
	const ms = (seconds) => (typeof seconds === 'number' ? seconds * 1000 : null)
	const pickMs = (key) => {
		const value = latencySec[key]
		if (typeof value === 'number') return value * 1000
		if (metricsMs[key] !== undefined) return metricsMs[key]
		return null
	}
	return {
		rps: raw.summary.requestsPerSec,
		successRate: raw.summary.successRate,
		totalRequests,
		okRequests,
		non2xx: totalRequests - okRequests,
		statusCodes: statuses,
		errors,
		latencyMs: {
			min: ms(raw.summary.fastest),
			mean: ms(raw.summary.average),
			p50: pickMs('p50'),
			p95: pickMs('p95'),
			p99: pickMs('p99'),
			p999: pickMs('p99.9'),
			max: ms(raw.summary.slowest)
		},
		responseThroughputBytesPerSec: raw.summary.sizePerSec,
		elapsedSec: raw.summary.total
	}
}

function startRssSampler(pid) {
	let peakKb = 0
	let currentKb = 0
	const sample = () => {
		try {
			const out = execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim()
			const kb = Number.parseInt(out, 10)
			if (Number.isFinite(kb)) {
				currentKb = kb
				if (kb > peakKb) peakKb = kb
			}
		} catch {
			// process already gone
		}
	}
	sample()
	const timer = setInterval(sample, 200)
	timer.unref?.()
	return {
		stop() {
			clearInterval(timer)
			sample()
			return { peakRssMb: peakKb / 1024, finalRssMb: currentKb / 1024 }
		}
	}
}

function median(values) {
	const sorted = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
	if (sorted.length === 0) return null
	const mid = Math.floor(sorted.length / 2)
	return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function collectMeta(bins, opts) {
	const pkg = (name) => {
		try {
			return JSON.parse(readFileSync(join(HERE, 'node_modules', name, 'package.json'), 'utf8')).version
		} catch {
			return null
		}
	}
	return {
		generatedAt: new Date().toISOString(),
		gitCommit: capture('git', ['rev-parse', '--short', 'HEAD'], REPO),
		cpu: os.cpus()[0]?.model?.trim() ?? 'unknown',
		logicalCpus: os.cpus().length,
		memoryGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
		os: `${os.platform()} ${os.release()} (${os.arch()})`,
		versions: {
			blood: bins.blood ? capture(bins.blood, ['--version'], REPO) : null,
			bun: capture(bins.bun, ['--version']),
			node: bins.node ? capture(bins.node, ['--version']) : null,
			go: bins.go ? capture(bins.go, ['version']) : null,
			runner: process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.version}`,
			oha: capture(bins.oha, ['--version']),
			elysia: pkg('elysia'),
			elysia2: pkg('elysia2'),
			hono: pkg('hono'),
			h3: pkg('h3'),
			hyper: vendorVersion('vendor/hyper-core/package.json'),
			fastify: pkg('fastify'),
			koa: pkg('koa'),
			express: pkg('express'),
			nest: pkg('@nestjs/core'),
			valibot: pkg('valibot'),
			gin: goModuleVersion(GIN_DIR, 'github.com/gin-gonic/gin'),
			echo: goModuleVersion(ECHO_DIR, 'github.com/labstack/echo/v4'),
			php: bins.php ? (capture(bins.php, ['--version'])?.split('\n')[0] ?? null) : null,
			composer: bins.composer ? (capture(bins.composer, ['--version'])?.split('\n')[0] ?? null) : null,
			laravel: laravelVersion(),
			frankenphp: frankenphpVersion()
		}
	}
}

function vendorVersion(relPath) {
	try {
		return JSON.parse(readFileSync(join(HERE, relPath), 'utf8')).version ?? null
	} catch {
		return null
	}
}

function goModuleVersion(dir, module) {
	try {
		const mod = readFileSync(join(dir, 'go.mod'), 'utf8')
		const escaped = module.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
		const match = mod.match(new RegExp(`${escaped}\\s+(v\\S+)`))
		return match ? match[1] : null
	} catch {
		return null
	}
}

function laravelVersion() {
	try {
		const lock = JSON.parse(readFileSync(join(LARAVEL_BUILD, 'app/composer.lock'), 'utf8'))
		const framework = lock.packages?.find((pkg) => pkg.name === 'laravel/framework')?.version
		const octane = lock.packages?.find((pkg) => pkg.name === 'laravel/octane')?.version
		if (!framework) return null
		return `${framework} (Octane ${octane ?? '?'})`
	} catch {
		return null
	}
}

function frankenphpVersion() {
	const out = capture(join(LARAVEL_BUILD, 'bin/frankenphp'), ['version'])
	return out?.split('\n')[0] ?? null
}

function rotate(list, by) {
	const offset = ((by % list.length) + list.length) % list.length
	return [...list.slice(offset), ...list.slice(0, offset)]
}

function summarize(raw) {
	const out = {
		meta: raw.meta,
		settings: raw.settings,
		targets: {}
	}
	for (const [key, target] of Object.entries(raw.targets)) {
		const summary = {
			label: target.label,
			runtime: target.runtime,
			errors: target.errors ?? [],
			startupMs: median(target.startupMs),
			peakRssMb: median(target.peakRssMb),
			finalRssMb: median(target.finalRssMb),
			scenarios: {}
		}
		for (const [scKey, sc] of Object.entries(target.scenarios)) {
			const runs = sc.runs
			if (runs.length === 0) {
				summary.scenarios[scKey] = { failed: true, runCount: 0 }
				continue
			}
			const non2xx = runs.reduce((a, r) => a + r.non2xx, 0)
			summary.scenarios[scKey] = {
				rps: median(runs.map((r) => r.rps)),
				rpsMin: Math.min(...runs.map((r) => r.rps)),
				rpsMax: Math.max(...runs.map((r) => r.rps)),
				latencyMs: {
					mean: median(runs.map((r) => r.latencyMs.mean)),
					p50: median(runs.map((r) => r.latencyMs.p50)),
					p95: median(runs.map((r) => r.latencyMs.p95)),
					p99: median(runs.map((r) => r.latencyMs.p99)),
					p999: median(runs.map((r) => r.latencyMs.p999)),
					max: median(runs.map((r) => r.latencyMs.max))
				},
				responseThroughputMBps: median(runs.map((r) => r.responseThroughputBytesPerSec)) / (1024 * 1024),
				successRate: median(runs.map((r) => r.successRate)),
				non2xx,
				runCount: runs.length
			}
		}
		out.targets[key] = summary
	}
	return out
}

const fmtInt = (n) => (typeof n === 'number' ? Math.round(n).toLocaleString('en-US') : '—')
const fmtMs = (n) => {
	if (typeof n !== 'number' || !Number.isFinite(n)) return '—'
	if (n >= 100) return n.toFixed(1)
	if (n >= 10) return n.toFixed(2)
	return n.toFixed(3)
}
const fmtNum = (n, digits = 1) => (typeof n === 'number' && Number.isFinite(n) ? n.toFixed(digits) : '—')

function renderMarkdown(summary, opts, targetKeys, scenarioKeys) {
	const lines = []
	lines.push('# blood-bench results')
	lines.push('')
	lines.push(`Generated: ${summary.meta.generatedAt}`)
	lines.push('')
	lines.push('## Environment')
	lines.push('')
	lines.push(`- **CPU:** ${summary.meta.cpu} (${summary.meta.logicalCpus} logical cores)`)
	lines.push(`- **Memory:** ${summary.meta.memoryGb} GB`)
	lines.push(`- **OS:** ${summary.meta.os}`)
	lines.push(`- **Blood:** ${summary.meta.versions.blood ?? '—'}`)
	lines.push(`- **Bun:** ${summary.meta.versions.bun ?? '—'}`)
	lines.push(`- **Node:** ${summary.meta.versions.node ?? '—'}`)
	lines.push(`- **Runner:** ${summary.meta.versions.runner ?? '—'}`)
	lines.push(`- **Elysia:** ${summary.meta.versions.elysia ?? '—'}`)
	lines.push(`- **Elysia 2 RC:** ${summary.meta.versions.elysia2 ?? '—'}`)
	lines.push(`- **Hono:** ${summary.meta.versions.hono ?? '—'}`)
	lines.push(`- **h3:** ${summary.meta.versions.h3 ?? '—'}`)
	lines.push(`- **Hyper:** ${summary.meta.versions.hyper ?? '—'}`)
	lines.push(`- **Fastify:** ${summary.meta.versions.fastify ?? '—'}`)
	lines.push(`- **Koa:** ${summary.meta.versions.koa ?? '—'}`)
	lines.push(`- **Express:** ${summary.meta.versions.express ?? '—'}`)
	lines.push(`- **Nest:** ${summary.meta.versions.nest ?? '—'}`)
	lines.push(`- **Gin:** ${summary.meta.versions.gin ?? '—'}`)
	lines.push(`- **Echo:** ${summary.meta.versions.echo ?? '—'}`)
	lines.push(`- **Go:** ${summary.meta.versions.go ?? '—'}`)
	lines.push(`- **Laravel:** ${summary.meta.versions.laravel ?? '—'}`)
	lines.push(`- **FrankenPHP:** ${summary.meta.versions.frankenphp ?? '—'}`)
	lines.push(`- **PHP:** ${summary.meta.versions.php ?? '—'}`)
	lines.push(`- **Composer:** ${summary.meta.versions.composer ?? '—'}`)
	lines.push(`- **oha:** ${summary.meta.versions.oha ?? '—'}`)
	if (summary.meta.gitCommit) lines.push(`- **Commit:** ${summary.meta.gitCommit}`)
	lines.push('')
	lines.push('## Method')
	lines.push('')
	lines.push(
		`- ${opts.connections} keep-alive connections, ${opts.duration}s measured per scenario, ` +
			`${opts.warmup}s warmup, median of ${opts.runs} independent server ${opts.runs === 1 ? 'run' : 'runs'}.`
	)
	lines.push(`- \`oha\` runs with ${opts.ohaThreads} worker ${opts.ohaThreads === 1 ? 'thread' : 'threads'} to leave CPU for the server.`)
	lines.push(
		'- Bun (JIT via `bun run`): Bun.serve, Elysia, Elysia 2 RC, Hono, h3, Hyper (MINIMAL_SECURITY). Node.js: Fastify, Koa, Express, Nest. Native: blood-rpc (Blood `--release`), Gin and Echo (`go build`, GOMAXPROCS=1). PHP: Laravel (Octane + FrankenPHP worker).'
	)
	lines.push(
		'- Contract checks before each run: JSON-RPC 2.0 POST /rpc envelopes and id echo, seeded todo list/get/filter, SSE watch stream (all/filter, event order and framing), add + finish writes, 100-char title boundary, JSON-RPC error codes (-32602 invalid params, -32004 missing todo, -32601 unknown method), and reset restore.'
	)
	lines.push('- Load generator `oha` runs on the same machine; treat numbers as comparative, not maximum capacity.')
	lines.push('')
	lines.push('## Throughput and latency (median)')
	lines.push('')
	for (const scKey of scenarioKeys) {
		const scenario = SCENARIOS[scKey]
		lines.push(`### ${scenario.label}`)
		lines.push('')
		lines.push('| Target | Runtime | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |')
		lines.push('|---|---|---:|---:|---:|---:|---:|---:|---:|')
		for (const targetKey of targetKeys) {
			const target = summary.targets[targetKey]
			const s = target.scenarios[scKey]
			if (s.failed || typeof s.rps !== 'number') {
				lines.push(`| ${target.label} | ${target.runtime} | — | — | — | — | — | — | FAILED |`)
				continue
			}
			const ok = s.non2xx === 0 ? '100%' : `${fmtNum(s.successRate * 100)}% (${s.non2xx} bad)`
			lines.push(
				`| ${target.label} | ${target.runtime} | ${fmtInt(s.rps)} | ${fmtMs(s.latencyMs.p50)} | ${fmtMs(s.latencyMs.p95)} | ` +
					`${fmtMs(s.latencyMs.p99)} | ${fmtMs(s.latencyMs.p999)} | ${fmtNum(s.responseThroughputMBps, 2)} | ${ok} |`
			)
		}
		lines.push('')
		lines.push('<details><summary>Run spread</summary>')
		lines.push('')
		lines.push('| Target | Min req/s | Median req/s | Max req/s |')
		lines.push('|---|---:|---:|---:|')
		for (const targetKey of targetKeys) {
			const s = summary.targets[targetKey].scenarios[scKey]
			lines.push(
				`| ${summary.targets[targetKey].label} | ${fmtInt(s.rpsMin)} | ${fmtInt(s.rps)} | ${fmtInt(s.rpsMax)} |`
			)
		}
		lines.push('')
		lines.push('</details>')
		lines.push('')
	}
	lines.push('## Process overhead (median)')
	lines.push('')
	lines.push('| Target | Runtime | Startup to first 200 (ms) | Peak RSS (MB) | RSS after run (MB) |')
	lines.push('|---|---|---:|---:|---:|')
	for (const targetKey of targetKeys) {
		const t = summary.targets[targetKey]
		lines.push(
			`| ${t.label} | ${t.runtime} | ${fmtNum(t.startupMs, 1)} | ${fmtNum(t.peakRssMb, 1)} | ${fmtNum(t.finalRssMb, 1)} |`
		)
	}
	lines.push('')
	lines.push(
		'Peak RSS is sampled every 200 ms from the main server process after readiness while it serves warmup and measured traffic; ' +
			'multi-process workers are not summed. Startup is process launch to the first 200 response (before contract verification).'
	)
	lines.push('')
	const failedTargets = targetKeys.filter((key) => (summary.targets[key].errors ?? []).length > 0)
	if (failedTargets.length > 0) {
		lines.push('## Failures')
		lines.push('')
		for (const key of failedTargets) {
			const t = summary.targets[key]
			for (const error of t.errors) {
				lines.push(`- **${t.label}:** ${error.split('\n')[0]}`)
			}
		}
		lines.push('')
	}
	return lines.join('\n')
}

async function main() {
	const opts = parseArgs(process.argv.slice(2))
	if (!opts.targetsExplicit && opts.targets.includes('laravel')) {
		const { php, composer } = findLaravelPrereqs()
		if (!php || !composer) {
			console.warn(
				'Warning: skipping Laravel target (PHP 8.2+ and Composer not found; see blood-bench/servers/laravel/README.md)'
			)
			opts.targets = opts.targets.filter((target) => target !== 'laravel')
		}
	}
	const needsBlood = opts.targets.includes('blood')
	const needsGo = opts.targets.some((target) => GO_TARGETS.includes(target))
	const needsNode = opts.targets.some((target) => NODE_TARGETS.includes(target))
	const needsLaravel = opts.targets.includes('laravel')
	const bins = findBins(needsBlood, needsGo, needsNode, needsLaravel)
	checkJsDeps(opts.targets)
	if (needsBlood) {
		if (!opts.skipBuild) {
			buildBlood(bins.blood)
		} else if (!existsSync(BLOOD_BINARY)) {
			throw new Error(`--skip-build set but ${BLOOD_BINARY} does not exist; build it once before using it`)
		}
	}
	const goTargets = [
		{ key: 'gin', label: 'Gin', dir: GIN_DIR, binary: GIN_BINARY },
		{ key: 'echo', label: 'Echo', dir: ECHO_DIR, binary: ECHO_BINARY }
	]
	for (const target of goTargets) {
		if (!opts.targets.includes(target.key)) continue
		if (!opts.skipBuild) {
			buildGoServer(bins.go, target.label, target.dir, target.binary)
		} else if (!existsSync(target.binary)) {
			throw new Error(`--skip-build set but ${target.binary} does not exist; build it once before using it`)
		}
	}
	if (needsLaravel) {
		const ready =
			existsSync(join(LARAVEL_BUILD, 'bin/frankenphp')) &&
			existsSync(join(LARAVEL_BUILD, 'app/artisan')) &&
			existsSync(join(LARAVEL_BUILD, 'app/Caddyfile.bench'))
		if (!ready) {
			if (opts.skipBuild) {
				throw new Error(
					`--skip-build set but Laravel is not set up; run ${LARAVEL_SETUP} once before using it`
				)
			}
			console.log('Setting up Laravel Octane + FrankenPHP (first run downloads Laravel and FrankenPHP)...')
			const env = {
				...process.env,
				PATH: `${dirname(bins.php)}:${dirname(bins.composer)}:${process.env.PATH ?? ''}`
			}
			const result = spawnSync('bash', [LARAVEL_SETUP], { cwd: HERE, stdio: 'inherit', env })
			if (result.error) throw result.error
			if (result.status !== 0) throw new Error(`Laravel setup failed with exit code ${result.status}`)
		}
	}

	const settings = {
		durationSec: opts.duration,
		warmupSec: opts.warmup,
		connections: opts.connections,
		runs: opts.runs,
		ohaThreads: opts.ohaThreads,
		targetCooldownMs: TARGET_COOLDOWN_MS,
		scenarioCooldownMs: SCENARIO_COOLDOWN_MS,
		bunMode: 'jit (bun run)',
		hyperSecurity: 'MINIMAL_SECURITY',
		goMaxProcs: 1,
		targets: opts.targets,
		scenarios: opts.scenarios
	}
	const raw = {
		meta: collectMeta(bins, opts),
		settings,
		targets: {}
	}
	for (const key of opts.targets) {
		raw.targets[key] = {
			label: TARGETS[key].label,
			runtime: TARGETS[key].runtime,
			port: TARGETS[key].port,
			startupMs: [],
			peakRssMb: [],
			finalRssMb: [],
			errors: [],
			scenarios: Object.fromEntries(
				opts.scenarios.map((sc) => [sc, { runs: [] }])
			)
		}
	}

	console.log(
		`Benchmarking ${opts.targets.join(', ')} for ${opts.scenarios.join(', ')}: ` +
			`${opts.connections} connections, ${opts.warmup}s warmup, ${opts.duration}s measured, ${opts.runs} runs`
	)

	const cleanup = async (signal) => {
		if (activeServer) await stopServer(activeServer)
		if (signal) process.exit(signal === 'SIGINT' ? 130 : 143)
	}
	process.on('SIGINT', () => {
		void cleanup('SIGINT')
	})
	process.on('SIGTERM', () => {
		void cleanup('SIGTERM')
	})

	for (let run = 0; run < opts.runs; run++) {
		const step = Math.max(1, Math.floor(opts.targets.length / opts.runs))
		const targetOrder = rotate(opts.targets, run * step)
		for (let orderIndex = 0; orderIndex < targetOrder.length; orderIndex++) {
			const targetKey = targetOrder[orderIndex]
			if ((raw.targets[targetKey].errors ?? []).length > 0) continue
			const target = TARGETS[targetKey]
			const runLabel = `[run ${run + 1}/${opts.runs}] ${target.label}`
			const scenarioOrder =
				(run + orderIndex) % 2 === 0 ? opts.scenarios : [...opts.scenarios].reverse()
			let server = null
			let sampler = null
			try {
				console.log(`${runLabel}: starting on :${target.port}`)
				server = await startServer(targetKey, bins, opts)
				sampler = startRssSampler(server.child.pid)
				const base = `http://127.0.0.1:${target.port}`
				await verifyContract(base)
				raw.targets[targetKey].startupMs.push(server.startupMs)
				for (let scIndex = 0; scIndex < scenarioOrder.length; scIndex++) {
					const scKey = scenarioOrder[scIndex]
					const scenario = SCENARIOS[scKey]
					const url = base + scenario.path
					await resetState(base, `${target.label} ${scKey} reset`)
					if (opts.warmup > 0) {
						console.log(`${runLabel} · ${scKey}: warming up ${opts.warmup}s`)
						const warmRaw = await runOha(bins.oha, scenario, url, opts.warmup, opts)
						const warm = metricsFromOha(warmRaw)
						if (warm.successRate < 1 || warm.non2xx > 0) {
							throw new Error(
								`${target.label} ${scKey} warmup had failures: ${JSON.stringify(warm.errors)} statuses=${JSON.stringify(warm.statusCodes)}`
							)
						}
					}
					console.log(`${runLabel} · ${scKey}: measuring ${opts.duration}s`)
					const measuredRaw = await runOha(bins.oha, scenario, url, opts.duration, opts)
					const metrics = metricsFromOha(measuredRaw)
					if (metrics.successRate < 1 || metrics.non2xx > 0 || metrics.totalRequests === 0) {
						throw new Error(
							`${target.label} ${scKey} measured run had failures: ` +
								`${JSON.stringify(metrics.errors)} statuses=${JSON.stringify(metrics.statusCodes)}`
						)
					}
					raw.targets[targetKey].scenarios[scKey].runs.push(metrics)
					console.log(
						`${runLabel} · ${scKey}: ${fmtInt(metrics.rps)} req/s, ` +
							`p50 ${fmtMs(metrics.latencyMs.p50)} ms, p99 ${fmtMs(metrics.latencyMs.p99)} ms`
					)
					if (scIndex + 1 < scenarioOrder.length) await SLEEP(SCENARIO_COOLDOWN_MS)
				}
			} catch (err) {
				if (!opts.keepGoing) throw err
				const message = String(err?.message ?? err)
				raw.targets[targetKey].errors.push(message)
				console.error(`${runLabel}: FAILED: ${message.split('\n')[0]}`)
			} finally {
				if (sampler) {
					const rss = sampler.stop()
					if (rss.peakRssMb > 0) {
						raw.targets[targetKey].peakRssMb.push(rss.peakRssMb)
						raw.targets[targetKey].finalRssMb.push(rss.finalRssMb)
					}
				}
				if (server) await stopServer(server)
				await SLEEP(TARGET_COOLDOWN_MS)
			}
		}
	}

	const summary = summarize(raw)
	const markdown = renderMarkdown(summary, opts, opts.targets, opts.scenarios)
	console.log('')
	console.log(markdown)

	if (opts.writeFiles) {
		const jsonPath = opts.json ? resolve(process.cwd(), opts.json) : join(HERE, 'results/latest.json')
		const mdPath = opts.markdown ? resolve(process.cwd(), opts.markdown) : join(HERE, 'results/latest.md')
		mkdirSync(dirname(jsonPath), { recursive: true })
		mkdirSync(dirname(mdPath), { recursive: true })
		writeFileSync(jsonPath, JSON.stringify({ ...summary, raw }, null, 2) + '\n')
		writeFileSync(mdPath, markdown + '\n')
		console.log(`Wrote ${jsonPath}`)
		console.log(`Wrote ${mdPath}`)
	}
	const failed = Object.values(summary.targets).some((target) => (target.errors ?? []).length > 0)
	if (failed) process.exitCode = 1
}

main().catch(async (err) => {
	if (activeServer) await stopServer(activeServer)
	console.error(`\nblood-bench error: ${err?.stack ?? err}`)
	process.exit(1)
})
