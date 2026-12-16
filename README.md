# job-collector

A web service that collects job links matching **a tech stack**, filtered by **work type** (remote / hybrid / onsite), **region** and an **optional salary range**. Customers get an account after the administrator approves it. They keep candidate **profiles**, and an **autopilot** fills each profile's **apply queue** with matching jobs, a ready cover letter and form answers.

No dependencies. Needs Node 18.17 or newer.

## Run it

```bash
cd job-collector
cp .env.example .env          # set ADMIN_EMAIL and ADMIN_PASSWORD (your admin login)
npm start                     # reads .env → http://localhost:3000
```

The admin account is created when the server starts. If that email was already registered through
**Request access**, it becomes the admin and its password is set to `ADMIN_PASSWORD`. Later changes to
`ADMIN_PASSWORD` don't change an existing admin's password: use **Account → Password** or
`npm run users -- reset-password <email>`.

Want to see it before hitting real job boards? `npm run demo` starts it with fake data
(log in as `admin@demo.local` / `demo-password`).

## Upload a resume, get jobs that fit you

On the search page, click **Upload resume** (or drop the file on the box, or paste the text).
PDF, Word (.docx) and plain text work, up to 5 MB.

1. The service reads the text and finds your skills from a catalog of about 160 technologies
   (`src/skills-data.js`). It also reads your years of experience, level, contact details and summary.
2. Your 10 strongest skills go into the search stack. Click any detected skill to add or remove it.
   All of them are used for ranking.
3. Every job gets a **fit %**: the share of the skills it asks for that you have. Skills in the job
   title count 3×, tags 2×, and the description 1×. Jobs that ask for many more years than you have,
   or junior roles when you're senior, rank lower.
4. Results are sorted best fit first. Among jobs that fit about as well (within 10 %), ZipRecruiter
   and Indeed links still come first. Each job shows what you may be missing. **Show jobs that fit at
   least** hides weak matches.

The file is read once and **not saved**. The page keeps only the list of skills and your years, in
your own browser. In a profile, **Fill from resume** fills the candidate's details and skills
(fields you already typed are kept), and the autopilot queues jobs best fit first.
Scanned (image-only) PDFs have no text; paste the text instead. Old `.doc` files aren't supported.

CLI: `npm run cli -- --resume my-cv.pdf --work remote`.

## Accounts, profiles and autopilot

- **Getting access:** customers click **Request access** on the login page. They can't log in until
  you approve them in **Admin**, or with `npm run users -- approve someone@example.com`. You can
  reject or suspend an account at any time; suspending logs it out everywhere and stops its autopilot.
- **Profiles:** each customer keeps up to `MAX_PROFILES_PER_USER` profiles (default 5; changeable per
  customer). A profile holds:
  - the candidate's details: contact, links, headline and summary;
  - what to search for: skills, work type, region, salary, recency, words to skip, preferred link sites;
  - other skills and a minimum fit %, used to rank the queue by fit (filled by **Fill from resume**);
  - standard form answers: work authorization, sponsorship, relocation, notice period, salary expectation;
  - a cover-letter template with placeholders like `{company}`, `{title}`, `{matched}` and `{fullName}`.
- **Autopilot:** with it on, the profile's search runs every 1–24 hours. Up to N new matching jobs go
  into the profile's **apply queue**. Each job comes with its cover letter filled in and the form
  answers ready to copy. Jobs already in the queue are never added twice. **Search now** runs it on demand.
- **Apply queue:**
  1. Open the job.
  2. Copy the cover letter and answers into the application form.
  3. Mark the job **Applied**, then later Interview, Offer or Rejected (or Skip it).
  The queue keeps the history.
- **Applications are sent by a person.** The service doesn't submit them automatically. ZipRecruiter,
  Indeed, LinkedIn and Jobright forbid automated applications, and company career sites protect their
  forms with CAPTCHAs.
- **API tokens:** **Account → API token** gives a token for your own tools. Send
  `Authorization: Bearer <token>`, then read `/api/profiles/<id>/matches?status=new` and update with
  `PATCH /api/matches/<id>`.
- **Where data lives:** `DATA_DIR` (default `./data`): `users.json`, `profiles.json`, `matches.json`
  and the session secret. Files are owner-only (0600). They hold personal data, so back the folder up
  and keep it private.

Admin CLI on the server:

```bash
npm run users -- list pending
npm run users -- approve someone@example.com      # also: reject, suspend, make-admin
npm run users -- reset-password someone@example.com
```

In the page: add your stack (type + Enter, or click a suggestion), pick work types, optionally set a salary range, and hit **Find jobs**. Results show salary, work type and which stack items matched; you can filter, sort, and download a CSV. The search is saved in the URL, so you can bookmark it, and the last search is restored when you come back.

## API

