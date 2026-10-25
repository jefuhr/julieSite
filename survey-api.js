'use strict';

/**
 * POST /_api/survey: answers from the crew survey (survey/index.html).
 *
 * One JSON submission in, one file out: <answers folder>/<arrival>-<receipt>.json,
 * mode 0600, written atomically. The file keeps the answers, the arrival time and
 * the approval the page showed. It keeps nothing about the sender (no address, no
 * user agent) and not the link code.
 *
 * The survey is closed (503) unless both of these are set; the systemd unit sets them:
 *   SURVEY_LINK_CODE   the code the survey link carries after its #. It lives in
 *                      /etc/juliet-landing/survey.env on the box, never in git.
 *   STATE_DIRECTORY    systemd's StateDirectory; answers go in its survey/ folder.
 *                      SURVEY_DIR overrides it (tests, local runs).
 * Optional: SURVEY_MAX_FILES (default 500), SURVEY_RATE_PER_MINUTE (default 20, all
 * senders together; nginx also limits each address).
 */

const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');
const Q = require('./survey/questions.js');

const BODY_TIMEOUT_MS = 15_000;
const DISCARD_LIMIT = 1024 * 1024; // read and drop at most this much of a refused body
const MAX_FILES = Number(process.env.SURVEY_MAX_FILES || 500);
const RATE_PER_MINUTE = Number(process.env.SURVEY_RATE_PER_MINUTE || 20);

/* ------------------------------------------------------------ configuration */

function answersFolder() {
	if (process.env.SURVEY_DIR) return process.env.SURVEY_DIR;
	// systemd joins several StateDirectory= paths with ':'; the unit sets one
	const state = (process.env.STATE_DIRECTORY || '').split(':')[0];
	return state ? path.join(state, 'survey') : null;
}

const linkCode = () => process.env.SURVEY_LINK_CODE || '';

function codeMatches(given) {
	const digest = (text) => crypto.createHash('sha256').update(String(text)).digest();
	return typeof given === 'string' && crypto.timingSafeEqual(digest(given), digest(linkCode()));
}

/* --------------------------------------------------------------- rate limit */

const recent = []; // times of recent submissions, oldest first

/** Seconds to wait before the next submission is allowed, or 0 to go ahead (and count it). */
function rateLimited(now = Date.now()) {
	while (recent.length && now - recent[0] >= 60_000) recent.shift();
	if (recent.length >= RATE_PER_MINUTE) return Math.max(1, Math.ceil((recent[0] + 60_000 - now) / 1000));
	recent.push(now);
	return 0;
}

/* --------------------------------------------------------------- validation */

const ITEMS = new Map(Q.SECTIONS.flatMap((section) => section.items.map((item) => [item.id, item])));
const LANDING_IDS = new Set(Q.SECTIONS.filter((section) => section.landing).flatMap((s) => s.items.map((i) => i.id)));
const VARIANTS = { river: 't-class', 'rockaway-deep-draft': 't-class', 'k-class': 'k-class', unknown: null };
const ROW_EXTRAS = new Set(['q', 'label', 'about']);
const TOP_LEVEL = new Set(['survey', 'code', 'website', 'completedLocalDate', 'respondent', 'boat', 'conditions',
	'answers', 'tables', 'landings', 'consent']);
const REQUIRED = [...TOP_LEVEL].filter((key) => key !== 'website');

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const values = (options) => options.map((option) => option.value);

class Invalid extends Error {}

function check(condition, message) {
	if (!condition) throw new Invalid(message);
}

function onlyKeys(object, allowed, where) {
	for (const key of Object.keys(object)) check(allowed.has(key), `${where} has an unknown field "${key}"`);
}

function checkText(value, max, where) {
	check(typeof value === 'string', `${where} should be text`);
	check(value.length <= max, `${where} is longer than ${max} characters`);
}

function checkDate(value, where) {
	check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), `${where} should look like 2026-10-25`);
	const date = new Date(`${value}T00:00:00Z`);
	check(!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value, `${where} isn't on the calendar`);
}

