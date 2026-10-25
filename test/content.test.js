'use strict';

// The hand-edited parts of the site: posts.json, projects.json, the pages'
// links, and the nginx config. Each check here is a mistake that has either
// happened already or would fail silently in the browser.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./helpers');

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function readJson(file) {
	try {
		return JSON.parse(read(file));
	} catch (err) {
		assert.fail(`${file} is not valid JSON: ${err.message}`);
	}
}

describe('posts.json', () => {
	const { posts } = readJson('posts.json');

	it('has a list of posts', () => {
		assert.ok(Array.isArray(posts) && posts.length > 0);
	});

	it('gives every post a unique, URL-safe slug', () => {
		const seen = new Set();
		for (const post of posts) {
			assert.match(post.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
				`slug "${post.slug}" should be lowercase-words-with-dashes; it becomes /blog/#${post.slug}`);
			assert.ok(!seen.has(post.slug), `slug "${post.slug}" is used twice`);
			seen.add(post.slug);
		}
	});

	it('gives every post a title, a real YYYY-MM-DD date, and a list of paragraphs', () => {
		for (const post of posts) {
			const name = `post "${post.slug}"`;
			assert.ok(typeof post.title === 'string' && post.title.trim(), `${name} needs a title`);
			assert.match(post.date, /^\d{4}-\d{2}-\d{2}$/, `${name} date should look like 2026-08-10`);
			assert.equal(new Date(`${post.date}T00:00:00Z`).toISOString().slice(0, 10), post.date,
				`${name} date ${post.date} isn't on the calendar`);
			assert.ok(Array.isArray(post.body), `${name} body should be a list of paragraphs`);
			for (const paragraph of post.body) assert.equal(typeof paragraph, 'string', `${name} has a non-text paragraph`);
			for (const key of ['summary', 'tag']) {
				if (key in post) assert.equal(typeof post[key], 'string', `${name} ${key} should be text`);
			}
		}
	});
});

