// TCP connection to CueDeck's remote control (CueDeck › Settings › Remote).
// Plain Node, no Companion dependency, so it can be tested on its own
// (test/connection.test.js).
//
// Protocol (see Sources/CueDeck/RemoteControl.swift): text lines ending in "\n".
//   to CueDeck:   GO | PREV | NEXT | STATE
//   from CueDeck: STATE {json} | ERROR <text>

const net = require('node:net')
const { EventEmitter } = require('node:events')

class CueDeckConnection extends EventEmitter {
	/**
	 * Events: 'status' (connected: boolean, message: string),
	 *         'state' (object), 'remoteError' (text)
	 */
	constructor(host, port, { reconnectMs = 2000 } = {}) {
		super()
		this.host = host
		this.port = port
		this.reconnectMs = reconnectMs
		this.socket = null
		this.buffer = ''
		this.connected = false
		this.destroyed = false
		this.retryTimer = null
	}

	start() {
		this.#connect()
	}

	destroy() {
		this.destroyed = true
		clearTimeout(this.retryTimer)
		if (this.socket) this.socket.destroy()
		this.socket = null
		this.connected = false
	}

	/** Sends a command; false when not connected. */
	send(command) {
		if (!this.connected || !this.socket) return false
		this.socket.write(command + '\n')
		return true
	}

	#connect() {
		if (this.destroyed) return
		this.buffer = ''
		const socket = net.createConnection({ host: this.host, port: this.port })
		this.socket = socket
		socket.setNoDelay(true)
		socket.setKeepAlive(true, 5000)
		socket.setEncoding('utf8')

		socket.on('connect', () => {
			if (socket !== this.socket) return
			this.connected = true
			this.emit('status', true, 'Connected')
		})
		socket.on('data', (chunk) => {
			if (socket !== this.socket) return
			this.#handle(chunk)
		})
		socket.on('error', (err) => {
			if (socket !== this.socket) return
			this.emit('status', false, err.message)
		})
		socket.on('close', () => {
			if (socket !== this.socket) return
			const was = this.connected
			this.connected = false
			this.socket = null
			if (was) this.emit('status', false, 'Connection closed')
			if (!this.destroyed) {
				clearTimeout(this.retryTimer)
				this.retryTimer = setTimeout(() => this.#connect(), this.reconnectMs)
			}
		})
	}

	#handle(chunk) {
		this.buffer += chunk
		let i
		while ((i = this.buffer.indexOf('\n')) >= 0) {
			const line = this.buffer.slice(0, i).trim()
			this.buffer = this.buffer.slice(i + 1)
			if (line.startsWith('STATE ')) {
				try {
					this.emit('state', JSON.parse(line.slice(6)))
				} catch {
					// ignore a broken line, the next state comes soon
				}
			} else if (line.startsWith('ERROR')) {
				this.emit('remoteError', line.slice(5).trim())
			}
		}
		if (this.buffer.length > 100000) this.buffer = ''
	}
}

module.exports = { CueDeckConnection }
