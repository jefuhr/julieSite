/**
 * Wheelhouse Numbers: builds the crew survey from questions.js, keeps a draft
 * on the phone as it's filled in, and sends the answers to POST /_api/survey.
 *
 *   draft      localStorage, saved on every change; a reload or a dead battery
 *              picks up where the respondent left off. Cleared once sent.
 *   link code  the part of the link after #. It goes in the request body, never
 *              in a URL the server sees, and is never saved in the draft.
 *   fallback   "Copy my answers" puts the same answers on the clipboard as text,
 *              for when the phone can't reach the site.
 */

(function () {
	'use strict';

	const Q = window.WheelhouseSurvey;
	const root = document.querySelector('[data-survey]');
	if (!Q || !root) return;

	const DRAFT_KEY = `${Q.VERSION}/draft`;
	const SENT_KEY = `${Q.VERSION}/sent`;
	const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
	const ROLE_LABEL = Object.fromEntries(Q.ROLES.map((role) => [role.value, role.label]));

	/** The link code: whatever follows # in the address. */
	function readCode() {
		try {
			return decodeURIComponent(location.hash.slice(1)).trim();
		} catch {
			return '';
		}
	}

	let code = readCode();

	const ITEMS = new Map(Q.SECTIONS.flatMap((section) => section.items.map((item) => [item.id, item])));
	const STEPS = ['intro', ...Q.SECTIONS.map((section) => section.id), 'review'];
	const SECTION_BY_ID = new Map(Q.SECTIONS.map((section) => [section.id, section]));

	/* --------------------------------------------------------------- state */

	function blank() {
		return {
			step: 'intro',
			respondent: { role: '', experience: '' },
			boat: { type: '', scope: '' },
			conditions: { load: 'unknown', windKn: '', current: 'unknown', depth: 'unknown' },
			answers: {},
			rows: {},
			landings: [{ type: 'floating-barge', label: '', answers: {} }],
			consent: false,
		};
	}

	function storageGet(key) {
		try {
			return JSON.parse(localStorage.getItem(key) || 'null');
		} catch {
			return null;
		}
	}

	function storageSet(key, value) {
		try {
			if (value === null) localStorage.removeItem(key);
			else localStorage.setItem(key, JSON.stringify(value));
		} catch {
			// private browsing or storage turned off: the survey still works, it just won't remember
		}
	}

	/** A saved draft, if it has the shape this version writes; otherwise a fresh start. */
	function loadDraft() {
		const draft = storageGet(DRAFT_KEY);
		if (!draft || typeof draft !== 'object' || !STEPS.includes(draft.step)) return blank();
		const fresh = blank();
		return {
			...fresh,
			...draft,
			respondent: { ...fresh.respondent, ...draft.respondent },
			boat: { ...fresh.boat, ...draft.boat },
			conditions: { ...fresh.conditions, ...draft.conditions },
			answers: draft.answers && typeof draft.answers === 'object' ? draft.answers : {},
			rows: draft.rows && typeof draft.rows === 'object' ? draft.rows : {},
			landings: Array.isArray(draft.landings) && draft.landings.length ? draft.landings : fresh.landings,
		};
	}

	let state = loadDraft();
	let saveTimer;

	function saveSoon() {
		clearTimeout(saveTimer);
		saveTimer = setTimeout(() => storageSet(DRAFT_KEY, state), 250);
	}

	function saveNow() {
		clearTimeout(saveTimer);
		storageSet(DRAFT_KEY, state);
	}

	window.addEventListener('pagehide', saveNow);

	/* ------------------------------------------------------------- helpers */

	/** Builds an element: el('p', { class: 'hint' }, 'text', child, …). */
	function el(tag, attrs, ...children) {
		const node = document.createElement(tag);
		for (const [key, value] of Object.entries(attrs || {})) {
			if (value === false || value === null || value === undefined) continue;
			if (key === 'class') node.className = value;
			else if (key === 'text') node.textContent = value;
			else if (value === true) node.setAttribute(key, '');
			else node.setAttribute(key, value);
		}
		for (const child of children.flat()) {
			if (child === null || child === undefined || child === false) continue;
			node.append(child instanceof Node ? child : document.createTextNode(String(child)));
		}
		return node;
	}

	/** "650", "6.5", "6,5", "~650" or "about 650" as a number; NaN for anything else; null when empty. */
	function parseNumber(text) {
		let s = String(text ?? '').trim().toLowerCase();
		if (!s) return null;
		s = s.replace(/^(about|approx\.?|approximately|around|~)\s*/, '');
		if (!s.includes('.') && /^\d+,\d+$/.test(s)) s = s.replace(',', '.');
		if (!/^\d*\.?\d+$/.test(s)) return NaN;
		return Number(s);
	}

	const isBlank = (value) => value === undefined || value === null || String(value).trim() === '';

	function localDate() {
		const now = new Date();
		const pad = (n) => String(n).padStart(2, '0');
		return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
	}

	function longDate(iso) {
		const [y, m, d] = iso.split('-').map(Number);
		return `${d} ${MONTHS[m - 1]} ${y}`;
	}

	const approvalLabel = () => {
		const role = Q.APPROVAL.role === 'port-captain' ? 'a port captain' : Q.APPROVAL.role.replace(/-/g, ' ');
		return `Approved by ${role}, ${longDate(Q.APPROVAL.date)}`;
	};

	function answerState(scope, id) {
		scope[id] = scope[id] || {};
		return scope[id];
	}

	function unitOf(item, answer) {
		return answer && item.units.includes(answer.unit) ? answer.unit : item.units[0];
	}

	const unitText = (unit) => ({ deg: '°', count: '', ratio: ':1', fraction: '', LT: 'LT' }[unit] ?? unit);

	/* ------------------------------------------------------- question parts */

	let uid = 0;
	const nextId = (base) => `${base.replace(/[^a-z0-9]+/gi, '-')}-${++uid}`;

	function legend(item) {
		return el('legend', {},
			el('span', { class: 'q-id', text: item.id }),
			item.star ? el('span', { class: 'q-star', title: 'One of the questions to answer if time is short', text: '★' }) : null,
			el('span', { class: 'q-text', text: item.label }));
	}

	/** The "add a note" and "±" extras every answer can carry. */
	function extras(prefix, item) {
		const parts = [];
		if (item.kind === 'number') {
			const id = nextId(`${prefix}-tol`);
			parts.push(el('label', { class: 'f', for: id },
				el('span', { text: 'Give or take (±)' }),
				el('span', { class: 'with-unit' },
					el('input', { id, name: `${prefix}.tolerance`, type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'num' }))));
		}
		const noteId = nextId(`${prefix}-note`);
		parts.push(el('label', { class: 'f', for: noteId },
			el('span', { text: 'Note' }),
			el('textarea', { id: noteId, name: `${prefix}.note`, rows: '2', maxlength: String(Q.LIMITS.note) })));
		return el('details', { class: 'more' }, el('summary', { text: item.kind === 'number' ? 'Add a range or a note' : 'Add a note' }), parts);
	}

	function numberQuestion(prefix, item) {
		const inputId = nextId(prefix);
		const hintId = item.hint ? `${inputId}-hint` : null;
		const warnId = `${inputId}-warn`;
		const unitControl = item.units.length > 1
			? el('select', { name: `${prefix}.unit`, 'aria-label': 'Unit' }, item.units.map((unit) => el('option', { value: unit, text: unit === 'LT' ? 'long tons' : unit })))
			: el('span', { class: 'unit', text: unitText(item.units[0]) });
		return el('fieldset', { class: 'q', 'data-q': item.id },
			legend(item),
			item.hint ? el('p', { class: 'hint', id: hintId, text: item.hint }) : null,
			el('div', { class: 'num-row' },
				el('input', {
					id: inputId, name: `${prefix}.value`, type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'num',
					'aria-describedby': [hintId, warnId].filter(Boolean).join(' '),
				}),
				unitControl,
				el('label', { class: 'about' }, el('input', { type: 'checkbox', name: `${prefix}.about` }), el('span', { text: 'about' }))),
			el('p', { class: 'warn', id: warnId, 'data-warn': prefix, hidden: true }),
			extras(prefix, item));
	}

	function choiceQuestion(prefix, item) {
		const hintId = item.hint ? nextId(`${prefix}-hint`) : null;
		return el('fieldset', { class: 'q', 'data-q': item.id, 'aria-describedby': hintId },
			legend(item),
			item.hint ? el('p', { class: 'hint', id: hintId, text: item.hint }) : null,
			choices(`${prefix}.value`, item.options, true),
			extras(prefix, item));
	}

	function choices(name, options, notSure) {
		const list = notSure ? [...options, { value: '', label: 'Not sure' }] : options;
		return el('div', { class: 'chips' }, list.map((option) => el('label', { class: 'chip-option' },
			el('input', { type: 'radio', name, value: option.value }),
			el('span', { text: option.label }))));
	}

	function textQuestion(prefix, item) {
		const id = nextId(prefix);
		const hintId = item.hint ? `${id}-hint` : null;
		return el('fieldset', { class: 'q', 'data-q': item.id },
			legend(item),
			item.hint ? el('p', { class: 'hint', id: hintId, text: item.hint }) : null,
			el('textarea', { id, name: `${prefix}.value`, rows: '3', maxlength: String(Q.LIMITS.text), 'aria-describedby': hintId, 'aria-label': item.label }));
	}

	/* ---------------------------------------------------------------- rows */

	function presetsOf(item) {
		return item.presets && item.presets.length ? item.presets : [{ label: '' }];
	}

	/** The rows a table question shows: its presets, then any the respondent added. */
	function rowsOf(item) {
		const presets = presetsOf(item);
		const rows = state.rows[item.id] = state.rows[item.id] || [];
		while (rows.length < presets.length) rows.push({});
		return rows;
	}

	function rowField(item, index, field) {
		const spec = Q.ROW_FIELDS[field];
		const name = `rows.${item.id}.${index}.${field}`;
		const id = nextId(name);
		if (spec.type === 'choice') {
			return el('div', { class: 'f f-choice', role: 'group', 'aria-label': spec.label },
				el('span', { class: 'f-label', text: spec.label }),
				choices(name, spec.options, false));
		}
		if (spec.type === 'text') {
			return el('label', { class: `f ${field === 'note' || field === 'walk' ? 'f-wide' : ''}`, for: id },
				el('span', { class: 'f-label', text: spec.label }),
				el('input', { id, name, type: 'text', autocomplete: 'off', maxlength: String(field === 'walk' ? 500 : Q.LIMITS.note), placeholder: spec.placeholder }));
		}
		const unit = spec.unitField
			? el('select', { name: `rows.${item.id}.${index}.${spec.unitField}`, 'aria-label': `${spec.label} unit` },
				spec.units.map((u) => el('option', { value: u.value, text: u.label })))
			: spec.unit ? el('span', { class: 'unit', text: spec.unit }) : null;
		return el('label', { class: 'f', for: id },
			el('span', { class: 'f-label', text: spec.label }),
			el('span', { class: 'with-unit' },
				el('input', { id, name, type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'num' }),
				unit));
	}

	function rowCard(item, index) {
		const presets = presetsOf(item);
		const preset = presets[index];
		const label = preset ? preset.label : 'Another';
		return el('div', { class: 'row-card', 'data-row': `${item.id}:${index}` },
			el('div', { class: 'row-head' },
				el('span', { class: 'row-label', text: label || `Row ${index + 1}` }),
				preset ? null : el('button', { type: 'button', class: 'link-button', 'data-remove-row': `${item.id}:${index}`, text: 'Remove' })),
			el('div', { class: 'row-fields' },
				item.fields.map((field) => rowField(item, index, field)),
				el('label', { class: 'about' }, el('input', { type: 'checkbox', name: `rows.${item.id}.${index}.about` }), el('span', { text: 'rough numbers' }))));
	}

	function rowsQuestion(item) {
		const rows = rowsOf(item);
		const list = el('div', { class: 'rows', 'data-rows': item.id }, rows.map((_, index) => rowCard(item, index)));
		return el('fieldset', { class: 'q q-rows', 'data-q': item.id },
			legend(item),
			item.hint ? el('p', { class: 'hint', text: item.hint }) : null,
			list,
			el('button', { type: 'button', class: 'btn small secondary', 'data-add-row': item.id, text: 'Add another row' }));
	}

	function redrawRows(id) {
		const item = ITEMS.get(id);
		const list = root.querySelector(`[data-rows="${id}"]`);
		list.replaceChildren(...rowsOf(item).map((_, index) => rowCard(item, index)));
		fillInputs(list);
	}

	/* ------------------------------------------------------------ landings */

	function landingCard(index) {
		const section = Q.SECTIONS.find((s) => s.landing);
		const prefix = `landing.${index}`;
		const typeId = nextId(`${prefix}-type`);
		const labelId = nextId(`${prefix}-label`);
		const starred = section.items.filter((item) => item.star);
		const optional = section.items.filter((item) => !item.star);
		return el('div', { class: 'landing-card', 'data-landing': String(index) },
			el('div', { class: 'landing-head' },
				el('label', { class: 'f', for: typeId },
					el('span', { class: 'f-label', text: 'Kind of landing' }),
					el('select', { id: typeId, name: `${prefix}.type` }, Q.LANDING_TYPES.map((t) => el('option', { value: t.value, text: t.label })))),
				el('label', { class: 'f', for: labelId, 'data-landing-label': String(index) },
					el('span', { class: 'f-label', text: 'Which kind?' }),
					el('input', { id: labelId, name: `${prefix}.label`, type: 'text', maxlength: String(Q.LIMITS.label), autocomplete: 'off' })),
				index > 0 ? el('button', { type: 'button', class: 'link-button', 'data-remove-landing': String(index), text: 'Remove this landing' }) : null),
			starred.map((item) => question(`${prefix}.${item.id}`, item)),
			optional.length ? el('details', { class: 'optional' },
				el('summary', { text: `More about this landing (optional) · ${optional.length}` }),
				optional.map((item) => question(`${prefix}.${item.id}`, item))) : null);
	}

	function redrawLandings() {
		const list = root.querySelector('[data-landings]');
		list.replaceChildren(...state.landings.map((_, index) => landingCard(index)));
		fillInputs(list);
	}

	/* --------------------------------------------------------------- steps */

	function question(prefix, item) {
		if (item.kind === 'number') return numberQuestion(prefix, item);
		if (item.kind === 'choice') return choiceQuestion(prefix, item);
		if (item.kind === 'rows') return rowsQuestion(item);
		return textQuestion(prefix, item);
	}

	function stepHead(id, title, minutes) {
		const index = STEPS.indexOf(id);
		return el('header', { class: 'step-head' },
			el('p', { class: 'eyebrow', text: id === 'intro' ? 'Before you start' : id === 'review' ? 'Last step' : `Part ${index} of ${STEPS.length - 2}${minutes ? ` · about ${minutes} min` : ''}` }),
			el('h2', { class: 'card-title', tabindex: '-1', 'data-step-title': id }, el('span', { class: 'bowdot' }), title));
	}

	function introStep() {
		const sent = storageGet(SENT_KEY);
		return el('section', { class: 'step card', 'data-step': 'intro', hidden: true },
			stepHead('intro', 'Thanks for helping'),
			el('p', { text: 'I’m building a ship-handling simulator for people learning to run our boats. Public data gets the hulls and the harbor right, but not how the boats handle. Those numbers live in the wheelhouse, so I’m asking the people who know them.' }),
			el('ul', { class: 'rules' },
				el('li', {}, el('strong', { text: 'About 15 minutes' }), ' for the starred (★) questions. Everything else is optional.'),
				el('li', {}, el('strong', { text: 'Rough numbers are fine. ' }), '“About 650” beats a blank, and every number has an “about” box.'),
				el('li', {}, el('strong', { text: 'From memory and normal runs. ' }), 'Skip what you don’t know, and please don’t try a manoeuvre for this.'),
				el('li', {}, el('strong', { text: 'No names, no photos. ' }), 'Nothing about security, and nothing copied from company manuals.'),
				el('li', {}, el('strong', { text: 'It saves as you go ' }), 'on this phone, so you can stop and come back to the same link.')),
			el('p', { class: 'approval' }, el('span', { class: 'pill', text: approvalLabel() })),
			el('p', { class: 'micro', text: 'Your answers are stored without your name or your device’s address, and the survey’s pages are kept out of the site’s access logs. They’re used, without names, to tune the simulator, and may be published with its code.' }),
			el('p', { class: 'notice', 'data-missing-code': true, hidden: true, text: 'This link is missing the code at its end, so answers can’t be sent from this page. Use the full link you were sent.' }),
			sent && sent.receipt ? el('p', { class: 'notice good', text: `Your last answers arrived (receipt ${sent.receipt}). Thank you! To answer about another boat, go ahead and start again.` }) : null);
	}

	function boatStep() {
		const section = SECTION_BY_ID.get('boat');
		const roleId = nextId('role');
		const expId = nextId('experience');
		return el('section', { class: 'step card', 'data-step': 'boat', hidden: true },
			stepHead('boat', section.title, section.minutes),
			el('fieldset', { class: 'q' },
				el('legend', {}, el('span', { class: 'q-text', text: 'Your job' })),
				el('label', { class: 'f', for: roleId },
					el('span', { class: 'f-label', text: 'Role' }),
					el('select', { id: roleId, name: 'respondent.role' },
						el('option', { value: '', text: 'Choose…' }),
						Q.ROLES.map((role) => el('option', { value: role.value, text: role.label })))),
				el('label', { class: 'f', for: expId },
					el('span', { class: 'f-label', text: 'Experience, if you’d like to say (no names)' }),
					el('input', { id: expId, name: 'respondent.experience', type: 'text', maxlength: String(Q.LIMITS.experience), autocomplete: 'off', placeholder: 'Years on the water, years on these boats' }))),
			el('fieldset', { class: 'q', 'data-q': 'V1' },
				el('legend', {}, el('span', { class: 'q-id', text: 'V1' }), el('span', { class: 'q-star', text: '★' }), el('span', { class: 'q-text', text: 'Which boat are your answers about?' })),
				el('div', { class: 'chips boats' }, Q.BOATS.map((boat) => el('label', { class: 'chip-option' },
					el('input', { type: 'radio', name: 'boat.type', value: boat.value }),
					el('span', {}, boat.label, el('small', { text: boat.detail }))))),
				el('div', { class: 'chips' }, Q.SCOPES.map((scope) => el('label', { class: 'chip-option' },
					el('input', { type: 'radio', name: 'boat.scope', value: scope.value }),
					el('span', { text: scope.label }))))),
			sectionQuestions(section));
	}

	function sectionQuestions(section) {
		const starred = section.items.filter((item) => item.star);
		const optional = section.items.filter((item) => !item.star);
		return [
			...starred.map((item) => question(item.id, item)),
			optional.length ? el('details', { class: 'optional' },
				el('summary', { text: `More questions (optional) · ${optional.length}` }),
				optional.map((item) => question(item.id, item))) : null,
		];
	}

	function conditionsBlock() {
		const select = (name, label, options) => {
			const id = nextId(name);
			return el('label', { class: 'f', for: id },
				el('span', { class: 'f-label', text: label }),
				el('select', { id, name: `conditions.${name}` }, options.map((o) => el('option', { value: o.value, text: o.label }))));
		};
		const windId = nextId('wind');
		return el('fieldset', { class: 'q conditions' },
			el('legend', {}, el('span', { class: 'q-text', text: 'When you saw the speeds below, it was usually' })),
			el('div', { class: 'row-fields' },
				select('load', 'Load', Q.CONDITIONS.load),
				el('label', { class: 'f', for: windId },
					el('span', { class: 'f-label', text: 'Wind' }),
					el('span', { class: 'with-unit' }, el('input', { id: windId, name: 'conditions.windKn', type: 'text', inputmode: 'decimal', class: 'num', autocomplete: 'off' }), el('span', { class: 'unit', text: 'kn' }))),
				select('current', 'Current', Q.CONDITIONS.current),
				select('depth', 'Water', Q.CONDITIONS.depth)));
	}

	function sectionStep(section) {
		if (section.id === 'boat') return boatStep();
		const body = section.landing
			? [
				el('p', { class: 'hint', text: 'Answer once for each kind of landing you use: floating barge, fixed pier, or another kind.' }),
				el('div', { class: 'landings', 'data-landings': true }, state.landings.map((_, index) => landingCard(index))),
				el('button', { type: 'button', class: 'btn small secondary', 'data-add-landing': true, text: 'Add another kind of landing' }),
			]
			: sectionQuestions(section);
		if (section.conditions) {
			const at = body.findIndex((node) => node && node.dataset && node.dataset.q === 'E2');
			body.splice(at < 0 ? 0 : at, 0, conditionsBlock());
		}
		return el('section', { class: 'step card', 'data-step': section.id, hidden: true },
			stepHead(section.id, section.title, section.minutes), body);
	}

	function reviewStep() {
		const consentId = nextId('consent');
		return el('section', { class: 'step card', 'data-step': 'review', hidden: true },
			stepHead('review', 'Check and send'),
			el('div', { class: 'review', 'data-review': true }),
			el('label', { class: 'consent', for: consentId },
				el('input', { id: consentId, type: 'checkbox', name: 'consent' }),
				el('span', { text: 'I agree that these answers, without my name, can be used to build and tune the simulator, and may be published with its code.' })),
			el('div', { class: 'trap', 'aria-hidden': 'true' },
				el('label', {}, 'Leave this empty', el('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'data-trap': true }))),
			el('div', { class: 'send-row' },
				el('button', { type: 'button', class: 'btn', 'data-action': 'submit', text: 'Send my answers' }),
				el('button', { type: 'button', class: 'btn secondary', 'data-action': 'copy', text: 'Copy my answers instead' })),
			el('p', { class: 'status', 'data-status': true, role: 'status', 'aria-live': 'polite' }),
			el('textarea', { class: 'copy-box', 'data-copy-box': true, readonly: true, rows: '8', hidden: true, 'aria-label': 'Your answers as text' }));
	}

	function navBar() {
		return el('nav', { class: 'step-nav', 'aria-label': 'Survey steps' },
			el('button', { type: 'button', class: 'btn secondary', 'data-action': 'back', text: 'Back' }),
			el('span', { class: 'progress', 'data-progress': true },
				el('span', { class: 'progress-bar' }, el('span', { class: 'progress-fill', 'data-progress-fill': true })),
				el('span', { class: 'progress-text', 'data-progress-text': true })),
			el('button', { type: 'button', class: 'btn', 'data-action': 'next', text: 'Next' }));
	}

	/* ------------------------------------------------- inputs ↔ the state */

	/** The place in `state` a field's name points at: [object, key]. */
	function target(name) {
		const parts = name.split('.');
		if (parts[0] === 'respondent' || parts[0] === 'boat' || parts[0] === 'conditions') return [state[parts[0]], parts[1]];
		if (name === 'consent') return [state, 'consent'];
		if (parts[0] === 'rows') {
			const [, id, index, field] = parts;
			const rows = state.rows[id] = state.rows[id] || [];
			rows[index] = rows[index] || {};
			return [rows[index], field];
		}
		if (parts[0] === 'landing') {
			const landing = state.landings[Number(parts[1])];
			if (!landing) return null;
			if (parts.length === 3) return [landing, parts[2]];
			landing.answers = landing.answers || {};
			return [answerState(landing.answers, parts[2]), parts[3]];
		}
		if (ITEMS.has(parts[0])) return [answerState(state.answers, parts[0]), parts[1]];
		return null;
	}

	function readValue(name) {
		const spot = target(name);
		return spot ? spot[0][spot[1]] : undefined;
	}

	/** Puts the state's values into every input under `scope`. */
	function fillInputs(scope) {
		for (const input of scope.querySelectorAll('input[name], select[name], textarea[name]')) {
			if (input.dataset.trap !== undefined) continue;
			let value = readValue(input.name);
			if (input.type === 'checkbox') input.checked = value === true;
			else if (input.type === 'radio') input.checked = !isBlank(value) && input.value === value;
			else {
				if (isBlank(value) && input.tagName === 'SELECT') value = input.options[0]?.value ?? '';
				input.value = value ?? '';
			}
		}
		for (const index of state.landings.keys()) showLandingLabel(index);
	}

	function showLandingLabel(index) {
		const label = root.querySelector(`[data-landing-label="${index}"]`);
		if (label) label.hidden = state.landings[index]?.type !== 'other';
	}

	function onInput(event) {
		const input = event.target;
		if (!input.name || input.dataset.trap !== undefined) return;
		const spot = target(input.name);
		if (!spot) return;
		const [object, key] = spot;
		if (input.type === 'checkbox') object[key] = input.checked;
		else if (input.type === 'radio') { if (input.checked) object[key] = input.value; }
		else object[key] = input.value;

		if (input.name.endsWith('.value') || input.name.endsWith('.unit')) checkPlausible(input.name.replace(/\.(value|unit)$/, ''));
		const landingType = /^landing\.(\d+)\.type$/.exec(input.name);
		if (landingType) showLandingLabel(Number(landingType[1]));
		if (input.name === 'consent') status('');
		saveSoon();
	}

	/** A gentle warning for numbers outside the usual range; never blocks. */
	function checkPlausible(prefix) {
		const warn = root.querySelector(`[data-warn="${CSS.escape(prefix)}"]`);
		if (!warn) return;
		const id = prefix.split('.').pop();
		const item = ITEMS.get(id);
		const answer = readAnswer(prefix);
		const number = parseNumber(answer?.value);
		let message = '';
		if (Number.isNaN(number)) message = 'Use a number, like 650 or 6.5.';
		else if (number !== null && item?.plausible) {
			const unit = unitOf(item, answer);
			const range = item.plausible[unit];
			if (range && (number < range[0] || number > range[1])) {
				message = `That’s outside the usual range (${range[0]}–${range[1]} ${unit}). Leave it if it’s right.`;
			}
		}
		warn.textContent = message;
		warn.hidden = !message;
	}

	function readAnswer(prefix) {
		const parts = prefix.split('.');
		if (parts[0] === 'landing') return state.landings[Number(parts[1])]?.answers?.[parts[2]];
		return state.answers[parts[0]];
	}

	/* ------------------------------------------------------- the submission */

	/** One answer in the shape the server takes, or null if it's blank or unusable. */
	function packAnswer(item, answer) {
		if (!answer) return null;
		const out = {};
		if (item.kind === 'number') {
			const value = parseNumber(answer.value);
			if (value === null || Number.isNaN(value)) return null;
			out.value = value;
			out.unit = unitOf(item, answer);
			if (answer.about === true) out.about = true;
			const tolerance = parseNumber(answer.tolerance);
			if (tolerance !== null && !Number.isNaN(tolerance)) out.tolerance = tolerance;
		} else if (item.kind === 'choice') {
			if (isBlank(answer.value) || !item.options.some((o) => o.value === answer.value)) return null;
			out.value = answer.value;
			out.unit = 'text';
		} else {
			if (isBlank(answer.value)) return null;
			out.value = String(answer.value).trim();
			out.unit = 'text';
		}
		if (!isBlank(answer.note)) out.note = String(answer.note).trim();
		return out;
	}

	function packRows(item) {
		const table = Q.TABLES[item.table];
		const presets = presetsOf(item);
		const packed = [];
		rowsOf(item).forEach((row, index) => {
			const preset = presets[index];
			const out = { q: item.id };
			if (preset && preset.label) out.label = preset.label;
			let filled = false;
			for (const field of item.fields) {
				const spec = Q.ROW_FIELDS[field];
				const raw = row[field];
				if (isBlank(raw)) continue;
				if (spec.type === 'number') {
					const value = parseNumber(raw);
					if (value === null || Number.isNaN(value)) continue;
					if (field === 'rpm') {
						out.port_rpm = value;
						out.starboard_rpm = value;
					} else {
						out[field] = value;
					}
					if (spec.unitField) out[spec.unitField] = isBlank(row[spec.unitField]) ? spec.units[0].value : row[spec.unitField];
				} else {
					out[field] = String(raw).trim();
				}
				filled = true;
			}
			if (!filled) return;
			Object.assign(out, item.fixed || {}, (preset && preset.fixed) || {});
			if (row.about === true) {
				if (item.table === 'rpm_speed') out.speed_tolerance_kn = 1;
				else out.about = true;
			}
			// keep only what the table takes (a guard against a stale draft)
			for (const key of Object.keys(out)) {
				if (!(key in table.columns) && !['q', 'label', 'about'].includes(key)) delete out[key];
			}
			packed.push(out);
		});
		return packed;
	}

	function submission() {
		const boat = Q.BOATS.find((b) => b.value === state.boat.type);
		const wind = parseNumber(state.conditions.windKn);
		const sub = {
			survey: Q.VERSION,
			code,
			website: root.querySelector('[data-trap]')?.value || '',
			completedLocalDate: localDate(),
			respondent: { role: state.respondent.role },
			boat: {
				vesselClass: boat ? boat.vesselClass : '',
				variant: boat ? boat.variant : 'unknown',
				scope: state.boat.scope || 'unknown',
			},
			conditions: {
				load: state.conditions.load || 'unknown',
				windKn: wind === null || Number.isNaN(wind) ? null : wind,
				current: state.conditions.current || 'unknown',
				depth: state.conditions.depth || 'unknown',
			},
			answers: {},
			tables: {},
			landings: [],
			consent: { respondentAgreed: state.consent === true },
		};
		if (!isBlank(state.respondent.experience)) sub.respondent.experience = state.respondent.experience.trim();

		for (const section of Q.SECTIONS) {
			if (section.landing) continue;
			for (const item of section.items) {
				if (item.kind === 'rows') {
					const rows = packRows(item);
					if (rows.length) (sub.tables[item.table] = sub.tables[item.table] || []).push(...rows);
				} else {
					const answer = packAnswer(item, state.answers[item.id]);
					if (answer) sub.answers[item.id] = answer;
				}
			}
		}

		const landingItems = Q.SECTIONS.find((s) => s.landing).items;
		for (const landing of state.landings) {
			const answers = {};
			for (const item of landingItems) {
				const answer = packAnswer(item, landing.answers?.[item.id]);
				if (answer) answers[item.id] = answer;
			}
			if (!Object.keys(answers).length) continue;
			const out = { type: landing.type || 'floating-barge', answers };
			if (landing.type === 'other' && !isBlank(landing.label)) out.label = landing.label.trim();
			sub.landings.push(out);
		}
		return sub;
	}

	/* -------------------------------------------------------------- review */

	function describe(item, answer) {
		if (item.kind === 'number') {
			const unit = { LT: ' long tons', deg: '°', '%': '%', ratio: ':1', count: '' }[answer.unit] ?? ` ${answer.unit}`;
			const range = answer.tolerance !== undefined ? ` ± ${answer.tolerance}` : '';
			return `${answer.about ? 'about ' : ''}${answer.value}${range}${unit}`;
		}
		if (item.kind === 'choice') return item.options.find((o) => o.value === answer.value)?.label || answer.value;
		return answer.value;
	}

	function describeRow(row) {
		const bits = [];
		if (row.port_rpm !== undefined) bits.push(`${row.port_rpm} rpm`);
		if (row.ahead_rpm !== undefined) bits.push(`${row.ahead_engine || ''} ${row.ahead_rpm} rpm ahead`.trim());
		if (row.astern_rpm !== undefined) bits.push(`${row.astern_rpm} rpm astern`);
		if (row.initial_speed_kn !== undefined) bits.push(`from ${row.initial_speed_kn} kn`);
		if (row.speed_kn !== undefined) bits.push(`${row.speed_kn} kn`);
		if (row.seconds !== undefined) bits.push(`${row.seconds} s`);
		if (row.from_rpm !== undefined) bits.push(`from ${row.from_rpm} rpm`);
		if (row.distance !== undefined) bits.push(`${row.distance} ${row.distance_unit === 'boat-lengths' ? 'boat lengths' : row.distance_unit}`);
		if (row.diameter !== undefined) bits.push(`${row.diameter} ${row.diameter_unit === 'boat-lengths' ? 'boat lengths' : row.diameter_unit} across`);
		if (row.time_s !== undefined) bits.push(`${row.time_s} s`);
		if (row.time_to_180_s !== undefined) bits.push(`${row.time_to_180_s} s to 180°`);
		if (row.yaw_rate_deg_s !== undefined) bits.push(`${row.yaw_rate_deg_s}°/s`);
		if (row.speed_in_turn_kn !== undefined) bits.push(`${row.speed_in_turn_kn} kn in the turn`);
		for (const key of ['speed_reference', 'lever_technique', 'technique', 'bow_swing']) {
			if (row[key]) bits.push(String(row[key]).replace(/-/g, ' '));
		}
		if (row.walk) bits.push(row.walk);
		if (row.speed_tolerance_kn === 1 || row.about) bits.push('rough');
		if (row.note) bits.push(`note: ${row.note}`);
		return `${row.label ? `${row.label}: ` : ''}${bits.join(', ')}`;
	}

	/** Every answer as lines of plain text, section by section; ★ questions left blank are listed. */
	function summaryLines(sub) {
		const lines = [];
		const boat = Q.BOATS.find((b) => b.value === state.boat.type);
		lines.push(`Role: ${ROLE_LABEL[sub.respondent.role] || 'not chosen'}${sub.respondent.experience ? ` (${sub.respondent.experience})` : ''}`);
		lines.push(`Boat: ${boat ? `${boat.label}, ${boat.detail}` : 'not chosen'}${sub.boat.scope === 'one-boat' ? ', one boat in particular' : ''}`);
		const missing = [];
		for (const section of Q.SECTIONS) {
			const sectionLines = [];
			for (const item of section.items) {
				if (section.landing) continue;
				if (item.kind === 'rows') {
					const rows = (sub.tables[item.table] || []).filter((row) => row.q === item.id);
					for (const row of rows) sectionLines.push(`${item.id} ${describeRow(row)}`);
					if (!rows.length && item.star) missing.push(item.id);
				} else if (sub.answers[item.id]) {
					const answer = sub.answers[item.id];
					sectionLines.push(`${item.id} ${item.label} ${describe(item, answer)}${answer.note && item.kind !== 'text' ? ` (note: ${answer.note})` : ''}`);
				} else if (item.star) {
					missing.push(item.id);
				}
			}
			if (section.landing) {
				for (const landing of sub.landings) {
					const type = Q.LANDING_TYPES.find((t) => t.value === landing.type)?.label || landing.type;
					for (const item of section.items) {
						const answer = landing.answers[item.id];
						if (answer) sectionLines.push(`${item.id} (${landing.label || type}) ${item.label} ${describe(item, answer)}`);
					}
				}
				if (!sub.landings.length) missing.push(...section.items.filter((i) => i.star).map((i) => i.id));
			}
			if (section.conditions) {
				const c = sub.conditions;
				sectionLines.unshift(`Usual conditions: load ${c.load}, wind ${c.windKn ?? '?'} kn, current ${c.current}, water ${c.depth}`);
			}
			if (sectionLines.length) lines.push('', section.title.toUpperCase(), ...sectionLines);
		}
		return { lines, missing };
	}

	/**
	 * Rows with something filled in but missing a piece the crew intake needs to use them (the same
	 * rules its from-survey import applies). Those rows still arrive, but only as notes.
	 */
	const ROW_NEEDS = {
		rpm_speed: [[['port_rpm'], 'rpm'], [['speed_kn'], 'speed'], [['speed_reference'], 'GPS or log']],
		shift_timing: [[['seconds'], 'seconds']],
		stopping: [[['initial_speed_kn'], 'starting speed'], [['distance', 'time_s'], 'a distance or a time']],
		turning: [[['speed_kn'], 'speed'], [['diameter', 'time_to_180_s'], 'a circle size or a time']],
		twisting: [[['ahead_engine'], 'which engine is ahead'], [['ahead_rpm'], 'ahead rpm'], [['astern_rpm'], 'astern rpm'], [['time_to_180_s', 'yaw_rate_deg_s'], 'a time or a rate']],
	};

	function incompleteRows(sub) {
		const list = [];
		for (const [table, rows] of Object.entries(sub.tables)) {
			for (const row of rows) {
				const gaps = (ROW_NEEDS[table] || []).filter(([anyOf]) => !anyOf.some((column) => column in row)).map(([, what]) => what);
				if (gaps.length) list.push({ id: row.q, text: `${row.q} ${row.label || 'row'} (${gaps.join(', ')})` });
			}
		}
		return list;
	}

	function renderReview() {
		const box = root.querySelector('[data-review]');
		const sub = submission();
		const { lines, missing } = summaryLines(sub);
		const problems = blockers(sub);
		const incomplete = incompleteRows(sub);
		box.replaceChildren(...[
			problems.length ? el('div', { class: 'notice' }, el('strong', { text: 'Before sending: ' }), problems.map((p) => el('span', {}, p.text, ' ', el('button', { type: 'button', class: 'link-button', 'data-goto': p.step, text: 'Go there' }), ' '))) : null,
			incomplete.length ? el('div', { class: 'notice', 'data-incomplete': true },
				el('strong', { text: 'Missing a piece: ' }),
				`${incomplete.map((row) => row.text).join('; ')}. The simulator can only use these rows as notes until they’re filled in. `,
				el('button', { type: 'button', class: 'link-button', 'data-goto': stepOf(incomplete[0].id), text: 'Fill them in' })) : null,
			el('pre', { class: 'summary', text: lines.join('\n') }),
			missing.length ? el('p', { class: 'micro' }, `Starred questions left blank: ${missing.join(', ')}. That’s fine if you don’t know. `,
				el('button', { type: 'button', class: 'link-button', 'data-goto': stepOf(missing[0]), text: 'Answer some' })) : null,
		].filter(Boolean)); // replaceChildren would print a null as the text "null"
	}

	function stepOf(id) {
		const section = Q.SECTIONS.find((s) => s.items.some((item) => item.id === id));
		return section ? section.id : 'boat';
	}

	/** What has to be fixed before the answers can be sent. */
	function blockers(sub) {
		const list = [];
		if (!sub.respondent.role) list.push({ text: 'Choose your role.', step: 'boat' });
		if (!sub.boat.vesselClass) list.push({ text: 'Choose which boat your answers are about.', step: 'boat' });
		if (!code) list.push({ text: 'This link is missing its code, so it can’t send. Use the full link you were sent, or copy your answers.', step: 'intro' });
		return list;
	}

	/* ---------------------------------------------------------- sending */

	function status(message, kind) {
		const line = root.querySelector('[data-status]');
		line.textContent = message;
		line.dataset.kind = kind || '';
	}

	let sending = false;

	async function send() {
		if (sending) return;
		const sub = submission();
		const problems = blockers(sub);
		if (problems.length) return status(problems[0].text, 'bad');
		if (!sub.consent.respondentAgreed) return status('Tick the box to agree, then send.', 'bad');

		sending = true;
		const button = root.querySelector('[data-action="submit"]');
		button.disabled = true;
		status('Sending…');
		let res;
		let body;
		try {
			res = await fetch('/_api/survey', {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify(sub),
			});
			body = await res.json().catch(() => ({}));
		} catch {
			sending = false;
			button.disabled = false;
			return status('Couldn’t reach the site. Your answers are saved on this phone: try again when you have signal, or copy them and send them yourself.', 'bad');
		}
		sending = false;
		button.disabled = false;
		if (res.status === 201 && body.ok) return sent(body.receipt);
		status(`${body.error || `The site answered ${res.status}.`} Your answers are still saved on this phone.`, 'bad');
	}

	function sent(receipt) {
		storageSet(DRAFT_KEY, null);
		storageSet(SENT_KEY, { receipt, at: new Date().toISOString() });
		clearTimeout(saveTimer);
		window.removeEventListener('pagehide', saveNow);
		const step = root.querySelector('[data-step="review"]');
		step.replaceChildren(
			stepHead('review', 'Thank you'),
			el('p', { text: 'Your answers arrived. They’ll go into the simulator without your name.' }),
			el('p', {}, 'Your receipt: ', el('code', { 'data-receipt': true, text: receipt })),
			el('p', { class: 'micro', text: 'To answer about another boat, open the link again and start over.' }));
		root.querySelector('.step-nav').hidden = true;
		step.querySelector('[data-step-title]').focus();
	}

	async function copyAnswers() {
		const sub = submission();
		const { lines } = summaryLines(sub);
		const data = { ...sub };
		delete data.code;
		delete data.website;
		const text = `Wheelhouse Numbers answers (${Q.VERSION}), ${sub.completedLocalDate}\n\n${lines.join('\n')}\n\n` +
			`--- the same answers as data, for the survey's owner ---\n${JSON.stringify(data)}\n`;
		const box = root.querySelector('[data-copy-box]');
		box.value = text;
		box.hidden = false;
		try {
			await navigator.clipboard.writeText(text);
			status('Copied. Paste it into a text or an email to the person who sent you the link.', 'good');
		} catch {
			box.focus();
			box.select();
			status('Your answers are selected below: copy them and send them to the person who sent you the link.', 'good');
		}
	}

	/* ------------------------------------------------------------ steps */

	function show(step, focus) {
		if (!STEPS.includes(step)) step = 'intro';
		state.step = step;
		for (const section of root.querySelectorAll('[data-step]')) section.hidden = section.dataset.step !== step;
		const index = STEPS.indexOf(step);
		const back = root.querySelector('[data-action="back"]');
		const next = root.querySelector('[data-action="next"]');
		back.hidden = index === 0;
		next.hidden = step === 'review';
		next.textContent = index === 0 ? 'Start' : step === 'environment' ? 'Check my answers' : 'Next';
		root.querySelector('[data-progress-fill]').style.width = `${Math.round((index / (STEPS.length - 1)) * 100)}%`;
		root.querySelector('[data-progress-text]').textContent = index === 0 ? '' : `${index} / ${STEPS.length - 1}`;
		if (step === 'review') renderReview();
		saveSoon();
		if (focus) {
			window.scrollTo({ top: root.offsetTop - 12, behavior: 'instant' });
			root.querySelector(`[data-step-title="${step}"]`)?.focus({ preventScroll: true });
		}
	}

	function onClick(event) {
		const button = event.target.closest('button');
		if (!button || !root.contains(button)) return;
		const index = STEPS.indexOf(state.step);
		if (button.dataset.action === 'next') return show(STEPS[Math.min(index + 1, STEPS.length - 1)], true);
		if (button.dataset.action === 'back') return show(STEPS[Math.max(index - 1, 0)], true);
		if (button.dataset.action === 'submit') return send();
		if (button.dataset.action === 'copy') return copyAnswers();
		if (button.dataset.goto) return show(button.dataset.goto, true);
		if (button.dataset.addRow) {
			const id = button.dataset.addRow;
			const rows = rowsOf(ITEMS.get(id));
			if (rows.length >= Q.LIMITS.rowsPerQuestion) return;
			rows.push({});
			redrawRows(id);
			saveSoon();
			root.querySelector(`[data-row="${id}:${rows.length - 1}"] input`)?.focus();
			return;
		}
		if (button.dataset.removeRow) {
			const [id, at] = button.dataset.removeRow.split(':');
			rowsOf(ITEMS.get(id)).splice(Number(at), 1);
			redrawRows(id);
			saveSoon();
			return;
		}
		if (button.dataset.addLanding !== undefined) {
			if (state.landings.length >= Q.LIMITS.landings) return;
			state.landings.push({ type: 'fixed-pier', label: '', answers: {} });
			redrawLandings();
			saveSoon();
			return;
		}
		if (button.dataset.removeLanding) {
			state.landings.splice(Number(button.dataset.removeLanding), 1);
			redrawLandings();
			saveSoon();
		}
	}

	/* ------------------------------------------------------------ build */

	const form = el('form', { class: 'survey-form', novalidate: true, autocomplete: 'off' },
		introStep(),
		Q.SECTIONS.map(sectionStep),
		reviewStep(),
		navBar());
	form.addEventListener('submit', (event) => event.preventDefault());
	form.addEventListener('input', onInput);
	form.addEventListener('change', onInput);
	form.addEventListener('click', onClick);

	root.replaceChildren(form);
	fillInputs(root);
	for (const prefix of Object.keys(state.answers)) checkPlausible(prefix);
	root.querySelector('[data-missing-code]').hidden = Boolean(code);
	show(state.step, false);

	// a code pasted onto the address after the page loaded counts too
	window.addEventListener('hashchange', () => {
		code = readCode();
		root.querySelector('[data-missing-code]').hidden = Boolean(code);
		if (state.step === 'review' && root.querySelector('[data-review]')) renderReview();
	});

	root.setAttribute('data-survey-ready', '');
})();
