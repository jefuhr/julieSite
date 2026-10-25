'use strict';

// The crew survey's answers endpoint, POST /_api/survey (see survey-api.js).
// Each test server gets its own empty answers folder and link code, the way
// systemd gives the real one StateDirectory and /etc/juliet-landing/survey.env.
// test/fixtures/survey-sample.json is a made-up, complete submission.

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, request } = require('./helpers');

const CODE = 'test-link-code-7';
const SAMPLE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'survey-sample.json'), 'utf8'));

/** A fresh copy of the sample with the link code filled in, for one test to change. */
function sample() {
	return { ...structuredClone(SAMPLE), code: CODE };
}

function post(port, body, { contentType = 'application/json' } = {}) {
	const payload = typeof body === 'string' ? body : JSON.stringify(body);
	return request(port, '/_api/survey', {
		method: 'POST',
		headers: { 'content-type': contentType, 'content-length': Buffer.byteLength(payload) },
		body: payload,
	});
}

function tempDir() {
	return fs.mkdtempSync(path.join(os.tmpdir(), 'juliet-survey-'));
}

const answerFiles = (dir) => fs.readdirSync(dir).filter((name) => name.endsWith('.json'));

describe('survey answers', () => {
	let server;
	let dir;
	before(async () => {
		dir = tempDir();
		// a high rate limit: this block sends more answers in a minute than the box ever should
		server = await startServer({ env: { SURVEY_DIR: dir, SURVEY_LINK_CODE: CODE, SURVEY_RATE_PER_MINUTE: '1000' } });
	});
	after(() => server.stop());

	it('stores a complete submission and answers 201 with a receipt', async () => {
		const before = answerFiles(dir).length;
		const res = await post(server.port, sample());
		assert.equal(res.status, 201, res.body);
		const body = JSON.parse(res.body);
		assert.equal(body.ok, true);
		assert.match(body.receipt, /^[0-9a-f]{8}$/);
		const files = answerFiles(dir);
		assert.equal(files.length, before + 1);
		assert.ok(files.some((name) => name.includes(body.receipt)), 'the receipt should name the stored file');
	});

	it('keeps the answers and the arrival time, and nothing that identifies the sender', async () => {
		const res = await post(server.port, sample());
		const { receipt } = JSON.parse(res.body);
		const file = path.join(dir, answerFiles(dir).find((name) => name.includes(receipt)));

		assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'answers should be readable by the service user only');
		const text = fs.readFileSync(file, 'utf8');
		const stored = JSON.parse(text);
		assert.equal(stored.survey, 'wheelhouse-numbers/1');
		assert.equal(stored.receipt, receipt);
		assert.match(stored.receivedUtc, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
		assert.deepEqual(stored.approvalShown, { role: 'port-captain', date: '2026-10-24' });
		assert.deepEqual(stored.answers, SAMPLE.answers);
		assert.deepEqual(stored.tables, SAMPLE.tables);
		assert.deepEqual(stored.landings, SAMPLE.landings);
		assert.deepEqual(stored.respondent, SAMPLE.respondent);
		assert.ok(!('code' in stored) && !text.includes(CODE), 'the link code must not be stored');
		assert.ok(!('website' in stored), 'the spam trap field must not be stored');
		assert.ok(!text.includes('127.0.0.1'), 'no address may be stored');
		assert.doesNotMatch(text, /user-?agent/i);
	});

	it('refuses a wrong link code without storing anything', async () => {
		const before = answerFiles(dir).length;
		const res = await post(server.port, { ...sample(), code: 'not-the-code' });
		assert.equal(res.status, 403);
		assert.match(JSON.parse(res.body).error, /link/);
		assert.equal(answerFiles(dir).length, before);
	});

	it('pretends to take a filled-in spam trap, and stores nothing', async () => {
		const before = answerFiles(dir).length;
		const res = await post(server.port, { ...sample(), website: 'https://spam.example' });
		assert.equal(res.status, 201);
		assert.equal(answerFiles(dir).length, before);
	});

	const refused = [
		['broken JSON', () => '{"survey": ', 400],
		['a JSON array', () => '[]', 400],
		['another survey version', () => ({ ...sample(), survey: 'wheelhouse-numbers/0' }), 400],
		['an unknown top-level field', () => ({ ...sample(), extra: 1 }), 400],
		['no consent', () => ({ ...sample(), consent: { respondentAgreed: false } }), 400],
		['a role outside the list', () => ({ ...sample(), respondent: { role: 'admiral' } }), 400],
		['an unknown question', () => { const s = sample(); s.answers.Z9 = { value: 1, unit: 's' }; return s; }, 400],
		['a unit the question does not take', () => { const s = sample(); s.answers.E1.unit = 'kn'; return s; }, 400],
		['words where a number belongs', () => { const s = sample(); s.answers.E1.value = 'about 650'; return s; }, 400],
		['a choice outside the list', () => { const s = sample(); s.answers.E8.value = 'sideways'; return s; }, 400],
		['an unknown table column', () => { const s = sample(); s.tables.turning[0].colour = 'red'; return s; }, 400],
		['a table row from the wrong question', () => { const s = sample(); s.tables.turning[0].q = 'E2'; return s; }, 400],
		['too many rows', () => { const s = sample(); s.tables.turning = Array(13).fill(s.tables.turning[0]); return s; }, 400],
		['an unknown landing type', () => { const s = sample(); s.landings[0].type = 'helipad'; return s; }, 400],
		['an impossible date', () => ({ ...sample(), completedLocalDate: '2026-02-30' }), 400],
		['a very long answer', () => { const s = sample(); s.answers.C1.value = 'x'.repeat(2001); return s; }, 400],
	];

	for (const [what, body, status] of refused) {
		it(`refuses ${what} with ${status}, storing nothing`, async () => {
			const before = answerFiles(dir).length;
			const res = await post(server.port, body());
			assert.equal(res.status, status, res.body);
			assert.equal(JSON.parse(res.body).ok, false);
			assert.equal(answerFiles(dir).length, before);
		});
	}

	it('refuses anything but JSON with 415', async () => {
		const res = await post(server.port, JSON.stringify(sample()), { contentType: 'text/plain' });
		assert.equal(res.status, 415);
	});

	it('refuses a body over 64 KiB with 413 and stays up', async () => {
		const s = sample();
		s.respondent.experience = 'x'.repeat(70 * 1024);
		const res = await post(server.port, s);
		assert.equal(res.status, 413);
		assert.ok(server.alive(), `server died:\n${server.log()}`);
	});

	it('only takes POST', async () => {
		for (const method of ['GET', 'HEAD', 'PUT', 'DELETE']) {
			const res = await request(server.port, '/_api/survey', { method });
			assert.equal(res.status, 405, method);
			assert.equal(res.headers.allow, 'POST');
		}
	});

	it('still refuses POST everywhere else', async () => {
		const res = await request(server.port, '/survey/', { method: 'POST' });
		assert.equal(res.status, 405);
		assert.equal(res.headers.allow, 'GET, HEAD');
	});

	it('serves the survey page at /survey/, kept out of search engines', async () => {
		const page = await request(server.port, '/survey/');
		assert.equal(page.status, 200);
		assert.match(page.headers['content-type'], /^text\/html/);
		assert.match(page.body, /<meta name="robots" content="noindex, nofollow">/);
		assert.match(page.body, /<meta name="referrer" content="no-referrer">/);

		const bare = await request(server.port, '/survey');
		assert.equal(bare.status, 301);
		assert.equal(bare.headers.location, '/survey/');
	});

	it('serves the question list the page and the server share', async () => {
		const res = await request(server.port, '/survey/questions.js');
		assert.equal(res.status, 200);
		assert.match(res.headers['content-type'], /^text\/javascript/);
	});
});

