#!/usr/bin/env bun
// blood-bench: compare blood-rpc, Bun.serve, Elysia (1 and 2 RC), Hono and Gin on identical HTTP requests.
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

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const BUILD_DIR = join(HERE, '.build')
const BLOOD_BINARY = join(BUILD_DIR, 'blood-bench-server')
const GIN_DIR = join(HERE, 'servers/gin')
const GIN_BINARY = join(BUILD_DIR, 'gin-server')
const READY_TIMEOUT_MS = 20_000
const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms))

const GREET_BODY = JSON.stringify({ name: 'world' })
const EXPECTED = { message: 'hello world' }
const BAD_BODY = JSON.stringify({ name: '' })

const SCENARIOS = {
	post: {
		label: 'POST /rpc/greet (JSON body)',
		method: 'POST',
		path: '/rpc/greet',
		headers: { 'content-type': 'application/json' },
		body: GREET_BODY
	},
	get: {
		label: 'GET /rpc/hello (JSON query)',
		method: 'GET',
		path: `/rpc/hello?input=${encodeURIComponent(GREET_BODY)}`,
		headers: {}
	}
}

const TARGETS = {
	blood: {
		label: 'blood-rpc',
		port: 4101,
		spec: () => ({ command: BLOOD_BINARY, args: [], cwd: REPO })
	},
	bun: {
		label: 'Bun.serve',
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
		port: 4103,
		spec: ({ bun }) => ({
			command: bun,
			args: ['run', join(HERE, 'servers/hono.ts')],
			cwd: HERE,
			env: { ...process.env, NODE_ENV: 'production' }
		})
	},
	gin: {
		label: 'Gin',
		port: 4106,
		spec: () => ({ command: GIN_BINARY, args: [], cwd: HERE })
	}
}

const HELP = `
blood-bench — compare blood-rpc, Bun.serve, Elysia, Elysia 2 RC, Hono and Gin

Usage:
  bun blood-bench/bench.mjs [options]

Options:
  --targets LIST       Comma list of: ${Object.keys(TARGETS).join(', ')} (default: all)
  --scenarios LIST     Comma list of: ${Object.keys(SCENARIOS).join(', ')} (default: all)
  --duration SECONDS   Measured load duration per scenario (default: 5)
  --warmup SECONDS     Warmup duration per scenario, 0 to skip (default: 2)
  --connections N      Concurrent keep-alive connections for oha (default: 64)
  --runs N             Independent server processes; median is reported (default: 3)
  --oha-threads N      oha worker threads (default: 2, leaves CPU for the server)
  --skip-build         Reuse existing Blood/Gin binaries in blood-bench/.build
  --json PATH          Raw results path (default: blood-bench/results/latest.json)
  --markdown PATH      Summary path (default: blood-bench/results/latest.md)
  --no-files           Do not write JSON or Markdown files
  --verbose            Stream server output while running
  -h, --help           Show this help

Environment:
  BLOOD_BIN            Blood compiler binary (default: blood on PATH, then ~/.blood/bin/blood)
  BUN_BIN              Bun binary used for Bun.serve/Elysia/Hono (default: bun on PATH)
  GO_BIN               Go toolchain used to build Gin (default: go on PATH)
  OHA_BIN              oha load generator binary (default: oha on PATH)

Prerequisites:
  blood (pinned in workspace.blood), bun, go (1.25+ for Gin), and oha (https://github.com/hatoo/oha).
  Run \`bun install\` in blood-bench/ first.
`.trim()

