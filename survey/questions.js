/**
 * Wheelhouse Numbers: the crew survey's questions, shared by the page
 * (survey.js renders them) and the server (survey-api.js validates against
 * them). Plain data, no dependencies: in a browser it sets
 * window.WheelhouseSurvey, in Node it's module.exports.
 *
 * The ids are the crew questionnaire's (NYC Ferry Simulator,
 * docs/crew/questionnaire.md), and the units, choices and table columns are
 * the ones its crew intake accepts, so a submission converts mechanically
 * (tools/crew_intake: intake.py from-survey). Change a question here and
 * there together.
 */

(function (root, factory) {
	if (typeof module === 'object' && module.exports) module.exports = factory();
	else root.WheelhouseSurvey = factory();
})(typeof self !== 'undefined' ? self : this, function () {
	'use strict';

	const VERSION = 'wheelhouse-numbers/1';

	/** Who OK'd asking crew, by role, as the page shows it and the intake records it. */
	const APPROVAL = { role: 'port-captain', date: '2026-10-24' };

	const ROLES = [
		{ value: 'captain', label: 'Captain' },
		{ value: 'mate', label: 'Mate' },
		{ value: 'deckhand', label: 'Deckhand' },
		{ value: 'chief-engineer', label: 'Chief engineer' },
		{ value: 'engineer', label: 'Engineer' },
		{ value: 'port-captain', label: 'Port captain' },
		{ value: 'training-captain', label: 'Training captain' },
		{ value: 'other-crew', label: 'Other crew' },
	];

	/** V1: the boat the answers are about. Each choice sets the intake's vesselClass and variant. */
	const BOATS = [
		{ value: 't-river', label: '85 ft, 149 passengers', detail: 'T boat, River class', vesselClass: 't-class', variant: 'river' },
		{ value: 't-rockaway', label: '85 ft deep-draft', detail: 'T boat, Rockaway', vesselClass: 't-class', variant: 'rockaway-deep-draft' },
		{ value: 'k', label: '97 ft, 350 passengers', detail: 'K boat', vesselClass: 'k-class', variant: 'k-class' },
	];

	const SCOPES = [
		{ value: 'class', label: 'Boats of this type in general' },
		{ value: 'one-boat', label: 'One boat in particular' },
	];

	/** The conditions most of the speed answers were seen in (the intake's session conditions). */
	const CONDITIONS = {
		load: [
			{ value: 'light', label: 'Light' },
			{ value: 'half', label: 'Half full' },
			{ value: 'full', label: 'Full' },
			{ value: 'unknown', label: 'Not sure' },
		],
		current: [
			{ value: 'slack', label: 'Slack' },
			{ value: 'flood', label: 'Flood' },
			{ value: 'ebb', label: 'Ebb' },
			{ value: 'unknown', label: 'Not sure' },
		],
		depth: [
			{ value: 'deep', label: 'Deep' },
			{ value: 'shallow', label: 'Shallow' },
			{ value: 'unknown', label: 'Not sure' },
		],
	};

	const DISTANCE_UNITS = [
		{ value: 'boat-lengths', label: 'boat lengths' },
		{ value: 'ft', label: 'ft' },
		{ value: 'm', label: 'm' },
	];

	const SPEED_REFERENCE = [
		{ value: 'over-ground', label: 'GPS (over the ground)' },
		{ value: 'through-water', label: 'Log (through the water)' },
	];

	/**
	 * The intake's tables. Every column a row may carry, with its type:
	 *   number [min, max] · choice (options) · text (max length) · fixed (set by the question, not asked)
	 * `q` (the question id) and `label` (a preset row's name) ride along on every row.
	 */
	const TABLES = {
		rpm_speed: {
			questions: ['E2', 'E4'],
			columns: {
				port_rpm: { type: 'number', min: 0, max: 4000 },
				starboard_rpm: { type: 'number', min: 0, max: 4000 },
				gear: { type: 'choice', options: ['ahead', 'astern'] },
				speed_kn: { type: 'number', min: 0, max: 60 },
				speed_tolerance_kn: { type: 'number', min: 0, max: 20 },
				speed_reference: { type: 'choice', options: ['over-ground', 'through-water'] },
				note: { type: 'text', max: 1000 },
			},
		},
		shift_timing: {
			questions: ['C10', 'C11'],
			columns: {
				from_gear: { type: 'choice', options: ['neutral', 'ahead', 'astern'] },
				to_gear: { type: 'choice', options: ['neutral', 'ahead', 'astern'] },
				from_rpm: { type: 'number', min: 0, max: 4000 },
				seconds: { type: 'number', min: 0, max: 120 },
				lever_technique: { type: 'choice', options: ['straight-through', 'paused-in-neutral', 'unknown'] },
				note: { type: 'text', max: 1000 },
			},
		},
		stopping: {
			questions: ['A2', 'A3', 'A4'],
			columns: {
				initial_speed_kn: { type: 'number', min: 0, max: 60 },
				method: { type: 'choice', options: ['normal', 'neutral', 'astern-idle', 'half-astern', 'full-astern'] },
				technique: { type: 'choice', options: ['levers-to-idle', 'astern-idle', 'other'] },
				distance: { type: 'number', min: 0, max: 100000 },
				distance_unit: { type: 'choice', options: ['boat-lengths', 'ft', 'm'] },
				time_s: { type: 'number', min: 0, max: 3600 },
				bow_swing: { type: 'choice', options: ['port', 'starboard', 'none', 'unknown'] },
				note: { type: 'text', max: 1000 },
			},
		},
		turning: {
			questions: ['T1', 'T2'],
			columns: {
				speed_kn: { type: 'number', min: 0, max: 60 },
				helm: { type: 'choice', options: ['hard-over', 'half', 'quarter'] },
				rudder_deg: { type: 'number', min: 0, max: 90 },
				diameter: { type: 'number', min: 0, max: 100000 },
				diameter_unit: { type: 'choice', options: ['boat-lengths', 'ft', 'm'] },
				time_to_180_s: { type: 'number', min: 0, max: 3600 },
				speed_in_turn_kn: { type: 'number', min: 0, max: 60 },
				note: { type: 'text', max: 1000 },
			},
		},
		twisting: {
			questions: ['T4'],
			columns: {
				ahead_engine: { type: 'choice', options: ['port', 'starboard'] },
				ahead_rpm: { type: 'number', min: 0, max: 4000 },
				astern_rpm: { type: 'number', min: 0, max: 4000 },
				yaw_rate_deg_s: { type: 'number', min: 0, max: 90 },
				time_to_180_s: { type: 'number', min: 0, max: 3600 },
				walk: { type: 'text', max: 500 },
				note: { type: 'text', max: 1000 },
			},
		},
	};

	const LANDING_TYPES = [
		{ value: 'floating-barge', label: 'Floating barge' },
		{ value: 'fixed-pier', label: 'Fixed pier' },
		{ value: 'other', label: 'Another kind' },
	];

	/*
	 * Kinds of question:
	 *   number  value + unit (one of `units`), optional "about" and ± tolerance; `plausible` only warns
	 *   choice  one of `options` (stored as unit "text", the intake's spelling)
	 *   text    free text, stored as unit "text"
	 *   rows    a table: `table`, the `fields` asked per row, `fixed` columns set without asking,
	 *           and `presets` (rows offered up front, by label)
	 * `star` marks the questions to get if time is short.
	 */
	const SECTIONS = [
		{
			id: 'boat',
			title: 'You and the boat',
			minutes: 2,
			items: [
				// V1 (which boat) and the respondent's role are asked by the page's own header fields
				{ id: 'V3', star: true, kind: 'number', units: ['t', 'LT', 'lb'], plausible: { t: [30, 200], LT: [30, 200], lb: [66000, 440000] },
					label: 'Roughly how much does the boat weigh in service?',
					hint: 'Lightship or loaded, from the stability letter or the load line if you know it. Say which in a note. LT is long tons.' },
				{ id: 'V4', star: true, kind: 'number', units: ['ft', 'm', 'in'], plausible: { ft: [2.6, 10], m: [0.8, 3], in: [31, 120] },
					label: 'What is the deepest draft, including the propellers?',
					hint: '5 ft 6 in is 5.5 ft.' },
				{ id: 'V5', kind: 'text', label: 'Do sister boats differ in ways you notice?', hint: 'Builder, engines, controls, how they handle.' },
				{ id: 'V6', kind: 'text', label: 'Is there a public source for the boat’s particulars?', hint: 'A spec sheet, a builder’s page, or a document the company is happy to share.' },
				{ id: 'V7', kind: 'text', label: 'Has the boat been repowered or converted?', hint: 'And is there a public record of it?' },
			],
		},
		{
			id: 'controls',
			title: 'Engine controls',
			minutes: 4,
			items: [
				{ id: 'C1', star: true, kind: 'text', label: 'What engine control heads are fitted?',
					hint: 'Make and model, and whether there is one lever per engine. Please don’t send photos here.' },
				{ id: 'C3', star: true, kind: 'number', units: ['%'], plausible: { '%': [2, 50] },
					label: 'Where are the ahead and astern idle detents?',
					hint: 'How far the lever moves from neutral to the detent, as a percentage of its travel to full. If ahead and astern differ, say so in a note.' },
				{ id: 'C10', star: true, kind: 'rows', table: 'shift_timing',
					label: 'From neutral, how long after the lever reaches the detent does the clutch bite?',
					hint: 'Seconds, ahead and astern, and the rpm the engine was at.',
					fields: ['seconds', 'from_rpm', 'note'],
					presets: [
						{ label: 'Neutral to ahead', fixed: { from_gear: 'neutral', to_gear: 'ahead' } },
						{ label: 'Neutral to astern', fixed: { from_gear: 'neutral', to_gear: 'astern' } },
					] },
				{ id: 'C11', star: true, kind: 'rows', table: 'shift_timing',
					label: 'From ahead to astern, how long until the other clutch bites?',
					hint: 'Two things can fill that time: the system’s own wait (it holds in neutral, or waits for the rpm to drop) and a pause you make yourself. Tell us which, and the rpm you started from.',
					fields: ['seconds', 'from_rpm', 'lever_technique', 'note'],
					presets: [
						{ label: 'Ahead to astern', fixed: { from_gear: 'ahead', to_gear: 'astern' } },
						{ label: 'Astern to ahead', fixed: { from_gear: 'astern', to_gear: 'ahead' } },
					] },
				{ id: 'C2', kind: 'text', label: 'Which control stations are there, and how does control move between them?',
					hint: 'Main helm, wings or docking stations, station-select buttons, whether the levers have to match.' },
				{ id: 'C4', kind: 'number', units: ['%'], plausible: { '%': [3, 70] },
					label: 'Where does the rpm start to rise past the detent?', hint: 'As a percentage of the lever’s travel.' },
				{ id: 'C5', kind: 'choice', label: 'Is there a warm-up mode (throttle with the gear in neutral)?',
					options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] },
				{ id: 'C6', kind: 'text', label: 'Is there a single-lever or sync mode, and is it used?' },
				{ id: 'C7', kind: 'text', label: 'Is there a docking joystick? If so, when is it used?' },
				{ id: 'C8', kind: 'number', units: ['s'], plausible: { s: [0, 5] },
					label: 'After the clutch goes in, is there a pause before the rpm follows the lever?', hint: 'In seconds. 0 if it follows at once.' },
				{ id: 'C9', kind: 'number', units: ['rpm'], plausible: { rpm: [300, 1800] },
					label: 'Is there an rpm the engine must drop below before it will shift?' },
				{ id: 'C12', kind: 'choice', label: 'How do you move the lever when reversing?',
					options: [{ value: 'straight-through', label: 'Straight through' }, { value: 'paused-in-neutral', label: 'Pause in neutral' }, { value: 'depends', label: 'It depends' }] },
			],
		},
		{
			id: 'steering',
			title: 'Steering',
			minutes: 2,
			items: [
				{ id: 'S1', star: true, kind: 'choice', label: 'Is the helm follow-up or non-follow-up?',
					hint: 'Follow-up: the wheel’s position sets the rudder angle. Non-follow-up: a jog lever moves the rudder while you hold it. Wheel, jog lever or tiller? Add a note.',
					options: [{ value: 'follow-up', label: 'Follow-up' }, { value: 'non-follow-up', label: 'Non-follow-up' }, { value: 'both', label: 'Both' }] },
				{ id: 'S2', star: true, kind: 'number', units: ['deg'], plausible: { deg: [15, 60] }, label: 'What rudder angle do you get at hard over?' },
				{ id: 'S3', star: true, kind: 'number', units: ['s'], plausible: { s: [2, 60] }, label: 'How many seconds from hard over to hard over?' },
				{ id: 'S4', kind: 'text', label: 'Does the rudder angle indicator show one rudder or both?' },
				{ id: 'S5', kind: 'text', label: 'Is there an autopilot, and when is it used?' },
				{ id: 'S6', kind: 'text', label: 'Are interceptors or trim tabs fitted, and how are they used?' },
			],
		},
		{
			id: 'engines',
			title: 'Engines and speeds',
			minutes: 4,
			conditions: true,
			items: [
				{ id: 'E1', star: true, kind: 'number', units: ['rpm'], plausible: { rpm: [400, 1200] }, label: 'What rpm do the engines idle at with the clutch in?' },
				{ id: 'E2', star: true, kind: 'rows', table: 'rpm_speed',
					label: 'Rpm and boat speed, both engines ahead, in calm water',
					hint: 'Fill in the rows you know, and say whether each speed came from the GPS or the log. Speeds seen at slack water, in deep water, are the most useful. If the two engines run at different rpm, say so in a note.',
					fields: ['rpm', 'speed_kn', 'speed_reference', 'note'],
					fixed: { gear: 'ahead' },
					presets: [{ label: 'Idle in gear' }, { label: 'Normal manoeuvring' }, { label: 'Usual cruising' }, { label: 'Full' }] },
				{ id: 'E8', star: true, kind: 'choice', label: 'Seen from astern going ahead, do the propellers turn outward or inward?',
					options: [{ value: 'outward-turning', label: 'Outward' }, { value: 'inward-turning', label: 'Inward' }] },
				{ id: 'E3', kind: 'number', units: ['s'], plausible: { s: [2, 60] }, label: 'How long from idle to full rpm in gear, with the lever pushed straight to full?' },
				{ id: 'E4', kind: 'rows', table: 'rpm_speed', label: 'How fast does the boat go astern?',
					fields: ['rpm', 'speed_kn', 'speed_reference', 'note'], fixed: { gear: 'astern' }, presets: [{ label: 'Astern' }] },
				{ id: 'E5', kind: 'number', units: ['ratio'], plausible: { ratio: [1, 4] }, label: 'What is the gear ratio?', hint: 'From the gearbox plate. 2.52:1 is 2.52.' },
				{ id: 'E6', kind: 'number', units: ['in', 'm'], plausible: { in: [20, 60], m: [0.5, 1.5] }, label: 'What propeller diameter is fitted?' },
				{ id: 'E7', kind: 'number', units: ['in', 'm'], plausible: { in: [16, 98], m: [0.4, 2.5] }, label: 'What propeller pitch?', hint: 'From the propeller or the maker’s drawing.' },
				{ id: 'E9', kind: 'number', units: ['fraction', '%'], plausible: { fraction: [0.3, 1.05], '%': [30, 105] }, label: 'Blade area ratio, if you know it' },
				{ id: 'E10', kind: 'number', units: ['ft', 'm'], plausible: { ft: [10, 26], m: [3, 8] }, label: 'How far apart are the two propeller shafts?', hint: 'Centre to centre.' },
				{ id: 'E11', kind: 'number', units: ['count'], plausible: { count: [2, 7] }, label: 'How many blades do the propellers have?' },
				{ id: 'E12', kind: 'text', label: 'What gearbox is fitted?', hint: 'Make and model from the plate.' },
			],
		},
		{
			id: 'stopping',
			title: 'Speeding up and stopping',
			minutes: 3,
			items: [
				{ id: 'A1', star: true, kind: 'number', units: ['s'], plausible: { s: [10, 300] }, label: 'From a standstill, how long to reach cruising speed?' },
				{ id: 'A2', star: true, kind: 'rows', table: 'stopping',
					label: 'From cruising speed, how do you normally slow to manoeuvring speed?',
					hint: 'What you do with the levers, and roughly how far and how long it takes.',
					fields: ['initial_speed_kn', 'technique', 'distance', 'time_s', 'note'],
					fixed: { method: 'normal' }, presets: [{ label: 'Normal slowdown' }] },
				{ id: 'A3', star: true, kind: 'rows', table: 'stopping',
					label: 'Crash stop: full astern from cruising speed',
					hint: 'Roughly how far, how long, and which way the bow goes.',
					fields: ['initial_speed_kn', 'distance', 'time_s', 'bow_swing', 'note'],
					fixed: { method: 'full-astern' }, presets: [{ label: 'Crash stop' }] },
				{ id: 'A4', kind: 'rows', table: 'stopping', label: 'Coasting in neutral from cruising speed: how far does she carry?',
					fields: ['initial_speed_kn', 'distance', 'time_s', 'note'], fixed: { method: 'neutral' }, presets: [{ label: 'Coasting' }] },
				{ id: 'A6', kind: 'choice', label: 'Leaving a landing, do you push the levers straight to full, or ease them up?',
					options: [{ value: 'at-once', label: 'Straight to full' }, { value: 'ramped', label: 'Ease them up' }, { value: 'depends', label: 'It depends' }] },
				{ id: 'A7', kind: 'text', label: 'Do you know of trials data that could be shared?', hint: 'Sea trials, acceptance trials, speed curves.' },
			],
		},
		{
			id: 'turning',
			title: 'Turning and twisting',
			minutes: 3,
			items: [
				{ id: 'T1', star: true, kind: 'rows', table: 'turning',
					label: 'Hard over at cruising speed: how big is the circle, and how long to turn 180°?',
					fields: ['speed_kn', 'diameter', 'time_to_180_s', 'speed_in_turn_kn', 'note'],
					fixed: { helm: 'hard-over' }, presets: [{ label: 'Hard over, cruising' }] },
				{ id: 'T4', star: true, kind: 'rows', table: 'twisting',
					label: 'Twisting at rest with split engines: what rpm, and how fast does she pivot?',
					hint: 'Time to turn 180° (or degrees a second), and whether she creeps ahead or sideways.',
					fields: ['ahead_engine', 'ahead_rpm', 'astern_rpm', 'time_to_180_s', 'yaw_rate_deg_s', 'walk', 'note'],
					presets: [{ label: 'Twisting' }] },
				{ id: 'T5', star: true, kind: 'text', label: 'Backing on one engine, does the stern walk, and which way?' },
				{ id: 'T2', kind: 'rows', table: 'turning', label: 'Hard over at manoeuvring speed',
					fields: ['speed_kn', 'diameter', 'time_to_180_s', 'speed_in_turn_kn', 'note'],
					fixed: { helm: 'hard-over' }, presets: [{ label: 'Hard over, manoeuvring' }] },
				{ id: 'T3', kind: 'number', units: ['%'], plausible: { '%': [0, 80] }, label: 'How much speed do you lose in a hard turn?' },
				{ id: 'T6', kind: 'choice', label: 'Do you hold the power constant through a turn?',
					options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'depends', label: 'It depends' }] },
			],
		},
		{
			id: 'landings',
			title: 'Landings',
			minutes: 4,
			landing: true,
			items: [
				{ id: 'L1', star: true, kind: 'text', label: 'Which part of the boat touches first, and do you land bow-in or side-to?' },
				{ id: 'L2', star: true, kind: 'number', units: ['kn'], plausible: { kn: [0, 6] }, label: 'Approach speed' },
				{ id: 'L3', star: true, kind: 'text', label: 'Where do you start slowing?', hint: 'A distance or a landmark.' },
				{ id: 'L5', star: true, kind: 'text', label: 'How do you hold the boat on the landing?', hint: 'One engine ahead with rudder, both engines, or lines.' },
				{ id: 'L8', star: true, kind: 'text', label: 'How does the approach change on the ebb versus the flood?' },
				{ id: 'L4', kind: 'number', units: ['deg'], plausible: { deg: [0, 90] }, label: 'Final angle of approach' },
				{ id: 'L6', kind: 'text', label: 'Which lines are used, and when?' },
				{ id: 'L7', kind: 'text', label: 'What does the deckhand do, and what signals are used?' },
				{ id: 'L9', kind: 'text', label: 'Which landings are tricky, and why?' },
				{ id: 'L10', kind: 'text', label: 'What fendering is on the boat and on the landing, and where is the boarding connection?' },
				{ id: 'L11', kind: 'text', label: 'Are there shareable drawings or dimensions of the landings?' },
			],
		},
		{
			id: 'environment',
			title: 'Wind and current',
			minutes: 2,
			items: [
				{ id: 'W1', star: true, kind: 'number', units: ['kn'], plausible: { kn: [10, 70] }, label: 'What wind do you stop running in, or change the approach for?' },
				{ id: 'W2', kind: 'text', label: 'Where does the current set you on each route?', hint: 'Eddies near piers, places that behave differently on the ebb.' },
				{ id: 'W3', kind: 'text', label: 'Where does the real current differ from the NOAA prediction?', hint: 'At the slip versus out in the channel.' },
				{ id: 'W4', kind: 'text', label: 'Weather or sea limits on each route' },
				{ id: 'W5', kind: 'text', label: 'Radio and VTS practice', hint: 'Channels you monitor and the usual calls. Nothing security-related.' },
				{ id: 'W6', kind: 'text', label: 'Normal tracks, turning points and slow zones on each route' },
			],
		},
	];

	/**
	 * The fields a table row can ask for. `rpm` asks once for both engines and is sent as
	 * port_rpm and starboard_rpm. Every row also has an "about" box for rough numbers: on an
	 * rpm and speed row it widens speed_tolerance_kn to 1 kn, elsewhere it is sent as `about`.
	 */
	const ROW_FIELDS = {
		rpm: { label: 'rpm (both engines)', type: 'number' },
		speed_kn: { label: 'Speed', unit: 'kn', type: 'number', about: true },
		speed_reference: { label: 'Speed from', type: 'choice', options: SPEED_REFERENCE },
		seconds: { label: 'Seconds', unit: 's', type: 'number', about: true },
		from_rpm: { label: 'Starting rpm', type: 'number' },
		lever_technique: { label: 'Lever', type: 'choice', options: [
			{ value: 'straight-through', label: 'Straight through' },
			{ value: 'paused-in-neutral', label: 'I paused in neutral' },
			{ value: 'unknown', label: 'Not sure' },
		] },
		initial_speed_kn: { label: 'From', unit: 'kn', type: 'number' },
		technique: { label: 'What you do', type: 'choice', options: [
			{ value: 'levers-to-idle', label: 'Levers to idle' },
			{ value: 'astern-idle', label: 'Astern idle' },
			{ value: 'other', label: 'Something else (say in a note)' },
		] },
		distance: { label: 'Distance', type: 'number', about: true, unitField: 'distance_unit', units: DISTANCE_UNITS },
		time_s: { label: 'Time', unit: 's', type: 'number', about: true },
		bow_swing: { label: 'Bow swings to', type: 'choice', options: [
			{ value: 'port', label: 'Port' },
			{ value: 'starboard', label: 'Starboard' },
			{ value: 'none', label: 'Neither' },
		] },
		diameter: { label: 'Circle size', type: 'number', about: true, unitField: 'diameter_unit', units: DISTANCE_UNITS },
		time_to_180_s: { label: 'Time to 180°', unit: 's', type: 'number', about: true },
		speed_in_turn_kn: { label: 'Speed in the turn', unit: 'kn', type: 'number' },
		ahead_engine: { label: 'Engine ahead', type: 'choice', options: [{ value: 'port', label: 'Port' }, { value: 'starboard', label: 'Starboard' }] },
		ahead_rpm: { label: 'Ahead rpm', type: 'number' },
		astern_rpm: { label: 'Astern rpm', type: 'number' },
		yaw_rate_deg_s: { label: 'or degrees a second', unit: '°/s', type: 'number' },
		walk: { label: 'Does she creep?', type: 'text', placeholder: 'Ahead, astern, sideways…' },
		note: { label: 'Note', type: 'text' },
	};

	const LIMITS = {
		bodyBytes: 64 * 1024,
		text: 2000,
		note: 1000,
		experience: 300,
		label: 60,
		rowsPerQuestion: 12,
		landings: 4,
	};

	return Object.freeze({
		VERSION, APPROVAL, ROLES, BOATS, SCOPES, CONDITIONS, TABLES, LANDING_TYPES, SECTIONS, ROW_FIELDS, LIMITS,
	});
});
