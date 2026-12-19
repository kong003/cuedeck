// Run: npm test (node --test). Needs no Companion and no npm install:
// a fake CueDeck server stands in for the app, and a stub stands in for
// @companion-module/base when main.js is loaded.

const test = require('node:test')
const assert = require('node:assert')
const net = require('node:net')
const Module = require('node:module')
const { CueDeckConnection } = require('../lib/connection')

/** Fake CueDeck: answers like RemoteControl.swift. */
function fakeCueDeck() {
	const received = []
	const sockets = []
	const server = net.createServer((socket) => {
		sockets.push(socket)
		socket.setEncoding('utf8')
		socket.write('STATE {"count":2,"name":"Intro","next":"Talk","number":1,"playing":"","previous":""}\n')
		let buffer = ''
		socket.on('data', (chunk) => {
			buffer += chunk
			let i
			while ((i = buffer.indexOf('\n')) >= 0) {
				const line = buffer.slice(0, i).trim()
				buffer = buffer.slice(i + 1)
				received.push(line)
				if (line === 'NEXT') {
					// two lines in one packet, and one split over two writes
					socket.write('STATE {"count":2,"name":"Talk","next":"","number":2,"playing":"","previous":"Intro"}\nSTA')
					setTimeout(() => socket.write('TE {"count":2,"name":"Talk","next":"","number":2,"playing":"Intro","previous":"Intro"}\n'), 20)
				} else if (line === 'PAUSE') {
					socket.write('STATE {"count":2,"name":"Talk","next":"","number":2,"paused":true,"playing":"Intro","previous":"Intro"}\n')
				} else if (!['GO', 'PREV', 'STOP'].includes(line)) {
					socket.write(`ERROR unknown command: ${line}\n`)
				}
			}
		})
	})
	return new Promise((resolve) =>
		server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, received, sockets }))
	)
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

test('connection: state, commands, split lines, errors, reconnect', async () => {
	const fake = await fakeCueDeck()
	const conn = new CueDeckConnection('127.0.0.1', fake.port, { reconnectMs: 100 })
	const states = []
	const statuses = []
	const errors = []
	conn.on('state', (s) => states.push(s))
	conn.on('status', (ok) => statuses.push(ok))
	conn.on('remoteError', (e) => errors.push(e))
	conn.start()
	await wait(150)
	assert.deepStrictEqual(statuses, [true])
	assert.strictEqual(states[0].name, 'Intro')

	assert.ok(conn.send('NEXT'))
	await wait(80) // let the split STATE line finish before the next reply
	assert.ok(conn.send('GO'))
	assert.ok(conn.send('BOGUS'))
	await wait(150)
	assert.deepStrictEqual(fake.received, ['NEXT', 'GO', 'BOGUS'])
	assert.strictEqual(states.length, 3)
	assert.strictEqual(states[2].playing, 'Intro')
	assert.deepStrictEqual(errors, ['unknown command: BOGUS'])

	// CueDeck quits: status goes false, then it comes back and the module reconnects.
	for (const s of fake.sockets) s.destroy()
	await wait(30)
	assert.strictEqual(conn.connected, false)
	assert.strictEqual(conn.send('GO'), false)
	await wait(300)
	assert.strictEqual(conn.connected, true)
	assert.strictEqual(states.at(-1).name, 'Intro')

	conn.destroy()
	fake.server.close()
})

test('main.js: actions send the commands, variables follow the state', async () => {
	const fake = await fakeCueDeck()

	// Minimal stand-in for @companion-module/base 1.x.
	let Instance
	const stub = {
		InstanceStatus: { Ok: 'ok', Connecting: 'connecting', ConnectionFailure: 'connection_failure', BadConfig: 'bad_config' },
		combineRgb: (r, g, b) => (r << 16) | (g << 8) | b,
		runEntrypoint: (cls) => {
			Instance = cls
		},
		InstanceBase: class {
			constructor() {
				this.label = 'cuedeck'
				this.variables = {}
				this.statuses = []
			}
			setActionDefinitions(d) { this.actions = d }
			setFeedbackDefinitions(d) { this.feedbacks = d }
			setVariableDefinitions(d) { this.variableDefs = d }
			setPresetDefinitions(d) { this.presets = d }
			setVariableValues(v) { Object.assign(this.variables, v) }
			checkFeedbacks() {}
			updateStatus(s) { this.statuses.push(s) }
			log() {}
		},
	}
	const originalLoad = Module._load
	Module._load = function (request, ...rest) {
		if (request === '@companion-module/base') return stub
		return originalLoad.call(this, request, ...rest)
	}
	try {
		require('../main.js')
	} finally {
		Module._load = originalLoad
	}

	const instance = new Instance()
	await instance.init({ host: '127.0.0.1', port: fake.port })
	await wait(150)
	assert.strictEqual(instance.statuses.at(-1), 'ok')
	assert.strictEqual(instance.variables.cue_name, 'Intro')
	assert.strictEqual(instance.variables.next_cue, 'Talk')
	assert.strictEqual(instance.feedbacks.playing.callback(), false)
	assert.strictEqual(instance.feedbacks.disconnected.callback(), false)
	assert.match(instance.presets.go.style.text, /\$\(cuedeck:cue_name\)/)

	await instance.actions.next_cue.callback()
	await wait(80) // let the split STATE line from NEXT finish first
	await instance.actions.go.callback()
	await instance.actions.previous_cue.callback()
	await instance.actions.stop.callback()
	assert.strictEqual(instance.feedbacks.paused.callback(), false)
	await instance.actions.pause.callback()
	await wait(150)
	assert.deepStrictEqual(fake.received, ['NEXT', 'GO', 'PREV', 'STOP', 'PAUSE'])
	assert.strictEqual(instance.feedbacks.paused.callback(), true)
	assert.strictEqual(instance.variables.paused, 'yes')
	assert.strictEqual(instance.presets.stop.steps[0].down[0].actionId, 'stop')
	assert.strictEqual(instance.variables.cue_number, '2')
	assert.strictEqual(instance.variables.previous_cue, 'Intro')
	assert.strictEqual(instance.feedbacks.playing.callback(), true)

	await instance.configUpdated({ host: '', port: fake.port })
	assert.strictEqual(instance.statuses.at(-1), 'bad_config')
	assert.strictEqual(instance.feedbacks.disconnected.callback(), true)

	await instance.destroy()
	fake.server.close()
})