/** One answer to a number, choice or text question. */
function checkAnswer(item, answer, where) {
	check(isObject(answer), `${where} should be an object`);
	onlyKeys(answer, new Set(['value', 'unit', 'about', 'tolerance', 'note']), where);
	if (item.kind === 'number') {
		check(isNumber(answer.value) && answer.value >= 0 && answer.value <= 1e6, `${where}.value should be a number`);
		check(item.units.includes(answer.unit), `${where}.unit should be one of ${item.units.join(', ')}`);
		if ('tolerance' in answer) check(isNumber(answer.tolerance) && answer.tolerance >= 0 && answer.tolerance <= 1e6, `${where}.tolerance should be a number`);
	} else if (item.kind === 'choice') {
		check(answer.unit === 'text', `${where}.unit should be "text"`);
		check(values(item.options).includes(answer.value), `${where}.value should be one of ${values(item.options).join(', ')}`);
		check(!('tolerance' in answer), `${where} can't have a tolerance`);
	} else {
		check(answer.unit === 'text', `${where}.unit should be "text"`);
		checkText(answer.value, Q.LIMITS.text, `${where}.value`);
		check(answer.value.trim().length > 0, `${where}.value is empty`);
		check(!('tolerance' in answer), `${where} can't have a tolerance`);
	}
	if ('about' in answer) check(typeof answer.about === 'boolean', `${where}.about should be true or false`);
	if ('note' in answer) checkText(answer.note, Q.LIMITS.note, `${where}.note`);
}

function checkRow(tableName, table, row, where) {
	check(isObject(row), `${where} should be an object`);
	onlyKeys(row, new Set([...Object.keys(table.columns), ...ROW_EXTRAS]), where);
	check(table.questions.includes(row.q), `${where}.q should be one of ${table.questions.join(', ')}`);
	if ('label' in row) checkText(row.label, Q.LIMITS.label, `${where}.label`);
	if ('about' in row) check(typeof row.about === 'boolean', `${where}.about should be true or false`);
	for (const [name, column] of Object.entries(table.columns)) {
		if (!(name in row)) continue;
		const value = row[name];
		const at = `${where}.${name}`;
		if (column.type === 'number') check(isNumber(value) && value >= column.min && value <= column.max, `${at} should be a number from ${column.min} to ${column.max}`);
		else if (column.type === 'choice') check(column.options.includes(value), `${at} should be one of ${column.options.join(', ')}`);
		else checkText(value, column.max, at);
	}
}

