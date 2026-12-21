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

## Google sign-in, Gmail job alerts and reply tracking

Optional Google features, all set up with one OAuth client:

- **Sign in with Google** on the login page. A new person who signs in with Google gets an account
  request that waits for your approval, like **Request access**. An existing account whose address is
  a Gmail (or Google Workspace) address is linked automatically. Others connect Google under **Account**.
- **Gmail job alerts** (**Account → Gmail job alerts**): each person can connect their Gmail. The service
  then reads the **job-alert emails** that LinkedIn, Indeed, ZipRecruiter, Glassdoor and Dice send them,
  and puts those jobs (with clean links, company, place, pay, fit %) into the profile they choose,
  every `GMAIL_SYNC_HOURS` hours or with **Import now**. These are the jobs those sites picked for the
  person's own accounts there; applying still happens on the site, where they're signed in.
- **Reply tracking** (same Gmail connection, on by default, a checkbox on the Gmail card): replies to
  applications move the job on the **Track** board by themselves:
  "thank you for applying" / "application viewed" → **Applied**, an interview invitation or a coding
  assessment → **Interview**, an offer → **Offer**, a rejection → **Rejected**. Statuses only move
  forward (a late "application received" never undoes an interview; nothing undoes an offer).
  The job is found by the company's name in the sender or subject (or in the text, when a hiring
  system like Greenhouse or Workday sent it), or by the company's own email domain; the job title
  settles which of two jobs at one company. Replies no job was found for are listed on Track under
  **Not matched to a job**: pick the job, or dismiss. **Not this job** takes a reply off a job and puts
  the status back. Track also shows the response rate, interviews and offers.
  Want only reply tracking? Set the alert profile to **Don't import alert jobs**.

To turn off **Sign in with Google** but keep the Gmail connection, set `GOOGLE_SIGNIN=off`.

What the Gmail import reads, and what it keeps:

- It searches only for emails from those sites, and uses a message only if Gmail confirms it really
  came from that site (DMARC pass). Fake "job alerts" are a common phishing trick.
- Reply tracking searches only for emails from hiring systems or with application words in the subject
  ("application", "interview", "offer", "assessment", "next steps"…), never sent mail. A reply moves a
  status only when Gmail confirms the sender's domain (DMARC pass); others are listed, marked unverified.
- It keeps only the jobs found, the IDs of messages already read and, for a reply, its sender, subject,
  date, kind and Gmail's one-line preview; never the emails themselves.
- Google's permission is "read" (`gmail.readonly`): the service never sends, deletes or changes mail.
- The Google refresh token is stored encrypted. **Disconnect** revokes it at Google.

The service can't log in to LinkedIn, Indeed or ZipRecruiter for anyone. Those sites forbid automated
logins, and it would mean keeping people's passwords.

### Setup (once, about 10 minutes)

1. Go to [console.cloud.google.com](https://console.cloud.google.com) → create a project (e.g. "Job Collector").
2. **APIs & Services → Library → Gmail API → Enable**. Skip this if you only want sign-in.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform):
   - User type **External**. App name, your support email, and your developer email.
   - **Data access / scopes:** add `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile` and
     `.../auth/gmail.readonly`.
   - **Audience:** leave it in **Testing** and add every Gmail address that will connect Gmail as a
     **test user**: yours, and each customer's. The limit is 100.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**:
   - Authorized redirect URI: `http://localhost:3000/api/auth/google/callback`, plus later
     `https://your-domain/api/auth/google/callback` for the VPS.
5. Put the client ID and secret in `.env` as `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, set `PUBLIC_URL`
   (e.g. `http://localhost:3000`), and restart with `npm start`.
6. On LinkedIn / Indeed / ZipRecruiter, signed in with that Gmail, turn on **job alerts by email**.
   Then in the app go to **Account → Connect Gmail**, pick the profile, and click **Import now**.
   Reply tracking needs nothing more: it uses the same connection.

What "Testing" means:
- **Google's warning:** people see "Google hasn't verified this app". Click **Continue**: it's your own app.
- **Weekly reconnect:** Google ends Gmail access after **7 days**. The Account page then says
  **Reconnect Gmail**, which takes one click.
- **Publishing the app:** that removes both limits, but because Gmail read access is a "restricted"
  permission, Google then requires a verification and a paid security assessment.