function parseArgs(argv) {
	const opts = {
		targets: Object.keys(TARGETS),
		scenarios: Object.keys(SCENARIOS),
		duration: 5,
		warmup: 2,
		connections: 64,
		runs: 3,
		ohaThreads: 2,
		skipBuild: false,
		json: null,
		markdown: null,
		writeFiles: true,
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

function findBins(needBlood, needGin) {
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
	if (!go && needGin) {
		throw new Error('Go toolchain not found (Gin target needs Go 1.25+). Install Go or set GO_BIN.')
	}
	const bun =
		findOnPath(process.env.BUN_BIN) ??
		findOnPath('bun') ??
		(process.versions.bun && existsSync(process.execPath) ? process.execPath : null)
	if (!bun) {
		throw new Error('Bun not found. Install Bun (https://bun.sh), or set BUN_BIN.')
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
	return { blood, bun, go, oha }
}

function checkJsDeps() {
	const missing = ['elysia', 'elysia2', 'hono'].filter(
		(pkg) => !existsSync(join(HERE, 'node_modules', pkg, 'package.json'))
	)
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

function buildGin(goBin) {
	mkdirSync(BUILD_DIR, { recursive: true })
	console.log('Building Gin server (go build)...')
	const result = spawnSync(goBin, ['build', '-o', GIN_BINARY, '.'], {
		cwd: GIN_DIR,
		stdio: 'inherit',
		env: { ...process.env, CGO_ENABLED: '0' }
	})
	if (result.error) throw result.error
	if (result.status !== 0) throw new Error(`go build failed with exit code ${result.status}`)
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

async function waitForReady(server, base, scenario, output) {
	const started = performance.now()
	const deadline = started + READY_TIMEOUT_MS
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
	throw new Error(`timed out after ${READY_TIMEOUT_MS}ms waiting for ${url}:\n${output()}`)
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
		logOutput += text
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
	})
	child.once('error', (err) => {
		server.exited = { error: err }
	})
	activeServer = server
	const base = `http://127.0.0.1:${target.port}`
	try {
		server.startupMs = await waitForReady(server, base, SCENARIOS[opts.scenarios[0]], server.log)
		return server
	} catch (err) {
		await stopServer(server)
		throw err
	}
}

async function verifyContract(base) {
	// Valid requests: all scenarios must answer JSON exactly like the shared contract.
	for (const [key, scenario] of Object.entries(SCENARIOS)) {
		const init = { method: scenario.method, headers: scenario.headers }
		if (scenario.body !== undefined) init.body = scenario.body
		const res = await fetch(base + scenario.path, init)
		const text = await res.text()
		if (res.status !== 200) {
			throw new Error(`${key} contract check: expected 200, got ${res.status}: ${text}`)
		}
		let parsed
		try {
			parsed = JSON.parse(text)
		} catch {
			throw new Error(`${key} contract check: response is not JSON: ${text}`)
		}
		if (parsed?.message !== EXPECTED.message) {
			throw new Error(`${key} contract check: expected ${JSON.stringify(EXPECTED)}, got ${text}`)
		}
	}
	// Invalid input: every target must reject an empty name (Blood validates via rpc.Type).
	const res = await fetch(base + SCENARIOS.post.path, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: BAD_BODY
	})
	await res.text()
	if (res.status !== 422) {
		throw new Error(`validation contract check: expected 422 for an empty name, got ${res.status}`)
	}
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
			go: bins.go ? capture(bins.go, ['version']) : null,
			runner: process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.version}`,
			oha: capture(bins.oha, ['--version']),
			elysia: pkg('elysia'),
			elysia2: pkg('elysia2'),
			hono: pkg('hono'),
			gin: ginVersion()
		}
	}
}

function ginVersion() {
	try {
		const mod = readFileSync(join(GIN_DIR, 'go.mod'), 'utf8')
		const match = mod.match(/github\.com\/gin-gonic\/gin\s+(v\S+)/)
		return match ? match[1] : null
	} catch {
		return null
	}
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
			startupMs: median(target.startupMs),
			peakRssMb: median(target.peakRssMb),
			finalRssMb: median(target.finalRssMb),
			scenarios: {}
		}
		for (const [scKey, sc] of Object.entries(target.scenarios)) {
			const runs = sc.runs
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
	lines.push(`- **Runner:** ${summary.meta.versions.runner ?? '—'}`)
	lines.push(`- **Elysia:** ${summary.meta.versions.elysia ?? '—'}`)
	lines.push(`- **Elysia 2 RC:** ${summary.meta.versions.elysia2 ?? '—'}`)
	lines.push(`- **Hono:** ${summary.meta.versions.hono ?? '—'}`)
	lines.push(`- **Gin:** ${summary.meta.versions.gin ?? '—'}`)
	lines.push(`- **Go:** ${summary.meta.versions.go ?? '—'}`)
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
		'- Bun.serve, Elysia, Elysia 2 RC and Hono run on Bun; blood-rpc (Blood `--release`) and Gin (`go build`) are native binaries.'
	)
	lines.push('- All targets answer identical requests: valid input returns 200 JSON, an empty name returns 422.')
	lines.push('- Load generator `oha` runs on the same machine; treat numbers as comparative, not maximum capacity.')
	lines.push('')
	lines.push('## Throughput and latency (median)')
	lines.push('')
	for (const scKey of scenarioKeys) {
		const scenario = SCENARIOS[scKey]
		lines.push(`### ${scenario.label}`)
		lines.push('')
		lines.push('| Target | Requests/sec | p50 (ms) | p95 (ms) | p99 (ms) | p99.9 (ms) | Response MB/s | Success |')
		lines.push('|---|---:|---:|---:|---:|---:|---:|---:|')
		for (const targetKey of targetKeys) {
			const target = summary.targets[targetKey]
			const s = target.scenarios[scKey]
			const ok = s.non2xx === 0 ? '100%' : `${fmtNum(s.successRate * 100)}% (${s.non2xx} bad)`
			lines.push(
				`| ${target.label} | ${fmtInt(s.rps)} | ${fmtMs(s.latencyMs.p50)} | ${fmtMs(s.latencyMs.p95)} | ` +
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
	lines.push('| Target | Startup to first 200 (ms) | Peak RSS (MB) | RSS after run (MB) |')
	lines.push('|---|---:|---:|---:|')
	for (const targetKey of targetKeys) {
		const t = summary.targets[targetKey]
		lines.push(
			`| ${t.label} | ${fmtNum(t.startupMs, 1)} | ${fmtNum(t.peakRssMb, 1)} | ${fmtNum(t.finalRssMb, 1)} |`
		)
	}
	lines.push('')
	lines.push(
		'Peak RSS is sampled every 200 ms while the process serves warmup and measured traffic. ' +
			'Startup includes process launch and the first successful contract request.'
	)
	lines.push('')
	return lines.join('\n')
}

async function main() {
	const opts = parseArgs(process.argv.slice(2))
	const needsBlood = opts.targets.includes('blood')
	const needsGin = opts.targets.includes('gin')
	const bins = findBins(needsBlood, needsGin)
	checkJsDeps()
	if (needsBlood) {
		if (!opts.skipBuild) {
			buildBlood(bins.blood)
		} else if (!existsSync(BLOOD_BINARY)) {
			throw new Error(`--skip-build set but ${BLOOD_BINARY} does not exist; build it once before using it`)
		}
	}
	if (needsGin) {
		if (!opts.skipBuild) {
			buildGin(bins.go)
		} else if (!existsSync(GIN_BINARY)) {
			throw new Error(`--skip-build set but ${GIN_BINARY} does not exist; build it once before using it`)
		}
	}

	const settings = {
		durationSec: opts.duration,
		warmupSec: opts.warmup,
		connections: opts.connections,
		runs: opts.runs,
		ohaThreads: opts.ohaThreads,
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
			port: TARGETS[key].port,
			startupMs: [],
			peakRssMb: [],
			finalRssMb: [],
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
		const targetOrder = rotate(opts.targets, run)
		const scenarioOrder = run % 2 === 0 ? opts.scenarios : [...opts.scenarios].reverse()
		for (const targetKey of targetOrder) {
			const target = TARGETS[targetKey]
			const runLabel = `[run ${run + 1}/${opts.runs}] ${target.label}`
			console.log(`${runLabel}: starting on :${target.port}`)
			const server = await startServer(targetKey, bins, opts)
			const sampler = startRssSampler(server.child.pid)
			const base = `http://127.0.0.1:${target.port}`
			try {
				await verifyContract(base)
				raw.targets[targetKey].startupMs.push(server.startupMs)
				for (const scKey of scenarioOrder) {
					const scenario = SCENARIOS[scKey]
					const url = base + scenario.path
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
				}
			} finally {
				const rss = sampler.stop()
				if (rss.peakRssMb > 0) {
					raw.targets[targetKey].peakRssMb.push(rss.peakRssMb)
					raw.targets[targetKey].finalRssMb.push(rss.finalRssMb)
				}
				await stopServer(server)
				await SLEEP(250)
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
}

main().catch(async (err) => {
	if (activeServer) await stopServer(activeServer)
	console.error(`\nblood-bench error: ${err?.stack ?? err}`)
	process.exit(1)
})
