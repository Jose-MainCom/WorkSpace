# job-collector — notes for Claude Code

Web service (plus a CLI) that collects job links matching a tech stack, filtered by
work type (remote / hybrid / onsite) and an optional yearly salary range.
Plain Node (>= 18.17), ESM, **no dependencies** — keep it that way unless asked.

## Commands
- `npm start` — web service on http://localhost:3000 (UI + API); `npm start`/cli/users/sites load `.env` via `src/load-env.js`
  (real env vars win; tests never load it)
- `npm run demo` — same service with fake job data (no internet needed)
- `npm test` — node:test suite (`test/*.test.js`)
- `npm run cli -- --stack "react,node" --work remote` — CLI version (`src/cli.js`; was src/index.js, renamed so
  Vercel doesn't take it for the server)

## Layout
- `api/index.js` + `vercel.json` — Vercel: pages from `public/`, all `/api/*` into `server.js` `handleRequest`;
  daily cron -> `/api/cron` (Bearer CRON_SECRET: `tick` with a deadline + `gmailPass`)
- `src/redis.js` — Upstash REST (fetch); `src/store.js` uses it when KV_REST_API_URL is set: hash per collection +
  `:rev` counter, `syncDb()` at request start, `persistDb()` before `res.end`; session secret shared in Redis.
  `src/platform.js` `setupWarnings()` -> admin overview `setup` (shown on Overview/Admin)
- `src/server.js` — http server: `/api/search`, `/api/search.csv`, `/api/sources`, `/api/health`; TTL cache, per-IP rate limit, optional basic auth (env `AUTH_USER`/`AUTH_PASS`)
- `src/collect.js` — `fetchAllDetailed` (parallel fetch, per-source errors, cache) and `filterJobs` (pure)
- `src/options.js` — validates input for both API and CLI (`UserError` → HTTP 400)
- `src/normalize.js` — stack aliases/matching, work-type detection, salary parsing
- `src/sources/index.js` — one adapter per job board: `{ name, byKeyword?, needsKey?, noCache?, cacheKey?, fetch(opts), map(raw) }`
- `src/sites.js` — the job-site DB: company boards on Greenhouse/Lever/Ashby/Workable/SmartRecruiters/Recruitee.
  `data/sites.seed.json` (committed starter list, ~200 boards) merged under `data/sites.json` (runtime, env `SITES_DB`, gitignored)
- `src/sources/boards.js` — per-ATS adapters, per-board cache + background refresh, discovery (`discoverFromJobs`) and name guessing (`guessCompany`)
- `src/sources/websearch.js` — Google web results via Serper / Brave / SerpApi(engine=google) (`SERPER_API_KEY`, `BRAVE_API_KEY`,
  `SERPAPI_KEY`): `site:` queries per group (linkedin, indeed, ziprecruiter, boards, more), only single-job pages kept,
  title/company/location parsed from result title + URL. `wideOnly`: runs only when `opts.wide` (profile "Search now",
  `wide=1`, `--wide`, profile `auto.wide`). Never fetches LinkedIn/Indeed pages. Board links feed `discoverFromJobs`
- `src/sites-cli.js` — `npm run sites -- list|add|guess|check|remove`
- `src/store.js` — JSON-file collections (users, profiles, matches) in `DATA_DIR`, 0600, atomic writes
- `src/auth.js` — scrypt passwords, HMAC-signed session cookie (no session store), hashed API tokens, login throttling, `ensureAdmin` (ADMIN_EMAIL/ADMIN_PASSWORD)
- `src/api.js` — auth, profile, queue (`matches`) and admin routes; `src/profiles.js` — validation, profile→search options, cover letter/packet
- `src/queue-filter.js` — Review & apply search/filter/sort (q with "phrases" and -exclude, platform, work, minFit,
  salary, since, sort) for `GET /api/profiles/:id/matches[.csv]` (+ `facets`, `matched`, `total`); UI toolbar in dashboard.js
- `src/autopilot.js` — scheduler: runs due profiles, queues new matches (deduped); NEVER submits applications
- `src/resume-text.js` — PDF (objects, ObjStm, Flate/ASCII85, ToUnicode CMaps) / DOCX (mini zip) / txt → text; all inflates capped
- `src/skills.js` + `src/skills-data.js` — skills catalog, `readResume`, `jobFit` (title 3 / tags 2 / description 1;
  "strict" aliases like Go/Express/REST only count when written that way, never from descriptions). Search params
  `known`/`years`/`minFit`/`fit` → `filterJobs` sorts by fit band (10 %) then platform. Profiles have `knownSkills`, `minFit`
- `src/google.js` — Sign in with Google (OIDC code flow + PKCE + state/nonce in a signed cookie `jc_google`; ID-token claims
  checked, signature not needed: it comes from the token endpoint over TLS). Modes login/link/gmail; one callback URI.
  Auto-link by email only for Gmail/Workspace addresses (a pending account's password is cleared then)
- `src/gmail.js` — job-alert import: Gmail search for alert senders, message used only if the FIRST Authentication-Results
  (mx.google.com) has dmarc=pass for that domain; `jobsFromAlert` parses title link + "Company · Place" lines; links
  must be on the site's own domain. Refresh token sealed (auth.js `seal`, AES-GCM from the session secret). Queues via
  autopilot `queueJobs`. Email layouts were written from typical alerts, NOT checked against real ones yet
- `src/user-keys.js` — customers' own keys for every job-search service (`USER_KEY_SERVICES`: serper, serpapi, jsearch,
  adzuna, brave, ziprecruiter; Settings → Gmail & account list, `GET|PUT /api/me/keys`, `POST /api/me/keys/test`):
  sealed on the user (`apiKeys`), never returned (last 4 only). `withUserKeys(opts, user)` puts them (+ a usage
  recorder) on search options under Symbols (`src/sources/keys.js` `KEYS`/`USAGE`/`apiKey`/`usage`/`adzunaCreds`: not
  in JSON or cache keys); server search + autopilot `runProfile` attach them; the customer's key beats the server's.
  Adapters with `userKey: true` take `enabled(opts)` and pass `usage(opts, ENV)` to getJson (`onHeaders`) ->
  `user.apiUsage[service]` {calls, quota}. Credits left: SerpApi Account API (free), RapidAPI / Brave headers
- `src/users-cli.js` — `npm run users -- list|approve|reject|suspend|make-admin|reset-password`
- `public/` — vanilla JS UI as a workflow: `nav.js` builds the sidebar shell (Overview · 1 Profiles & resume · 2 Find jobs ·
  3 Review & apply · 4 Track · Settings). `app.html`+`dashboard.js` hash views `#overview` (default) `#profiles` `#edit/<id>`
  `#queue[/<id>]` `#pipeline` (drag-and-drop board) `#account` `#admin`; `index.html`+`app.js` = Find jobs; `login.html` split layout
- `dev/mock-fetch.js` — canned API responses used by tests and the demo

## Status / next steps
- All tests pass against mocked responses. The live job-board APIs (Remotive, RemoteOK,
  Arbeitnow, Himalayas, Jobicy, The Muse, Adzuna) were written from their documented
  formats but NOT yet tested against the real endpoints.
- Company boards (`boards` source) were built and tested against the REAL APIs on 2026-12-15
  (all seed boards answered). This is the main free source; Indeed/ZipRecruiter need a JSearch/SerpApi key.
- The Muse API answers HTTP 403 to this client since 2026-12 (blocked on their side; don't try to get around it).
- Checked live 2026-12-17: Remotive's free API returns the same 12 sample jobs whatever `search` says (nothing to fix
  on our side). Himalayas now uses its search API (`/jobs/api/search?q=&country=US&page=`, 20 a page; tested live).
  Jobicy tags `.net` and `c#` work as written. Arbeitnow jobs naming no country count as `de`.
- Google drops punctuation: websearch `termPhrases` turns .net / c# / c++ into job-title phrases (".NET developer"…).
- Tests and `npm run demo` use `dev/sites.demo.json` + a temp `SITES_DB`; never let tests write `data/`.
- First job: run `npm start`, do a search, check the source status chips / server logs.
  For any source that fails or returns 0 jobs, fetch its real response, fix the adapter's
  `fetch`/`map` in `src/sources/index.js`, and update the fixture in `dev/mock-fetch.js`.
- Main goal: links on **Indeed and ZipRecruiter**. They have no public API and forbid scraping,
  so they come via Google for Jobs APIs: `jsearch` (env `JSEARCH_API_KEY`, RapidAPI) and
  `serpapi` (env `SERPAPI_KEY`). Adapters put all apply links in `job.links`; `filterJobs` picks the
  one on the most preferred platform (`platforms` option / `PREFERRED_PLATFORMS`, default
  `indeed,ziprecruiter`), ranks those jobs first and dedupes keeping that copy. `platformsOnly=1`
  drops other links. Both APIs are paid with small free tiers — mind request counts.
- ZipRecruiter / Jobright (researched 2026-12-15): no open API, scraping forbidden/blocked. Routes:
  Google for Jobs (JSearch/SerpApi apply links, `jobright.ai` → platform `jobright`), and the
  `ziprecruiter` source = official publisher API (`ZIPRECRUITER_API_KEY`, partner-only, untested).
  Default platforms: `ziprecruiter,indeed,jobright,linkedin`. Region = `country` (UI select, default us).
  NOT yet tested against the real endpoints either.
- Adzuna needs `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` in `.env` (free key); extra onsite/hybrid jobs.
- Service model (2026-12-15): customers register → admin approves → they manage candidate profiles;
  autopilot fills each profile's apply queue. Decision: no automated application submission (job
  sites forbid it; career sites use CAPTCHAs) — people apply from the queue. Bots use API tokens.
