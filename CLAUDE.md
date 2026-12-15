# job-collector — notes for Claude Code

Web service (plus a CLI) that collects job links matching a tech stack, filtered by
work type (remote / hybrid / onsite) and an optional yearly salary range.
Plain Node (>= 18.17), ESM, **no dependencies** — keep it that way unless asked.

## Commands
- `npm start` — web service on http://localhost:3000 (UI + API)
- `npm run demo` — same service with fake job data (no internet needed)
- `npm test` — node:test suite (`test/*.test.js`)
- `npm run cli -- --stack "react,node" --work remote` — CLI version

## Layout
- `src/server.js` — http server: `/api/search`, `/api/search.csv`, `/api/sources`, `/api/health`; TTL cache, per-IP rate limit, optional basic auth (env `AUTH_USER`/`AUTH_PASS`)
- `src/collect.js` — `fetchAllDetailed` (parallel fetch, per-source errors, cache) and `filterJobs` (pure)
- `src/options.js` — validates input for both API and CLI (`UserError` → HTTP 400)
- `src/normalize.js` — stack aliases/matching, work-type detection, salary parsing
- `src/sources/index.js` — one adapter per job board: `{ name, byKeyword?, needsKey?, fetch(opts), map(raw) }`
- `public/` — vanilla JS UI
- `dev/mock-fetch.js` — canned API responses used by tests and the demo

## Status / next steps
- All tests pass against mocked responses. The live job-board APIs (Remotive, RemoteOK,
  Arbeitnow, Himalayas, Jobicy, The Muse, Adzuna) were written from their documented
  formats but NOT yet tested against the real endpoints.
- First job: run `npm start`, do a search, check the source status chips / server logs.
  For any source that fails or returns 0 jobs, fetch its real response, fix the adapter's
  `fetch`/`map` in `src/sources/index.js`, and update the fixture in `dev/mock-fetch.js`.
- Adzuna needs `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` in `.env` (free key); it's the main
  source of onsite/hybrid jobs.
- Planned use: the user's auto-bid bot will call `GET /api/search` to get job links.
- Deployment target: the user's own VPS (Docker or systemd + nginx; see `deploy/`).

## Conventions
- Never scrape HTML job sites (LinkedIn, Indeed); only public JSON APIs.
- A failing source must never break the whole search.
- Add/adjust tests in `test/` for any filter or adapter change.