describe('live now', () => {
	it('has a projects.json entry for every status lamp in index.html, and no extras', () => {
		const onPage = [...read('index.html').matchAll(/data-project="([^"]+)"/g)].map((m) => m[1]).sort();
		const tracked = readJson('projects.json').projects.map((p) => p.id).sort();
		assert.deepEqual(onPage, tracked);
	});

	it('links the ferry and subway apps at their dedicated subdomains', () => {
		const html = read('index.html');
		assert.match(html, /href="https:\/\/ferrykitty\.juliet\.nyc\/" data-project="ferry-kitty"/);
		assert.match(html, /class="live-url">ferrykitty\.juliet\.nyc<\/span>/);
		assert.match(html, /href="https:\/\/subwaysfornerds\.juliet\.nyc\/" data-project="subways-for-nerds"/);
		assert.match(html, /class="live-url">subwaysfornerds\.juliet\.nyc<\/span>/);

		const projects = readJson('projects.json').projects;
		assert.equal(projects.find((p) => p.id === 'ferry-kitty').url, 'https://ferrykitty.juliet.nyc/');
		assert.equal(projects.find((p) => p.id === 'ferry-kitty').probe, 'https://ferrykitty.juliet.nyc/');
		assert.equal(projects.find((p) => p.id === 'subways-for-nerds').url, 'https://subwaysfornerds.juliet.nyc/');
		assert.equal(projects.find((p) => p.id === 'subways-for-nerds').probe, 'https://subwaysfornerds.juliet.nyc/');
	});

	it('points the ferry blog post at the new public URL', () => {
		const post = readJson('posts.json').posts.find((p) => p.slug === 'ferry-board-is-live');
		assert.ok(post?.body.some((paragraph) => paragraph.includes('[Ferry Kitty](https://ferrykitty.juliet.nyc/)')));
	});

	it('keeps the nycferry terminal download and install command on the landing page', () => {
		const html = read('index.html');
		assert.match(html, /href="https:\/\/github\.com\/jefuhr\/nycferry#install" data-project="nycferry"/);
		assert.match(html, /data-copy="nycferry-install"/);
		const command = /<code id="nycferry-install">([\s\S]*?)<\/code>/.exec(html);
		assert.equal(command?.[1].replace(/<[^>]+>/g, ''), 'curl -fsSL https://juliet.nyc/nycferry/install.sh | sh');
		assert.equal(readJson('projects.json').projects.find((p) => p.id === 'nycferry')?.probe,
			'https://juliet.nyc/nycferry/install.sh');
	});

	it('only probes https URLs', () => {
		for (const p of readJson('projects.json').projects) {
			assert.match(p.probe, /^https:\/\//, `${p.id} probe should be an https URL`);
		}
	});
});

describe('pages', () => {
	// served by other apps through nginx on the box
	const OTHER_APPS = ['/lb/'];

	for (const [page, base] of [['index.html', '/'], ['blog/index.html', '/blog/'], ['survey/index.html', '/survey/']]) {
		it(`${page} only references files that exist, with matching case`, () => {
			for (const [, ref] of read(page).matchAll(/\b(?:src|href)="([^"]+)"/g)) {
				if (/^(?:#|mailto:|https?:|data:)/.test(ref)) continue;
				const { pathname } = new URL(ref, `http://site${base}`);
				if (OTHER_APPS.some((app) => pathname.startsWith(app))) continue;
				const file = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
				assert.ok(fs.existsSync(path.join(ROOT, file)), `${page} links ${ref}, but ${file} doesn't exist`);
			}
		});
	}
});

describe('nginx', () => {
	it('keeps the lb installer include, so deploy.sh --nginx doesn\'t take /lb/ down', () => {
		// jefuhr/lb's scripts/setup-server.sh looks for exactly these marker lines
		const conf = read('deploy/nginx-juliet.nyc.conf');
		const block = /^ *# >>> lb >>>\n *include \/etc\/nginx\/snippets\/lb\.conf;\n *# <<< lb <<<$/m.exec(conf);
		assert.ok(block, 'missing the "# >>> lb >>>" include block');
		assert.ok(block.index > conf.indexOf('server_name juliet.nyc'), 'lb block should be inside the juliet.nyc server block');
		assert.ok(block.index < conf.indexOf('listen 443 ssl'), 'lb block should sit above the TLS listen lines');
	});

	it('redirects legacy app paths and serves both apps from dedicated TLS hosts', () => {
		const conf = read('deploy/nginx-juliet.nyc.conf');
		assert.ok(conf.includes('rewrite ^/ferryTimesMobile(?:/(.*))?$ https://ferrytimesmobile.juliet.nyc/$1 permanent;'));
		assert.ok(conf.includes('rewrite (?i)^/subways?ForNerds(?:/(.*))?$ https://subwaysfornerds.juliet.nyc/$1 permanent;'));
		assert.match(conf, /server_name ferrytimesmobile\.juliet\.nyc;/);
		assert.match(conf, /server_name subwaysfornerds\.juliet\.nyc;/);
		assert.match(conf, /location \^~ \/\.well-known\/acme-challenge\//);
		assert.match(conf, /proxy_pass http:\/\/ferry_did;/);
		assert.match(conf, /proxy_pass http:\/\/subways_nerds;/);
	});
});

describe('survey questions', () => {
	const survey = require('../survey/questions.js');
	const items = survey.SECTIONS.flatMap((section) => section.items);

	it('gives every question a unique questionnaire id', () => {
		const seen = new Set();
		for (const item of items) {
			assert.match(item.id, /^[VCSEATLW]\d{1,2}$/, `"${item.id}" isn't a questionnaire id like E2`);
			assert.ok(!seen.has(item.id), `${item.id} is asked twice`);
			seen.add(item.id);
		}
	});

	it('stars the questions to get if time is short, in every section', () => {
		for (const section of survey.SECTIONS) {
			assert.ok(section.items.some((item) => item.star), `section "${section.id}" has no starred question`);
		}
	});

	it('gives every number a unit, every choice its options, and every table a known table', () => {
		for (const item of items) {
			if (item.kind === 'number') assert.ok(item.units?.length, `${item.id} needs at least one unit`);
			else if (item.kind === 'choice') assert.ok(item.options?.length >= 2, `${item.id} needs options`);
			else if (item.kind === 'rows') assert.ok(survey.TABLES[item.table], `${item.id} names an unknown table`);
			else assert.equal(item.kind, 'text', `${item.id} has an unknown kind ${item.kind}`);
		}
	});

	it('shows an approval that the crew intake accepts', () => {
		const roles = ['operations-manager', 'port-captain', 'marine-superintendent', 'safety-manager',
			'training-manager', 'fleet-manager', 'general-manager', 'operator-representative'];
		assert.ok(roles.includes(survey.APPROVAL.role), `${survey.APPROVAL.role} isn't an approving role`);
		assert.equal(new Date(`${survey.APPROVAL.date}T00:00:00Z`).toISOString().slice(0, 10), survey.APPROVAL.date);
	});

	it('only offers respondent roles the crew intake accepts', () => {
		const roles = ['captain', 'mate', 'deckhand', 'chief-engineer', 'engineer', 'port-captain', 'training-captain', 'other-crew'];
		for (const role of survey.ROLES) assert.ok(roles.includes(role.value), `${role.value} isn't an intake role`);
	});
});

describe('survey on the box', () => {
	it('keeps the survey out of the access log and rate-limits its answers', () => {
		const conf = read('deploy/nginx-juliet.nyc.conf');
		assert.match(conf, /^limit_req_zone \$binary_remote_addr zone=survey:\S+ rate=\d+r\/m;$/m, 'missing the survey limit_req_zone');
		for (const location of ['location = /survey ', 'location /survey/ ', 'location = /_api/survey ']) {
			const at = conf.indexOf(location);
			assert.ok(at > conf.indexOf('server_name juliet.nyc'), `missing "${location.trim()}" in the juliet.nyc server block`);
			const block = conf.slice(at, conf.indexOf('}', at));
			assert.match(block, /access_log off;/, `${location.trim()} should not be logged`);
		}
		const api = conf.slice(conf.indexOf('location = /_api/survey '));
		assert.match(api.slice(0, api.indexOf('}')), /client_max_body_size 64k;/);
		assert.match(api.slice(0, api.indexOf('}')), /limit_req zone=survey /);
	});

	it('gives the service a private state folder and the optional link-code file', () => {
		const unit = read('deploy/juliet-landing.service');
		assert.match(unit, /^StateDirectory=juliet-landing$/m);
		assert.match(unit, /^StateDirectoryMode=0700$/m);
		assert.match(unit, /^EnvironmentFile=-\/etc\/juliet-landing\/survey\.env$/m);
	});

	it('never ships test artifacts to the box', () => {
		assert.match(read('deploy/deploy.sh'), /--exclude='artifacts'/);
	});
});