- **Sign-in only:** sign-in alone (without Gmail) has no such limits.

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
- **Autopilot:** with it on, the profile's search runs every 1–24 hours, or on **set days and times** (for example
  Mon, Wed, Fri at 09:00 in your time zone; up to 4 times a day). Up to N new matching jobs go
  into the profile's **apply queue**. Each job comes with its cover letter filled in and the form
  answers ready to copy. Jobs already in the queue are never added twice. **Search now** runs it on demand.
- **Look:** light or dark (sidebar → Theme: System, Light or Dark). The Overview shows jobs found and applications
  sent per week and where the jobs came from; busy settings pages are split into tabs; long explanations show two lines
  with **More**.
- **JobLink Shared** (Settings): jobs that members' paid job APIs found (JSearch, SerpApi, Google, Adzuna…) are
  shared for 14 days (`SHARED_LINK_DAYS`, at most `SHARED_LINK_MAX` 2000), so nobody pays twice for the same job.
  Only the public listing is shared (title, company, link, place, pay), never who found it or anything from their
  profiles. Each member chooses whether to share, whether their searches use the shared links (a free `shared`
  source), and whether scheduled runs skip the paid APIs when shared links and free sources already fill a run
  ("Save credits"). The Overview shows how many new shared links fit your profiles; pick them and add them to a
  queue. **Share your job links**: get one web link to your job links (all profiles or one) and send it to other
  members. They open it in their browser (signed in), or paste it under **Sync a link**: the jobs go into one of their
  profiles (never one they already have) and it keeps syncing, so jobs you find later reach them too (their autopilot
  syncs, or they press Sync now). The link shows the listings only (no statuses, notes, letters or email; it shows your
  first name), counts opens, members syncing and jobs added, and can be turned off any time. The same page **exports**
  your job links (JSON or CSV; tick the states you want: New, Saved, Applied, Interview, Offer, Rejected, Skipped) and
  **imports** them (JSON from Job Collector, or any
  CSV with title and url columns): a job you already have in any profile is never imported again.
- **Apply queue:**
  1. Open the job.
  2. Fill the form (the autofill extension does most of it; ⤓ Resume and ⤓ Cover letter download the files).
  3. Mark the job **Applied** (or Skip it), then move it to Interview, Offer or Rejected on **Track applications**.
  The queue keeps the history.
