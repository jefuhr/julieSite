# juliet.nyc

Landing page for **juliet.nyc**. Hello Kitty pink, with NYC Ferry running through it.

Node.js, zero dependencies. The page itself is plain HTML/CSS with inline SVG icons —
no CDN, no build step, no `npm install`.

```bash
npm start                      # http://127.0.0.1:8000
npm run dev                    # same, with --watch reload
PORT=3000 node server.js       # pick a port
npm test                       # server, content, and (optionally) browser tests
```

`server.js` binds `127.0.0.1` by default. Set `HOST=0.0.0.0` only if you want it
facing the network directly instead of sitting behind nginx.

## What's here

```
index.html      the page
blog/index.html the blog ("ship log")
css/style.css   all styling (colors live in :root at the top)
js/main.js      status lamps + copy buttons — progressive enhancement, page works without it
js/posts.js     renders blog headlines (landing) and full posts (/blog)
server.js       static server + /_api/status
survey/         the crew survey (Wheelhouse Numbers) — see "The crew survey" below
survey-api.js   POST /_api/survey, where the survey's answers arrive
projects.json   which projects get health-checked
posts.json      the blog posts themselves
images/         your photos go here (see images/README.md)
robots.txt      lets every crawler in, points at the sitemap
sitemap.xml     the pages on juliet.nyc itself (/ and /blog/)
llms.txt        a short markdown "who is Juliet Fuhr" for AI tools
test/           npm test (node:test, no dependencies)
```

Only the public site is served: `index.html`, `posts.json`, `robots.txt`, `sitemap.xml`,
`llms.txt`, and whatever is in
`blog/`, `css/`, `js/`, `images/` and `survey/`. Everything else in the repo (this README,
`server.js`, `deploy/`, dotfiles) 404s. If you add a new top-level file or folder the
page needs, add it to `PUBLIC_FILES` / `PUBLIC_DIRS` at the top of `server.js`.

HTML, CSS, JS and `posts.json` are served with `no-cache` plus an ETag, so browsers
check back on every load (a cheap 304 when nothing changed) and a deploy or a new post
shows up right away. Images are cached for an hour.

## The "live now" sidebar

The left sidebar links to things actually running on the box. Each link has a status
lamp that goes green when the project answers, red when it doesn't.

To add a project, do both halves:

1. **`index.html`** — copy the `<li>` inside `.live-list`, set the `href`, the display
   name, and a unique `data-project` id.
2. **`projects.json`** — add an entry with that same `id` plus a `probe` URL.

`npm test` fails if the two halves don't match.

`projects.json` is an allowlist, not a config the page passes in: `/_api/status` will
only ever fetch URLs listed there, so the endpoint can't be used as an open proxy.
Results are cached for 30s; the browser re-polls every 60s while the tab is visible,
and again when you come back to it.

### Downloads

