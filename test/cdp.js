'use strict';

// Just enough of the Chrome DevTools Protocol to drive a page from node:test with
// no dependencies: Chrome's --remote-debugging-port and Node's built-in WebSocket.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** Starts headless Chrome. Resolves with `newPage()` and `close()`. */
async function launch(chrome) {
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'juliet-chrome-'));
	const proc = spawn(chrome, [
		'--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
		'--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
	], { stdio: ['ignore', 'ignore', 'pipe'] });

	const endpoint = await new Promise((resolve, reject) => {
		let err = '';
		const timer = setTimeout(() => reject(new Error(`Chrome never opened DevTools:\n${err}`)), 30_000);
		proc.stderr.on('data', (chunk) => {
			err += chunk;
			const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
			if (m) { clearTimeout(timer); resolve(m[1]); }
		});
		proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Chrome exited (${code}):\n${err}`)); });
	});

	const socket = new WebSocket(endpoint);
	await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('no DevTools socket')); });

	let nextId = 1;
	const pending = new Map();
	const listeners = [];
	// a socket that closes (Chrome quitting) fails every call still waiting, instead of hanging it
	socket.onclose = () => {
		for (const { reject } of pending.values()) reject(new Error('DevTools socket closed'));
		pending.clear();
	};

	socket.onmessage = (event) => {
		const msg = JSON.parse(event.data);
		if (msg.id && pending.has(msg.id)) {
			const { resolve, reject } = pending.get(msg.id);
			pending.delete(msg.id);
			if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
			else resolve(msg.result);
		} else if (msg.method) {
			for (const listener of listeners) listener(msg);
		}
	};

	function send(method, params = {}, sessionId) {
		const id = nextId++;
		socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
		return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
	}

	async function newPage() {
		const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
		const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
		const page = {
			send: (method, params) => send(method, params, sessionId),

			on(method, fn) {
				listeners.push((msg) => { if (msg.sessionId === sessionId && msg.method === method) fn(msg.params); });
			},

			/** The value of `expression` in the page; a thrown error rejects with its message. */
			async evaluate(expression) {
				const { result, exceptionDetails } = await page.send('Runtime.evaluate', {
					expression, awaitPromise: true, returnByValue: true,
				});
				if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
				return result.value;
			},

			/** Polls until `expression` is truthy in the page. */
			async waitFor(expression, timeoutMs = 10_000) {
				const deadline = Date.now() + timeoutMs;
				for (;;) {
					if (await page.evaluate(expression).catch(() => false)) return;
					if (Date.now() > deadline) throw new Error(`timed out waiting for ${expression}`);
					await new Promise((r) => setTimeout(r, 100));
				}
			},

			async screenshot(file) {
				const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
				fs.mkdirSync(path.dirname(file), { recursive: true });
				fs.writeFileSync(file, Buffer.from(data, 'base64'));
			},
		};
		return page;
	}

	/** Quits Chrome: politely first, then by signal if it hasn't gone within 5 s. */
	async function close() {
		const exited = new Promise((resolve) => {
			if (proc.exitCode !== null || proc.signalCode !== null) resolve();
			else proc.once('exit', resolve);
		});
		send('Browser.close').catch(() => {}); // Chrome may quit before it answers
		const timer = setTimeout(() => proc.kill('SIGKILL'), 5_000);
		await exited;
		clearTimeout(timer);
		socket.close();
		fs.rmSync(profile, { recursive: true, force: true });
	}

	return { newPage, close };
}

module.exports = { launch };