- **Tailor:** on any queued job in **Review & apply**, **✨ Tailor** reads its description:
  paste the full one if the listing had only a snippet. It then writes a cover letter for that job and lists
  what to highlight, the skills it asks for that the candidate has or lacks, words to use and a "why this
  job" answer. It also fills in fields the listing didn't give, such as the salary. The letter can be edited
  and saved.
  - **Settings → Tailor (AI)** is where each customer sets it up:
    - **Mode:** *Automatic* (AI when there's a key, else the built-in rules; a failed AI call falls back
      to the rules), *AI only* (no key or a failed call is an error), or *Built-in rules only* (free, no AI).
    - **AI service:** Claude, **Gemini**, **Groq**, **OpenRouter** (free plans, no card), ChatGPT (OpenAI),
      Grok (xAI), Mistral or DeepSeek, each with the customer's own API key. They can also choose not to use the
      service's key. Free plans may use what is sent (job descriptions, resumes) for training; the page says so.
    - **Model:** Claude: the service default (`ANTHROPIC_MODEL`, else `claude-opus-5-5`), Opus 5.5, Sonnet 5.5,
      Haiku 5.5, Fable 5.2, or any Claude model ID. Other services: picked from the service's own live model list
      (fast/cheap ones first; OpenRouter's free models marked, "Only free models" filter) or typed in.
      **Check key and model** tests both for free.
    - **Effort** (Claude only: automatic / low / medium / high), cover-letter **length** and **tone**, and their
      own **instructions** for every letter.
  - A customer's own key goes first. Otherwise the server's key for that service (`ANTHROPIC_API_KEY`,
    `GEMINI_API_KEY`, …; default service `TAILOR_PROVIDER`) is used, and you pay for every customer's tailoring.
  - Without a key, free built-in rules do it and the cover letter comes from the profile's template.
  - **Custom AI** (administrator only): any OpenAI-compatible service, set in `.env` with `CUSTOM_AI_BASE_URL`,
    `CUSTOM_AI_API_KEY`, `CUSTOM_AI_MODEL`, `CUSTOM_AI_WIRE` (`chat` or `responses`), optional `CUSTOM_AI_EFFORT`,
    `CUSTOM_AI_HEADERS` (JSON) and `CUSTOM_AI_LABEL`. `TAILOR_PROVIDER=custom` makes it every customer's default.
    Customers can't add a key for it or change its URL. Everything Tailor sends (resumes, profiles, job
    descriptions) goes to that service.
  - **Full job description:** loaded by itself when the Tailor box opens and by ⚡ Auto apply. In order:
    1. the text the listing gave (company boards, JSearch, SerpApi, Remotive…);
    2. the company board's public API, for Greenhouse / Lever / Ashby / Workable / SmartRecruiters / Recruitee links;
    3. for LinkedIn, Indeed, ZipRecruiter and other links: **the same job on the company's own job board**, found
       by the company's name and the exact job title (free). Its address shows as **Company site ↗**: applying
       there also works with the autofill extension;
    4. **Google for Jobs** with a JSearch or SerpApi key (yours in Settings → Gmail & account, else the server's):
       one request per job, never repeated within a week for a job it didn't find.

    LinkedIn, Indeed and ZipRecruiter pages themselves are never read (their terms forbid it, browser add-ons
    included). When nothing is found, paste the description from the job page.
  - **Resume instructions** (Settings → Tailor (AI) → Tailored resume): your own rules for every resume, such as
    "one page", "4 bullets per job" or "cloud skills first". The AI follows them but never invents facts.
  - **⚡ Auto apply** (Review & apply) is a 3-step screen: **1 Prepare** → **2 Review** (each job with a fit ring, the
    skills you have ✓ / lack ✗ / added +, short restriction tags and counts: Ready, Check first, Needs you; click a
    count to filter) → **3 Apply** (a bar showing how many jobs can be sent for you, you apply to yourself, or need
    you first, then the two choices: 🤖 Apply for me or ▶ I'll apply myself). Step 1 prepares the listed jobs one by one, with a progress bar: full description,
    cover letter, tailored resume, and a **"Before you apply"** check of each job (skills you lack, years asked,
    clearance, US citizens only, no visa sponsorship, degree, certifications, travel, language, on-call, on-site in
    another state, pay below your minimum). At the end it lists the restrictions found across all the jobs, with the
    skills to study. **↻ Re-check** checks every prepared job again with your settings as they are now (the number of
    missing skills Tailor adds, the profile, confirmed reasons; free, no AI), reloads the queue and prepares again the
    jobs that weren't ready (after you pasted a description or added a key). Changing the number of added skills in
    Settings → Tailor re-checks the prepared jobs by itself. Letter / resume style changes (length, tone, instructions)
    need ✨ Tailor again on a job. Each job says where and how to apply.
  - **Missing skills:** the tailored resume adds up to N of the skills the job asks for that the resume doesn't show
    (Settings → Tailor → "Missing skills to add to the tailored resume": Off or 1–10, default 3) and the check lists
    them: only keep skills you can talk about in an interview. A job missing more than N (and at least 4) is blocked
    with a **Skill gap** alert and nothing is added.
  - **🤖 Start applying** (in the Auto apply panel, needs the extension below): the extension opens each prepared job's
    company application form in a background tab, fills it, attaches the tailored resume, shows a countdown (Stop /
    Submit now) and clicks **Submit**. Only Greenhouse, Lever, Ashby and Workable forms, never LinkedIn, Indeed,
    ZipRecruiter, Glassdoor or Dice. **On a CAPTCHA it pauses:** that job's tab comes to the front (the page shows
    "⏸ Waiting for you" and a **Show the tab** button), you solve the CAPTCHA, and the extension fills anything new,
    submits and goes on with the next job; after 10 minutes it leaves the tab for you. It stops on a job and leaves
    the tab for you when the form has a required question it can't answer, no resume or an error after Submit. By default only jobs with no restriction
    but skills are sent; a checkbox includes the others. A daily limit (25 by default) and the countdown are set in
    the extension's Options. Jobs sent are marked applied.
  - **▶ Apply one by one** (in the Auto apply panel): a guided screen that goes through the prepared jobs, best first.
    Each job shows its restrictions, **Open on <site> ↗**, the tailored resume (PDF / Word), the cover letter to copy
    (editable) and the form answers with Copy buttons. When the description couldn't be loaded, paste it there and the
    letter and resume are written for it. Then **✓ I applied — next**, **Skip job** or **Not now**. Keyboard: O open,
    C copy letter, A applied, S skip, → next, ← back, Esc exit.
  - **Autofill extension** (`extension/`, Chrome): on company application forms (Greenhouse, Lever, Ashby,
    Workable, SmartRecruiters, Workday and more) it fills your details, the cover letter and the usual questions,
    and attaches the tailored resume PDF. Self-identification questions (gender, race, veteran status, disability…)
    are answered only from your own choices in the profile (Standard answers → Voluntary self-identification); empty
    ones and custom questions are left for you, with required ones outlined in orange. You click Submit (or let 🤖 Start applying do it). The job
    is marked applied when the site confirms. Pages that aren't a job in your queue are filled too, from the profile
    you used last (its resume and answers), and questions that appear later (the next step, "If yes, explain…") are
    filled as they show. What you type into questions it doesn't know is remembered on the profile as soon as you
    leave the field, filled in right away wherever the form asks it again, and next time the same question comes up,
    also when another form words it differently;
    edit them in the profile's Standard answers. Questions it still doesn't know are answered from the profile's
    **Experience by skill** notes and resume, then by your AI service (Settings → Tailor), as you would answer them
    and only from your facts (violet outline). Upload boxes without a visible file field get the resume dropped on
    them. **Experience by skill** (profile editor → Standard answers): a few sentences per skill, written from the
    resume with ✨ Write from my resume (your AI service, or the resume's own bullets) and editable. Its report shows in a
    **sidebar** next to the page (click the light bulb in the toolbar) or, if you pick it in the extension's Options, in a
    **floating box** on the page (only one of them). The bulb itself shows the page's state:
    gray where it doesn't fill, lit on application forms, with a badge (fields left for you, ✓ filled or applied).
    It does nothing on LinkedIn, Indeed, ZipRecruiter, Glassdoor or Dice. Install and setup:
    [extension/README.md](extension/README.md).
  - **Tailored resume:** ✨ Tailor can also rewrite the profile's resume (the text saved with **Fill from
    resume**) for that job. It puts the skills the job asks for first, leads with the most relevant bullets and
    rewords them where true. Download it as **PDF**, **Word (.docx)** or text from the job card, then upload it
    with your application. It's laid out like a senior software engineer's resume: name, headline ("Senior
    Software Engineer | React · Node.js · AWS") and contact line; Summary; Technical Skills by group (Languages,
    Frontend, Backend, Databases, Cloud & DevOps, Testing, Tools & Practices); Experience with each job as its own
    entry: **company** in bold with the place on the right, the **role** in bold with the dates on the right, short
    bullets that start with a verb, a thin line between jobs; Projects; Education; Certifications. No page limit: it
    keeps your jobs and bullets instead of cutting them to fit one page. Resumes made earlier by the built-in rules
    are laid out again when you download them. The files keep the name of the resume you uploaded to the profile
    (e.g. "Jane Doe Resume.pdf"); change it in the profile's "Tailored resume file name" field.
    The AI is told to write it that way and never to invent numbers. With the built-in rules (no AI) the resume
    text is read into the same layout: each job's title, company, place and dates, the bullets that name the job's
    skills first, and the job's skills first in each skill group. Your own skill groups ("Backend & APIs", "AI &
    Machine Learning"…) and your title line are kept, and PDFs whose dates and place sit in the middle of a job's
    bullets are read correctly. An AI's resume is checked against yours: a job, bullet, date, skill or your own
    title it dropped or changed is put back (listed under the resume's changes).
  - **Auto bid** (profile → Autopilot → "Auto bid: tailor new matches"): the best new matches of each search
    ("Search now", autopilot runs, Gmail alerts) get their cover letter, or letter + resume, tailored in the
    background, at most N a search. The scheduler works through them; on Vercel, the daily cron does as many as
    time allows. Each job then has its files ready for ▶ Apply one by one or 🤖 Start applying.
  - Claude never invents experience: it is told to use only what the profile and resume show.
- **What is sent automatically:** only company application forms (Greenhouse, Lever, Ashby, Workable), by the
  extension in your own browser, after you click 🤖 Start applying. ZipRecruiter, Indeed, LinkedIn and Jobright
  forbid automated applications: those you apply to yourself. CAPTCHAs are never solved or bypassed.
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
| `GET /api/profiles/<id>/matches?status=new` | Its apply queue. Search and filters: `q` (all words; `"exact phrase"`, `-exclude`), `platform` (indeed,ziprecruiter…), `work` (remote,hybrid,onsite), `minFit`, `salary` (`listed` or a yearly minimum), `since` (days), `sort` (best, found, posted, fit, salary, company), `page` + `perPage` (5–100, default 20). Returns `matched`, `total`, `facets` (and `page`, `pages`, `perPage` when paged) |
| `GET /api/profiles/<id>/matches.csv?status=new` | The same queue as a CSV download, with the same filters (status may be a list, e.g. `applied,interview`; none = everything) |
| `PATCH /api/matches/<id>` `{"status":"applied"}` | Update a queued job (also `note`, `coverLetter`) |
| `POST /api/profiles/<id>/jobs/parse` `{"text":"<job description>","url":"…"}` | Tailor: job fields read from a pasted description, plus the fit (`engine`: `ai` or `rules`, plus `provider`) |
| `POST /api/profiles/<id>/jobs` `{"title","url","company","location","workType","salaryMin","salaryMax","skills","description","tailor":true}` | Add a job to the apply queue by hand (409 if it is already there) |
| `POST /api/matches/<id>/prepare` `{"resume":true}` | ⚡ Auto apply for one job: description, letter, resume and the "before you apply" check (`check.level`: ready / review / blocked) |
| `GET /api/me/autofill?url=<page address>` | For the autofill extension: the queued job for that page and the form answers (404 when no job matches) |
| `POST /api/me/autofill/learn` `{"matchId":"…","answers":[{"label":"…","kind":"text","value":"…"}]}` | Remember answers typed on that job's form (kept on the profile as `learnedAnswers`, newest per question, max 200) |
| `POST /api/matches/<id>/description` | The job's full description: stored, its board's API, the same job on the company's own board, or Google for Jobs with a JSearch / SerpApi key (`from`, `via`, `why` when it has to be pasted) |
| `POST /api/matches/<id>/tailor` `{"description":"…","resume":true}` | Tailor the application for a queued job: cover letter, highlights, matched/missing skills, missing fields, and the resume |
| `GET /api/matches/<id>/resume.pdf` (`.docx`, `.txt`) | The resume tailored for that job, as a file |
| `GET /api/me/tailor`, `PUT /api/me/tailor` `{"mode":"auto"\|"ai"\|"rules","provider","model","effort","length","tone","instructions","serverKey","autoTailor","resume"}` | Settings → Tailor: your settings, the engine, AI service and model Tailor will use, the services, the Claude presets |
| `GET /api/me/tailor/models?provider=groq` | That AI service's models (its live list; OpenRouter's free ones marked) |
| `POST /api/me/tailor/test` | Check your key with the chosen service and model (free) |
| `GET /api/admin/users`, `PATCH /api/admin/users/<id>` | Approve / reject / suspend (admin) |
| `POST /api/resume/parse` `{"filename":"cv.pdf","data":"<base64>"}` or `{"text":"..."}` | Skills, years, level, contact details and text of a resume (not stored) |
| `GET /api/auth/google/start?mode=login\|link\|gmail` | Sign in with Google / connect Google sign-in / connect Gmail (browser redirects) |
| `GET /api/gmail`, `PUT /api/gmail {"profileId", "trackReplies"}`, `POST /api/gmail/sync`, `DELETE /api/gmail` | Gmail job-alert import + reply tracking: status, target profile (`""` = none), replies on/off, import now, disconnect |
| `GET /api/gmail/replies[?profileId=]` | Replies to applications (newest first, each with its job), unmatched replies, numbers (applied, response rate, interviews, offers) |
| `POST /api/gmail/replies/:id/link {"matchId"}`, `DELETE /api/gmail/replies/:id` | An unmatched reply is about this job (moves its status) / forget it |
| `POST /api/matches/:id/replies/:replyId/unlink` | A reply was put on the wrong job: back to unmatched, status put back |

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
| `wide` | `1` = wider search: Google too (LinkedIn, Indeed, ZipRecruiter… job pages, career sites) and 5 pages per paid API. Uses search-API credits |
| `platforms` | Job sites whose links rank first, in order (default `ziprecruiter,indeed,jobright,linkedin,lensa`, or env `PREFERRED_PLATFORMS`; `none` = no preference). Any site name works: `linkedin`, `glassdoor`, `greenhouse`, … |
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

**Never collected: Jobgether.** Its reposts of other companies' jobs are dropped from every source: jobs whose
company or publisher is Jobgether (LinkedIn reposts too), "posted by Jobgether" descriptions and jobgether.com links
(a job keeps its other links). JSearch is asked to leave Jobgether out and Google searches on LinkedIn add
`-jobgether`. Jobs already queued from it are hidden from New and Saved. Add more sites with `BLOCKED_SITES`
(comma-separated domains, e.g. `BLOCKED_SITES=example-jobs.com`).

Each account can also block sites for its own searches: **Settings → Gmail & account → Blocked job sites** (tick
LinkedIn, Indeed, Dice… or type any domain). Blocked sites aren't searched (their source and Google web searches on
them are skipped), their links are dropped from searches, auto runs and Gmail alerts, and queued jobs from them are
hidden from New and Saved; a job also listed on another site stays, with that link. One search can block more with
`block=linkedin,dice.com` (API) or `--block` (CLI).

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