/** Throws Invalid, naming the first problem, unless `s` is a well-formed submission. */
function validate(s) {
	check(isObject(s), 'the answers should be a JSON object');
	onlyKeys(s, TOP_LEVEL, 'the submission');
	for (const key of REQUIRED) check(key in s, `the submission is missing "${key}"`);
	check(s.survey === Q.VERSION, `this server takes ${Q.VERSION} answers`);
	checkDate(s.completedLocalDate, 'completedLocalDate');

	check(isObject(s.respondent), 'respondent should be an object');
	onlyKeys(s.respondent, new Set(['role', 'experience']), 'respondent');
	check(values(Q.ROLES).includes(s.respondent.role), `respondent.role should be one of ${values(Q.ROLES).join(', ')}`);
	if ('experience' in s.respondent) checkText(s.respondent.experience, Q.LIMITS.experience, 'respondent.experience');

	check(isObject(s.boat), 'boat should be an object');
	onlyKeys(s.boat, new Set(['vesselClass', 'variant', 'scope']), 'boat');
	check(['t-class', 'k-class'].includes(s.boat.vesselClass), 'boat.vesselClass should be t-class or k-class');
	check(s.boat.variant in VARIANTS, `boat.variant should be one of ${Object.keys(VARIANTS).join(', ')}`);
	check(VARIANTS[s.boat.variant] === null || VARIANTS[s.boat.variant] === s.boat.vesselClass, 'boat.variant belongs to the other class');
	check([...values(Q.SCOPES), 'unknown'].includes(s.boat.scope), 'boat.scope should be class, one-boat or unknown');

	check(isObject(s.conditions), 'conditions should be an object');
	onlyKeys(s.conditions, new Set(['load', 'windKn', 'current', 'depth']), 'conditions');
	for (const name of ['load', 'current', 'depth']) {
		check(values(Q.CONDITIONS[name]).includes(s.conditions[name]), `conditions.${name} should be one of ${values(Q.CONDITIONS[name]).join(', ')}`);
	}
	check(s.conditions.windKn === null || (isNumber(s.conditions.windKn) && s.conditions.windKn >= 0 && s.conditions.windKn <= 100), 'conditions.windKn should be a number or null');

	check(isObject(s.answers), 'answers should be an object');
	for (const [id, answer] of Object.entries(s.answers)) {
		const item = ITEMS.get(id);
		check(item && item.kind !== 'rows' && !LANDING_IDS.has(id), `answers has an unknown question "${id}"`);
		checkAnswer(item, answer, `answers.${id}`);
	}

	check(isObject(s.tables), 'tables should be an object');
	for (const [name, rows] of Object.entries(s.tables)) {
		const table = Q.TABLES[name];
		check(table, `tables has an unknown table "${name}"`);
		check(Array.isArray(rows), `tables.${name} should be a list`);
		const perQuestion = {};
		rows.forEach((row, index) => {
			checkRow(name, table, row, `tables.${name}[${index}]`);
			perQuestion[row.q] = (perQuestion[row.q] || 0) + 1;
			check(perQuestion[row.q] <= Q.LIMITS.rowsPerQuestion, `${row.q} has more than ${Q.LIMITS.rowsPerQuestion} rows`);
		});
	}

	check(Array.isArray(s.landings) && s.landings.length <= Q.LIMITS.landings, `landings should be a list of at most ${Q.LIMITS.landings}`);
	s.landings.forEach((landing, index) => {
		const where = `landings[${index}]`;
		check(isObject(landing), `${where} should be an object`);
		onlyKeys(landing, new Set(['type', 'label', 'answers']), where);
		check(values(Q.LANDING_TYPES).includes(landing.type), `${where}.type should be one of ${values(Q.LANDING_TYPES).join(', ')}`);
		if ('label' in landing) checkText(landing.label, Q.LIMITS.label, `${where}.label`);
		check(isObject(landing.answers), `${where}.answers should be an object`);
		for (const [id, answer] of Object.entries(landing.answers)) {
			check(LANDING_IDS.has(id), `${where}.answers has an unknown question "${id}"`);
			checkAnswer(ITEMS.get(id), answer, `${where}.answers.${id}`);
		}
	});

	check(isObject(s.consent), 'consent should be an object');
	onlyKeys(s.consent, new Set(['respondentAgreed']), 'consent');
	check(s.consent.respondentAgreed === true, 'the answers can only be kept with your agreement');
}

/* ----------------------------------------------------------------- the body */

function httpError(status, message) {
	return Object.assign(new Error(message), { status });
}

/** The request body as text, refusing more than `limit` bytes or a body that never finishes. */
function readBody(req, limit) {
	return new Promise((resolve, reject) => {
		if (Number(req.headers['content-length']) > limit) return reject(httpError(413, 'too large'));
		const chunks = [];
		let size = 0;
		let done = false;
		const finish = (err, body) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			if (err) reject(err);
			else resolve(body);
		};
		const timer = setTimeout(() => finish(httpError(408, 'too slow')), BODY_TIMEOUT_MS);
		req.on('data', (chunk) => {
			size += chunk.length;
			if (size > limit) finish(httpError(413, 'too large'));
			else if (!done) chunks.push(chunk);
		});
		req.on('end', () => finish(null, Buffer.concat(chunks).toString('utf8')));
		req.on('error', finish);
	});
}

/**
 * Reads and drops what's left of a refused body before answering, so the client
 * sees the answer instead of a reset connection. Gives up past DISCARD_LIMIT.
 */
