'use strict';

// Fills in the crew survey on a phone-sized headless Chrome, sends it, and checks
// what the server stored. Skipped unless CHROME_BIN is set:
//
//   CHROME_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm test
//
// Leaves screenshots and the stored submission in artifacts/survey/ (gitignored,
// never deployed), as the record of the run.

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ROOT, startServer } = require('./helpers');
const { launch } = require('./cdp');

const CHROME = process.env.CHROME_BIN;
const CODE = 'e2e-link-code-3';
const ARTIFACTS = path.join(ROOT, 'artifacts', 'survey');

describe('the survey in a real browser', { skip: !CHROME && 'set CHROME_BIN to run the browser tests' }, () => {
	let server;
	let browser;
	let page;
	let dir;
	const problems = [];

	before(async () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'juliet-survey-e2e-'));
		fs.rmSync(ARTIFACTS, { recursive: true, force: true });
		server = await startServer({ env: { SURVEY_DIR: dir, SURVEY_LINK_CODE: CODE } });
		browser = await launch(CHROME);
		page = await browser.newPage();
		await page.send('Runtime.enable');
		await page.send('Page.enable');
		page.on('Runtime.exceptionThrown', (p) => problems.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
		page.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') problems.push(p.args.map((a) => a.value ?? a.description).join(' ')); });
		await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
	});

	after(async () => {
		await browser?.close();
		server?.stop();
	});

	/** A fresh load of the survey, as if the link had just been tapped. */
	const open = async (hash) => {
		await page.send('Page.navigate', { url: 'about:blank' });
		await page.waitFor(`location.href === 'about:blank'`);
		await page.send('Page.navigate', { url: `http://localhost:${server.port}/survey/${hash}` });
		await page.waitFor(`document.readyState === 'complete' && !!document.querySelector('[data-survey-ready]')`);
	};

	const field = (name) => JSON.stringify(`[name="${name}"]`);

	const fill = (name, value) => page.evaluate(`(() => {
		const el = document.querySelector(${field(name)});
		if (!el) throw new Error('no field ' + ${JSON.stringify(name)});
		if (el.type === 'checkbox') el.checked = ${JSON.stringify(value)};
		else el.value = ${JSON.stringify(String(value))};
		el.dispatchEvent(new Event('input', { bubbles: true }));
		el.dispatchEvent(new Event('change', { bubbles: true }));
		return true;
	})()`);

	const choose = (name, value) => page.evaluate(`(() => {
		const el = document.querySelector(${JSON.stringify(`[name="${name}"][value="${value}"]`)});
		if (!el) throw new Error('no option ${value} for ${name}');
		el.click();
		return true;
	})()`);

	const click = (selector) => page.evaluate(`(() => {
		const el = document.querySelector(${JSON.stringify(selector)});
		if (!el) throw new Error('nothing matches ${selector}');
		el.click();
		return true;
	})()`);

	const visibleStep = () => page.evaluate(`document.querySelector('[data-step]:not([hidden])')?.dataset.step`);

	/** Switches the page's colour scheme and lets the colour transitions finish before a screenshot. */
	const scheme = async (value) => {
		await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
		await new Promise((r) => setTimeout(r, 400));
	};

	it('opens on the introduction, and says when the link has no code', async () => {
		await scheme('dark');
		await open('');
		assert.equal(await visibleStep(), 'intro');
		assert.equal(await page.evaluate(`!document.querySelector('[data-missing-code]').hidden`), true);
		await page.evaluate(`location.hash = ${JSON.stringify(CODE)}`);
		await page.waitFor(`document.querySelector('[data-missing-code]').hidden`, 3000);
		await open(`#${CODE}`);
		assert.equal(await page.evaluate(`document.querySelector('[data-missing-code]').hidden`), true);
		assert.match(await page.evaluate(`document.body.innerText`), /Approved by a port captain, 24 October 2026/);
		await page.screenshot(path.join(ARTIFACTS, 'e2e-1-intro-dark.png'));
		await scheme('light');
		await page.screenshot(path.join(ARTIFACTS, 'e2e-1-intro-light.png'));
		await scheme('dark');
	});

	it('walks through the starred questions on a phone', async () => {
		await click('[data-action="next"]');
		assert.equal(await visibleStep(), 'boat');
		await fill('respondent.role', 'captain');
		await choose('boat.type', 't-river');
		await choose('boat.scope', 'class');
		await fill('V4.value', '5.5');

		await click('[data-action="next"]');
		assert.equal(await visibleStep(), 'controls');
		await fill('C1.value', 'Example answer: one lever per engine.');
		await fill('C3.value', '15');
		await fill('rows.C10.0.seconds', '0.5');
		await fill('rows.C10.0.from_rpm', '650');
		await fill('rows.C11.0.seconds', '3');
		await choose('rows.C11.0.lever_technique', 'straight-through');

		await click('[data-action="next"]');
		assert.equal(await visibleStep(), 'steering');
		await choose('S1.value', 'follow-up');
		await fill('S2.value', '35');
		await fill('S3.value', '9');
		await fill('S3.about', true);

		await click('[data-action="next"]');
		assert.equal(await visibleStep(), 'engines');
		await fill('E1.value', '650');
		await fill('conditions.load', 'half');
		await fill('rows.E2.0.rpm', '650');
		await fill('rows.E2.0.speed_kn', '8');
		await choose('rows.E2.0.speed_reference', 'over-ground');
		await fill('rows.E2.2.rpm', '1950');
		await fill('rows.E2.2.speed_kn', '24');
		await fill('rows.E2.2.about', true);
		await choose('E8.value', 'outward-turning');
		await page.screenshot(path.join(ARTIFACTS, 'e2e-2-engines-dark.png'));
		await page.evaluate(`document.querySelector('[data-q="E2"]').scrollIntoView()`);
		await scheme('light');
		await page.screenshot(path.join(ARTIFACTS, 'e2e-2-engines-rows-light.png'));
		await scheme('dark');
	});

	it('keeps the draft on the phone through a reload', async () => {
		await page.send('Page.reload', {});
		await page.waitFor(`document.readyState === 'complete' && !!document.querySelector('[data-survey-ready]')`);
		assert.equal(await visibleStep(), 'engines');
		assert.equal(await page.evaluate(`document.querySelector(${field('E1.value')}).value`), '650');
		assert.equal(await page.evaluate(`document.querySelector(${field('rows.E2.2.speed_kn')}).value`), '24');
	});

	it('sends the answers, and the server keeps exactly what was entered', async () => {
		await click('[data-action="next"]');
		assert.equal(await visibleStep(), 'stopping');
		await fill('A1.value', '40');
		await fill('rows.A3.0.initial_speed_kn', '24');
		await fill('rows.A3.0.distance', '3');
		await fill('rows.A3.0.distance_unit', 'boat-lengths');
		await fill('rows.A3.0.time_s', '18');
		await choose('rows.A3.0.bow_swing', 'starboard');

		await click('[data-action="next"]');
		assert.equal(await visibleStep(), 'turning');
		await fill('rows.T1.0.speed_kn', '24');
		await fill('rows.T1.0.diameter', '6');
		await fill('rows.T1.0.time_to_180_s', '30');
		await choose('rows.T4.0.ahead_engine', 'port');
		await fill('rows.T4.0.ahead_rpm', '650');
		await fill('rows.T4.0.astern_rpm', '650');
		await fill('rows.T4.0.time_to_180_s', '60');
		await fill('T5.value', 'Example answer: the stern walks to port.');

		await click('[data-action="next"]');
		assert.equal(await visibleStep(), 'landings');
		await fill('landing.0.L1.value', 'Example answer: bow-in.');
		await fill('landing.0.L2.value', '1.5');

		await click('[data-action="next"]');
		assert.equal(await visibleStep(), 'environment');
		await fill('W1.value', '30');

		await click('[data-action="next"]');
		assert.equal(await visibleStep(), 'review');
		const review = await page.evaluate(`document.querySelector('[data-review]').innerText`);
		assert.match(review, /650 rpm/);
		assert.doesNotMatch(review, /\bnull\b|undefined|NaN/, 'the review shows a placeholder value');
		assert.match(review, /Missing a piece: E2 Usual cruising \(GPS or log\)/, 'a speed with no GPS or log answer should be pointed out');
		await fill('consent', true);
		await page.screenshot(path.join(ARTIFACTS, 'e2e-3-review.png'));
		await click('[data-action="submit"]');
		await page.waitFor(`/^[0-9a-f]{8}$/.test(document.querySelector('[data-receipt]')?.textContent || '')`);
		await page.screenshot(path.join(ARTIFACTS, 'e2e-4-sent.png'));

		const files = fs.readdirSync(dir).filter((name) => name.endsWith('.json'));
		assert.equal(files.length, 1);
		const stored = JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8'));
		fs.writeFileSync(path.join(ARTIFACTS, 'e2e-submission.json'), JSON.stringify(stored, null, '\t') + '\n');

		assert.equal(stored.respondent.role, 'captain');
		assert.deepEqual(stored.boat, { vesselClass: 't-class', variant: 'river', scope: 'class' });
		assert.equal(stored.conditions.load, 'half');
		assert.deepEqual(stored.answers.E1, { value: 650, unit: 'rpm' });
		assert.deepEqual(stored.answers.S3, { value: 9, unit: 's', about: true });
		assert.deepEqual(stored.answers.V4, { value: 5.5, unit: 'ft' });
		assert.deepEqual(stored.answers.E8, { value: 'outward-turning', unit: 'text' });
		assert.deepEqual(stored.tables.rpm_speed.map((r) => [r.label, r.port_rpm, r.starboard_rpm, r.speed_kn]), [
			['Idle in gear', 650, 650, 8],
			['Usual cruising', 1950, 1950, 24],
		]);
		assert.equal(stored.tables.rpm_speed[1].speed_tolerance_kn, 1, '"about" widens the speed tolerance to 1 kn');
		assert.deepEqual(stored.tables.stopping.map((r) => [r.q, r.method, r.distance, r.distance_unit, r.bow_swing]), [
			['A3', 'full-astern', 3, 'boat-lengths', 'starboard'],
		]);
		assert.deepEqual(stored.tables.shift_timing.map((r) => [r.q, r.from_gear, r.to_gear, r.seconds]), [
			['C10', 'neutral', 'ahead', 0.5],
			['C11', 'ahead', 'astern', 3],
		]);
		assert.equal(stored.landings[0].type, 'floating-barge');
		assert.deepEqual(stored.landings[0].answers.L2, { value: 1.5, unit: 'kn' });
		assert.equal(stored.consent.respondentAgreed, true);
		assert.match(stored.completedLocalDate, /^\d{4}-\d{2}-\d{2}$/);
	});

	it('forgets the draft once the answers are sent', async () => {
		await open(`#${CODE}`);
		assert.equal(await page.evaluate(`document.querySelector(${field('E1.value')}).value`), '');
	});

	it('logged no errors in the page', () => {
		assert.deepEqual(problems, []);
	});
});