Under the live links, **downloads** has [lb](https://github.com/jefuhr/lb) and
[nycferry](https://github.com/jefuhr/nycferry). Each row links to its install
instructions on GitHub, its lamp watches the installer served by the box, and
underneath is a one-liner in a little terminal with a copy button:

```sh
curl -fsSL https://juliet.nyc/lb/install.sh | sh
curl -fsSL https://juliet.nyc/nycferry/install.sh | sh
```

## The blog

`/blog/` is the blog. Every post lives in **`posts.json`** — that file is the only
place a post is written down, and both the blog page and the "from the blog" card in
the landing page sidebar render from it. Add an entry and it shows up in both.

```json
{
  "slug": "hello-harbor",        // anchor: /blog/#hello-harbor — lowercase-words-with-dashes
  "title": "Hello, harbor",
  "date": "2026-08-10",          // YYYY-MM-DD; posts sort newest first
  "tag": "ship log",             // optional pill next to the date
  "summary": "One line, shown under the headline on the landing page.",
  "body": ["First paragraph.", "Second paragraph with [a link](https://ferrytimesmobile.juliet.nyc/)."]
}
```

`body` is a list of paragraphs of plain text — no HTML, no build step. Markdown links,
`[text](url)`, are the one bit of markup: they become real links for `http(s)`,
`mailto:` and same-site URLs, and anything else is left as written. The sidebar card
shows the three newest headlines and links each one to its anchor on the blog page,
where the post gets highlighted; change `HEADLINE_COUNT` in `js/posts.js` for a
different number.

Run `npm test` after editing: it catches broken JSON (a stray `}` takes the whole blog
down), slugs that won't work as anchors, duplicate slugs, and dates that aren't dates.

Rendering happens in the browser, so with JavaScript off the blog page points at
`posts.json` and the sidebar card falls back to a plain link to `/blog/`.

## The crew survey

`/survey/` is **Wheelhouse Numbers**, a phone survey for crew of the T and K boats. It
collects the handling numbers the [NYC Ferry Simulator](https://github.com/jefuhr/nyc-ferry-simulator)
can't get from public data. It's unlisted: nothing links to it, and the page carries
`noindex` and sends no Referer.

- **Questions.** `survey/questions.js` holds them, and both the page and the server
  read it. The ids, units, choices and table columns are the simulator's crew
  questionnaire and intake format (`docs/crew/` there), so change them in both places
  together. The approval the page shows (`APPROVAL`) is there too.
- **Answers.** The page keeps a draft in the phone's localStorage until it's sent.
  `POST /_api/survey` (`survey-api.js`) checks the answers against the questions and
  writes one file per submission to `/var/lib/juliet-landing/survey/`: the unit's
  `StateDirectory`, folder `0700`, files `0600`, out of the way of deploys.
  - **What a file holds:** the answers, the arrival time and the approval shown. It
    never holds the sender's address, the user agent or the link code.
  - **Logs:** nginx keeps `/survey/` and the API out of the access log.
  - **Limits:** each address can send 6 a minute; the server takes 20 a minute from
    everyone together and stops at 500 files.
- **Opening and closing it.** The survey takes answers only while
  `/etc/juliet-landing/survey.env` sets `SURVEY_LINK_CODE`. That file is on the box,
  never in git. Send people `https://juliet.nyc/survey/#<code>`. The code travels after
  the `#`, so it never shows up in a log. To close the survey, delete the file and
  restart.

  ```bash
  # on the box: open the survey with a fresh code, then read it back for the link
  sudo install -d -m 0750 -o root -g ubuntu /etc/juliet-landing
  printf 'SURVEY_LINK_CODE=%s\n' "$(openssl rand -hex 6)" | sudo tee /etc/juliet-landing/survey.env >/dev/null
  sudo chown root:ubuntu /etc/juliet-landing/survey.env && sudo chmod 0640 /etc/juliet-landing/survey.env
  sudo systemctl restart juliet-landing
  sudo cat /etc/juliet-landing/survey.env
  ```

- **Collecting answers.** Copy the files off the box. The simulator's intake turns each
  one into an answer folder (`intake.py from-survey`). Nothing on the box is deleted by
  this.

  ```bash
  scp -i ~/julie.pem 'ubuntu@52.5.187.46:/var/lib/juliet-landing/survey/*.json' ~/FerrySim-reference/survey-inbox/
  ```

## Tests

```bash
npm test
CHROME_BIN=/usr/bin/chromium npm test     # also run the headless-browser tests
```

- `test/server.test.js` — starts `server.js` on a random port and checks caching, the
  public-files allowlist, and that malformed URLs get a 400 instead of killing the server.
- `test/content.test.js` — `posts.json`, `projects.json` ↔ `index.html`, local links
  in both pages (including filename case), and the nginx lb include.
- `test/e2e.test.js` — loads both pages in headless Chrome and checks what the
  JavaScript drew. Skipped unless `CHROME_BIN` is set. From WSL, Windows Chrome works:
  `CHROME_BIN="/mnt/c/Program Files/Google/Chrome/Application/chrome.exe" npm test`.
  On a Mac: `CHROME_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`.
- `test/survey.test.js` — the survey's answers endpoint: what it stores (and never
  stores), every refusal, a closed survey, the file cap and the rate limit.
- `test/survey-e2e.test.js` — fills in the survey on a phone-sized headless Chrome
  (driven over the DevTools protocol by `test/cdp.js`, no dependencies), sends it and
  checks the stored file. With `CHROME_BIN` only. It leaves screenshots in both colour
  schemes and the stored submission in `artifacts/survey/`. That folder is gitignored
  and never deployed.
- `test/content.test.js` also checks the survey's questions, its nginx blocks and the
  unit's state folder and link-code file.

## Deploying to the AWS box

Already live. `juliet.nyc` and its app subdomains run behind nginx:

| Path | What | Where | Service |
|---|---|---|---|
| `/` and `/blog/` | this landing page | port 3000 | `juliet-landing.service` |
| `https://ferrytimesmobile.juliet.nyc/` | ferry departure display | port 8090 | `nyc-ferry-did.service` |
| `https://subwaysfornerds.juliet.nyc/` | subway station board | port 8091 | `subways-for-nerds.service` |
| `/lb/` | lb installer + releases | `/var/www/lb` | nginx (from [jefuhr/lb](https://github.com/jefuhr/lb)) |

The old `/ferryTimesMobile/` and `/subwaysForNerds/` paths permanently redirect
to their new hosts and preserve the remaining path and query string. Both
subdomains need A records pointing to `52.5.187.46` and a SAN certificate before
the Nginx config can be activated.

To ship a change:

```bash
npm test                      # first
./deploy/deploy.sh            # sync code + restart the landing service
./deploy/deploy.sh --nginx    # also reinstall the nginx site config
```

The script tars the repo to `/opt/juliet-landing` (minus `.git`, `.claude`, `test`
and `deploy`), installs the systemd unit, waits for the service to answer, and checks
the landing page, app hosts, and legacy redirects. The `--nginx` path backs up the
live config first and puts it straight back if `nginx -t` fails, so a bad config
never gets loaded. Host and key come from `DEPLOY_HOST` / `DEPLOY_KEY` (defaults:
`ubuntu@52.5.187.46`, `~/julie.pem`).

### Why the routing looks the way it does

The board was written to sit at a domain root: its HTML asks for `/app.js`,
`/styles.css`, `/assets/…` and it fetches `/api/landings`, `/api/alerts`,
`/api/realtime`, `/api/display-data`, `/api/override`. Moving it to a subpath would
have broken every one of those.

The ferry subdomain proxies all paths to the board. The legacy juliet.nyc root
asset/API routes remain in place for compatibility. The landing page stays out of
their way — it uses `/css/`, `/js/`,
`/images/`, `/blog/`, `/posts.json` and `/_api/status`. **If you add a route to the
landing page, keep clear of the board's paths above and of `/lb/`**, or they'll break.

`/lb/` comes from lb's own `scripts/setup-server.sh`, which drops a snippet in
`/etc/nginx/snippets/lb.conf` and includes it between `# >>> lb >>>` / `# <<< lb <<<`
marker lines. That same include block is in `deploy/nginx-juliet.nyc.conf`, so
`deploy.sh --nginx` keeps lb working; leave the marker lines exactly as they are
(space-indented), because lb's script looks for them.

Rollback: the nginx configs are backed up on the box as
`/etc/nginx/sites-available/nyc-ferry-did.bak-<timestamp>`.


## Where to edit things

| What | Where |
|---|---|
| Name, tagline, intro | `index.html` → `.masthead` and `#about` |
| Who she is, for Google and AI overviews | `index.html` → `<title>`, the description / `og:` / `twitter:` tags, the JSON-LD `<script>` in `<head>`, and the bio in `#about`; plus `llms.txt`. Keep them saying the same thing |
| Photo of Juliet | `index.html` → `#about` `.headshot` (her "im a model" selfie, `images/IMG_3738.JPG`, also in the gallery); the JSON-LD `image` points at the same file, so change both together |
| Share card | `images/og-card.png` (1200×630), used by `og:image` and `twitter:image` |
| Social links | `index.html` → `.socials` |
| Photos | drop files in `images/` — see `images/README.md` |
| Live project links | `index.html` → `.live-list` **and** `projects.json` |
| Downloads | `index.html` → the `.live-list` under "downloads" (plus `projects.json` for the lamp) |
| Donations | `index.html` → `#donate`, above the blog card; links to Ko-fi |
| Blog posts | `posts.json` |
| Colors | `css/style.css` → `:root` for the day palette, the `prefers-color-scheme: dark` block right under it for night |

## Ferry bits

- A ferry sails the wave band under the header on a 26s loop, bobbing and smoking.
- After dark (when your system is in dark mode) it's the night harbor: stars over the
  water, and the ferry's portholes light up.
- Going between the landing page and the blog, the kitty and the harbor stay put while
  the rest crossfades (a cross-document view transition, where the browser supports it).
- A coffee cup and bow sit above the blog card, linking to [Julie's Ko-fi](https://ko-fi.com/julietnyc).
- 404s say you missed the boat.
- Under `prefers-reduced-motion` the ferry still makes her crossing, just slowly (90s) and
  on a flat sea; everything else holds still.
