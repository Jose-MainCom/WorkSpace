# job-collector

A small web service that collects job links matching **your tech stack**, filtered by **work type** (remote / hybrid / onsite) and an **optional salary range**.

No dependencies. Needs Node 18.17 or newer.

## Run it

```bash
cd job-collector
cp .env.example .env          # optional: edit settings
npm start                     # → http://localhost:3000
```

Want to see it before hitting real job boards? `npm run demo` starts it with fake data.

In the page: add your stack (type + Enter, or click a suggestion), pick work types, optionally set a salary range, and hit **Find jobs**. Results show salary, work type and which stack items matched; you can filter, sort, and download a CSV. The search is saved in the URL, so you can bookmark it, and the last search is restored when you come back.

## API

| Endpoint | Description |
|---|---|
| `GET /api/search?stack=react,node&work=remote,hybrid&salaryMin=90k&salaryMax=160k` | JSON results |
| `GET /api/search.csv?...` | Same results as CSV |
| `GET /api/sources` | Available sources and whether they're enabled |
| `GET /api/health` | Health check |

Search parameters:

| Param | Meaning |
|---|---|
| `stack` | Comma list, required (max 10). Aliases handled: `node` = node.js/nodejs, `go` = golang, `k8s` = kubernetes, `.net` = dotnet… |
| `work` | `remote,hybrid,onsite` (default: all) |
| `match` | `any` (default) or `all` stack items must appear |
| `salaryMin`, `salaryMax` | Optional yearly amounts, `90000` or `90k`. A job matches if its range overlaps yours. Jobs with no salary are kept unless `strict=1` |
| `strict` | `1` = only jobs that list a salary |
| `days` | Only jobs posted in the last N days |
| `exclude` | Skip titles containing these words, e.g. `senior,intern` |
| `sources` | Limit to some sources |
| `country` | Adzuna country code (default `us`) |

Example from your auto-bid bot:

```js
const res = await fetch('http://localhost:3000/api/search?stack=react,node&work=remote&salaryMin=90k&days=3');
const { jobs } = await res.json();   // [{ title, company, url, workType, salaryMin, salaryMax, matched, ... }]
```

## Sources

All public JSON APIs. No HTML scraping, so nothing breaks when a site's layout changes, and you aren't breaking any site's terms.

| Source | Coverage | Work types | Salary |
|---|---|---|---|
| Remotive | Global | Remote | Sometimes |
| RemoteOK | Global | Remote | Often |
| Himalayas | Global | Remote | Often |
| Jobicy | Global | Remote | Sometimes |
| Arbeitnow | Mostly Europe | All | Rarely |
| The Muse | Mostly US | All | No |
| **Adzuna** (free key) | US, UK, CA, DE, IN, … | All | Often |

Remote-only sources are skipped automatically when you only ask for hybrid/onsite. **For onsite/hybrid jobs, add an Adzuna key** in `.env`; it's the biggest source for them.

Fetched lists are cached in memory for `CACHE_MINUTES` (default 30), so repeat searches are instant and the job boards aren't hammered.

## Deploy on a VPS

**Docker**

```bash
docker build -t job-collector .
docker run -d --name job-collector --env-file .env -p 3000:3000 --restart unless-stopped job-collector
```

**systemd + nginx** (files in `deploy/`)

```bash
sudo cp -r job-collector /opt/ && cd /opt/job-collector && cp .env.example .env
sudo cp deploy/job-collector.service /etc/systemd/system/
sudo systemctl enable --now job-collector
sudo cp deploy/nginx.conf /etc/nginx/sites-available/job-collector    # edit server_name
sudo ln -s /etc/nginx/sites-available/job-collector /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d jobs.example.com   # HTTPS
```

If it's on the public internet, set `AUTH_USER` / `AUTH_PASS` in `.env` to put it behind a password.

## CLI (still included)

```bash
npm run cli -- --stack "react,node" --work remote,hybrid --salary-min 90k
```

Saves JSON, CSV and HTML to `./output`. Run `npm run cli -- --help` for all options.

## How work type is decided

1. "Hybrid" in title or location → hybrid
2. Remote-only boards → remote
3. "Remote / anywhere / WFH" in title or location → remote
4. "hybrid" or "fully remote" in the description → hybrid / remote
5. Otherwise → onsite

## Project layout

```
src/server.js         web service (routes, cache, rate limit, auth)
src/collect.js        fetch from all sources + filtering
src/options.js        input validation (shared by API and CLI)
src/normalize.js      stack matching, work type, salary parsing
src/sources/          one adapter per job board
public/               web UI (index.html, app.js, style.css)
dev/                  offline demo with fake data
test/                 npm test
```

To add a job board: add an object to `src/sources/index.js` with `name`, `fetch(opts)` and `map(raw)`, and register it in `ALL_SOURCES`.
