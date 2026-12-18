# Job Collector Autofill (Chrome extension)

Fills company job application forms from your Job Collector queue and attaches the tailored resume. **You check the
form and click Submit yourself.** The extension never clicks Submit: job sites forbid automated applications and
company forms use CAPTCHAs.

## What it does

- Works on company application forms: Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Recruitee, BambooHR,
  Breezy, JazzHR (applytojob), Teamtailor, Pinpoint, Workday, Rippling and Jobvite.
  On any other site, click the extension's icon → **Fill this page**.
- Finds the job in your queue from the page address. If the address doesn't match, it uses the job you opened from
  Job Collector in the last 30 minutes.
- Fills name, email, phone, location, LinkedIn / GitHub / website, current title and company, years of
  experience, salary, notice period, work authorization, sponsorship, relocation, the cover letter and "why this job".
  It never overwrites what is already in a field.
- Attaches the job's tailored resume (PDF) to the resume upload. For a job with no tailored resume, the panel tells
  you to attach your own. It also attaches the cover letter as a .txt file where the form asks for a cover-letter
  upload.
- Leaves gender, race, veteran status, disability and consent questions for you to answer or decline.
- **Learns your answers.** When you answer a question it doesn't know ("How did you hear about us?", "Are you
  comfortable working EST hours?", "Tell us about a project…") and click Submit, Next or Continue, or
  **💾 Remember my answers** in the panel, it saves your answer on the candidate's profile. The next form that asks
  the same question gets it filled in. Your saved answer also replaces what the extension would have filled.
  - Same question = same wording, ignoring capitals, punctuation, "*" / "required" and the company's name
    ("Why Acme?" and "Why Birch?" match). An answer that names another company isn't reused.
  - Only what you typed or picked yourself is saved: text boxes, dropdowns and Yes/No buttons. Never personal
    questions (gender, race, veteran, disability, age…), passwords, ID, passport, licence, tax or bank numbers,
    checkboxes, file uploads or the site's custom search-as-you-type dropdowns.
  - See, edit or delete them in Job Collector: Profiles → edit the profile → Standard answers → "Answers remembered
    by the autofill extension", then Save. Turn learning off in the extension's Options.
- Outlines filled fields in green and required fields still empty in orange. A panel lists what was filled and the
  job's restrictions, such as "no visa sponsorship".
- When the site shows its "application received" page, it marks the job **applied** in Job Collector. You can also
  click **✓ Mark applied** in the panel.
- Does nothing on LinkedIn, Indeed, ZipRecruiter, Glassdoor or Dice. Their terms forbid automated tools.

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

The token gives access to your Job Collector account. Keep it private. To stop the extension's access, delete the
token in Job Collector.
