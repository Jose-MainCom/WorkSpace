# Job Collector Autofill (Chrome extension)

Fills company job application forms from your Job Collector queue and attaches the tailored resume. You check the
form and click Submit, or click **🤖 Start applying** in Job Collector and let it send the forms one after another
(see "Applying automatically" below).

## Sidebar or floating box, and the icon (1.4)

Options → **Show the report** picks ONE place for what Job Collector filled, what is left for you, the tailored files
and its buttons (**Fill again**, **💾 Remember my answers**, **✓ Mark applied**). Saved as soon as you pick it; open
pages follow at once.

- **Sidebar** (default; Chrome 116 or newer): click the light bulb in the toolbar (pin it from the 🧩 menu) and Job
  Collector opens next to the page (Chrome's side panel). It shows the site with its own icon and follows the tab you
  are on; on a page it hasn't filled: **Fill this page**. Nothing is added to the page itself.
- **Floating box**: the report sits at the bottom right of the form; ▁ makes it a small bar ("✓ 8 filled · check it,
  then Submit"), ▴ opens it again, ✕ closes it. The sidebar is turned off; the light bulb shows the box again, or fills
  a page it isn't on yet.
- A 🤖 run's tab always shows the box on the page (its countdown and Stop button), whichever you pick.
- **The icon tells you the page's state:** a gray bulb on pages it doesn't fill (and on LinkedIn, Indeed…), the lit
  bulb on application sites and forms. Badge: orange number = required fields left for you, green ✓ = everything
  required is filled (or applied), red ! = it needs you (set-up, an error), … = filling. Hover it for the details.

## What it does

- Works on company application forms: Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Recruitee, BambooHR,
  Breezy, JazzHR (applytojob), Teamtailor, Pinpoint, Workday, Rippling, Jobvite, iCIMS, Taleo, SuccessFactors,
  Oracle Recruiting, Gem, Dover, Paylocity, UKG (UltiPro), Freshteam, Zoho Recruit, Personio and Comeet.
  On any other site, click the extension's icon (the light bulb) → **Fill this page** in the sidebar.
- Finds the job in your queue from the page address. If the address doesn't match, it uses the job you opened from
  Job Collector in the last 30 minutes. **Not in your queue at all?** It still fills the form from the profile you
  used last: its details, its resume (as a PDF in the same layout as the tailored ones), your standard and saved
  answers, and ✨ answers from your resume. The panel says so; open the job from Review & apply for the tailored
  resume and letter.
- **Country, state and city lists:** picks your country under the name the list uses ("United States", "United
  States of America", "USA", "US"…), your state as "Colorado" or "CO", and your city, from the profile's location.
  Works with plain lists, searchable lists, place search boxes ("Start typing…"), option buttons ("○ United States
  ○ Other"), styled lists (Select2 and the like), "Select One" buttons (Workday) and menus drawn at the end of the
  page.
- **Employers who ask for no AI:** when the page asks applicants not to use AI for their answers, ✨ answers stay off
  there (your own saved answers are still filled).
- **Questions that show up later** (the next step of a form, "If yes, please explain…", an added block) are filled as
  they appear, the same way.
- Fills name, email, phone, location, LinkedIn / GitHub / website, current title and company, years of
  experience, salary, notice period, work authorization, sponsorship, relocation, the cover letter and "why this job".
  Also: "Have you previously worked for <company>?" (No, unless your resume names the company), "Does the deemed export
  rule affect you?" / "Are you a U.S. person?" (from your work authorization: citizen or green card), "How did you hear
  about this job?" (your standard answer, else the site the job was found on), Country, and "current (or most recent)
  employer / title". It never overwrites what is already in a field.
- **From your resume:** School, Degree ("B.S. in Computer Science" -> "Bachelor's Degree" in a list), Discipline / field
  of study, start and graduation year, and current employer / title, from the job's tailored resume or else the
  profile's resume text. School lists are searched by name and the closest one picked ("University of Colorado
  Boulder" -> "University of Colorado - Boulder").
- **Pages that render themselves again** (Greenhouse's job-boards forms are React pages that re-render after
  loading): it waits until the page stops changing before filling and attaching, and fills again if the form is
  replaced anyway, so the resume and cover letter stay attached.
- **Custom dropdowns** (Greenhouse's newer forms and other react-select ones): opens each, types where the list is
  searchable (Location (City): your city, same state), and clicks the matching option: Yes/No questions, Country, your
  saved answers. Long lists (schools) are left for you.
- **Required privacy-notice boxes** ("Personal Information Policy: Acknowledge"): ticked only when the profile says
  so (Profiles & resume → Standard answers → Required privacy-notice boxes). Never marketing, text messages, talent
  pools or statements that your application is true.
- Attaches the job's tailored resume (PDF) to the resume upload. For a job with no tailored resume, the panel tells
  you to attach your own. It also attaches the cover letter as a PDF (same header as the resume; named like it:
  "Jane_Doe_Resume.pdf" -> "Jane_Doe_Cover_Letter.pdf") where the form asks for a cover-letter upload. The panel
  links both files ("Tailored files: ⤓ Resume · ⤓ Cover letter") for attaching by hand. Upload boxes ("Choose a file or drop it here", "Drag and drop or browse") get the file too: through their
  hidden file input, or dropped on the box when it has none. The label above the box says whether it wants the resume
  or the cover letter; photo / transcript / work-sample boxes are left alone.
- **Self-identification questions** (gender, Hispanic/Latino, race, veteran status, disability, transgender, sexual
  orientation, pronouns): answered only with what you chose in the profile (Standard answers → Voluntary
  self-identification, including "Decline to self-identify"); a question you left on "Leave for me" stays for you.
  These answers are never sent to an AI and never learned from forms. Consent questions are always left for you.
- Preferred name, street address, ZIP / postal code and "Are you 18 or older?" come from Standard answers too.
- **✨ Answers the questions it doesn't know** (Options: "Answer questions it doesn't know…", on by default). After
  filling, it sends the questions still empty to Job Collector, which answers them, in this order:
  1. your saved answers, also when the form words the question differently ("Would you be open to relocating?" gets
     your answer to "Are you willing to relocate?"; questions naming different technologies never match);
  2. your profile's **Experience by skill** notes and resume ("Describe your experience with React", "Have you worked
     with AWS?", "How many years of …");
  3. your AI service (Job Collector → Settings → Tailor), which reads your profile, resume, saved answers, skill notes
     and the job, and answers as you would. Only from those facts: what it can't know (references, addresses, salary
     you didn't give…) stays empty for you.
  These answers have a violet outline; the panel says how many came from where. In 🤖 automatic applying they are
  submitted with the form after the countdown, so keep your saved answers and skill notes accurate. Never personal
  questions, consents, signatures or ID numbers. Each form's answers are kept on the job: filling it again costs no
  second AI call.
- **Learns your answers at once.** When you answer a question it doesn't know ("How did you hear about us?", "Are
  you comfortable working EST hours?", "Tell us about a project…"), it saves your answer on the candidate's profile
  as soon as you leave the field (also on Submit / Next / Continue and **💾 Remember my answers**). Right away it
  fills the same question wherever else this form asks it (the next step too), and every later form that asks it
  gets it filled in. Your saved answer also replaces what the extension would have filled.
  - Same question = same wording, ignoring capitals, punctuation, "*" / "required" and the company's name
    ("Why Acme?" and "Why Birch?" match). An answer that names another company isn't reused.
  - Only what you typed or picked yourself is saved: text boxes, dropdowns and Yes/No buttons. Never personal
    questions (gender, race, veteran, disability, age…), passwords, ID, passport, licence, tax or bank numbers,
    checkboxes or file uploads. Custom dropdowns count: the option you click is saved.
  - See, edit or delete them in Job Collector: Profiles → edit the profile → Standard answers → "Answers remembered
    by the autofill extension", then Save. Turn learning off in the extension's Options.
- Outlines filled fields in green and required fields still empty in orange. The sidebar lists what was filled and the
  job's restrictions, such as "no visa sponsorship".
- When the site shows its "application received" page, it marks the job **applied** in Job Collector. You can also
  click **✓ Mark applied** in the sidebar. An open Job Collector page (⚡ Auto apply) takes the job off its lists at once
  (bridge.js), and checks again whenever you come back to its tab. The confirmation is watched for up to 15 minutes
  after Submit, also when you click Submit yourself, and also in a run's tab left for you.
- If Job Collector can't be reached at that moment, the "applied" is kept in the browser and sent again every minute
  (for 7 days). A job this browser already sent is never sent again by a run.
- **Toggle switches and Yes / No buttons** (1.4.2) are set like radio buttons: from your saved answer, else the
  profile (sponsorship, work authorization, relocation, 18+…, a required privacy notice when Standard answers say
  so). Others go to ✨ Smart answers. A switch or button you change yourself is never changed back, and is remembered.
- Does nothing on LinkedIn, Indeed, ZipRecruiter, Glassdoor or Dice. Their terms forbid automated tools.

## Applying automatically (🤖 Start applying)

In Job Collector → Review & apply → **⚡ Auto apply**, prepare the jobs, then click **🤖 Start applying**. The
extension then, for each job, one at a time:

1. opens the job's company application form in a background tab (the "Company site" link when the job has one).
   With **Career sites** allowed (Options), a job without a known form opens its job page instead, and the
   extension looks for the Apply button the way a person would ("Apply for this job", "Apply now"… in the page body
   before any menu link), clicks it, follows it to the form (a new page, a pop-up form, an "Apply manually" choice,
   a form embedded in the page) and goes through "Next" / "Continue" steps;
2. fills it field by field (a short pause after each, so the page can show follow-up questions), attaches the
   tailored resume, then goes over the form again for fields that appeared, the dropdowns (also button-style
   menus) and switches / Yes-No buttons; questions your profile doesn't answer are answered from your profile,
   tailored resume and letter (✨, never the voluntary self-identification ones);
3. shows a countdown in the page (10 seconds by default) with **Stop** and **Submit now**;
4. clicks the form's Submit button and waits for the "application received" page;
5. marks the job applied in Job Collector, closes the tab and goes on with the next job after a short pause.

A job it doesn't send itself (a question it couldn't answer, a sign-in wall…) is listed as **✋ Needs you**. Click
**▶ Open & fill** on it (or the Needs you tile for the first one): its form comes to the front (opened again where it
stopped if the tab was closed), the extension fills it for that job, step by step, and puts the cursor in the first
question still open (orange). You check it and send it. A job that is the same as one you already applied to (same
company and the same description or title, even under another link) is skipped: **↷ Applied before**. (1.6.0)

1.7.0 reads more questions right: custom question cards with no label of their own (the text above the box is the
question), checkbox groups that name each box after its option, "How many days can you work in the office?" (from
the work types in your profile), date fields (start date from your notice period) and search-as-you-type boxes. When
your Tailor settings have no AI service, ✨ answers come from the service's own AI (Codex) if the server has one.

Rules it keeps:

- Only **Greenhouse, Lever, Ashby and Workable** forms, unless you click **Allow career sites** in Options (Chrome
  asks once for access to https sites; the extension still only acts in the tabs a 🤖 run opens). Never LinkedIn,
  Indeed, ZipRecruiter, Glassdoor, Dice, Lensa or Jobright: an Apply button leading there stops that job.
- It never signs in or creates an account: a page asking for a password stops that job and leaves it for you.
- Fills text, rich-text editors, number and date questions (start date from your notice period), fields inside
  page widgets (shadow DOM), dropdowns, radios, switches and files.
- **CAPTCHA = pause, not stop.** When a form (or the page after Submit) shows a CAPTCHA or a "verify you are human"
  check, the run waits on that job: its tab comes to the front, the panel says "⏸ Paused for you", the extension
  icon shows **!** and Job Collector shows "⏸ Waiting for you" with a **Show the tab** button. Solve the CAPTCHA
  (just the CAPTCHA); the extension sees it solved, fills anything new, submits after a 3-second countdown and goes
  on. You can also click Submit yourself, or **Skip** to finish that one alone. After 10 minutes unsolved, the tab is
  left for you. The extension never solves or bypasses a CAPTCHA: it only reads whether you have solved it.
- It **stops on a job and leaves its tab open for you** when the form has a required question it can't answer, no
  resume attached, no Submit button, or errors after Submit. Required consent checkboxes are left for you, so those forms stop too.
- By default only jobs whose only restrictions are skills are sent. Tick "Include jobs with other restrictions"
  to send the rest.
- **Daily limit** (25 by default) and the **countdown** are in the extension's Options. **■ Stop** in Job Collector
  stops the run; closing a job's tab skips that job; a job that takes over 4 minutes is skipped (10 more minutes while it waits on a CAPTCHA).
- Keep Chrome open while it runs. You can use other tabs.
- A job that ends in "needs you" although it was sent (the site's confirmation came late, or you finished it in its
  tab) turns into "applied" by itself when the confirmation shows up. Otherwise, tick it in the run's list and click
  **✓ I applied**, or use "✓ Already applied to some of these? Mark them applied" on the Apply step (also **✓
  Applied** for ticked jobs in step 2). Marked jobs move to Applied and are never sent by a run.

Setup, after updating: open `chrome://extensions` and click the extension's reload button, open its **Options** and
click **Save** (this lets the Job Collector page talk to the extension), then reload the Job Collector page.

## Install

1. Restart Job Collector (`npm start`) so it has the autofill endpoint.
2. In Job Collector, go to **Settings → Gmail & account → API token** and create a token. Copy it.
3. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick this
   `extension` folder.
4. Right-click the extension's icon (pin it from the puzzle-piece menu first) → **Options**. Enter:
   - **Job Collector address**, for example `http://localhost:3000` or your Vercel / VPS address;
   - **API token**: the token from step 2.

   Click **Save**. Chrome asks for permission to reach that address. Then click **Test connection**.

## Use it

1. In Job Collector → Review & apply, run **⚡ Auto apply**, so each job has its letter and tailored resume.
2. Click **▶ Apply one by one**, then **Open on <site>**. Or click **Open** on a job card.
3. On the company's site, click its **Apply** button. When the form appears, the extension fills it.
4. Answer the questions left in orange, check everything, and click the site's **Submit** button.

Or let it apply for you: see "Applying automatically" above.

The token gives access to your Job Collector account. Keep it private. To stop the extension's access, delete the
token in Job Collector.