- All `/api/*` except health/regions/auth need an approved account. Cookie-auth writes must be JSON +
  same Origin (CSRF guard in server.js `sameOriginWrite`). Tests log in (see `test/helpers.js`).
- Resume upload (2026-12-16): `POST /api/resume/parse` reads the file and returns skills; the upload is never stored
  (profiles keep `resumeText` only when saved from the editor). Fixtures: `test/fixtures/` (made-up resumes).
- Wider search (2026-12-17): Google Custom Search JSON API is closed to new users and ends 2027-01-01 — don't use it.
  Serper/Brave/SerpApi formats from their docs; NOT yet tested against the live APIs (no key here). Mind credits:
  up to 5 groups × WEB_SEARCH_PAGES queries per wider search. Default platforms now include linkedin.
- Search depth (2026-12-17): options `depth` standard|wide|deep (`wide`/`deep` flags). Deep = websearch `planQueries`
  (wider queries + each skill × ZipRecruiter/Indeed/LinkedIn link type, preferred platforms first), budget
  `queryBudget` (WEB_SEARCH_MAX_QUERIES, 40; 15 for SerpApi), stop paging on a page with no new links; JSearch adds
  "<skill> engineer". "Search now" is always deep; scheduled runs use profile `auto.depth` (`auto.wide` kept in sync).
- Google (2026-12-17): the user asked for Gmail job-alert import + Google sign-in instead of the service logging in to job
  sites (never do that: ToS + keeping passwords). Google project stays in Testing: test users (≤100), Gmail access
  ends after 7 days -> "Reconnect Gmail". gmail.readonly is restricted: publishing needs verification + assessment.
- Deployment target: the user's own VPS (Docker or systemd + nginx; see `deploy/`). The user also deployed the GitHub
  repo to Vercel (2026-12-17; it first ran the CLI): supported via `api/` + Redis + cron, NOT tested on Vercel itself yet.
  Google sign-in not wanted for now (leave GOOGLE_CLIENT_ID unset).

## Conventions
- Never scrape HTML job sites (LinkedIn, Indeed, ZipRecruiter); only public JSON APIs.
- A failing source must never break the whole search.
- Add/adjust tests in `test/` for any filter or adapter change.
