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
  Errors keep Upstash's reason (`Redis HTTP 400: ERR …` from the body; "could not be reached (no answer in 15 s)") ->
  log `Storage error: …` and the 500 message "Storage is not reachable right now (Upstash …)" (2026-12-21).
  Upstash max request size 10 MB (answers too; the queue hit 10.7 MB -> every reload failed, 2026-12-21): `readHash`
  = HSCAN pages of PAGE_ITEMS 100 (not HGETALL), writes split (`redisInPieces`, HSETs ≤ 2 MB, requests ≤ MAX_BYTES 4 MB),
  items ≥ 1 KB stored deflated (`packValue` "z1:"+base64, `unpackValue` reads plain JSON too; ~2× smaller).
  Old plain items: `packOldItems` (end of syncDb, one ≤4 MB piece a request) = EVAL PACK_SCRIPT compare-and-set,
  no rev bump (content unchanged). test/vercel.test.js fake Upstash enforces the 10 MB limit
  Only what changed (2026-12-22, user: "4 GB bandwidth in Redis" = whole-queue reloads: any write made every other
  instance reload the whole hash): writes = `WRITE_SCRIPT` (EVAL, atomic: INCR rev, HSET/HDEL, ZADD `<c>:log` id ->
  rev, SET `<c>:logrev`; `<c>:logfrom` = log complete after it: set to rev-1 when the previous rev wasn't logged,
  pruned past LOG_KEEP 20000 revs). syncDb = SET NX + GET secret + ONE MGET (rev/logrev/logfrom of all collections);
  behind but `logrev == rev` and `c.rev >= logfrom` -> ZRANGEBYSCORE (c.rev +inf WITHSCORES + HMGET pages
  (`applyChanged`, null = deleted), c.rev = max score; else full HSCAN reload (new instance, unlogged write from an
  older deployment, > MAX_STEP_IDS 1500, log read error). persistDb: own consecutive revs keep the instance current,
  else it steps next time; a Redis refusal of the script ("Redis: …" error) -> `scriptsOff`, plain HSET/HDEL/INCR
  (idempotent rewrite; readers reload in full). Lua checked in Lua 5.1 (lupa, scratch only); the fake Upstash in
  test/vercel.test.js mirrors it (MGET, HMGET, ZADD, ZRANGEBYSCORE, ZREMRANGEBYSCORE, `failWrites`, `answered` bytes)
  `src/platform.js` `setupWarnings()` -> admin overview `setup` (shown on Overview/Admin)
- `src/server.js` — http server: `/api/search`, `/api/search.csv`, `/api/sources`, `/api/health`; TTL cache, per-IP rate limit, optional basic auth (env `AUTH_USER`/`AUTH_PASS`)
- `src/collect.js` — `fetchAllDetailed` (parallel fetch, per-source errors, cache) and `filterJobs` (pure; drops
  blocked sites first)
- `src/blocked-sites.js` — never Jobgether (user request 2026-12-18) + env `BLOCKED_SITES`: `withoutBlocked` (company /
  publisher / "posted by" / links / url), used by filterJobs, `queueJobs` (Gmail), `hiddenMatch` (queued ones hidden
  from New in the list + counts), LinkedIn web queries ` -jobgether`.
  Per account (2026-12-20 user request "blacklist"): `user.blockedSites` (Settings → Gmail & account → Blocked job
  sites, `GET|PUT /api/me/blocked-sites`; `siteDomain` takes KNOWN_SITES names or domains, ≤ MAX_BLOCKED 50) ->
  `withUserBlocks` -> `opts.blockSites` (+ search param `block` / CLI `--block`): fetchAllDetailed skips SOURCE_SITES
  sources, websearch `sitesOf`/`siteGroups(opts)` drop blocked sites/groups (in its cacheKey), filterJobs drops
  their links (a job keeps another link, else `companyUrl`); "posted by"/source matching only for everyone's list
  (a customer's list: company named exactly like the site). queueJobs + api.js `ownerBlocks(p)` use the owner's list
- `src/options.js` — validates input for both API and CLI (`UserError` → HTTP 400)
- `src/titles.js` — job titles (2026-12-22 user request: "the searched job title is not matching clearly … search by
  job title, e.g. .net engineer, several titles"): option `titles` (search param `titles`, CLI `-t/--titles`, profile
  `titles`; `cleanTitles` ≤ MAX_TITLES 10, ≤ 80 chars). `titleWords` normalizes (.NET/ASP.NET/dotnet -> dotnet, C#,
  C++, Node.js, Front-end -> frontend, Sr -> senior, developer/programmer/dev -> engineer, plurals, stop words);
  `titleMatcher`: every word of a wanted title in the JOB TITLE (any order; "quoted" = contiguous, in order) ->
  filterJobs keeps only those (`matchedTitle` on the row, green `.pill.title` in Find jobs). Stack optional with
  titles; when both, the stack still filters (AND, anywhere as before). `searchTerms(opts)` = titles (else stack):
  what keyword sources ask (remotive, himalayas, adzuna, serpapi q as written (no " developer"), fantastic, jooble,
  apify; jobicy tags = stack else titles), the search-cache key; websearch `titlePhrases` ("quoted" OR'ed, ≤ 8).
  UI: profile editor `#pTitles`, cards/queue header (the Find jobs page's chips went with that page, 2026-12-22).
  test/titles.test.js
- `src/normalize.js` — stack aliases/matching, work-type detection, salary parsing
- `src/sources/index.js` — one adapter per job board: `{ name, byKeyword?, needsKey?, noCache?, cacheKey?, fetch(opts), map(raw) }`
- `src/sites.js` — the job-site DB: company boards on Greenhouse/Lever/Ashby/Workable/SmartRecruiters/Recruitee.
  `data/sites.seed.json` (committed starter list, ~200 boards) merged under `data/sites.json` (runtime, env `SITES_DB`, gitignored)
- `src/sources/key-apis.js` — more US job APIs with keys (2026-12-20 user request; official APIs only, NO resold
  LinkedIn/Indeed/Glassdoor scrapes; exception 2026-12-22: the user's Apify LinkedIn/Indeed actors below): `fantastic` (Active Jobs DB, data.fantastic.jobs/v1/active-ats, Bearer; billed
  per job -> ONE request per search, all skills OR'ed in `title`, FANTASTIC_JOBS_LIMIT 50/deep 100; career-site/ATS
  links), `jooble` (POST jooble.org/api/<key>, US key, 100/day; getJson `hide` keeps the key out of error messages).
  In USER_KEY_SERVICES, testKey, quotaFromHeaders (fantastic x-api-jobs-* -> unit 'jobs'), SOURCE_SITES. Careerjet
  left out (docs unreachable 2026-12-20). Formats from docs; NONE tested live. USAJOBS and Findwork were removed
  2026-12-21 (user: "remove unnecessary api services"), with Serper, JSearch and the ZipRecruiter publisher API.
  `apify` (2026-12-21 user request "import apify.com api"): POST api.apify.com/v2/acts/<actor>/run-sync-get-dataset-items
  (Bearer APIFY_TOKEN, body = actor input, retries 0: a rerun is billed; `runActor`). Job-board actors chosen by the
  user ONLY (2026-12-22 user decisions, reversing the earlier "no resold LinkedIn/Indeed scrapes" rule for these; the
  Career Site actor is gone): `APIFY_JOB_ACTORS` {id, site} = fantastic (fantastic-jobs~advanced-linkedin-job-search-api,
  ~$1.50/1,000: timeRange 24h|7d, limit, titleSearch, descriptionType text, locationSearch, aiWorkArrangementFilter ->
  `fantastic.map` + LinkedIn url, apply = external_apply_url / non-LinkedIn url unless direct_apply), scraper
  (cheap_scraper~linkedin-job-scraper, ~$0.70/1,000: keyword, maxItems, saveOnlyUniqueItems, publishedAt r86400|r604800|
  r2592000, locations, workType; out jobTitle, companyName, jobUrl, jobDescription, salaryInfo, applyUrl/applyType),
  rapid (worldunboxer~rapid-linkedin-scraper, $0.10 + $0.25/1,000 with details: jobs_titles, location, jobs_entries,
  include_job_details, posted_within "Past 24 hours|Past Week|Past Month"; out job_id, job_url, job_title, company_name,
  job_description, salary_range, posted_date, easy_apply; NO apply link), johnvc (johnvc~linkedin-job-search-scraper,
  $0.01/1,000: search_mode search {keywords = terms OR'ed, location, datePosted past24h|pastWeek|pastMonth, maxItems} ->
  resultType jobListing rows (no description/apply), then one job-mode run {search_mode job, jobUrls} = `linkedInDetails`
  (resultType job: applyType external|linkedin, externalApplyUrl, description (text or {text, html})); not on Vercel /
  APIFY_JOB_DETAILS=off), indeed (borderline~indeed-scraper "Indeed jobs scraper [PPR]", $5/1,000: query (OR'ed), country
  (gb -> uk), maxRows, sort date, fromDays 1|3|7|14, enableUniqueJobs, includeSimilarJobs false, remote 'remote'; out
  jobKey, jobUrl, title, companyName, location {formattedAddressShort, city, admin1Code}, isRemote, workingSystem,
  salary {salaryType HOURLY|YEARLY…, salaryMin/Max, salaryText} (-> yearly), descriptionText, datePublished, applyUrl,
  isEasyApply (Indeed Apply)), valig (valig~linkedin-jobs-scraper, ~$0.40/1,000: keywords (OR'ed), location, limit,
  datePosted r86400|r604800|r2592000, urlParam [{f_WT: 2}] for remote; out id, url, title, companyName, description,
  salary, applyType EASY_APPLY…, postedDate; no apply link shown on its page), curious (curious_coder~linkedin-jobs-
  scraper, ~$1/1,000: urls = one LinkedIn search address built from keywords/location/f_TPR/f_WT (passed to Apify,
  never opened by us), limitPerSource, scrapeCompany false; out id, link, descriptionText, salaryInfo [], postedAt,
  applyUrl ('' = none), applyMethod (…OnsiteApply = Easy Apply, OffsiteApply), workRemoteAllowed, workplaceTypes),
  bebity (bebity~linkedin-jobs-scraper, ~$1/1,000: titles, locations, rows per title (limit / titles, ≥ 10),
  publishedAt, workTypes ['2'] remote, companyProfile/enrichCompany false; out id, jobUrl, description, salaryMin/Max/
  Currency/Period, applyType EXTERNAL…, applyUrl, publishedAt, workType), glassdoor (valig~glassdoor-jobs-scraper,
  2026-12-22 user request, ~$0.40/1,000, site 'glassdoor', apply 'search': keywords = ONE phrase -> one run per term (≤ 3,
  `glassdoorRuns`, limit shared, ≥ 10 each), location, daysOld (≤ 30), sortBy date_desc, remoteWorkType; out id,
  url /job-listing/j?jl=<id>, title, employer {name}, location {name}, pay {currency, period ANNUAL|HOURLY…, min, max},
  description (HTML), ageInDays (-> postedAt), easyApply; NO apply link: company-link.js looks it up). All run in
  parallel per search (allSettled, items tagged `_actor`), APIFY_JOBS_LIMIT 50/deep 100 EACH (~$0.50 a search with all, mostly Indeed); env
  APIFY_ACTORS (default all, `apifyActors()`). No duplicates (2026-12-22 user request "make them not duplicated and not
  repeated with the existing jobs in the current profile"): LinkedIn links -> canonical /jobs/view/<id> (`canonicalLi`,
  ids `apify:li:<id>`); fetch maps every item (`apifyMap`) and `mergeCopies` keeps one per job (normalize.js
  `boardJobKey`: 'li:<id>' from any LinkedIn link form / currentJobId, 'in:<jk>' for Indeed, 'gd:<jl>' for Glassdoor) = the most complete copy
  (`fullness`: apply link 8, description 4, salary 2, date 1) filled in from the others (apply link + kind, longer
  description, salary, date, company, place; `viaAlso`); note "N duplicates merged → M jobs"; items go out as
  {_job} (map passes them through). `boardJobKey` is also a dedupe key in filterJobs (key3), autopilot queueJobs /
  newJobsCount / knownKeys (from each match's job.url / urlKey and the cleared keys), importJobs, api.js shared
  knownKeys/isKnown and applied.js jobKeys: a job the profile already has (any link form, any title spelling) is never
  queued again.
  Actor picker (2026-12-22 user request "make actor selection to search job when you click search"): APIFY_JOB_ACTORS
  entries carry label / price ($ per 1,000) / apply (yes | page | search | no); APIFY_ACTORS = what the server offers
  (`apifyActorList`, `offeredActors`), `apifyActors(env, picked)` narrows it to the keys ticked. "Search now" opens
  dialog `#searchPick` (dashboard `runNow` -> `GET /api/me/apify-actors?profile=` {actors, token, ownToken, perActor,
  picked}; skipped without an Apify token; two groups (2026-12-22 user request "search option to LinkedIn seeking and
  out of LinkedIn seeking"): LinkedIn / Outside LinkedIn (`spGroup`: site !== 'linkedin'; Indeed, Glassdoor), each a
  fieldset with a group box (indeterminate when partly ticked); "Where to look" `#spWhere` LinkedIn + outside /
  LinkedIn only / Outside LinkedIn only (derived from the ticks; a click keeps a partial pick inside a group, else the
  whole group); With apply links / Select none; cost estimate = price × perActor)
  -> `runSearch(actors)` -> `POST /api/profiles/:id/run {actors}` (`cleanActorKeys`) saves `profile.searchActors`;
  runProfile `actors` else profile.searchActors -> `opts.apifyActors` (scheduled runs use the saved pick; none saved =
  all). No actor ticked -> source `skipFor` (collect.js generic hook) "no Apify actor picked for this search".
  An outside https apply link (`ownApply`: not LinkedIn/Indeed/Glassdoor) -> `companyUrl` + `applyFrom: 'linkedin'|'indeed'`;
  applyType EASY_APPLY / INDEED_APPLY / EXTERNAL. `apifyActor()` still REFUSES every other actor naming
  LinkedIn/Indeed/Glassdoor/ZipRecruiter/Dice/…. The service itself never opens LinkedIn/Indeed/Glassdoor pages; the extension
  never submits there. Quota = `GET /v2/users/me/limits` (free; user-keys `apifyLimits`, unit 'USD', in
  refreshQuotas + Check). Formats from Apify's actor pages; NOT tested live
- `src/sources/boards.js` — per-ATS adapters, per-board cache + background refresh, discovery (`discoverFromJobs`) and name guessing (`guessCompany`)
  Memory (2026-12-22 user request "reduce the memory usage"; the server was ~780 MB RSS): the board cache = ~32,000 tech
  jobs from ~920 boards, ~160 M description chars = ~380 MB heap. normalize.js `compactText` (in `plainText`, so every
  board text): typographic marks -> ASCII (one ’ made V8 store a text at 2 bytes a char: 88 % of them), emoji/zero-width
  dropped, cut to 6000 and copied through Buffer (a 1-byte flat string; `.slice` kept the uncut original alive).
  Search TTL cache: expired entries swept on set (≤ once a minute), CACHE_MAX_ENTRIES 200 (was 500, never swept);
  `boardAllJobs` keeps BOARD_ALL_CACHE 10 whole boards (was 30). test/memory.test.js
- `src/sources/websearch.js` — Google web results via Brave / SerpApi(engine=google) (`BRAVE_API_KEY`, `SERPAPI_KEY`;
  provider order brave, serpapi): `site:` queries per group (linkedin, indeed, ziprecruiter, boards, more), only single-job pages kept,
  title/company/location parsed from result title + URL. `wideOnly`: runs only when `opts.wide` (profile "Search now",
  `wide=1`, `--wide`, profile `auto.wide`). Never fetches LinkedIn/Indeed pages. Board links feed `discoverFromJobs`.
  Provider `apify` (2026-12-22 user request "more jobs from LinkedIn job posts with the Apify API"; order brave, serpapi,
  apify; own key first; WEB_SEARCH_PROVIDER=apify picks it on the server; since the LinkedIn actors (2026-12-22) it
  runs only with APIFY_WEB_SEARCH=on) =
  `apifySearch`: Apify's official Google Search Results Scraper (`apify~google-search-scraper`, APIFY_SEARCH_ACTOR
  passes `apifyActor`'s refusal list; key-apis.js loaded by dynamic import: a static one makes a module cycle): every
  planned query in ONE run per page count (input queries one per line, maxPagesPerQuery, quickDateRange `<recency>1`,
  countryCode, languageCode; output one record per page: searchQuery.term + organicResults {title, url, description}),
  LinkedIn queries WEB_SEARCH_LINKEDIN_PAGES (5) pages, ≤ APIFY_SEARCH_MAX_PAGES (150) pages a search (from $1.80 per
  1,000 pages), run timeout 150 s (45 on Vercel), retries 0. Only Google's results. Mock in dev/mock-fetch.js; format from Apify's docs, NOT tested live.
  Window (2026-12-22, user: "not finding LinkedIn jobs via Apify": a 1-day profile asked Google for "past 24 hours" and
  got 1 result; Google lists job pages late): `googleWindow(days)` = days + WEB_SEARCH_LAG_DAYS (2): Apify
  quickDateRange `d3`, SerpApi `qdr:d3`, Brave freshness `YYYY-MM-DDtoYYYY-MM-DD`; filterJobs still drops snippet-dated
  older jobs. Apify note = queries, pages, results, job pages, LinkedIn count (+ `[websearch] Apify …` console line);
  collect.js keeps a source's note on cache hits ("(cached)"); run summaries carry `cached`. Apify runs take 1-3 min:
  "Search now" (waitMs 50 s) usually reports websearch pending and the next run reads it from the cache
- `src/sites-cli.js` — `npm run sites -- list|add|guess|check|remove`
- `src/store.js` — JSON-file collections (users, profiles, matches) in `DATA_DIR`, 0600, atomic writes
- `src/auth.js` — scrypt passwords, HMAC-signed session cookie (no session store), hashed API tokens, login throttling, `ensureAdmin` (ADMIN_EMAIL/ADMIN_PASSWORD)
- `src/api.js` — auth, profile, queue (`matches`) and admin routes (profile DELETE = `deleteProfile`: its matches, its
  share links, the owner's syncs into it and `gmail.profileId` -> null; Redis gets HDELs; test in vercel.test.js);
  `src/cleanup.js` `cleanOrphans({dryRun})` (2026-12-22, leftovers of profiles deleted earlier): matches of missing
  profiles (older than GRACE_MS 10 min: another instance's new profile), share links scoped to one, user syncs into
  one; Gmail settings untouched. `GET|POST /api/admin/cleanup` (count / remove) -> Admin `#cleanupPanel`; /api/cron runs it; `src/profiles.js` — validation, profile→search options, cover letter/packet
- `src/queue-filter.js` — Review & apply search/filter/sort (q with "phrases" and -exclude, platform, work, minFit,
  salary, since, sort) for `GET /api/profiles/:id/matches[.csv]` (+ `facets`, `matched`, `total`; `page`/`perPage` ->
  `page`, `pages`); UI toolbar + pager (`pg`, `renderPager`, per page in localStorage `jc.perPage`) in dashboard.js.
  ⚡ Auto apply works on the whole filtered stage (`loadPool`, limit 1000), not the page.
  🗑 Clear jobs (2026-12-21 user request "clear searched job links in Review & apply"): `POST /api/profiles/:id/clear`
  {status new|skipped ('' = both), the list's filters, keepOut (default true), dryRun} removes those matches
  (never `appliedAt`, never applied/interview/offer/rejected, not hidden ones); keepOut -> `profile.clearedKeys`
  (autopilot `withCleared`: urlKey/titleKey, newest last, ≤ MAX_CLEARED_KEYS 4000) that `knownKeys` (queueJobs,
  newJobsCount) treats as known; importJobs does NOT check them (an explicit import is allowed). profileView never
  sends the keys, only `clearedCount`; `DELETE /api/profiles/:id/cleared` forgets them. UI: `#clearJobsBtn` in the
  filter status row (stages New/Skipped/Everything), dialog `#clearJobs` (dry-run counts, "only the filtered" /
  "all in the stage", Keep out box, "Let them come back")
- `src/autopilot.js` — scheduler: runs due profiles, queues new matches (deduped); NEVER submits applications.
  All jobs (2026-12-25 user request "show me all job posts"; runs had found 128 / queued 100): `auto.maxPerRun` 0 =
  every new job (default; '' / 'all' / undefined = 0; else 1-500), "Search now" (reason manual) always queues all;
  free-first scheduled runs still count to 25 for "enough". KEEP_PER_PROFILE 2000; queue per page 10/20/50/100/All
  (2000, server cap). Editor `#autoMax` select "All it finds" / Best 25…200. `queueJobs` `addLogo`: a known job found
  again with a logo gives it to the queued copy
  Schedules (2026-12-20 user request "fixed time and date based on weekdays"): `src/schedule.js` (pure) `cleanSchedule`
  -> profile `auto.mode` every|weekly, `days` [0-6, 0 = Sun], `times` ['HH:MM' ≤4], `tz` (IANA, Intl-checked, else UTC);
  `nextRun(auto, from)` (zone wall time -> UTC via Intl offsets, DST-safe), `scheduleText`. runProfile sets nextRunAt by
  it; profile POST/PUT: weekly -> nextRunAt = next slot (not "now"), every -> null as before. Local ticks every minute;
  Vercel only at its daily cron. Editor: When select, day chips (Weekdays/Every day/Weekends), time inputs, zone select
  (browser zone first), next-run preview (dashboard `nextWeekly` mirrors the server rule)
- `src/shared-links.js` — JobLink Shared (2026-12-20 user request: "broadcast… save their api credit"): collection
  `shared` (store NAMES) of jobs from PAID_SOURCES (= adapters with needsKey; a test keeps them equal) found by any
  member's search (server.js `search(opts, user)`) or autopilot run: listing fields only + 400-char snippet, `seen`,
  lastSeenAt (bumped ≤ hourly), never who found it. Pruned after SHARED_LINK_DAYS (14) / past SHARED_LINK_MAX (2000).
  `sharedSource` (ALL_SOURCES.shared, free, noCache; source 'shared', `via`) feeds every search unless the member's
  `user.shared.use` is false (`withSharedPrefs` -> opts.noShared); filterJobs prefers a search's own copy over the
  shared one. `user.shared` {share, use, saveCredits (all default on), seenAt}. Save credits: scheduled runs
  (`fetchForRun`) ask free sources + shared first and the paid ones only if fewer than maxPerRun new jobs (paid status
  "not asked: … credits saved"); manual "Search now" always asks all. Routes: `GET /api/shared` (q, fit=1, new=1,
  page; items have `have`/`fits`/`isNew`), `GET /api/shared/summary` {fresh, fitting} (nav badge, Overview
  `#sharedAlert`), `POST /api/shared/seen`, `PUT /api/me/shared`, `DELETE /api/shared` (admin), import picked ones via
  `POST /api/profiles/:id/import {sharedIds}`. UI: Settings → JobLink Shared (`#shared`, dashboard `showShared`)
- `src/link-transfer.js` — export/import of a member's links: `GET /api/me/links.json|csv[?profile=&status=new,applied…]`
  (status = comma list of MATCH_STATUSES, empty = all; UI state checkboxes `.x-status`) (exportRows: no
  notes/letters/descriptions; CSV formula cells prefixed with '), `POST /api/profiles/:id/import {text}` (parseLinks:
  our JSON, a JSON array or CSV with title + url headers; ≤ MAX_IMPORT 1000; http(s) links only) -> `importJobs`: skips
  any job the profile OWNER has in any profile (urlKey/titleKey) and repeats in the file, refits, queueJobs (blocked
  sites dropped). Returns {added, duplicates, blocked, invalid}
- `src/share-links.js` — share links (2026-12-20 user requests "share online in the web browser to other users of this
  service", then "make it simple … others can sync it"): LIVE links. Collection `shares` {token (18 random bytes
  base64url), ownerId, ownerName (first name only), profileId ('' = all the owner's profiles), title, views, adds,
  revoked}; no expiry; `createShare` returns the existing working link for the same scope (one per scope, ≤
  MAX_ACTIVE_SHARES 20). `shareJobs(s)` = the owner's CURRENT jobs in scope with status new/applied/interview/
  offer, listing fields only (no status/notes/letters/descriptions/email), newest first, ≤ MAX_SHARE_LINKS 500 (old
  snapshot shares with `links` still served). Sync: `user.syncs` [{token, profileId, since, lastSyncAt, lastAdded}]
  (≤ MAX_SYNCS 20; not your own link); `followShare` (accepts a whole pasted URL) + `syncFollowed` -> `syncShare` =
  importedJob + importJobs (never one they have; adds counted on the link). Autopilot `runProfile` syncs the links
  going into that profile (summary `synced`). Routes: `GET /api/shares` {shares (scope, count, views, followers,
  adds), following (title, from, count, fresh, profile, lastSyncAt)}, `POST /api/shares {profileId}`,
  `DELETE /api/shares/:id` (owner/admin: off), `POST /api/shares/sync` ({link|token, profileId} = start; {token} or
  {all:true} = sync now), `DELETE /api/shares/sync?token=` (stop), `GET /api/shares/view/:token` (any approved member;
  links with `have`, `following`; views counted when not the owner), `POST /api/shares/view/:token/import {profileId,
  items}` (add picked ones once). URL = `/app.html#share/<token>` (signed-out visitors go through login `?next=`).
  UI: JobLink Shared → "Share your job links" (Jobs from + Get share link, Copy, navigator.share, table Jobs/Opened/
  Syncing/Added, Turn off) and "Sync a link" (paste + Into profile, Links you sync: Sync now / Stop / Sync all now);
  `#share/<token>` view (dashboard `showShareView`: 🔄 Sync into a profile, or tick and "Add selected once").
  Found time line (2026-12-22 user request): `share.found` = {days} (rolling "in the last n days", 1-365) or {from, to,
  start, end} (calendar days in the owner's zone via the browser `offset`; either end open) from `cleanFound`
  (POST /api/shares {foundDays | foundFrom, foundTo, offset}); `onTimeline` filters by match.createdAt; one link per
  scope + time line (`foundKey`); `foundText` -> `found` on own links, followed links and the view; view rows carry
  `foundAt` (Found column). UI: `#slFound` select (Any time / 24 h / 3 / 7 / 14 / 30 / 90 days / Between dates…
  -> `#slRange` dates), tag on the link rows
- `src/resume-text.js` — PDF (objects, ObjStm, Flate/ASCII85, ToUnicode CMaps) / DOCX (mini zip) / txt → text; all inflates capped
- `src/skills.js` + `src/skills-data.js` — skills catalog, `readResume`, `jobFit` (title 3 / tags 2 / description 1;
  "strict" aliases like Go/Express/REST only count when written that way, never from descriptions; description skills
  in "nice to have"/"a plus"/"preferred" lines (or under such a heading) and the other choices on an "X, Y or Z" line
  when the candidate has one are left out (`optionalSkills`); board category tags like "C++-Engineer" are ignored). Search params
  `known`/`years`/`minFit`/`fit` → `filterJobs` sorts by fit band (10 %) then platform. Profiles have `knownSkills`, `minFit`
- `src/google.js` — Sign in with Google (OIDC code flow + PKCE + state/nonce in a signed cookie `jc_google`; ID-token claims
  checked, signature not needed: it comes from the token endpoint over TLS). Modes login/link/gmail; one callback URI.
  Auto-link by email only for Gmail/Workspace addresses (a pending account's password is cleared then)
- `src/gmail.js` — job-alert import: Gmail search for alert senders, message used only if the FIRST Authentication-Results
  (mx.google.com) has dmarc=pass for that domain; `jobsFromAlert` parses title link + "Company · Place" lines; links
  must be on the site's own domain. Refresh token sealed (auth.js `seal`, AES-GCM from the session secret). Queues via
  autopilot `queueJobs`. Email layouts were written from typical alerts, NOT checked against real ones yet.
  Alerts only when `gmail.profileId` is set ('' = replies only). Reply tracking (2026-12-18 user request; `gmail.trackReplies`,
  default on): `src/gmail-replies.js` (pure) `REPLY_QUERY` (subject words OR ATS sender domains, not sent/drafts/chats;
  own `replySeen`, `lastReplySyncAt`, first run GMAIL_REPLY_DAYS 30), `classifyReply` (offer > rejected > assessment >
  interview > received > viewed > other; quoted text cut), `replySender` (DMARC like alertSite -> `verified`),
  `findJobForReply` (company in From name/subject 3, in the text 3 from ATS senders else 2, own domain 3, title +2;
  ≥3; same-company tie without a title -> unmatched), `replyPatch` (`match.replies` ≤20 {id, at, kind, from, subject,
  snippet, verified} (never the body), `lastReply`, status only if verified/trusted and newest, `nextStatus` never
  backwards / past an offer, `statusBy` {replyId, from} for `unlinkPatch`), `replyStats`. Unmatched recognized replies
  -> `user.gmail.unmatched` (≤50). Routes `GET /api/gmail/replies`, link/dismiss, unlink. Track page: KPI row, 📩
  Replies panel, card chips; Overview "x% got an answer". A manual status change clears `statusBy`.
  `GOOGLE_SIGNIN=off` (google.js `googleSignin`): no Google login/link, Gmail connect still works. Reply emails NOT
  checked against real ones yet
  App password / IMAP (2026-12-24 user request "connect Gmail … invite and interview link … reject mail in the job
  list status"; no Google OAuth client is set up): `POST /api/gmail/imap {email, appPassword}` (rate 5/min) ->
  gmail.js `connectGmailImap` (16-letter app password from myaccount.google.com/apppasswords, one sign-in to check,
  sealed as `gmail.pass`, `gmail.mode 'imap'`; never returned; no 7-day expiry). `openMailbox(user)` = one
  {list(q), get(id), close} for both modes (syncGmail, importAlerts, importReplies). `src/imap.js` (tls, no deps):
  LOGIN, LIST \All, EXAMINE (read-only), UID SEARCH X-GM-RAW (the same Gmail queries), X-GM-MSGID, UID FETCH
  BODY.PEEK[]<0.300000> (never marks read); `src/mime.js` turns a raw message into the Gmail API shape (multipart,
  base64/QP, RFC 2047). gmailPass also runs without OAuth (IMAP members only then). Replies now carry `links` (≤ 3
  https: meeting/scheduling/assessment hosts, ATS paths; `replyLinks`) and `when` (DTSTART of an attached .ics,
  `inviteTime`); 'other' + time / meeting link -> interview, assessment link -> assessment; REPLY_QUERY also matches
  .ics invites; `lastReply` {at, kind, subject, verified, link, when} (no link for a rejection). UI: Settings → Gmail
  form `#gmailImapForm` (OAuth link only when configured); Review & apply cards `replyLine` (📩 Interview invite · Tue
  Jan 5, 12:00 · Join / Schedule ↗; ✕ Rejected), Track cards too; `gmailKick()` syncs when the queue opens (≤ once per
  30 min, reloads on matches). test/gmail-imap.test.js (fake IMAP server). NOT tried against real Gmail
- `src/user-keys.js` — (2026-12-22 user request: SerpApi, Adzuna, Brave, Active Jobs DB, Jooble `retired`: hidden from
  Settings → Job search unless a key is saved (row says "no longer offered", Remove only); a saved key still works;
  their adapters lost `userKey` (no "add your own key in Settings" hint); server .env keys untouched)
  customers' own keys for every job-search service (`USER_KEY_SERVICES`: serpapi, adzuna,
  brave, fantastic, jooble, apify + one per AI service in group "tailor", listed on the Tailor page; Settings → Gmail & account list, `GET|PUT /api/me/keys`, `POST /api/me/keys/test`):
  sealed on the user (`apiKeys`), never returned (last 4 only). `withUserKeys(opts, user)` puts them (+ a usage
  recorder) on search options under Symbols (`src/sources/keys.js` `KEYS`/`USAGE`/`apiKey`/`usage`/`adzunaCreds`: not
  in JSON or cache keys); server search + autopilot `runProfile` attach them; the customer's key beats the server's.
  Adapters with `userKey: true` take `enabled(opts)` and pass `usage(opts, ENV)` to getJson (`onHeaders`) ->
  `user.apiUsage[service]` {calls, quota}. Credits left: SerpApi Account API (free), Brave headers
- `src/tailor.js` — Tailor: `parseJob` (pasted job description -> job fields + fit, `POST /api/profiles/:id/jobs`;
  the "+ Add job" UI was removed 2026-12-18, the route stays) and `tailorMatch` (one queued job -> cover letter, highlights, matched/missing
  skills, keywords, missing fields; saved as `match.tailored` + `packet.coverLetter`, the description as
  `match.description`). Raw HTTP (no SDKs: no deps). Per-user settings `user.tailor`
  (Settings → Tailor (AI), `#tailor`, `GET|PUT /api/me/tailor`): mode auto|ai|rules (old 'claude' = ai), provider
  (`src/ai-providers.js`: anthropic, gemini, groq, openrouter, apikeyfan, openai, xai, mistral, deepseek; '' = env TAILOR_PROVIDER
  or anthropic), model (Claude: `TAILOR_MODELS` presets or a typed `claude-*` ID; others: from `listModels` =
  `GET /api/me/tailor/models` live /models lists, cached 10 min; '' = `<SERVICE>_MODEL`), effort (Claude only), letter
  length/tone/instructions, serverKey, autoTailor. Switching provider clears the model. `tailorPlan(user)` decides
  engine ai|rules|none + key (own key in user-keys, group "tailor", service id = provider id, else the env key).
  `aiJson` -> `claudeJson` (Messages API, structured outputs; fallbacks "default" only for presets that support it)
  or `openaiJson` (chat completions at a FIXED base URL per provider: json_schema strict or json_object + schema in the
  prompt; a 400 retries once with the schema in the prompt only; `looseJson` strips <think>/``` ). Groq is `serial`
  (resume after the letter: tight TPM). Custom AI (2026-12-21 user request: their Codex-style proxy as the default):
  provider `custom` (`serverOnly`: no customer key, listed only when CUSTOM_AI_BASE_URL is set) = ai-providers.js
  `customAi()` from env (CUSTOM_AI_BASE_URL https only / http localhost, _API_KEY, _MODEL, _WIRE chat|responses,
  _EFFORT -> reasoning_effort / reasoning.effort, _HEADERS JSON (no Authorization/Host…), _FORMAT, _LABEL) via
  `providerInfo(pid)`; `responsesJson` = POST {base}/responses (instructions + input, text.format json_schema, output
  message output_text). TAILOR_PROVIDER=custom = everyone's default. Mock host ai.example.test (needs x-team: jobs).
  NOT tested against a live endpoint. Results carry `engine: 'ai'`, `provider`, `who`, `model`. Auto mode falls back
  to `parseJobRules` on any `AiError`. Free tiers researched 2026-12-17 (Gemini, Groq, OpenRouter :free; Grok/OpenAI
  none). Mocked in dev/mock-fetch.js; NONE tested against the live APIs.
  APIKey.fan (2026-12-21 user request "add apikey.fan/keys -> api key in job search api keys"): provider `apikeyfan`
  (AI relay, OpenAI-compatible FIXED base https://api.apikey.fan/v1, Bearer key from apikey.fan/keys, env
  APIKEYFAN_API_KEY / APIKEYFAN_MODEL, json_schema); `listed: true` -> its user-keys row (group 'tailor') also shows in
  the Settings job-search key list (dashboard renderKeys). Endpoints from its home page; NOT tested live.
  Tailored resume (`settings.resume`, `{resume}` on the tailor call): a second Claude call in parallel (RESUME_SCHEMA;
  time: RESUME_AI_SECONDS 150 on our server (nginx proxy_read_timeout 240s), on Vercel the whole tailoring ≤ 55 s
  (`resumeTimeout`); the letter keeps 55 s. AI resume fails in auto mode -> rules resume + `withAiMiss` (2026-12-21):
  `resume.aiError` {who, message, at}, its first changes line says why (shown as a ⚠ box in the Tailor box) in place
  of "Set up an AI service…"; Tailor mode rules -> "Every word is from your resume (Tailor mode: built-in rules).";
  rules: `resumeRules` = `src/resume-parse.js` parseExperience/parseEducation (common header layouts; unreadable ->
  kept raw in `extra`), `groupSkills` (Languages, Frontend, Backend, … from the catalog category; the job's first),
  `leadWith` (bullets naming the job's skills first)) from `profile.resumeText` -> `match.resume` {doc, text, changes};
  RESUME_RULES has a senior-SWE style guide (headline, groups, verb-first bullets, no invented metrics, NO page limit:
  user 2026-12-18, keep 4-7 bullets for recent jobs). `addSkills` puts each added skill in its group. Parser handles
  PDF text without bullet marks ("Title | Company", "Dates | Place", "(continued)" merged, wrapped lines joined).
  Smarter resume (2026-12-20 user request, "doesn't fit a professional tailored resume"): two-column PDFs put a job's
  dates + place after its first bullets -> `metaOnly` lines glued to the job above when the next line is a bullet
  (they used to cut the job: 7 of 11 bullets lost); bullets keep their trailing comma until the end (wrap join);
  "(Remote)" in a title -> location "City, ST (Remote)". `parseSkillGroups(skillsBlock(text))` = the resume's OWN
  groups ("Group\nitems" with wrapped lists, or "Group: items"; `skillsBlock` keeps "Languages"/"Tools" headings in
  the Skills section), kept in order with the job's skills first (`ownSkillGroups`, `ownSkills: true`), else
  groupSkills. Headline = title line under the name (`ownTitle`) | job skills (profile.headline only if short, not a
  sentence); summary: later sentences naming the job's skills move up (`leadSentences`). RULES_RESUME_VERSION 3.
  AI resumes go through `repairResume(ai, rulesDoc, profile)`: missing dates/places, dropped jobs, dropped bullets
  (word overlap < 0.4, up to the original count), skills (< 70 % of own groups kept / < 40 % catalog -> the rules'
  groups), a headline title not in the resume (the posting's) -> own title; noted in changes; `checked: true`.
  Older AI resumes are repaired on download (`refreshedRulesResume`, added skills put back). RESUME_RULES now keeps
  own skill groups and every bullet. `matchingGroup(groups, catalogGroup)` (stem match) used by addSkills too.
  Files from `src/resume-doc.js` (monochrome, spaced headings + rule, skills column (`labelColumn`; .docx: tab stop +
  hanging indent, so wrapped lists line up under the group as in the PDF); contact line = `contactOf(doc)` (drops the
  person's name (`isOwnName`), the headline and repeats: an AI sometimes put the name first, 2026-12-21; cleanResume
  too; .txt download rendered from the doc); each job = bold company + place
  right / bold role + italic dates right, hairline between jobs; PDF Helvetica/-Bold/-Oblique WinAnsi, .docx = stored
  zip, text), `GET /api/matches/:id/resume.*`, named like the uploaded resume (profile `resumeFileName`, set on upload,
  editable; profiles.js `resumeFileName()`, also the extension's attached file; else Name-Resume-Company). Rules resumes carry `v` (RULES_RESUME_VERSION); older ones are rebuilt
  on download (`refreshedRulesResume`).
  Resume instructions: `settings.resumeInstructions` (≤10000 chars) appended to RESUME_RULES in <resume_instructions>.
  Resume mode (2026-12-21 user request "only my prompt, or my prompt + add missing skills"): `settings.resumeMode`
  builtin (default: RESUME_RULES + instructions) | prompt | prompt+skills (`RESUME_MODES`, `promptMode`). Prompt modes:
  `resumeSystem` = PROMPT_RESUME_RULES (facts + format only) + `<resume_prompt>`; the prompt is required (400 when
  empty); `repairResume(..., {loose: true})` leaves out jobs/bullets/skills the prompt cut (still fills dates/places,
  education, summary, own title); resume `style: 'prompt'`. `addedSkillLimit(settings)` (prompt -> 0, prompt+skills ->
  maxAddedSkills or 3, builtin -> maxAddedSkills) is what tailorMatch and the re-check use. UI: Settings → Tailor →
  Tailored resume radio "How to tailor the resume" (dashboard `resumeModeSync`).
  Full descriptions: `queueJobs` keeps `match.description` (≤8000) for the best QUEUE_DESCRIPTIONS (30) new matches of a
  run when the listing had >400 chars; `trim` drops untailored ones past the newest 300 (Redis loads the queue whole).
  `loadDescription` (+ `POST /api/matches/:id/description`, auto-run when the Tailor box opens and inside tailorMatch):
  stored, else boards.js `boardDescription` (the board's cached list by job id / URL / id in the URL; SmartRecruiters'
  single-posting API), else `src/find-description.js`: `companyBoardPosting` (site DB by company name, else
  `guessCompany`; `sameTitle` = equal word sets minus filler/locations/company, Sr=Senior, II=2; `sameCompany`) and
  `googleJobsPosting` (customer's/server's SERPAPI_KEY: google_jobs search "title company"; one request). Found -> saved (`description`, `descFrom`, `job.companyUrl`
  = the company's own posting, shown as "Company site ↗", matched by the extension lookup); a paid miss ->
  `descLookup` (not repeated for 7 days). Prepare looks first when the description is short (`descWhy` -> check).
  LinkedIn/Indeed/ZipRecruiter/… pages are NEVER read (ToS, browser add-ons included): else the user pastes.
  Missing skills (`missingSkillsOf` = tailored ∪ job missingSkills): ≥ `skillGapAt(resume.addLimit)` (4 at most 3 added) -> apply-check blocker
  'skillgap' (only catalog technologies count; an AI's domain words only when job.fit < 50; `missingSkillsOf(match,
  profile)` drops skills the profile shows NOW and reads `tailored.missingSkills` only from AI tailoring); fewer than `skillGapAt(limit)` (= max(4, limit+1)) -> `addSkills` puts up to
  `settings.maxAddedSkills` (Settings → Tailor select, 0 = off, default 3, ≤ MAX_ADDED_SKILLS 10; 2026-12-20 user
  request; old `addMissingSkills` box maps to 3/0, still saved as maxAdded > 0; `resume.addLimit` keeps the limit and
  apply-check's 'skillgap' uses `skillGapAt(resume.addLimit)`) in the tailored resume's skills (`resume.added`, a changes line, check warning "Added to your tailored resume").
  Almost all (2026-12-24 user request "Tailor still misses skills … leave only 2 and fill almost all"): tailor
  setting `addMost` (default on; Settings select "Almost all", sends maxAddedSkills 3 + addMost): `skillsToAdd(missing,
  limit, addMost)` = all when ≤ limit, else the first min(MAX_FILL 15, max(limit, n − KEEP_OUT 2)) of `rankedMissing`
  (the posting's ATS skills the profile lacks, by weight, + missingSkillsOf; ≤ 20); `resume.addMost`; apply-check's
  'skillgap' then counts only the skills still left; recheck / PUT /api/me/tailor follow addMost too
  Importance (2026-12-25 user request "fill almost all skills the job description needs; not the 1-2 that aren't
  important"): skills.js `skillImportance(job, description)` (a line under a requirements heading or a strong line
  ("required", "must", "N+ years", "experience with") 2, nice-to-have 0.25, else 1, description part ≤ 6; title +6;
  tags +3 only when not only in nice-to-have lines) and `skillTerms(raw)` (an AI's missing list -> real skill names:
  splits "A, B or C", catalog names, else ≤ 3 capitalised/tech-like words; sentences, "N+ years …" dropped).
  `rankedMissing` = [{label, w}]; `skillsToAdd` (addMost, checked before `≤ limit`): by weight, the last ≤ KEEP_OUT 2
  only left out when w < MINOR_SKILL 1.5 (so a list of all important skills is added whole), ≤ MAX_FILL 15.
  apply-check `study` = skillTerms of the list
    Auto bid = profile `auto.tailor` off|letter|all + `auto.tailorMax`: `queueJobs` marks the best new matches
  `tailorPending` (+ keeps `description`), `tick()` runs `tailorPendingMatches({deadline})`. Never submits anything
- `src/company-link.js` — company links for LinkedIn, Indeed and Glassdoor jobs (2026-12-22 user requests: Apify "Apply URL" +
  an AI (first OpenAI, now the Codex Custom AI); then "make them linked apply links to the direct jobsite links if possible" for the new actors). `linkSite(job)`
  'linkedin'|'indeed'|'glassdoor'|'' (`isLinkedInJob`, `isIndeedJob`, `isGlassdoorJob`: a /…?jl=<id> listing; its jobs go
  straight to board -> AI; pill mark "g", filter `link=glassdoor`, facet `link.glassdoor`). Step 0: a job from an actor with an outside apply link
  (`linkFromListing`: applyFrom = its site) is queued found via 'linkedin'|'indeed' (pill "in LinkedIn → company link" /
  "i Indeed → company link"). `queueJobs` marks the other new LinkedIn/Indeed jobs without `companyUrl`
  `companyLink.state 'pending'` (`from` = site; COMPANY_LINK_PER_RUN 20; reasons schedule/manual/gmail/import/share;
  keeps their description (> 200 chars) as `description`) and calls `resolveSoon()` (background, not on Vercel);
  `tick()` runs `resolveCompanyLinks({deadline})`. Steps per member: LinkedIn job pages (`fromLinkedInPages`: one
  `linkedInDetails` run for their LinkedIn jobs that aren't known Easy Apply, member's/server's APIFY_TOKEN via
  withUserKeys; externalApplyUrl -> found via 'linkedin', tried ['linkedin']; a longer description + applyType saved;
  COMPANY_LINK_APIFY=off) -> board (`companyBoardPosting`, free) -> the project's Custom AI = Codex (2026-12-22 user
  request "not OpenAI, use the Codex AI API in this project"; OpenAI's API is NOT used) `askAi` via `linkAi(user)`:
  ai-providers.js `customAi()` (CUSTOM_AI_BASE_URL/_API_KEY (optional on localhost)/_HEADERS/_WIRE), model
  COMPANY_LINK_MODEL else CUSTOM_AI_MODEL, effort COMPANY_LINK_EFFORT else 'low' when CUSTOM_AI_EFFORT is set; not for a
  member whose Tailor serverKey is off. Responses wire: POST {base}/responses (instructions LINK_RULES, input, tool
  `web_search` with filters.blocked_domains = JOB_BOARDS, text.format json_schema); a 400 retries plain `web_search`
  (JSON asked in the prompt), then no tool (`searched` false: "it could not search the web" in `why`); chat wire: POST
  {base}/chat/completions (response_format json_schema, a 400 -> JSON in the prompt), no web search. ≤
  COMPANY_LINK_AI_MAX 10 a pass; input = title, company, place, the LinkedIn URL "for reference; it is not an
  answer" and "<LinkedIn|Indeed> job description:" ≤ 6000 chars) whose url + cited urls are CHECKED (`checkLink`: https, not a job board; a known ATS
  board -> the posting on its API with the same title ('board'), else one GET of the page that must name the job
  (`pageNamesJob`: 75 % of title words + company, <title>/og:title/path count) ('page')). Result `match.companyLink`
  {state found|none|pending, via linkedin|indeed|board|ai|listing (old: apify, openai), who (AI label, e.g. Codex), url, from linkedin|indeed, at, checked, tried, why} +
  `job.companyUrl`. COMPANY_LINK / _APIFY / _AI = off. Routes `POST /api/matches/:id/company-link` (now, one job),
  `POST /api/profiles/:id/company-links` {ids?} (unchecked LinkedIn jobs -> pending). queue-filter.js `link` param
  (found|listing (incl. via linkedin/indeed)|ai|pending|none|linkedin|indeed), platform `linkedin+link`, facets `link` {…, unchecked} + platform
  `<site>+link`. UI: `linkPill` (in LinkedIn → company link / 🤖 company link · <who> / 🔎 finding… / no company link)
  on cards + ⚡ review rows, "Apply on company site ↗", `linkButton` (🔎 Find company link / Try again), `#qfLink`,
  Job site "↳ LinkedIn → company link", `#qfFindLinks` (unchecked), 20 s re-poll while pending. Mocks: ai.example.test
  /v1/responses + /v1/chat/completions link lookups (model *nosearch* = 400 on tools) + careers.birchwood.test. test/company-link.test.js. Codex endpoint / Apify formats from docs, NOT tested live
  Faster (2026-12-24 user request "finding job links from LinkedIn takes too long"): `resolveCompanyLinks` runs the
  steps side by side per member: the Apify LinkedIn-pages run starts first (35 s on Vercel / 90 s; needs 40 s left),
  boards in parallel (`eachLimit`, COMPANY_LINK_BOARD_PARALLEL 6), then the AI for the jobs still open racing the Apify
  run (COMPANY_LINK_AI_PARALLEL 4, AI timeout 35 s Vercel / 75 s, COMPANY_LINK_AI_MAX 20 a pass); `save(match, r,
  since)` never overwrites a link found earlier in the same pass. `POST /api/profiles/:id/company-links {resolve:true}`
  (rate 10/min) = the page drives it: on Vercel it resolves this profile's pending jobs now (45 s, ≤ 12), else
  resolveSoon(); dashboard polls with it while jobs are pending (6 s, +4 s each time up to 20 s)
- `src/ats-score.js` — ATS match (2026-12-22 user request "add the ATS match score"; pure, free): `atsKeywords` = the
  posting's catalog skills (title/tags 2, description 1; nice-to-haves / other choices left out via skills.js
  `optionalSkills`), the title's role words (`roleWords`, level words dropped, 2), the tailoring's "words to use" that
  aren't skills (phrases ≤ 4 words, 1); `scoreText` (detectSkills + titles.js `titleWords`, phrases contiguous) ->
  `atsFor(profile, match)` = `match.ats` {v, sig, before (profile.resumeText), after (match.resume.text), found, missing,
  gained, keywords}. Set by tailorMatch (saveTailored), prepare, recheck, profile PUT (new resume), resume refresh;
  `atsUpdate` writes only when `sig` (FNV of the inputs) changed. `POST /api/profiles/:id/ats {ids?}` fills in older
  tailored jobs (dashboard `fillAts` after each list load / Tailor box). UI: `atsChip` ("ATS 67 → 100%") on queue cards
  + Review rows (`[data-ats-for]`), `atsBox` bars + "Added by tailoring" / "Still missing" in the Tailor box. An
  estimate (most ATSs don't score). Title keyword = all role words inside ONE title-like piece (a line or a part
  between | • · — of ≤ 8 words, not a sentence). Checks (ATS_V 2, user "yes, add" 2026-12-22): `atsChecks` ->
  `ats.checks` [{kind title|years|readable, ok, text}]: the job's role among `resumeTitles` (title line under the name,
  parseExperience titles, "Title — Company — Dates" lines), `requiredYears` vs profile.yearsExperience else the resume's
  dates, `resumeReadability` (little text = scanned, garbled chars, s p a c e d letters, run-together words, no
  section headings, no email; also returned by `POST /api/resume/parse` as `readability` -> editor warning). Chip
  "· ⚠ n", Tailor box list. test/ats-score.test.js
  Fit = ATS (2026-12-22 user request "make the fit score based on ATS score and the tailored resume score up the ATS";
  ATS_V 4): `atsFit(ats)` = after ?? before, null when the posting named no skills (`kw` without "s:" = a bare link:
  one title match would read 100 %) -> `withAtsFit(job, ats)` sets `job.fit`: queueJobs scores every queued job at
  once (description = full ?? listing), tailorMatch, prepare, profile PUT, recheck, resume refresh, `POST
  /api/profiles/:id/ats` (no ids = all new; returns `fit`). `ats.kw` = the posting's packed keywords
  ("2s:react", "2t:frontend engineer|Frontend Engineer") + `dl`, reused unless a longer description shows up;
  `ats.skills` {have, miss} (no title/phrases) -> card skill chips + "lacks". Title check passes when the TAILORED
  headline holds the role. Boost (tailor.js, not in resume mode `prompt`; RULES_RESUME_VERSION 4): `atsBoost` adds
  the job's skills the PROFILE has (skills, knownSkills, resume) that the tailored resume lacks (≤ 12, `putSkill` into
  its group) + headline = `backedRole` (job title without level/notes, only when its noun is one of the person's own
  resume titles and every word is backed by own titles/skills/category; their own level) -> one "Headline:" note,
  `resume.boosted`; AI resume prompt gets `<ats_keywords>` has="yes|no" (RESUME_RULES: use yes ones as the posting
  writes them, never add no). Dashboard: `fitRing(f, m)` "ATS" label + tooltip (before/after, missing), 0 with no
  skills -> "–"; `atsChip` only when tailored or warnings; `fillAts` asks for every listed job with `ats.v < ATS_V`
  (dashboard const, keep equal) and repaints `[data-fit-for]`.
- `src/logos.js` — company icons (2026-12-25 user request "show me the company icons if possible"): a listing's own
  logo = normalize.js `logoOf(raw)` (https fields named *logo* or a logo object's url, also in company/employer/…
  objects) set by collect.js on every mapped job (+ Apify items, `mergeCopies`), kept in shared/share links and
  exports. Else dashboard `companyDomain(j)` (companyUrl / url / links host that is no job board/ATS (BOARD_HOST),
  registrable domain whose label starts like the company name) -> `GET /api/logo?d=` (members; `companyIcon`: the
  server asks icons.duckduckgo.com/ip3/<domain>.ico with ONLY the domain, image/* ≤ 100 KB, 6 s; memory cache icons 7
  days / misses 1 day, ≤ 600; 404 = none; nosniff + sandbox CSP). `avatar(name, job, size)` puts the <img> over the
  initials (a failed image is removed by a capture 'error' listener): queue cards, Track, ⚡ rows (`xs`). Mock:
  *.icon.test domains. test/logos-and-runs.test.js
- `src/applied.js` — applied before (2026-12-22 user request "Don't search job links that you've already applied
  before"): `wasApplied` (status applied/interview/offer/rejected or appliedAt), `jobKeys` (url, companyUrl, apply
  links (normalizeUrl), title|company, `roleKey` = company without Inc/LLC… + sorted title words without "(Remote)"-style
  notes; level words kept: Senior ≠ Junior), `appliedKeys(userId)` = every profile's applied jobs + `user.appliedKeys`
  (never sent; `rememberApplied` before deleteProfile / cleanOrphans remove applied jobs, ≤ MAX_APPLIED_KEYS 6000).
  autopilot `queueJobs` skips them (not for reason 'added'; `skippedApplied` in the run summary + "Search now" flash),
  `newJobsCount` too; server `/api/search` marks `appliedBefore` on a copy (+ count), the CSV leaves them out; Find
  jobs hides them behind `#appliedToggle` ("✓ applied before" pill when shown). importJobs already skips any job the
  owner has. test/applied.test.js
  Same job, other link (2026-12-24 user request "why is the apply repeated … see the job description and company name
  deeply"): `sameJob(a, b)` 'link' (shared jobKeys) | 'text' | 'title' | '': only for the same company (`companyKey`,
  or the same ATS board token); description 4-word shingles (first 600 words, ≥ 60 words) ≥ 0.92, or ≥ 0.8 with some
  title likeness and the same level; titles (Jaccard of titleWords, levels must agree) ≥ 0.75 with places not apart
  and texts not clearly different, or ≥ 0.5 with text ≥ 0.6. Per CANDIDATE (`personOf` = profile email, else
  fullName): one account may manage several people. `appliedIndex` / `appliedTwin`: queueJobs skips twins
  (skippedApplied); `skipAppliedTwins(userId, {profileId, ids})` moves new twins to 'skipped' (+ `skippedFrom`,
  `dupOf` {id, title, company, status, at, why}): after a job turns applied (PATCH, `POST …/applied` -> `twins`), when
  the queue loads, and in `/api/me/autofill?match=` (a 🤖 run's job) -> `match.dupOf` -> content.js `skipFor` ->
  run result 'skipped' ("↷ Applied before", tab closed). Cards: "↷ Same job as one you applied to: …"
- `src/apply-check.js` — ⚡ Auto apply (Review & apply): `applyCheck(profile, match)` -> `match.check` {level ready|review|
  blocked, blockers, warnings (`SOFT_WARNINGS` skills/shortdesc still = ready; years, worktype, location, salary, clearance, citizenship, sponsorship, degree,
  certification, travel, language, shift, drug), study, how (where/how to apply per site)}. Saving a profile (PUT) re-fits its new jobs (`refitJob`, resume
  skills count) and redoes their checks. `POST /api/matches/:id/prepare`
  = description + tailor (letter, resume) if needed + check; the page loops over the listed jobs with a progress bar
  (waits on 429). UI (dashboard.js `aaGo`): stepper 1 Prepare (count chips, live tiles) · 2 Review (`preparedJobs()` =
  listed jobs with `check`, so it survives reloads; tiles filter; `aaRow` fit ring + skill chips + KIND_LABEL tags) ·
  3 Apply (split bar, 🤖 card with extension status via ping, ▶ card; run view `ext.view`). Guide (2026-12-22 user request: "make
  the progress of auto apply more clear … step by step"): `#aaNext` under the stepper = dashboard `aaPlan()` (where the
  person should be: preparing / run active or waiting / run finished / nothing prepared -> 1 / not reviewed -> 2 /
  extension ready + forms -> 🤖, else connect it or ▶ one by one) -> icon, "You are here · step n of 3" or "Next ·",
  one sentence, a button only when that step is elsewhere; `aaGuide()` (called by every render, each prepared job, each
  run update) also writes live counts in the stepper's small lines and marks the recommended step `.next`. "Reviewed"
  = step 3 opened (sessionStorage `jc.aa.reviewed.<profile>`, cleared after a Prepare). The panel opens on aaPlan's step.
  Step 1 "Before you start" `#aaReady` (`renderReady`: resume, AI or rules, email + phone, extension; links to fix) ↻ Re-check (2026-12-20 user request: "re-check after settings
  change") = `POST /api/profiles/:id/recheck` (api.js `recheckProfile`, free: refitJob + tailor.js `withSkillLimit`
  (old `resume.added` taken out, up to the current maxAddedSkills put in, `addLimit`) + applyCheck; returns matches,
  changed, levels), then reload + re-prepare 'blocked'/failed jobs. `PUT /api/me/tailor` runs it for all the user's
  profiles when maxAddedSkills changed (`rechecked` {jobs, changed}). Letter/resume style changes need a re-tailor.
  Check first → Confirm (2026-12-18 user request): a confirmed reason (warning kind) no longer holds a job in "check
  first": `match.confirmed` {kind: when}, apply-check.js `withConfirmed` (warnings marked `confirmed`, level again;
  applyCheck applies it, so re-checks keep it; blockers can't be confirmed). `PATCH /api/matches/:id {confirm,
  unconfirm}`, `POST /api/profiles/:id/confirm {items:[{id, kinds}]}` (many jobs, one request). UI (Check first view):
  "Why they're in Check first" reason groups with "Confirm for all N…", per-row "✓ Confirm…", checkboxes + Select /
  Deselect all + "Confirm selected"; dialog `#aaConfirm` (box per reason + "same reason in other jobs" boxes);
  `public/apply-plan.js` (pure `JCPlan`: toConfirm, selectable, reasonGroups, confirmPlan; test/apply-plan.test.js).
  Confirmed reasons show green with × undo; `applyChecks` updates only those rows/pills/tiles; 🤖 eligible counts
  confirmed warnings as fine.
  Skip (2026-12-18 user request): jobs with an alert (Check first AND Needs you) can be skipped: per-row "Skip", ticked
  ones ("Skip selected", checkboxes in both views), or every job with the same alert ("Skip all N" in the reasons
  panel, which Needs you now shows too, red). JCPlan `skippable`/`alerts`/`alertGroups(jobs, level)`; `POST
  /api/profiles/:id/skip {ids, undo?}` (this profile's new, never applied -> 'skipped' + `skippedFrom`; undo
  restores it). dashboard `skipJobs` + flash "Undo" button (`flash(text, err, ms, {label, run})`). Extension: startRun dedupes ids; content.js auto mode refuses a job not new.
  Company forms (2026-12-18): Himalayas' API links only to himalayas.app pages (76 of 79 "you apply" jobs locally), so
  tailor.js `findCompanyForm` (prepare runs it when `autoFormOf(job)` is ''; `POST /api/matches/:id/form`; step 3
  "🔎 find their company forms") looks the job up on the company's Greenhouse/Lever/Ashby/Workable board
  (`companyBoardPosting(job, {description:false})`, public APIs, guessCompany) -> `job.companyUrl` = `formUrl`
  (find-description.js `boardFormUrl`: Greenhouse on a company domain -> job-boards.greenhouse.io/<token>/jobs/<id>);
  miss -> `formLookup` {at, found} kept 7 days. Trial on the local queue: 9 of 79 found (the rest use other ATSs).
  v2 (2026-12-20, "make the 57 apply automatically"; 0 of 59 had been found): the finder read the search cache, which
  keeps only TECH_TITLE jobs -> boards.js `boardAllJobs` (whole board, 30 small-cache entries, 30 min); slugCandidates
  decodes entities, drops apostrophes, adds the name without a GENERIC_TAIL word (Veeva Systems -> veeva); jobicy
  titles/companies decoded; `sameText` guard (distinctive-word overlap < 0.35 with the job's known description = another
  company's same-titled job; null when either text is short); `formLookup.v` (FORM_LOOKUP_V 2: older misses retried).
  collect.js `companyFormOf`: a Greenhouse/Lever/Ashby/Workable link among the apply links -> `companyUrl`, and a
  deduped copy's form goes to the kept copy. Dry run on the local queue: 11 of 59 found; the rest have no such board
  (DataAnnotation/Turing own platforms, staffing agencies, LinkedIn/ZipRecruiter-only, Workday).
  Paid step (user "ys" 2026-12-20): `POST /api/matches/:id/form {paid: true}` -> findCompanyForm `{paid, user, profile}`
  after the free miss asks Google for Jobs (`googleJobsPosting` -> `form` = `formLink` of the apply links that AUTO_FORM
  matches; same company + title only; one SerpApi request, customer's key else the server's); `formLookup.paidAt`
  (7 days); skipped when Google was already asked for the description (`descFrom` / `descLookup`); a long description
  found is saved too. Dashboard `paidTodo` -> "🔎 ask Google for Jobs too (N credits)" after the free lookup, confirm().
  The server never submits; the extension may (🤖 below). Manual path:
  "▶ Apply one by one" (dashboard.js `am`, overlay #applyMode): guided screen per job: open (stays New, `openedAt`), resume
  downloads, editable letter (saved on move), packet answers with Copy, paste-a-description -> prepare
  `{description}`; "I applied — next" / Skip / Not now; keys O C A S ← → Esc. Never submits
- `extension/` — Chrome MV3 autofill (see extension/README.md). Sidebar + smart icon (1.4.0, 2026-12-20 user request
  "extension as sidebar of the current webpage" / "icon more smart with the web icon"; Chrome ≥ 116, permissions
  sidePanel + favicon): the popup is gone. Options "Show the report" `view` sidebar|floating (1.4.1, user: "set that
  floating or sidebar option to show only one"; radio, saved at once): background `applyView` (setPanelBehavior +
  sidePanel.setOptions enabled: floating turns the panel off, which closes it; `action.onClicked` in floating ->
  content 'jc-show' else inject + 'jc-fill'); content.js `view` (from the 'panel' reply + storage.onChanged):
  sidebar = nothing on the page, floating = shadow-DOM box (▁ folds to a bar); a 🤖 run's tab always shows the box.
  content.js `panel(html, kind)` sends its report + `statusOf` {kind filled|applied|working|needs|error|blocked|noform|
  ready, filled, todo} to background 'panel' (`tabPanel`: chrome.storage.session `tab:<id>` {html, status, frameId,
  url}; a form-less frame never replaces another frame's report) -> `paintTab` (per-tab icon: icons/off-* gray bulb,
  on-* lit = the site's favicon.svg; badge todo/✓/!/…; title) and the sidebar port 'jc-sidebar' (hello {windowId}).
  `signal(kind)` only lights the icon. Sidebar (`sidepanel.html|js|css`): site + `_favicon` icon, chip, report HTML
  (re-cleaned: tag/attr allowlist, http(s) links), buttons -> 'tab-act' -> content 'jc-act' in the form's frame; idle
  "Fill this page" (executeScript, asks the origin's permission when activeTab doesn't cover it). Icons:
  `node dev/make-icons.mjs` (headless Chrome renders icons/bulb*.svg). Checked with the real extension in headless
  Chrome on a fake Greenhouse form (both views, switching while open, side panel from a real click, badge states).
  `fill.js` (`JCFill`: label rules -> field keys, 'skip'
  for EEO/consent, never overwrites, React-safe setValue, files via DataTransfer), `content.js` (ATS hosts in the
  manifest; refuses LinkedIn/Indeed/ZipRecruiter/Glassdoor/Dice; panel; marks applied on a confirmation page),
  `background.js` (Bearer API token, server origin as an optional host permission). Server: `src/apply-lookup.js`
  `findMatchForUrl` (URL/id keys, else the job opened (`PATCH {opened:true}` -> openedAt) in the last 30 min) +
  `autofillData` -> `GET /api/me/autofill?url=[&match=]`. Checked in headless Chrome on a fake form only.
  🤖 Auto-submit (user decision 2026-12-18): page "🤖 Start applying" -> `bridge.js` (registered by background for the
  server host; postMessage `jc:'to-ext'|'from-ext'` <-> port 'jc-bridge', origin checked) -> background run in
  `chrome.storage.session`: one background tab per job (`JCFill.applyFormUrl`: Greenhouse/Lever/Ashby/Workable only,
  https), content.js auto mode fills twice, then countdown (Options, 10 s) -> clicks Submit -> waits for the
  confirmation. CAPTCHA (box before Submit, challenge after) = pause (2026-12-18 user request): content.js
  `waitForPerson` -> 'auto-wait' (background `run.waiting`, tab focused, badge "!", watchdog WAIT_MINUTES 10) and
  polls the CAPTCHA's response field (TOKEN, read only; fill.js `isCaptcha` never touches it) -> 'auto-resume',
  refill, 3 s countdown, Submit; dashboard "⏸ Waiting for you" + Show the tab (port cmd 'focus'). Never clicks
  Submit twice. Stops and leaves the tab on unanswered required fields, no resume, errors, 10 min unsolved.
  Daily limit (Options, 25), 4-min watchdog alarm, default only jobs with soft warnings (skills/shortdesc).
  NEVER on LinkedIn/Indeed/ZipRecruiter/Glassdoor/Dice; NEVER solve or bypass a CAPTCHA.
  To the form like a person (ext 1.5.0, 2026-12-22 user request "find the apply button to dig into the apply form …
  more apply auto without manual touch"): Options "Career sites" = optional permission https://*/* (background
  `anySite()`, ping `anySite`); with it startRun opens `JCFill.autoStartUrl` (ATS form, else any https job page not on
  `AUTO_BLOCKED` linkedin|indeed|ziprecruiter|glassdoor|dice|lensa|jobright) and background injects fill.js + content.js
  (allFrames) into the run tab on each load; without it only applyFormUrl (as before). Dashboard `autoUrl` (directUrl ||
  pageUrl when anySite) + hint "🔓 N more jobs could be sent … Allow career sites" (`wouldGo`). content.js auto mode:
  `waitForForm` ('strict' = `JCFill.formReady`: a visible resume input or ≥ 2 of name/email/phone; 'step' after a
  Next, sessionStorage STEP_FLAG) else top frame `toTheForm`: an embedded ATS/apply iframe (`frameForm`) -> 'frame';
  `applyButtons` scored like a person reads (exact "Apply"/"Apply now"/"Apply for this job" 10, starts with one 9,
  short "apply…" 6, apply href 4, ATS href +3, in nav/header/footer −3, main/article +1, cta class +1; submit buttons
  of forms with fields skipped) -> 'auto-hop' (background `hop`: ≤ MAX_HOPS 5 a job, refreshes the watchdog; a new
  tab opened by the run tab within 20 s is adopted, the old one closed) -> href = navigate, else click + wait for the
  form (modal / "Apply Manually" chooser pages), ≤ 4 tries. A job-board link ("leads to <host>"), a visible password
  field (`accountWall`: "sign in or create an account": the run NEVER signs in or makes accounts), no button -> stop
  (needs you). Multi-step forms: `autoSubmit` clicks `nextButton()` (NEXT: Next/Continue/Save and continue…) up to
  MAX_STEPS 8, refilling each step, stops on invalid fields; `submitButton` skips Next and an "Apply" button outside
  the form with fields (a formless <button> is type submit). Field kinds (fill.js): open shadow roots (`deepAll`,
  `rootOf`), contenteditable / rich editors (`richFields`, `setRich` via insertText; required + open questions), number
  (`numberOf`: "120k", commas), date/month (only the start-date question: `startDate` from notice "immediately / 2
  weeks / 1 month", default 14 days, MM/DD/YYYY placeholders). Checked headless (stubbed chrome.runtime) on fake pages:
  job page -> Apply link -> 2-step form with shadow DOM / rich text / date / number; modal; Workday-style chooser;
  embedded iframe; sign-in wall, closed job, LinkedIn link stop. NOT tried on live career sites
  Step by step + Open & fill (ext 1.6.0, 2026-12-24 user request "fill step by step … smoothly; when I click Needs you
  go to the application page and fill there; dropdowns, switches, special fields"): fill.js `fillSteps` (generator,
  yields after each field) -> `fillPageSlow(doc, data, files, {pace, onStep})` (fillPage = the same, at once);
  content.js fill: pace 90 ms (run) / 140 ms (by hand, field scrolled into view), `settled(4000, 700)`, a second pass
  for fields that appeared, fillCombos {pace 150} (input + button dropdowns, shadow DOM via deepAll), ✨ smartFill
  twice, then (by hand) the first orange field is scrolled to and focused. Button dropdowns (Workday/MUI) go to the AI
  too (`combo:'button'`, `readButtonOptions`, picked with pickButton); numbers via numberOf; Yes/No pairs read the
  question in their own box first (`pairQuestion`). Run results keep `tabId` + `url` (where it stopped);
  bridge cmd `open` {id, url} -> background `openForPerson`: focuses that tab or opens the page again (never a job
  board), injects the scripts, sends 'jc-fill' {matchId} -> content.js `state.helpFor` -> lookup with `match=` ->
  filled as that job; the person sends it. Dashboard: "▶ Open & fill" on needs/error run rows, the ✋ Needs you tile
  opens the first one. Checked headless on a fake form (text, number, Yes/No pair, switch, button dropdown)
  Learned answers: content.js records fields the person touched (trusted input/change events only), `collectAnswers`
  on Submit/Next/Continue/Save clicks or "Remember" -> `POST /api/me/autofill/learn` -> `profile.learnedAnswers`
  [{q, label, kind text|select|radio, value, company, at}] (`learnAnswers`/`cleanLearned`, newest per q, ≤200).
  `normQuestion` (twice: fill.js + apply-lookup.js, a test keeps them equal) = lower case, no punctuation/"required",
  company -> {company}. Fill: exact q match beats the rules; skipped when the value names the other company.
  NEVER_LEARN (both files) + 'skip' questions never stored. Editor: profile → Standard answers list (sent only if edited)
  ✨ Smart answers (2026-12-18 user request; Options `smart`, default on): after fillPage, `JCFill.openQuestions` (empty
  text/textarea/select/radio/checkbox-group questions; not skip/consent/files/date/combobox) -> background 'answer' ->
  `POST /api/me/autofill/answer` -> `src/form-answers.js` `answerQuestions`: cached `match.formAnswers` (incl. 'none' =
  the AI had nothing, not asked again) -> saved answers by `similarity` ≥ 0.75 (stop words, SAME synonyms, avg of
  shared/longer + shared/shorter, 0 when the questions name different skills) -> skill notes / resume (yes-no "worked
  with X", "how many years", "describe your experience" textareas) -> one AI call (`aiJson`, ANSWER_RULES: only facts,
  options copied exactly, '' when unknown, never EEO/consents) -> `applyAnswers` (violet outline, putByUs so not learned
  unless changed). Open questions (2026-12-20, "fill the 'introduce yourself' gaps from my tailored resume"): facts
  include `<tailored_resume>` (match.resume.text) + `<cover_letter>`; ANSWER_RULES answer "most complex project with
  X" (closest real project, never claim X) and ABOUT_YOU questions (about you / why this role / why us…) always;
  questions carry `hint` (fill.js `helpText`: aria-describedby / description lines in the box); `letterAnswers`
  (`letterBody`: the letter without greeting/sign-off, whole paragraphs to max) when no AI or the AI left one empty
  (source 'letter'); 'none' cache entries carry `v` (ANSWERS_V 2): older ones and ABOUT_YOU are asked again.
  Extension 1.3.x (2026-12-20, "answer from my tailored resume / remember instantly"): pages NOT in the queue are
  filled from the profile used last (api.js `fillProfile`/`pageMatch`/`pageData`/`extMatch`: stand-in match id
  "profile:<id>", never saved; job + company from the page title/URL `pageJob` in apply-lookup.js; `?profile=`;
  not with `match=` (🤖 runs); resume = `GET /api/profiles/:id/resume.*` (resumeRules, no job); learn/answer take
  url/title/company); no Mark applied there. content.js: trusted `change` (and a picked combo option) ->
  `rememberSoon` -> `remember()` = learn + fillPage again (same question elsewhere filled, panel "💾 Remembered");
  learn limit 60/min; `watchNewFields` (MutationObserver, new inputs -> `fillMore`: fillPage + combos + ✨ + uploads,
  ≤30 a page). ABOUT_YOU without a letter -> the (tailored) resume summary (source 'resume'). More ATS hosts in the
  manifest (iCIMS, Taleo, SuccessFactors, Oracle, Gem, Dover, Paylocity, UltiPro, Freshteam, Zoho, Personio,
  Comeet). Checked on a fake form in headless Chrome (stubbed chrome.runtime).
  Dropdowns (1.3.1, 2026-12-20 "country / region / state not selecting"): rules `state` (State, Province, Region,
  County) and `city` before `location`, wider `country`; autofillData `countryCode`, `state`, `stateCode`, `city`
  (apply-lookup `placeParts`: US states + CA provinces). `bestOption` = passes over all wants (same text, same
  value, starts-with SHORTEST — never "United States Minor Outlying Islands" —, contains, named inside; flags and
  "(+1)" stripped); `wantsFor` country = name + COUNTRY_NAMES aliases (USA, US, United States of America…) + code,
  state = name + code. `chooseOption` uses it; hidden styled selects (Select2/Chosen/Selectize/Choices:
  `enhanced`, outline on `shownBox`) are set. Custom menus: `comboOptions` falls back to the open listbox near the
  field / the last opened (portals), `pressOption` (pointer + mouse events), `pickTyped` types each alias in turn;
  button dropdowns (`isButtonCombo`: button[aria-haspopup], div role=combobox — Workday, MUI) via `pickButton`,
  counted in requiredLeft and learned (content.js `lastOpener`). Checked in headless Chrome on a fake form with
  each kind. 1.3.2 (user: "still not working", Ashby Help Scout form): radio groups for country/state/heardFrom/
  degree via bestOption ("What country do you live in? ○ United States ○ Other"); rule `location` for "city and
  state/province/country you live in" before `state`; country "what country do you live in"; `comboValue` falls
  back to the input's own text (Ashby shows the picked place there); the portal fallback only takes lists that
  appeared after opening (`noteLists`/`openedLists`: it grabbed Greenhouse's phone-country list and broke yes/no);
  isRequired sees CSS-marked required labels (class *required*); content.js `NO_AI`: a page asking applicants not
  to use AI -> no ✨ answers there. Verified LIVE (headless, filled with made-up data, never submitted) on that
  Ashby form and the Pure Storage Greenhouse form.
  Basic fields + self-identification (1.3.3, 2026-12-20 user request "Gender, Disability, Race and extra"): profile
  `answers` preferredName / pronouns / address / postalCode / over18, `profile.eeo` (profiles.js `EEO_CHOICES`,
  `cleanEeo`: gender, transgender, orientation, hispanic, race, veteran, disability; 'decline' allowed; '' = leave
  for the person) -> autofillData fields (+ `eeo`). Editor: Standard answers + "Voluntary self-identification" box
  (dashboard `EEO_FIELDS`). fill.js: keyFor still says 'skip' for them; `keyOf(el, f)` / radios use `eeoKeyFor`
  (only when the profile holds that answer) -> `eeoWants` (EEO_NAMES synonyms, DECLINE list; race lists put
  "Hispanic or Latino" first when hispanic = yes) -> bestOption (NEG guard: "Hispanic" never "Not Hispanic",
  "protected veteran" never "I am not a protected veteran"); selects, radios, checkbox groups, combos. openQuestions
  uses keyFor, so they never reach the AI; never learned. form-preflight counts them as 'fill' when an option fits.
  Rules over18 (first), preferredName, postalCode, address2, address (not city/state/zip) before firstName. Checked
  in headless Chrome on a fake EEO form. `profile.skillNotes` [{skill, years, text}] ("Experience by skill", editor + `POST
  /api/profiles/:id/skill-notes`: AI or `skillNotesRules` from parseExperience bullets). Files: `contextText` (labels
  above hidden inputs), `dropZones` (upload boxes without an input -> `dropFile` DragEvent), `checkUploads` drops on the
  box when the input didn't take it, `attached()` = input holds it or the page shows its name; `asksResume` for the
  auto-submit resume check
  Field analysis (2026-12-25 user request "the auto fill is not working well; analyse every element; else use the
  Codex API"; ext 1.7.0): checked LIVE headless (never submitted) on Greenhouse/Lever/Ashby forms. fill.js
  `nearQuestion` (the label-like text above a field whose box holds no other field: Lever custom cards named
  `cards[…][field0]` / "Type your response", Ashby radios named "communicationConsent"), `NOT_A_QUESTION`
  (placeholders/names that aren't questions), `groupText` (a group's question, never an option label), `boxSet` /
  `groupKey` / `groupBoxes` (Ashby checkbox groups name each box after its option: grouped by fieldset /
  role=group; requiredLeft counts a group once), rule `onsite` (office N days / hybrid; autofillData `onsite` from
  profile.workTypes; in YES_NO here and in form-preflight), POLICY "I understand/acknowledge…", date/month inputs ->
  ✨ kind 'date' (form-answers `format` YYYY-MM(-DD), `<today>` in the prompt), typeaheads with no options -> asked as
  text (the answer typed, then the option picked), applyAnswers radio/checkbox via bestOption. form-answers
  `answerPlan(user)`: the member's Tailor AI, else the project's Custom AI (Codex) when set (`fallback: true`;
  FORM_AI_CODEX=off). Left for the person: consent boxes, files the page hides, questions the facts don't answer
- `src/form-preflight.js` — before applying (2026-12-18 user request: "fill the gaps, remember them"): ⚡ Prepare reads a
  Greenhouse form's questions from the PUBLIC API (`greenhouseApiUrl`: boards-api.greenhouse.io/v1/boards/<token>/jobs/<id>
  ?questions=true; `match.formQuestions` {url, at, list} kept 7 days), `coverage` per question (fill = fill.js `keyFor`
  imported from extension/fill.js + autofillData values / files; saved; consent; personal; file; '' open), open ones ->
  `answerQuestions` (-> `match.formAnswers`, which autofillData now also sends in `learned`, before the person's own).
  Required leftovers = `match.formGaps` [{label, kind, options, why open|consent|personal|file}] -> apply-check warning
  'questions' (not soft). Review row "✍ Answer N" (dialog #aaAnswer) -> `POST /api/matches/:id/answers` (`answerGaps`:
  only the job's open gaps -> profile `learnedAnswers` + formAnswers) and every other new job of the profile with
  gaps is pre-flighted again. Lever/Ashby/Workable: no public question API (the extension finds them on the page).
  extension/fill.js additions (checked on the LIVE Pure Storage form, headless, never submitted: every required field
  filled): rules formerEmployee / usPerson / exportAffected / heardFrom / country, wider currentCompany / currentTitle
  ("current (or most recent) employer"), `keyOf` = own label first (Country inside a "Phone" group), `standIn` (aria-
  hidden required proxies never filled/counted), react-select `pickCombo` (pointer+mouse events on the control, type,
  options = [role=option] in the aria-controls listbox, click; `comboValue` = single-value), `fillCombos` (async, after
  fillPage), `cityOption` (Location (City): same city + state), `loadComboOptions` for ✨ answers (>60 options skipped),
  `applyAnswers` async, combos learned (content.js marks the input touched on a trusted option click). Profile standard
  answers `heardFrom`, `acknowledgePolicies` ("Yes" = tick required privacy-notice boxes: fill.js POLICY / NOT_POLICY).
  apply-lookup `usPerson(workAuthorization)`.
  Applied sync: background `markedApplied` writes `appliedEvent` to chrome.storage.local (also on a run's applied job);
  bridge.js listens -> page {jc:'from-ext', event:'applied', id} -> dashboard `appliedElsewhere` (dropRow, counts);
  the Auto apply panel also reloads its pool on `visibilitychange` (≥10 s apart). Extension 1.2.1
  Sent but "needs you" (2026-12-21 user request: "submitted jobs sometimes not updated as applied"; ext 1.4.2):
  background `saveApplied` = PATCH {status applied, from: [new, saved, skipped]} (api.js: `from` = only from those, so a
  late one never takes back Interview…); a failure -> `pendingApplied` (storage.local) + alarm RETRY every minute ≤7
  days (`retryApplied`, 404 = done, onStartup re-arms; ping returns `pending`, page `#aaPending`). `sentIds` {id: {at,
  how sent|hand}} (≤2000): startRun never sends them again (re-sends the PATCH). `finishJob` returns handled and
  upgrades a needs/error result to applied (counts it, closes that tab). content.js: DONE_TEXT wider + count-based
  `confirmedSince(mark())` (more matches than before Submit, or another URL); `confirmSoon` 30×2 s, then `lateWatch`
  (sessionStorage LATE, 15 min, survives navigation) -> 'auto-result' applied, else {type applied, confirmed}; the
  person's own Submit on a run tab (countdown or "needs you") is watched too. Manual: `POST /api/profiles/:id/applied
  {ids, undo?}` (new/skipped -> applied, `appliedFrom`, `markedAt`; undo restores, drops appliedAt it set) <-
  dashboard `markApplied` (run list needs/error rows: checkboxes + "✓ I applied", `#aaRunSel`; dialog `#aaMarked` from
  the Apply step link "✓ Already applied to some of these?"; step 2 `#aaSelApplied`; flash Undo) + bridge cmd
  'applied' (-> sentIds 'hand', run result applied) / 'unapplied'. `appliedElsewhere` now also PATCHes the server.
  Switches / Yes-No buttons (same request: "switch button not filled"): fill.js `findSwitches` (role=switch, or a
  lone checkbox with switch/toggle class; not cookie banners), `yesNoPairs` (two buttons Yes/No, no radios inside;
  `pairValue` from aria-pressed/checked/selected or an extra class), `yesNoWant` (saved answer > YES_NO profile keys >
  EEO yes/no > required policy when acknowledgePolicies), `fillYesNo` in fillPage (each decided once per page: a
  person's flip stays); unknown ones -> openQuestions 'radio' [Yes, No] (`yn`) -> applyAnswers; requiredLeft counts
  open required pairs; collectAnswers learns flipped switches / picked pairs (content.js click -> `yesNoTarget`).
  Checked in headless Chrome on a fake form
  Cover letter files (2026-12-18, "can't attach the tailored letter"): `GET /api/matches/:id/cover-letter.pdf|docx|txt`
  (resume-doc.js `letterPdf`/`letterDocx`/`letterPlainText`, the resume's header; any job with `packet.coverLetter`,
  the profile's template too), named by profiles.js `coverLetterFileName(profile, match, kind)` (the uploaded resume's
  name with Resume -> Cover Letter). Extension attaches it as PDF (background 'letter'; .txt fallback), panel
  `fileLinks` (config returns `server`). Dashboard `letterUrl`/`download`: ⤓ buttons on queue cards, Review rows,
  ▶ one by one and the Tailor box (both save edits first). Greenhouse's live form took both files (headless check)
  Greenhouse attach fix (2026-12-18, user: "attach still not working"): job-boards pages are Remix/React and re-render
  the whole document after load (hydration error #418), wiping fills, files and the panel -> content.js `settled()`
  (no DOM changes for 1.2 s, max 10 s) before filling; marker element check 1.5 s after, refill ≤2×; panel recreated
  when its host is gone. Verified with the REAL extension (CDP `Extensions.loadUnpacked` + `--enable-unsafe-extension-
  debugging`; `--load-extension` is ignored by Chrome 156) on the live Pure Storage form against a demo server: both
  files attached, 18 fields. Education from the resume: apply-lookup `degreeLevel`, `disciplineOf`, fields school /
  degree / degreeName / discipline / eduStartYear / gradYear (tailored resume doc, else parseEducation of resumeText;
  currentCompany/Title also fall back to parseExperience); fill.js rules school/degree/discipline/gradYear/eduStartYear
  (before `notice`), `wantsFor`, `schoolOption` (word overlap ≥ 0.6), bestOption also picks an option named inside the
  wanted text. Extension 1.2.2
  Live dashboard (2026-12-18, "applied in auto apply but not in Track / Review"): the server WAS updated (data showed
  applied + appliedAt); the open views were stale. dashboard.js `refreshView` (Track `showBoard`, Overview, queue when
  Auto apply is closed) after an extension 'applied' event (`soonRefresh`, 1.5 s) and on `visibilitychange` (≥10 s);
  skipped while `busy()` (typing, letter/Tailor box, dialog, drag, run, Prepare). Static files `Cache-Control: no-cache`.
- No "Saved" stage (2026-12-24 user request "remove saved feature"): statuses = autopilot.js MATCH_STATUSES new, applied,
  interview, offer, rejected, skipped; opening a job only sets `openedAt` (it stays in New). `statusOf` maps a 'saved'
  sent by an old page/extension to 'new'; cleanup.js `savedToNew()` moves stored 'saved' jobs (and skippedFrom /
  appliedFrom 'saved') to New: once per instance on the first request / server start, and in /api/cron
  (`cleanup.unsaved`). Gone from the UI: stage tab, Overview tile, Track column, funnel colour, export box, Clear note
- `src/bots.js` — bots (2026-12-25 user request "a bot that helps me manage the job post seeking … more bots with
  different roles, first the job seeking one … every period I mention … the exact job post link behind the apply
  button … cute, always on my desktop, a fox"): `user.bots` (≤ MAX_BOTS 6; roles BOT_ROLES: `seeker` ready, `tailor`
  owl / `inbox` rabbit shown as coming next, refused on create). Seeker = Kit 🦊, one per member: `cleanBot` {name ≤ 24,
  enabled, profileIds ([] = all own), mode every|weekly, everyMinutes (MIN_MINUTES 5 - MAX_MINUTES 10080; old everyHours ×60 accepted, everyHours derived),
  days/times/tz
  (schedule.js), depth ''|standard|wide|deep ('' = each profile's), direct, maxLinks ≤ 200 (60)}. `runBot` = runProfile
  per profile with reason 'bot' (queues all; save-credits like 'schedule'; `links` = maxLinks LinkedIn jobs marked
  pending; `resolveNow` false: no background resolve, the bot does it) -> `findDirectLinks(addedIds)`: ATS form already
  -> nothing; LinkedIn/Indeed/Glassdoor -> resolveCompanyLinks({ids}); others (4 at once) -> tailor.js
  findCompanyForm (board, free) else `src/apply-page.js` `applyLinkFromPage` (one GET of the job's page on the
  COMPANY's site, `fetchable`: https, public host name, never JOB_BOARDS/aggregators; `applyLinkIn` = embedded ATS
  iframe (Greenhouse embed -> job-boards URL), JobPosting directApply + file input, Apply links/buttons scored like
  content.js applyButtons (APPLY_TEXT 10/9/6, /apply href 4, ATS host +3, header/nav/footer −3, main/article +1, cta
  class +1; NOT_APPLY), else a form with a file input on the page) -> `match.direct` {state, via board|page, url, how,
  label, at, why} + job.companyUrl; `directLink(m)` (form | company | ats) for counts. Summary `bot.lastRun` {found,
  added, direct {checked, found, pending, total, byVia}, profiles}, `bot.log` diary (≤ 40, kind hello|found|none|
  error), `seenAt`. Scheduler: autopilot `tick` -> `botsTick` (dynamic import, cycle), `dueBots`; a bot that is on
  takes over its profiles' own schedule (autopilot `botCovers` in dueProfiles). `runningSince` (stale after 20 min).
  Routes: `GET /api/bots` {bots, roles, everyHours, minMinutes, maxMinutes, fox, profiles}, `POST /api/bots`, `PUT|DELETE /api/bots/:id`,
  `POST /api/bots/:id/run` (local: background, 202; Vercel: inside the request, 50 s; rate 6/min), `GET
  /api/bots/status` (fox: bots + `news` = log after seenAt, queue {new, direct, digging}), `POST /api/bots/seen`,
  `POST|DELETE /api/bots/fox-token`. Fox token (auth.js `createFoxToken`, `jcfox_…`, `foxTokenHash`): server.js
  `foxAllowed` = GET /api/bots(/status), POST /api/bots/seen, POST /api/bots/:id/run only. UI: sidebar Helpers → Bots
  (`#bots`, dashboard `showBots`/`renderBots`/`foxSvg` (animated SVG: tail wag, blink, hop; moods idle|running|off)):
  Adopt Kit, settings form, Sniff now, last run KPIs, diary, "Put Kit on your desktop" (fox key), coming-next roles;
  re-polls every 4 s while running. Cards: "Apply on company site ↗" also for `direct.state found`.
  Desktop: `desktop/fox/kit.py` (Python 3 + GTK 3 + cairo, no packages; GDK_BACKEND x11): undecorated RGBA window,
  keep-above, sticky, skip taskbar, UTILITY, input shape = fox + live line + bubble; bubble for news (click -> queue +
  seen), notify-send; click = status, double-click = run, click on the line = Bots page, drag = move (saved),
  right-click menu; setup dialog -> ~/.config/job-collector-fox/config.json 0600; `--install` autostart .desktop;
  single instance (pid file). 404 = "restart the server", 401 = key. `npm run fox | fox:install | fox:uninstall`.
  Live + cuter (2026-12-25 user request "see the state realtime … more cute … working when working, playing when not …
  look-for-job time by minute and customizable"): minute schedules (`botNext` every -> from + everyMinutes,
  `botScheduleText` "Every 45 min" / "Every 1 h 30 min"; a changed interval -> nextRunAt = max(now, lastRunAt +
  interval)); live progress = in-memory Map per bot (runBot: phase search {text, i, n, added} then dig {done, total,
  found} via findDirectLinks `onProgress`) -> botView/botStatus `progress` (+ seconds); `GET /api/bots/stream` (SSE,
  1 s diff of botStatus, `: ping` 15 s, ends when the fox key is removed; 404 on Vercel; in foxAllowed); `foxSeen`
  (fox-token requests) -> GET /api/bots `fox.connected` (< 45 s). `desktop/fox/foxart.py` `draw(cr, t, act, at, info)`:
  acts search / dig (working), sit ball butterfly chase stretch read wash (PLAY, rotated while idle), happy, sad,
  sleep (nightcap), confused; kit.py `stream_loop` (SSE, else polls status every 4 s), `choose_act`, live line
  `line()` (search/dig text + timer + bar, else next-sniff countdown). Pairing: kit.py listens on 127.0.0.1:47877
  (GET /kit; POST /pair {token, server}: JSON, localhost Origin only, server local or the configured one, key checked
  with the server before saving). Bots page: Every [n] [minutes|hours] + quick picks, live card (`botLiveHtml`,
  `botsLive` polls 1.5 s), desktop panel `foxCheck` (local /kit + server fox.connected), "Connect Kit" (new fox key ->
  POST /pair), "Paste a key instead". Checked on the X11 GNOME desktop against the demo: pairing (another origin 403),
  search pill + magnifier, happy bubble after the run, idle play; all acts rendered offscreen. test/bots.test.js
  One fox (2026-12-25 user request "more cute and sync with the avatar in the web browser"): cuter design (round chibi
  head + cheek tufts, big low eyes with two sparkles + lash flick, :3 mouth, soft blush, head curl, blue dotted
  bandana, soft outline). `public/foxart.js` (JCFox: draw, paint(canvas), actFor, playAt, cairoFor = cairo-named
  wrapper over canvas 2D) is a line-by-line copy of foxart.py; test/foxart.test.js runs both on 21 frames into a
  recorder (python3 with a fake cairo module; skipped without python3) and every step must match: change one, change
  the other. Same moment: `act_for(kit, now)` / `actFor` (off/none -> sleep, running -> search|dig, `lastRun.endMs` +
  `kind` found|error -> happy|sad for MOOD_SECONDS 8, else `play_at(now)` = PLAYLIST on the server clock) and t =
  server clock % 3600 (blinks/wags in step); kit.py keeps only its own problems + poke joy; run summary got `endMs`,
  `kind`; GET /api/bots `now` (skew). Bots page: `foxArt(size, 'kit'|'hero')` canvases, `foxLoop` (rAF while #bots;
  reduced motion = 1 fps, still), `#botAct` "Kit is reading a little book", `botsStream` (EventSource
  /api/bots/stream; closed off the page; fails on Vercel -> the 1.5 s poll). Checked: web + desktop captured at the
  same moments on the demo (same act, same frame)
  Spare time + cap (2026-12-25 user request "with the remaining time find the exact company link for jobs with no
  company apply link (LinkedIn apply, not Easy Apply) … research the description … find missing descriptions …
  make the fox wear a cap"): `botChores` = one pass over the bot's profiles' New jobs, best fit first: up to
  `sparePer` (8, ≤ SPARE_MAX 30) `needsDescription` (no descFrom, < 400 chars, no failed descLookup / `descTry`
  this week) -> tailor.js loadDescription (paid = spare 'all'), then up to sparePer `needsLink` (no directLink;
  LinkedIn/Indeed/Glassdoor: not applyType EASY_APPLY/INDEED_APPLY, companyLink not pending and not tried this
  week -> pending + resolveCompanyLinks({ids, free}); others: direct not tried this week -> directFor). Setting
  `spare` all | free (resolveCompanyLinks `free`: board only, no Apify/AI; descriptions without SerpApi) | off.
  `dueChores`: on, idle, ≥ CHORE_QUIET 3 min before nextRunAt, last pass CHORE_GAP 10 min ago (2 min when work was
  left); botsTick starts them (background locally, inside the cron on Vercel). Live `chore` {kind desc|links, done,
  total, found, startedAt} in botView/status (stream), `choreAt`, `choreLast` {descs, links, left}, diary kind
  'chore' (found something; the fox shows it as a bubble). Route `POST /api/bots/:id/chores` (rate 4/min); GET
  /api/bots bots carry `left` {descs, links} (`choresLeft`), `spareMax`. Fox: act 'research' (actFor: after the
  moods when kit.chore; a job post + glass + twinkle), baseball cap (pose `hat` cap|night, `draw_ballcap`: blue,
  paw badge, fringe; the nightcap when asleep; the head curl is gone), desktop line "🔗 Company links 3/8 · 1 found";
  Bots page "In spare time" select + Jobs a pass, `spareHtml` (last look, left, "Look through my list now"),
  `choreLiveHtml`. test/bots.test.js (spare time), test/foxart.test.js frames
- `src/users-cli.js` — `npm run users -- list|approve|reject|suspend|make-admin|reset-password`
- `public/` — vanilla JS UI as a workflow: `nav.js` builds the sidebar shell (Overview · 1 Profiles & resume ·
  2 Review & apply · 3 Track · Settings). `app.html`+`dashboard.js` hash views `#overview` (default) `#profiles` `#edit/<id>`
  `#queue[/<id>]` `#pipeline` (drag-and-drop board) `#account` `#admin`; `login.html` split layout;
  `favicon.svg` (light bulb) linked from the pages. No CSV/"+ Add job" buttons in Review & apply (endpoints remain);
  queue cards have no Copy cover letter / Application details / status dropdown (2026-12-20 user request) and no
  ✓ Mark applied (2026-12-22): status via the extension, ⚡ Auto apply, ▶ one by one, Skip and the Track board.
  Removed 2026-12-22 (user request "remove Find jobs category"): the Find jobs page (`public/app.js` deleted; its Job
  titles chips / applied-before toggle went with it; `/api/search(.csv)` and the CLI stay). `index.html` = a redirect to
  /app.html (Vercel serves it for "/"). Searching = "Search now" in Review & apply + autopilot; Overview flow has 3 steps.
  Posted date (2026-12-22): queue cards + Track cards "posted 2 days ago" (dashboard `ago`); filter `posted` (days,
  queue-filter.js: jobs without `postedAt` left out) = Review & apply `#qfPosted` (every stage, Applied too) and Track
  `#boardPosted`. Activity by unit (2026-12-22): `src/activity.js` `activity(matches, {unit day|week|month|year, count,
  offset})` (UNITS defaults 14 days / 8 weeks / 12 months / 5 years; offset = minutes east of UTC from the browser, so
  days start at the person's midnight) -> `periods` (+ `weeks` when unit week); `GET /api/me/activity?unit=&offset=`;
  Overview `#activityUnit` Daily/Weekly/Monthly/Yearly (localStorage `jc.activityUnit`), `periodColumns`.
  Design pass (2026-12-20, user: "change the design as you recommended"): dark mode = style.css tokens (fixed tints now
  tokens: --panel-3, --ok/warn/err-tint|-line, --input, --primary (solid fills; --accent is text/links), --chart, --col)
  overridden under prefers-color-scheme (`:root:where(:not([data-theme="light"]))`) and `:root[data-theme="dark"]`;
  `public/theme.js` (in every page's <head>) applies localStorage `jc.theme`; sidebar Theme switch System/Light/Dark
  (nav.js `setTheme`). nav.js `JCUI.clampHints` (visible p.hint longer than 2 lines -> clamp + "More ▾"; dashboard
  calls it after each route / tab). dashboard `tabify` ([data-tabs] containers, children by data-tab, sessionStorage
  `jc.tab.<name>`, ← →; `revealTab(el)`; `#account/gmail` opens the Gmail tab): JobLink Shared (Shared jobs · Share &
  sync · Export / import), Gmail & account (Job search · Gmail · Sign-in & security). Overview "Activity":
  `GET /api/me/activity` (`src/activity.js` pure: weeks [{start Monday UTC, found, applied}] 8 (4-26), sources top 5 +
  Other by platform/source, totals) -> `weekColumns` (inline SVG, one series --chart, 4px rounded tops, latest value
  labelled, tooltip, "Numbers" table) + `sourceBars`. Job cards: `avatar(company)` (initials, hue from the name),
  `fitRing`, platform chip (`platformName`), skeleton cards while a stage loads, empty states with icons
  (`data-icon`). `flash` = toast (bottom right, ✕; errors stay). body.loading = bar under the top bar during route().
- `dev/mock-fetch.js` — canned API responses used by tests and the demo

## Status / next steps
- All tests pass against mocked responses. The live job-board APIs (Remotive, RemoteOK,
  Arbeitnow, Himalayas, Jobicy, The Muse, Adzuna) were written from their documented
  formats but NOT yet tested against the real endpoints.
- Company boards (`boards` source) were built and tested against the REAL APIs on 2026-12-15
  (all seed boards answered). This is the main free source; Indeed/ZipRecruiter need a SerpApi (or Brave, wider searches) key.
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
  so they come via Google for Jobs: `serpapi` (env `SERPAPI_KEY`) (+ Google web results, websearch). Adapters put all apply links in `job.links`; `filterJobs` picks the
  one on the most preferred platform (`platforms` option / `PREFERRED_PLATFORMS`, default
  `indeed,ziprecruiter`), ranks those jobs first and dedupes keeping that copy. `platformsOnly=1`
  drops other links. Paid with a small free tier — mind request counts.
- ZipRecruiter / Jobright (researched 2026-12-15): no open API, scraping forbidden/blocked. Routes:
  Google for Jobs (SerpApi apply links, `jobright.ai` → platform `jobright`). (The partner-only ZipRecruiter
  publisher API source was removed 2026-12-21; `ziprecruiter` stays a platform.)
  Default platforms: `ziprecruiter,indeed,jobright,linkedin,lensa`. Region = `country` (UI select, default us).
  NOT yet tested against the real endpoints either.
- Adzuna needs `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` in `.env` (free key); extra onsite/hybrid jobs.
- Service model (2026-12-15): customers register → admin approves → they manage candidate profiles;
  autopilot fills each profile's apply queue. The server never submits applications (job sites forbid it).
  2026-12-18 the user asked for full automation: the browser extension may submit company ATS forms
  (Greenhouse/Lever/Ashby/Workable) with the guardrails above; job boards stay manual. Bots use API tokens.
- All `/api/*` except health/regions/auth need an approved account. Cookie-auth writes must be JSON +
  same Origin (CSRF guard in server.js `sameOriginWrite`). Tests log in (see `test/helpers.js`).
- Resume upload (2026-12-16): `POST /api/resume/parse` reads the file and returns skills; the upload is never stored
  (profiles keep `resumeText` only when saved from the editor). Fixtures: `test/fixtures/` (made-up resumes).
- Lensa (researched 2026-12-18): no public/official job-search API (only third-party scrapers, against its terms: don't
  use). Lensa links come from Google for Jobs via SerpApi apply options; 'lensa' is a default platform.
- Wider search (2026-12-17): Google Custom Search JSON API is closed to new users and ends 2027-01-01 — don't use it.
  Brave/SerpApi formats from their docs; NOT yet tested against the live APIs (no key here). Mind credits:
  up to 5 groups × WEB_SEARCH_PAGES queries per wider search. Default platforms now include linkedin.
- Search depth (2026-12-17): options `depth` standard|wide|deep (`wide`/`deep` flags). Deep = websearch `planQueries`
  (wider queries + each skill × ZipRecruiter/Indeed/LinkedIn link type, preferred platforms first), budget
  `queryBudget` (WEB_SEARCH_MAX_QUERIES, 40; 15 for SerpApi), stop paging on a page with no new links.
  "Search now" is always deep; scheduled runs use profile `auto.depth` (`auto.wide` kept in sync).
- Google (2026-12-17): the user asked for Gmail job-alert import + Google sign-in instead of the service logging in to job
  sites (never do that: ToS + keeping passwords). Google project stays in Testing: test users (≤100), Gmail access
  ends after 7 days -> "Reconnect Gmail". gmail.readonly is restricted: publishing needs verification + assessment.
- Deployment target: the user's own VPS (Docker or systemd + nginx; see `deploy/`). The user also deployed the GitHub
  repo to Vercel (2026-12-17; it first ran the CLI): supported via `api/` + Redis + cron, NOT tested on Vercel itself yet.
  Google sign-in not wanted for now (leave GOOGLE_CLIENT_ID unset).

## Conventions
- Never scrape HTML job sites (LinkedIn, Indeed, ZipRecruiter) ourselves; only public JSON APIs. (Exception by user decision
  2026-12-22: the Apify LinkedIn/Indeed/Glassdoor actors in key-apis.js; Apify does the scraping, the service never opens those pages.)
- A failing source must never break the whole search.
- Add/adjust tests in `test/` for any filter or adapter change.
