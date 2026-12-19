// Bitfocus Companion module for CueDeck: GO, Stop, Pause, Previous Cue, Next Cue.
// Uses @companion-module/base 1.x (runEntrypoint API), see CLAUDE.md.

const { InstanceBase, InstanceStatus, runEntrypoint, combineRgb } = require('@companion-module/base')
const { CueDeckConnection } = require('./lib/connection')

const EMPTY_STATE = { number: 0, name: '', previous: '', next: '', playing: '', paused: false, count: 0 }

class CueDeckInstance extends InstanceBase {
	async init(config) {
		this.config = config
		this.state = { ...EMPTY_STATE }
		this.connection = null

		this.initActions()
		this.initFeedbacks()
		this.initVariables()
		this.initPresets()
		this.connect()
	}

	async destroy() {
		if (this.connection) this.connection.destroy()
		this.connection = null
	}

	async configUpdated(config) {
		this.config = config
		this.connect()
	}

	getConfigFields() {
		return [
			{
				type: 'static-text',
				id: 'info',
				width: 12,
				label: 'Setup',
				value:
					'In CueDeck turn on Settings › Remote › Allow remote control. Use 127.0.0.1 if Companion runs on the same Mac as CueDeck.',
			},
			{
				type: 'textinput',
				id: 'host',
				label: 'CueDeck IP or host name',
				width: 8,
				default: '127.0.0.1',
			},
			{
				type: 'number',
				id: 'port',
				label: 'Port',
				width: 4,
				default: 4710,
				min: 1,
				max: 65535,
			},
		]
	}

	connect() {
		if (this.connection) this.connection.destroy()
		this.connection = null
		this.applyState({ ...EMPTY_STATE })

		const host = (this.config.host || '').trim()
		const port = Number(this.config.port) || 4710
		if (!host) {
			this.updateStatus(InstanceStatus.BadConfig, 'Enter the IP of the CueDeck Mac')
			return
		}

		this.updateStatus(InstanceStatus.Connecting)
		const connection = new CueDeckConnection(host, port)
		this.connection = connection
		connection.on('status', (connected, message) => {
			if (connection !== this.connection) return
			if (connected) {
				this.updateStatus(InstanceStatus.Ok)
			} else {
				this.updateStatus(InstanceStatus.ConnectionFailure, message)
				this.applyState({ ...EMPTY_STATE })
			}
			this.checkFeedbacks('disconnected')
		})
		connection.on('state', (state) => {
			if (connection !== this.connection) return
			this.applyState({ ...EMPTY_STATE, ...state })
		})
		connection.on('remoteError', (text) => this.log('warn', `CueDeck: ${text}`))
		connection.start()
	}

	send(command) {
		if (!this.connection || !this.connection.send(command)) {
			this.log('warn', `Not connected to CueDeck, ${command} not sent`)
		}
	}

	applyState(state) {
		this.state = state
		this.setVariableValues({
			cue_number: state.number ? String(state.number) : '',
			cue_name: state.name,
			previous_cue: state.previous,
			next_cue: state.next,
			playing: state.playing,
			cue_count: String(state.count),
			paused: state.paused ? 'yes' : 'no',
		})
		this.checkFeedbacks('playing', 'paused')
	}

	initActions() {
		this.setActionDefinitions({
			go: {
				name: 'GO (play the selected cue, like Space)',
				options: [],
				callback: () => this.send('GO'),
			},
			stop: {
				name: 'Stop (all cues with fade, like Esc)',
				options: [],
				callback: () => this.send('STOP'),
			},
			pause: {
				name: 'Pause / Resume (all cues, like P)',
				options: [],
				callback: () => this.send('PAUSE'),
			},
			previous_cue: {
				name: 'Previous Cue (select only)',
				options: [],
				callback: () => this.send('PREV'),
			},
			next_cue: {
				name: 'Next Cue (select only)',
				options: [],
				callback: () => this.send('NEXT'),
			},
		})
	}

	initFeedbacks() {
		this.setFeedbackDefinitions({
			playing: {
				type: 'boolean',
				name: 'A cue is playing',
				defaultStyle: { bgcolor: combineRgb(0, 140, 0), color: combineRgb(255, 255, 255) },
				options: [],
				callback: () => this.state.playing !== '',
			},
			paused: {
				type: 'boolean',
				name: 'Cues are paused',
				defaultStyle: { bgcolor: combineRgb(200, 140, 0), color: combineRgb(0, 0, 0) },
				options: [],
				callback: () => !!this.state.paused,
			},
			disconnected: {
				type: 'boolean',
				name: 'Not connected to CueDeck',
				defaultStyle: { bgcolor: combineRgb(150, 0, 0), color: combineRgb(255, 255, 255) },
				options: [],
				callback: () => !(this.connection && this.connection.connected),
			},
		})
	}

	initVariables() {
		this.setVariableDefinitions([
			{ variableId: 'cue_number', name: 'Selected cue: number in the list' },
			{ variableId: 'cue_name', name: 'Selected cue: name (GO plays it)' },
			{ variableId: 'previous_cue', name: 'Previous cue that waits for GO' },
			{ variableId: 'next_cue', name: 'Next cue that waits for GO' },
			{ variableId: 'playing', name: 'Playing cues' },
			{ variableId: 'cue_count', name: 'Number of cues' },
			{ variableId: 'paused', name: 'Paused (yes / no)' },
		])
	}

	initPresets() {
		const white = combineRgb(255, 255, 255)
		const v = (name) => `$(${this.label}:${name})`
		const offline = { feedbackId: 'disconnected', options: {}, style: { bgcolor: combineRgb(150, 0, 0) } }
		const button = (name, text, bgcolor, actionId, feedbacks = []) => ({
			type: 'button',
			category: 'CueDeck',
			name,
			style: { text, size: 'auto', color: white, bgcolor },
			steps: [{ down: [{ actionId, options: {} }], up: [] }],
			feedbacks: [...feedbacks, offline],
		})
		this.setPresetDefinitions({
			go: button('GO', `GO\n${v('cue_name')}`, combineRgb(0, 90, 0), 'go', [
				{ feedbackId: 'playing', options: {}, style: { bgcolor: combineRgb(0, 170, 0) } },
			]),
			stop: button('Stop', 'STOP', combineRgb(90, 0, 0), 'stop', [
				{ feedbackId: 'playing', options: {}, style: { bgcolor: combineRgb(200, 0, 0) } },
			]),
			pause: button('Pause', 'PAUSE', combineRgb(80, 60, 0), 'pause', [
				{ feedbackId: 'paused', options: {}, style: { bgcolor: combineRgb(220, 160, 0), color: combineRgb(0, 0, 0) } },
			]),
			previous_cue: button('Previous Cue', `◀ PREV\n${v('previous_cue')}`, combineRgb(40, 40, 40), 'previous_cue'),
			next_cue: button('Next Cue', `NEXT ▶\n${v('next_cue')}`, combineRgb(40, 40, 40), 'next_cue'),
		})
	}
}

runEntrypoint(CueDeckInstance, [])