More US job APIs, all official (each adds jobs; none resells scraped LinkedIn / Indeed / Glassdoor data):

| Service | Key | What it adds | Free |
|---|---|---|---|
| Active Jobs DB (Fantastic.jobs) | `FANTASTIC_JOBS_API_KEY` | New jobs from company career sites and hiring systems (Workday, Greenhouse, Lever…): many forms the extension can fill | 14-day trial (500 jobs); from $45/month |
| USAJOBS | `USAJOBS_API_KEY` + `USAJOBS_EMAIL` | US federal government jobs | Free key |
| Jooble | `JOOBLE_API_KEY` | US jobs from many sites (links open on Jooble) | 100 requests a day |
| Findwork | `FINDWORK_API_KEY` | Software developer jobs | Free key |
| Apify | `APIFY_TOKEN` | Jobs from company career sites and hiring systems (Greenhouse, Lever, Workday, Ashby…) through Fantastic.jobs' Career Site Job Listing actor; one run per search, up to `APIFY_JOBS_LIMIT` jobs (50) | $5 of credit a month on the free plan (about $4 per 1,000 jobs) |

Customers can add their own keys for all of them in Settings → Gmail & account. These adapters follow each
service's docs and haven't been tested with live keys yet.

Apify runs only actors that read official job data. `APIFY_ACTOR` can name another actor with the same
output fields; actors that scrape LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice and similar boards are refused.
Settings shows the Apify credit left this month (Apify's free limits API; "Check" doesn't run an actor).