| Endpoint | Description |
|---|---|
| `GET /api/search?stack=react,node&work=remote,hybrid&salaryMin=90k&salaryMax=160k` | JSON results |
| `GET /api/search.csv?...` | Same results as CSV |
| `GET /api/sources` | Available sources and whether they're enabled |
| `GET /api/regions` | Regions offered in the page (`country` values) |
| `GET /api/sites` | The job-site DB: every company board, its tech-job count and last check |
| `POST /api/sites` | Add a board: `{"url": "https://jobs.lever.co/acme"}`, or `{"company": "Acme"}` to look it up |
| `DELETE /api/sites?id=lever:acme` | Stop checking a board |
| `GET /api/health` | Health check |
| `POST /api/auth/register`, `/login`, `/logout` | Accounts (see "Accounts" above) |
| `GET/POST /api/profiles`, `GET/PUT/DELETE /api/profiles/<id>` | Profiles |
| `POST /api/profiles/<id>/run` | Run a profile's search now |
| `GET /api/profiles/<id>/matches?status=new` | Its apply queue |
| `PATCH /api/matches/<id>` `{"status":"applied"}` | Update a queued job |
| `GET /api/admin/users`, `PATCH /api/admin/users/<id>` | Approve / reject / suspend (admin) |
| `POST /api/resume/parse` `{"filename":"cv.pdf","data":"<base64>"}` or `{"text":"..."}` | Skills, years, level, contact details and text of a resume (not stored) |

Every endpoint except health, regions and login/register needs an approved account: the browser
session, or `Authorization: Bearer <API token>`. Changing the site list is admin-only.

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
| `country` | Default `us`. Keeps jobs located in that country, or whose location doesn't say ("Remote", "Worldwide"). Also passed to Adzuna / JSearch / SerpApi. `any` = no filter |
| `platforms` | Job sites whose links rank first, in order (default `ziprecruiter,indeed,jobright`, or env `PREFERRED_PLATFORMS`; `none` = no preference). Any site name works: `linkedin`, `glassdoor`, `greenhouse`, … |
| `platformsOnly` | `1` = only jobs that have a link on one of those sites |
| `pages` | Pages per source, 1–5 (default 3). Lower it to save JSearch / SerpApi quota |
| `known` | Other skills you have (up to 60), e.g. from `/api/resume/parse`. Turns on fit ranking |
| `years` | Your years of experience, 0–50. Jobs asking for much more rank lower |
| `minFit` | Drop jobs that fit less than this % (0–100) |
| `fit` | `1` = rank by fit even without `known`/`years`. Each job then has `fit`, `matchedSkills`, `missingSkills`, `fitNotes` |

Example from your auto-bid bot:

```js
const auth = { headers: { Authorization: `Bearer ${process.env.JOB_COLLECTOR_TOKEN}` } };   // Account → API token
const res = await fetch('http://localhost:3000/api/search?stack=react,node&work=remote&salaryMin=90k&days=3', auth);
const { jobs } = await res.json();   // [{ title, company, url, platform, workType, salaryMin, salaryMax, matched, ... }]
// Ranked for one resume:  const r = await (await fetch('/api/resume/parse', { method: 'POST', ...auth, body: JSON.stringify({ filename, data }) })).json();
//   then /api/search?stack=${r.topSkills}&known=${r.skills.map((s) => s.name)}&years=${r.years}&minFit=50
// Only Indeed / ZipRecruiter links:  /api/search?stack=react,node&platformsOnly=1
```

## Sources

All public JSON APIs. No HTML scraping, so nothing breaks when a site's layout changes, and you aren't breaking any site's terms.

### Company job boards (the job-site DB) — free, no key

Most tech companies post their openings on a hosted job board with a public JSON API:
**Greenhouse, Lever, Ashby, Workable, SmartRecruiters and Recruitee**. The service keeps a list of
these boards and checks all of them on every search. Links go straight to the company's own posting.

- **Starter list:** `data/sites.seed.json`, about 200 boards (Stripe, OpenAI, Cloudflare, Datadog, Palantir, …)
  with roughly 10,000 open tech jobs.
- **Live DB:** `data/sites.json` (or env `SITES_DB`). Holds sites added later, removals, and each
  board's last check. It's created on the first write.
- **It grows by itself** (`DISCOVER=1`, on by default):
  - Board links in other sources' results (apply links, descriptions) are added.
  - Company names in results are tried as board names on Greenhouse, Lever, Ashby and Workable,
    a few per search. Each name is tried only once.
- **Add one yourself:** use the **Job sites** panel in the page, `POST /api/sites`, or the CLI:
  ```bash
  npm run sites -- list
  npm run sites -- add https://jobs.lever.co/acme https://boards.greenhouse.io/foo
  npm run sites -- guess "Acme Inc" "Foo Labs"        # or: guess --file companies.txt
  npm run sites -- check                               # fetch every board now, show failures
  npm run sites -- remove lever:acme
  ```