describe('a closed survey', () => {
	it('refuses answers with 503 when no link code is set', async () => {
		const dir = tempDir();
		const server = await startServer({ env: { SURVEY_DIR: dir, SURVEY_LINK_CODE: '' } });
		try {
			const res = await post(server.port, { ...sample(), code: '' });
			assert.equal(res.status, 503);
			assert.match(JSON.parse(res.body).error, /closed/);
			assert.equal(answerFiles(dir).length, 0);
		} finally {
			server.stop();
		}
	});

	it('refuses answers with 503 when there is nowhere to keep them', async () => {
		const server = await startServer({ env: { SURVEY_DIR: '', STATE_DIRECTORY: '', SURVEY_LINK_CODE: CODE } });
		try {
			const res = await post(server.port, sample());
			assert.equal(res.status, 503);
		} finally {
			server.stop();
		}
	});
});

describe('limits', () => {
	it('stops taking answers once the folder holds SURVEY_MAX_FILES', async () => {
		const dir = tempDir();
		const server = await startServer({ env: { SURVEY_DIR: dir, SURVEY_LINK_CODE: CODE, SURVEY_MAX_FILES: '1' } });
		try {
			assert.equal((await post(server.port, sample())).status, 201);
			const full = await post(server.port, sample());
			assert.equal(full.status, 503);
			assert.match(JSON.parse(full.body).error, /full/);
			assert.equal(answerFiles(dir).length, 1);
		} finally {
			server.stop();
		}
	});

	it('slows down a burst with 429, whoever sends it', async () => {
		const dir = tempDir();
		const server = await startServer({ env: { SURVEY_DIR: dir, SURVEY_LINK_CODE: CODE, SURVEY_RATE_PER_MINUTE: '2' } });
		try {
			assert.equal((await post(server.port, sample())).status, 201);
			assert.equal((await post(server.port, sample())).status, 201);
			const third = await post(server.port, sample());
			assert.equal(third.status, 429);
			assert.ok(Number(third.headers['retry-after']) > 0, 'expected a Retry-After header');
			assert.equal(answerFiles(dir).length, 2);
		} finally {
			server.stop();
		}
	});

	it('keeps answers in StateDirectory/survey when systemd provides one', async () => {
		const state = tempDir();
		const server = await startServer({ env: { SURVEY_DIR: '', STATE_DIRECTORY: state, SURVEY_LINK_CODE: CODE } });
		try {
			assert.equal((await post(server.port, sample())).status, 201);
			assert.equal(answerFiles(path.join(state, 'survey')).length, 1);
			assert.equal(fs.statSync(path.join(state, 'survey')).mode & 0o777, 0o700);
		} finally {
			server.stop();
		}
	});
});