Without any of these keys, you still get company career sites (the job-site DB) and the remote job
boards. The page shows a notice when a site you prefer has no key behind it.

Set at least one key in `.env`:

| Env var | Service | Free tier | Cost per search |
|---|---|---|---|
| `JSEARCH_API_KEY` | [JSearch on RapidAPI](https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch) | ~200 requests/month | 1 request per stack item |
| `SERPAPI_KEY` | [SerpApi Google Jobs](https://serpapi.com/google-jobs-api) | ~100–250 searches/month | 1 search per stack item per page |

For every job, the service picks the link on the most preferred site (`platforms`, default ZipRecruiter,
then Indeed, then Jobright, then LinkedIn; pick them in the page under **Prefer links from**), and jobs with such a
link are listed first. The same job found by several sources is
shown once, with the link on your preferred site. Each result has a `platform` field (`ziprecruiter`,
`indeed`, `jobright`, `linkedin`, `greenhouse`, …). Add `platformsOnly=1` to drop everything else.

Results are cached for `CACHE_MINUTES`; if your bot polls often, raise it (e.g. 120) to stay inside the free tiers.

### Wider and deep search: Google, including LinkedIn and ZipRecruiter

Pick the **Search depth** next to **Find jobs** (`depth=standard|wide|deep` in the API, `--wide` / `--deep` in the CLI):

| Depth | Searches | Google queries |
|---|---|---|
| Standard | job APIs, company career boards | none |
| Wider | + Google (below), 5 pages from the paid APIs | up to 10 |
| **Deep** | + every skill on ZipRecruiter, Indeed and LinkedIn **one by one**, more Google pages, JSearch "developer" and "engineer" titles | up to `WEB_SEARCH_MAX_QUERIES` (40) |

A deep search finds many more ZipRecruiter links: a wider search asks Google once per site for all your skills
together and gets its ten best answers; a deep search asks per skill and per ZipRecruiter link type
(`/c/…/Job/…` and `/jobs/…`), in your preferred-platform order, so ZipRecruiter goes first. A query stops
reading pages when a page brings no new job link, and nothing new starts past the query budget.

A **wider search** also searches Google for single job pages on **LinkedIn, Indeed, ZipRecruiter, Dice,
Built In and Wellfound**, and on company career sites (**Greenhouse, Lever, Ashby, Workable**). It also
reads 5 pages instead of 3 from JSearch / SerpApi / ZipRecruiter. It runs when you:

- click **Search now** in a profile's apply queue (always **deep**);
- pick **Wider** or **Deep** next to **Find jobs** on the search page;
- set **Scheduled runs search** in a profile's Autopilot section (`auto.depth`; standard by default, to save credits).

How it works: a few Google queries like
`site:linkedin.com/jobs/view ("React" OR "Node.js" OR "TypeScript")`, limited to the last month (or your
**Posted within**) and your region. Each result becomes a job: title, company and location come from the
result's title and link, salary and work type from its snippet. Search and listing pages are skipped.
The service never opens LinkedIn, Indeed or ZipRecruiter itself: it only lists the links Google returns.
Company-board links (e.g. `boards.greenhouse.io/acme/...`) are also **added to the job-site DB**, so
every later search reads that company's full job list for free.

Google is reached through a search API. Set one key in `.env`:

| Env var | Service | Free | Then |
|---|---|---|---|
| `SERPER_API_KEY` (recommended) | [Serper](https://serper.dev) | 2,500 queries | about $1 per 1,000 |
| `BRAVE_API_KEY` | [Brave Search API](https://brave.com/search/api/) | about $5 credit a month (~1,000) | about $5 per 1,000 |
| `SERPAPI_KEY` | [SerpApi](https://serpapi.com) `engine=google` | 250 searches a month, shared with Google Jobs | paid plans |

Cost: one query per site group per page: 5 groups × `WEB_SEARCH_PAGES` (default 2) = **up to 10 queries
per wider search** (fewer when Google has few results), and up to `WEB_SEARCH_MAX_QUERIES` (default 40; 15 with
SerpApi) per deep search, about 60 deep searches from Serper's free 2,500. Results are cached for `CACHE_MINUTES`. Choose the
groups with `WEB_SEARCH_SITES` (`linkedin,indeed,ziprecruiter,boards,more`). Google's own Custom Search
JSON API is not used: it is closed to new users and shuts down on 2027-01-01.

**Customers' own keys.** Each customer can add their own keys for every job-search service (Serper, SerpApi,
JSearch, Adzuna, Brave, ZipRecruiter) in **Settings → Gmail & account → Job-search API keys**: a list with each
key's state and the **free credits left** where the service reports it (SerpApi: its free Account API, refreshed when
Settings opens; JSearch: RapidAPI's `x-ratelimit-requests-*` headers; Brave: `X-RateLimit-*` on plans with a
monthly quota). Serper, Adzuna and ZipRecruiter don't report it, so the list shows how many requests the service
made with the key. **Check** tests a key with one small request. Their searches and their profiles' autopilot runs
use their own keys first (their credits, not the service's), and the server's keys only when they have none. Keys are stored encrypted (AES-GCM, from the session secret; changing
`SESSION_SECRET` means they have to be entered again) and never sent back, only their last 4 characters.
API: `GET|PUT /api/me/keys` (`{"serper":{"key":"…"},"adzuna":{"appId":"…","appKey":"…"}}`, `""` removes),
`POST /api/me/keys/test {"service":"serper"|"serpapi"|"jsearch"|"adzuna"|"brave"|"ziprecruiter"}` (free for SerpApi;
1 credit for Serper, Brave and JSearch).

Web results are thinner than API results: no full description, and the salary only when the snippet
shows it. A job Google still lists may have been filled already.

### All sources

| Source | Coverage | Work types | Salary |
|---|---|---|---|
| **Company boards** (DB) | ~200+ companies on Greenhouse / Lever / Ashby / Workable / SmartRecruiters / Recruitee | All | Often (US pay ranges) |
| **JSearch** (key) | Google for Jobs: Indeed, ZipRecruiter, LinkedIn, … | All | Sometimes |
| **SerpApi** (key) | Google for Jobs: Indeed, ZipRecruiter, LinkedIn, … | All | Sometimes |
| **ZipRecruiter** (partner key) | US, Canada | All | Often |
| **Google search** (key, wider searches) | LinkedIn, Indeed, ZipRecruiter, Dice, Built In, Wellfound, career sites | All | When the snippet shows it |
| Remotive | Global | Remote | Sometimes |
| RemoteOK | Global | Remote | Often |
| Himalayas | Global | Remote | Often |
| Jobicy | Global | Remote | Sometimes |
| Arbeitnow | Mostly Europe | All | Rarely |
| The Muse | Mostly US | All | No |
| **Adzuna** (free key) | US, UK, CA, DE, IN, … | All | Often |

Remote-only sources are skipped automatically when you only ask for hybrid/onsite. **For onsite/hybrid jobs, add an Adzuna key** in `.env`; it's the biggest source for them.

Fetched lists are cached in memory for `CACHE_MINUTES` (default 30), so repeat searches are instant and the job boards aren't hammered.

## Deploy on Vercel

Vercel runs code only while a request is open and deletes files, so the app adapts:

- **Pages** come from `public/`; every `/api/...` request goes to one function, `api/index.js`
  (`vercel.json`), which uses the same code as `npm start`.
- **Data** (accounts, profiles, apply queues) is kept in **Upstash Redis**, reached over its REST API
  (no packages). Without it the app still runs but **forgets everything** when Vercel recycles the
  function; the Overview and Admin pages then show what to set up.
- **Autopilot** has no always-on server: `/api/cron` runs the due profiles. `vercel.json` calls it once a
  day (the most the free Hobby plan allows). For more, point a free outside cron service (e.g.
  cron-job.org) at `https://<your-app>/api/cron` every 15–60 minutes with the header
  `Authorization: Bearer <CRON_SECRET>`.
- The job-site DB keeps the starter list; boards found while searching are kept only until the function is
  recycled. Searches wait at most about 50 s (the function's 60-second limit).

Steps:

1. Vercel → your project → **Storage** → **Upstash for Redis** (free) → connect it to the project.
   This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
2. **Settings → Environment Variables**: `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `CRON_SECRET` (any long random
   text), and any search keys (`SERPER_API_KEY`, `JSEARCH_API_KEY` …). Google sign-in stays off while
   `GOOGLE_CLIENT_ID` is not set.
3. **Redeploy** (Deployments → … → Redeploy), open the site and log in with the admin email.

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
src/blocked-sites.js  sites never collected (Jobgether, + BLOCKED_SITES, + each account's blocked sites)
src/options.js        input validation (shared by API and CLI)
src/sites.js          the job-site DB (company boards): load/save, link parsing
src/sites-cli.js      npm run sites -- list|add|guess|check|remove
src/sources/boards.js Greenhouse/Lever/Ashby/Workable/SmartRecruiters/Recruitee adapters, board cache, discovery
data/sites.seed.json  starter list of company boards
src/normalize.js      stack matching, work type, salary parsing
src/resume-text.js    text from PDF / .docx / .txt uploads (no dependencies, size-capped)
src/google.js         Sign in with Google (OpenID Connect + PKCE), Gmail connection
src/gmail.js          Gmail job-alert import: genuine alerts only (DMARC), jobs parsed from the emails
src/skills.js         skill detection, years, contact details; job fit score
src/skills-data.js    the skills catalog (one line per skill; add lines to teach it new ones)
src/resume-parse.js   resume text -> jobs, education, skill groups (the tailored resume layout)
src/sources/          one adapter per job board; websearch.js = Google web results (wider searches)
public/               web UI (index.html, app.js, style.css)
extension/            Chrome extension: fills company application forms, 🤖 sends them on request
dev/                  offline demo with fake data
test/                 npm test
```

To add a job board: add an object to `src/sources/index.js` with `name`, `fetch(opts)` and `map(raw)`, and register it in `ALL_SOURCES`.