- **Speed:** fetching all ~200 boards takes about a minute, so the server does it at start-up
  (`WARM_BOARDS`) and keeps each board for `BOARD_REFRESH_MINUTES` (default 180). After that, stale
  boards refresh in the background while searches use the copy they have. Boards that aren't loaded
  yet are skipped for that search (shown as "N still loading"). Only on a cold start, with no board
  loaded at all, does a search wait, up to `BOARD_WAIT_SECONDS` (default 10).
- **What's kept:**
  - Only tech roles (engineer, developer, data, DevOps, QA, …) are kept.
  - Boards list jobs worldwide, so jobs outside `country` (default `us`) are dropped. Jobs whose
    location doesn't say (e.g. plain "Remote") are kept.
  - A board that fails 3 checks in a row is switched off.
- **Salary** comes from the board when it gives one (Ashby, Lever, Recruitee). Otherwise it's read
  from a pay range in the description ("$150,000 - $185,000").

A search answers within `SEARCH_WAIT_SECONDS` (default 12). A source that's slower than that shows as
"loading" (`pending: true` in `status`), keeps loading in the background, and its jobs come with the
next search. The server also preloads the sources that don't depend on the stack at start-up.

Results are ranked by relevance: a stack item in the job title counts more than one only mentioned
in the description. Each result has a `score`.

### ZipRecruiter, Indeed and Jobright links

None of these sites offers an open job-search API, and they forbid scraping (ZipRecruiter's and
Indeed's terms say so explicitly; Jobright blocks bots). This project doesn't scrape. The links come
through these legitimate routes:

- **Google for Jobs**, which indexes ZipRecruiter, Indeed, Jobright, LinkedIn and Glassdoor postings.
  JSearch and SerpApi return those results as JSON, including every apply link Google knows for a job.
  The service then picks the link on your preferred site.
- **ZipRecruiter's own API** (`ZIPRECRUITER_API_KEY`). It's only available to approved ZipRecruiter
  partners (publisher program); apply through ZipRecruiter's partner pages. It covers the US and
  Canada. The adapter follows ZipRecruiter's publisher docs but hasn't been tested with a live key.

Without any of these keys, you still get company career sites (the job-site DB) and the remote job
boards. The page shows a notice when a site you prefer has no key behind it.

Set at least one key in `.env`:

| Env var | Service | Free tier | Cost per search |
|---|---|---|---|
| `JSEARCH_API_KEY` | [JSearch on RapidAPI](https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch) | ~200 requests/month | 1 request per stack item |
| `SERPAPI_KEY` | [SerpApi Google Jobs](https://serpapi.com/google-jobs-api) | ~100–250 searches/month | 1 search per stack item per page |

For every job, the service picks the link on the most preferred site (`platforms`, default ZipRecruiter,
then Indeed, then Jobright; pick them in the page under **Prefer links from**), and jobs with such a
link are listed first. The same job found by several sources is
shown once, with the link on your preferred site. Each result has a `platform` field (`ziprecruiter`,
`indeed`, `jobright`, `linkedin`, `greenhouse`, …). Add `platformsOnly=1` to drop everything else.

Results are cached for `CACHE_MINUTES`; if your bot polls often, raise it (e.g. 120) to stay inside the free tiers.

### All sources

| Source | Coverage | Work types | Salary |
|---|---|---|---|
| **Company boards** (DB) | ~200+ companies on Greenhouse / Lever / Ashby / Workable / SmartRecruiters / Recruitee | All | Often (US pay ranges) |
| **JSearch** (key) | Google for Jobs: Indeed, ZipRecruiter, LinkedIn, … | All | Sometimes |
| **SerpApi** (key) | Google for Jobs: Indeed, ZipRecruiter, LinkedIn, … | All | Sometimes |
| **ZipRecruiter** (partner key) | US, Canada | All | Often |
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

Set `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env` before the first start, and serve it over HTTPS
(certbot above). Login cookies are then marked Secure automatically. Back up `DATA_DIR`
(`/var/lib/job-collector` with systemd, the `/db` volume with Docker): it holds the accounts, profiles
and apply queues.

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
src/sites.js          the job-site DB (company boards): load/save, link parsing
src/sites-cli.js      npm run sites -- list|add|guess|check|remove
src/sources/boards.js Greenhouse/Lever/Ashby/Workable/SmartRecruiters/Recruitee adapters, board cache, discovery
data/sites.seed.json  starter list of company boards
src/normalize.js      stack matching, work type, salary parsing
src/resume-text.js    text from PDF / .docx / .txt uploads (no dependencies, size-capped)
src/skills.js         skill detection, years, contact details; job fit score
src/skills-data.js    the skills catalog (one line per skill; add lines to teach it new ones)
src/sources/          one adapter per job board
public/               web UI (index.html, app.js, style.css)
dev/                  offline demo with fake data
test/                 npm test
```

To add a job board: add an object to `src/sources/index.js` with `name`, `fetch(opts)` and `map(raw)`, and register it in `ALL_SOURCES`.
