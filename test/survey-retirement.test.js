'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { ROOT, startServer, request } = require('./helpers');

// The tracked fixture is a made-up submission, not a real response.
const CODE = 'test-retirement-code';
const sample = JSON.stringify({ ...require('./fixtures/survey-sample.json'), code: CODE });

describe('retired crew survey', () => {
	let server;
	let dir;

	before(async () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'juliet-retirement-'));
		server = await startServer({ env: {
			SURVEY_DIR: path.join(dir, 'survey'), STATE_DIRECTORY: dir,
			SURVEY_LINK_CODE: CODE, SURVEY_RATE_PER_MINUTE: '1000',
		} });
	});

	after(() => {
		server?.stop();
		// This directory was freshly created for this test only.
		if (dir) fs.rmSync(dir, { recursive: true, force: true });
	});

	it('does not serve the page or any old survey asset', async () => {
		for (const route of ['/survey', '/survey/', '/survey/index.html', '/survey/survey.js',
			'/survey/questions.js', '/survey/survey.css', '/%73urvey/', '/survey/?old=1']) {
			for (const method of ['GET', 'HEAD']) {
				const res = await request(server.port, route, { method });
				assert.equal(res.status, 404, method + ' ' + route);
				if (method === 'GET') assert.match(res.body, /missed the boat/);
			}
		}
	});

	it('refuses even a formerly valid submission without creating storage', async () => {
		const res = await request(server.port, '/_api/survey', {
			method: 'POST', body: sample, headers: {
				'content-type': 'application/json', 'content-length': Buffer.byteLength(sample),
			},
		});
		assert.deepEqual(fs.readdirSync(dir), [], 'the retired API created storage');
		assert.equal(res.status, 404);
	});

	it('refuses standard methods, empty, malformed and oversized payloads', async () => {
		for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE']) {
			for (const body of ['', '{bad json', 'x'.repeat(70 * 1024)]) {
				const res = await request(server.port, '/_api/survey?old=1', {
					method, body, headers: {
						'content-type': 'application/json', 'content-length': Buffer.byteLength(body),
					},
				});
				assert.equal(res.status, 404, method);
			}
		}
		for (const target of ['/_api/survey/', '/_api/survey/old']) {
			assert.equal((await request(server.port, target, { method: 'POST', body: sample })).status, 404);
		}
		assert.deepEqual(fs.readdirSync(dir), []);
	});

	it('rejects before a body is sent, even with Expect: 100-continue', async () => {
		const result = await new Promise((resolve, reject) => {
			const req = http.request({
				host: '127.0.0.1', port: server.port, path: '/_api/survey', method: 'POST',
				headers: { expect: '100-continue', 'content-type': 'application/json', 'content-length': 100 },
			}, (res) => {
				res.resume();
				res.on('end', () => { resolve(res.statusCode); req.destroy(); });
			});
			req.on('continue', () => { reject(new Error('server invited the body')); req.destroy(); });
			req.on('error', reject);
			req.setTimeout(1500, () => req.destroy(new Error('server waited for the body')));
			req.flushHeaders();
		});
		assert.equal(result, 404);
		assert.deepEqual(fs.readdirSync(dir), []);
	});

	it('leaves normal public pages, gallery and crawler files available without survey links', async () => {
		for (const route of ['/', '/blog/', '/posts.json', '/robots.txt', '/sitemap.xml', '/llms.txt']) {
			const res = await request(server.port, route);
			assert.equal(res.status, 200, route);
			assert.doesNotMatch(res.body, /\/(?:_api\/)?survey(?:[\/#?"'<\s]|$)/i, route);
			if (route === '/') assert.match(res.body, /id="photos"/);
		}
		for (const route of ['/images/IMG_3738.JPG', '/images/og-card.png']) {
			assert.equal((await request(server.port, route)).status, 200);
		}
	});

	it('removes the survey source and endpoint from the deployed code', () => {
		assert.ok(!fs.existsSync(path.join(ROOT, 'survey/index.html')));
		assert.ok(!fs.existsSync(path.join(ROOT, 'survey-api.js')));
	});

	it('makes nginx refuse retired routes directly without proxying or logging them', () => {
		const conf = fs.readFileSync(path.join(ROOT, 'deploy/nginx-juliet.nyc.conf'), 'utf8');
		for (const location of ['location = /survey ', 'location ^~ /survey/ ',
			'location = /_api/survey ', 'location ^~ /_api/survey/ ']) {
			const at = conf.indexOf(location);
			assert.ok(at >= 0, location);
			const block = conf.slice(at, conf.indexOf('}', at));
			assert.match(block, /return 404;/);
			assert.match(block, /access_log off;/);
			assert.doesNotMatch(block, /proxy_pass/);
		}
		assert.doesNotMatch(conf, /zone=survey/);
	});

	it('deploys only tracked site files, not local or server survey data', () => {
		const deploy = fs.readFileSync(path.join(ROOT, 'deploy/deploy.sh'), 'utf8');
		const archive = /^(git -C "\$REPO_ROOT" ls-files -z[^\n]*\n\s*\| tar [^\n]*?) \| "\$\{SSH\[@\]\}" "tar -C \$APP_DIR -xzf -"$/m.exec(deploy);
		assert.ok(archive, 'deploy must use a tracked site allowlist and non-deleting tar extraction');
		const tar = execFileSync('bash', ['-euo', 'pipefail', '-c', archive[1]], {
			env: { ...process.env, REPO_ROOT: ROOT },
		});
		const files = execFileSync('tar', ['-tzf', '-'], { input: tar }).toString().trim().split('\n');
		assert.ok(files.includes('server.js'));
		assert.ok(files.includes('index.html'));
		assert.ok(files.includes('images/og-card.png'));
		assert.ok(files.every((file) => /^(?:server\.js|package\.json|index\.html|posts\.json|projects\.json|robots\.txt|sitemap\.xml|llms\.txt|(?:blog|css|js|images)\/.+)$/.test(file)));

		// Exercise the actual non-deleting extraction against synthetic retained
		// files, both inside the app tree and in a separate state directory.
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'juliet-deploy-retention-'));
		try {
			const app = path.join(root, 'app');
			const retained = ['app/survey/response.json', 'app/images/backup.sqlite',
				'app/artifacts/survey/response.json', 'state/survey/response.json'];
			for (const relative of retained) {
				const file = path.join(root, relative);
				fs.mkdirSync(path.dirname(file), { recursive: true });
				fs.writeFileSync(file, 'synthetic retained file', { mode: 0o600 });
			}
			const before = retained.map((file) => fs.statSync(path.join(root, file)));
			execFileSync('tar', ['-C', app, '-xzf', '-'], { input: tar });
			for (const [i, relative] of retained.entries()) {
				const after = fs.statSync(path.join(root, relative));
				for (const key of ['ino', 'size', 'mode', 'mtimeMs']) {
					assert.equal(after[key], before[i][key], relative + ': ' + key);
				}
			}
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it('does not ask systemd to manage stored survey data or read the link code', () => {
		const unit = fs.readFileSync(path.join(ROOT, 'deploy/juliet-landing.service'), 'utf8');
		assert.doesNotMatch(unit, /^StateDirectory(?:Mode)?=|^EnvironmentFile=.*survey/m);
	});
});