function discard(req) {
	return new Promise((resolve) => {
		if (req.readableEnded) return resolve();
		let size = 0;
		const timer = setTimeout(done, BODY_TIMEOUT_MS);
		function done() { clearTimeout(timer); resolve(); }
		req.on('data', (chunk) => {
			size += chunk.length;
			if (size > DISCARD_LIMIT) { req.destroy(); done(); }
		});
		req.on('end', done);
		req.on('error', done);
		req.on('close', done);
		req.resume();
	});
}

/* -------------------------------------------------------------- the handler */

const MESSAGES = {
	closed: 'The survey is closed.',
	full: 'The survey is full for now. Please send your answers another way.',
	code: 'This link’s code doesn’t match. Ask for a fresh link.',
	type: 'The answers have to be sent as JSON.',
	size: 'The answers are too long to send in one go. Shorten the longest notes and try again.',
	slow: 'Too many answers arrived at once. Wait a minute and try again.',
	json: 'The answers did not arrive as valid JSON.',
};

function reply(res, status, body, headers = {}) {
	res.writeHead(status, {
		'content-type': 'application/json; charset=utf-8',
		'cache-control': 'no-store',
		'x-content-type-options': 'nosniff',
		...headers,
	});
	res.end(JSON.stringify(body));
}

async function refuse(req, res, status, error, headers) {
	await discard(req);
	reply(res, status, { ok: false, error }, headers);
}

async function handleSurvey(req, res) {
	if (req.method !== 'POST') {
		return refuse(req, res, 405, 'Answers are sent with POST.', { allow: 'POST' });
	}

	const folder = answersFolder();
	if (!linkCode() || !folder) return refuse(req, res, 503, MESSAGES.closed);

	const wait = rateLimited();
	if (wait) return refuse(req, res, 429, MESSAGES.slow, { 'retry-after': String(wait) });

	if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return refuse(req, res, 415, MESSAGES.type);

	let text;
	try {
		text = await readBody(req, Q.LIMITS.bodyBytes);
	} catch (err) {
		const status = err.status || 400;
		return refuse(req, res, status, status === 413 ? MESSAGES.size : 'The answers did not arrive in full.', { connection: 'close' });
	}

	let submission;
	try {
		submission = JSON.parse(text);
	} catch {
		return reply(res, 400, { ok: false, error: MESSAGES.json });
	}
	if (!isObject(submission)) return reply(res, 400, { ok: false, error: MESSAGES.json });
	if (!codeMatches(submission.code)) return reply(res, 403, { ok: false, error: MESSAGES.code });

	// the page never fills in "website"; something that did is a bot. Thank it and move on.
	const receipt = crypto.randomBytes(4).toString('hex');
	if (typeof submission.website === 'string' && submission.website !== '') {
		return reply(res, 201, { ok: true, receipt });
	}

	try {
		validate(submission);
	} catch (err) {
		if (err instanceof Invalid) return reply(res, 400, { ok: false, error: `Something in the answers didn’t fit: ${err.message}.` });
		throw err;
	}

	const stored = (await fsp.readdir(folder).catch(() => [])).filter((name) => name.endsWith('.json')).length;
	if (stored >= MAX_FILES) return reply(res, 503, { ok: false, error: MESSAGES.full });

	const receivedUtc = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
	const record = {
		survey: submission.survey,
		receipt,
		receivedUtc,
		approvalShown: Q.APPROVAL,
		completedLocalDate: submission.completedLocalDate,
		respondent: submission.respondent,
		boat: submission.boat,
		conditions: submission.conditions,
		answers: submission.answers,
		tables: submission.tables,
		landings: submission.landings,
		consent: submission.consent,
	};

	await fsp.mkdir(folder, { recursive: true, mode: 0o700 });
	const name = `${receivedUtc.replace(/:/g, '-')}-${receipt}.json`;
	const temp = path.join(folder, `.${name}.tmp`);
	await fsp.writeFile(temp, JSON.stringify(record, null, '\t') + '\n', { mode: 0o600, flag: 'wx' });
	await fsp.rename(temp, path.join(folder, name));
	console.log(`📋  survey answers ${receipt} kept`);

	return reply(res, 201, { ok: true, receipt });
}

module.exports = { handleSurvey, validate };
