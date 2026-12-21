// Replaces global fetch with canned API responses so the service can run offline.
// Used by the tests and by `npm run demo`.

const day = 86400000;
const ago = (d) => new Date(Date.now() - d * day).toISOString();
const unix = (d) => Math.floor((Date.now() - d * day) / 1000);

const FIXTURES = {
  // Google for Jobs aggregators: listings whose apply links point at Indeed / ZipRecruiter.
  'jsearch.p.rapidapi.com': (u) => (u.pathname === '/job-details' ? JSEARCH_DETAILS(u.searchParams.get('job_id'))
    : /orbit freight/i.test(u.searchParams.get('query') || '') ? JSEARCH_ORBIT() : { status: 'OK', data: [
    { job_id: 'js1', job_title: 'React Developer', employer_name: 'Lumen Retail', job_publisher: 'LinkedIn', job_apply_link: 'https://www.linkedin.com/jobs/view/4001', apply_options: [{ publisher: 'LinkedIn', apply_link: 'https://www.linkedin.com/jobs/view/4001', is_direct: false }, { publisher: 'Indeed', apply_link: 'https://www.indeed.com/viewjob?jk=a1b2c3', is_direct: false }, { publisher: 'Jobright.ai', apply_link: 'https://jobright.ai/jobs/info/66f0a1b2c3d4e5f6a7b8c9d0', is_direct: false }], job_is_remote: false, job_city: 'Chicago', job_state: 'IL', job_country: 'US', job_min_salary: 115000, job_max_salary: 140000, job_salary_period: 'YEAR', job_posted_at_datetime_utc: ago(1), job_employment_type: 'FULLTIME', job_description: 'Hybrid schedule, 3 days in the office. React, TypeScript.' },
    { job_id: 'js2', job_title: 'Node.js Engineer', employer_name: 'Harbor Logistics', job_publisher: 'ZipRecruiter', job_apply_link: 'https://www.ziprecruiter.com/c/Harbor-Logistics/Job/Node.js-Engineer/-in-Dallas,TX?jid=z9', apply_options: [{ publisher: 'ZipRecruiter', apply_link: 'https://www.ziprecruiter.com/c/Harbor-Logistics/Job/Node.js-Engineer/-in-Dallas,TX?jid=z9', is_direct: false }], job_is_remote: false, job_city: 'Dallas', job_state: 'TX', job_country: 'US', job_min_salary: 55, job_max_salary: 65, job_salary_period: 'HOUR', job_posted_at_datetime_utc: ago(2), job_employment_type: 'FULLTIME', job_description: 'On-site role. Node.js and AWS.' },
    { job_id: 'js3', job_title: 'Full Stack Engineer (React / Node)', employer_name: 'Quill Analytics', job_publisher: 'Greenhouse', job_apply_link: 'https://boards.greenhouse.io/quill/jobs/77', apply_options: [{ publisher: 'Greenhouse', apply_link: 'https://boards.greenhouse.io/quill/jobs/77', is_direct: true }, { publisher: 'ZipRecruiter', apply_link: 'https://www.ziprecruiter.com/c/Quill/Job/Full-Stack?jid=q7', is_direct: false }], job_is_remote: true, job_country: 'US', job_posted_at_datetime_utc: ago(3), job_employment_type: 'FULLTIME', job_description: 'Fully remote. React, Node.js, Postgres.' },
  ] }),
  // ZipRecruiter publisher API (partner key)
  'api.ziprecruiter.com': () => ({ success: true, total_jobs: 2, jobs: [
    { id: 'zr-1', name: 'React Frontend Developer', hiring_company: { name: 'Pinecrest Media' }, url: 'https://www.ziprecruiter.com/ojob/pinecrest-media/react-frontend-developer?lvk=zr1', location: 'Remote, US', city: '', state: '', posted_time: ago(1), salary_min_annual: 105000, salary_max_annual: 130000, snippet: 'Fully remote. React, TypeScript, Node.js.', industry_name: 'Media' },
    { id: 'zr-2', name: 'TypeScript Engineer (Hybrid)', hiring_company: { name: 'Granite Health' }, url: 'https://www.ziprecruiter.com/ojob/granite-health/typescript-engineer?lvk=zr2', location: 'Denver, CO', city: 'Denver', state: 'CO', posted_time: ago(2), salary_min_annual: null, salary_max_annual: null, snippet: 'TypeScript and React. Hybrid, 2 days in office.', industry_name: 'Healthcare' },
  ] }),
  // Google web results (wider searches): Serper, Brave and SerpApi engine=google
  'google.serper.dev': () => ({ organic: WEB_RESULTS.map((r) => ({ title: r.title, link: r.link, snippet: r.snippet, date: r.date })) }),
  'api.search.brave.com': () => ({ web: { results: WEB_RESULTS.map((r) => ({ title: r.title, url: r.link, description: `<strong>${r.snippet}</strong>`, age: r.date })) } }),
  'serpapi.com': (u) => (u.pathname === '/account.json'
    ? { plan_searches_left: 240, total_searches_left: 240, searches_per_month: 250, this_month_usage: 10, extra_credits: 0 }
    : u.searchParams.get('engine') === 'google'
    ? { organic_results: WEB_RESULTS.map((r) => ({ title: r.title, link: r.link, snippet: r.snippet, date: r.date })) }
    : SERP_JOBS()),
};
// JSearch job-details (one job by id) and a "title company" search (finding a LinkedIn / Indeed job's description)
const LONG_DESC = (what) => `${what}\n\nAbout the role\nYou will build and run the services our customers rely on. ${'You will work with React, TypeScript and Node.js on AWS, review code and mentor engineers. '.repeat(5)}\n\nRequirements\n- 5+ years of software engineering\n- Experience with PostgreSQL\n\nWe are unable to sponsor visas for this role.`;
const JSEARCH_DETAILS = (id) => ({ status: 'OK', data: id === 'js1'
  ? [{ job_id: 'js1', job_title: 'React Developer', employer_name: 'Lumen Retail', job_description: LONG_DESC('Lumen Retail is hiring a React Developer in Chicago (hybrid).'), apply_options: [{ publisher: 'LinkedIn', apply_link: 'https://www.linkedin.com/jobs/view/4001', is_direct: false }] }]
  : [] });
const JSEARCH_ORBIT = () => ({ status: 'OK', data: [
  { job_id: 'of1', job_title: 'Platform Engineer II', employer_name: 'Orbit Freight', job_city: 'Denver', job_state: 'CO', job_description: 'Another job.', apply_options: [] },
  { job_id: 'of2', job_title: 'Platform Engineer', employer_name: 'Orbit Freight Inc.', job_city: 'Denver', job_state: 'CO', job_description: LONG_DESC('Orbit Freight is hiring a Platform Engineer in Denver.'),
    apply_options: [{ publisher: 'Indeed', apply_link: 'https://www.indeed.com/viewjob?jk=of2', is_direct: false }, { publisher: 'Orbit Freight Careers', apply_link: 'https://boards.greenhouse.io/orbitfreight/jobs/6600123', is_direct: true }] },
  { job_id: 'of3', job_title: 'Platform Engineer', employer_name: 'Orbit Freightways Logistics', job_description: 'Different company.', apply_options: [] },
] });
const SERP_JOBS = () => ({ jobs_results: [
    { job_id: 'sp1', title: 'React Developer', company_name: 'Lumen Retail', location: 'Chicago, IL', via: 'Indeed', apply_options: [{ title: 'Indeed', link: 'https://www.indeed.com/viewjob?jk=a1b2c3&utm_campaign=google_jobs_apply' }], detected_extensions: { posted_at: '1 day ago', schedule_type: 'Full-time', salary: '115K–140K a year' }, description: 'Hybrid schedule, 3 days in the office. React, TypeScript.' },
    { job_id: 'sp2', title: 'Frontend Engineer, React', company_name: 'Coral Bank', location: 'Anywhere', via: 'Indeed', apply_options: [{ title: 'Indeed', link: 'https://www.indeed.com/viewjob?jk=d4e5f6' }, { title: 'Glassdoor', link: 'https://www.glassdoor.com/job-listing/123' }], extensions: ['2 days ago', 'Work from home', 'Full-time'], detected_extensions: { posted_at: '2 days ago', work_from_home: true, schedule_type: 'Full-time', salary: '120K–150K a year' }, description: 'React and TypeScript.' },
  ] });
const FIXTURES_MORE = {
  'remotive.com': () => ({ jobs: [
    { id: 1, url: 'https://remotive.com/remote-jobs/software-dev/senior-react-node-1', title: 'Senior Full-Stack Engineer (React / Node.js)', company_name: 'Northwind Labs', tags: ['react', 'node.js', 'typescript'], candidate_required_location: 'USA', salary: '$140k - $175k', publication_date: ago(1), description: 'Build with React and Node.' },
    { id: 2, url: 'https://remotive.com/remote-jobs/software-dev/frontend-2', title: 'Frontend Developer', company_name: 'Pixelcraft', tags: ['react', 'css'], candidate_required_location: 'Worldwide', salary: '', publication_date: ago(4), description: 'React, Next.js' },
  ] }),
  'remoteok.com': () => ([
    { legal: 'notice' },
    { id: '101', position: 'Node.js Backend Engineer', company: 'Streamline', url: 'https://remoteok.com/remote-jobs/101', tags: ['node', 'postgres'], salary_min: 110000, salary_max: 135000, epoch: unix(2), description: 'Node + Postgres' },
    { id: '102', position: 'Python Data Engineer', company: 'Datafox', url: 'https://remoteok.com/remote-jobs/102', tags: ['python'], salary_min: 120000, salary_max: 150000, epoch: unix(3) },
  ]),
  'www.arbeitnow.com': () => ({ data: [
    { slug: 'react-berlin', title: 'React Engineer (Hybrid)', company_name: 'Kiezsoft GmbH', url: 'https://www.arbeitnow.com/jobs/react-berlin', remote: false, location: 'Berlin', tags: ['React'], job_types: ['full time'], created_at: unix(5), description: '2 days in office' },
  ], links: { next: null } }),
  'himalayas.app': () => ({ jobs: [
    { guid: 'h1', title: 'TypeScript / React Engineer', companyName: 'Orbit', applicationLink: 'https://himalayas.app/companies/orbit/jobs/ts-react', minSalary: 95000, maxSalary: 125000, currency: 'USD', pubDate: unix(6), categories: ['React', 'TypeScript'], description: 'React and TypeScript' },
  ] }),
  'api.adzuna.com': () => ({ count: 2, results: [
    { id: 'az1', title: 'React Developer', company: { display_name: 'Maple Systems' }, redirect_url: 'https://www.adzuna.com/details/az1', location: { display_name: 'Denver, Colorado' }, category: { label: 'IT Jobs' }, contract_time: 'full_time', salary_min: 110000, salary_max: 130000, created: ago(2), description: 'Hybrid role building React and TypeScript apps.' },
    { id: 'az2', title: 'Node.js Engineer', company: { display_name: 'Birch Labs' }, redirect_url: 'https://www.adzuna.com/details/az2', location: { display_name: 'Austin, Texas' }, category: { label: 'IT Jobs' }, created: ago(4), description: 'On-site Node.js API work.' },
  ] }),
  'jobicy.com': () => ({ jobs: [
    { id: 7, url: 'https://jobicy.com/jobs/7-react-native', jobTitle: 'React Native Developer', companyName: 'Appwise', jobGeo: 'Americas', annualSalaryMin: '85000', annualSalaryMax: '105000', salaryCurrency: 'USD', pubDate: ago(2), jobExcerpt: 'React Native' },
  ] }),
  'www.themuse.com': () => ({ page_count: 1, results: [
    { id: 5, name: 'Software Engineer, Web (React)', company: { name: 'Bluebird Health' }, refs: { landing_page: 'https://www.themuse.com/jobs/bluebird/se-web' }, locations: [{ name: 'New York, NY' }], contents: '<p>Hybrid — 3 days in our NYC office. React, Node.</p>', publication_date: ago(3) },
    { id: 6, name: 'Node.js Developer', company: { name: 'Cobalt Freight' }, refs: { landing_page: 'https://www.themuse.com/jobs/cobalt/node' }, locations: [{ name: 'Austin, TX' }], contents: '<p>On-site role. Node, AWS.</p>', publication_date: ago(8) },
  ] }),
};

// ---------------------------------------------------------------- company boards (see dev/sites.demo.json)
// Keyed by board token; unknown tokens answer 404 like the real APIs.
const BOARDS = {
  greenhouse: {
    acmecloud: () => ({ jobs: [
      { id: 9001, title: 'Senior Frontend Engineer (React)', company_name: 'Acme Cloud', absolute_url: 'https://job-boards.greenhouse.io/acmecloud/jobs/9001', location: { name: 'Remote - US' }, first_published: ago(1), departments: [{ name: 'Engineering' }], content: '&lt;p&gt;React, TypeScript and Node.js.&lt;/p&gt;&lt;p&gt;The base pay range is $150,000 - $185,000 per year.&lt;/p&gt;' },
      { id: 9002, title: 'Backend Engineer, Node.js', company_name: 'Acme Cloud', absolute_url: 'https://job-boards.greenhouse.io/acmecloud/jobs/9002', location: { name: 'Dublin, Ireland' }, first_published: ago(2), content: '&lt;p&gt;Node.js services.&lt;/p&gt;' },
      { id: 9003, title: 'Account Executive', company_name: 'Acme Cloud', absolute_url: 'https://job-boards.greenhouse.io/acmecloud/jobs/9003', location: { name: 'New York, NY' }, first_published: ago(1), content: '&lt;p&gt;Sell our React-based product.&lt;/p&gt;' },
    ] }),
    // Only found through a Google result (WEB_RESULTS), then read through its board API.
    orbit: () => ({ jobs: [
      { id: 5551234, title: 'Staff Frontend Engineer', company_name: 'Orbit Robotics', absolute_url: 'https://boards.greenhouse.io/orbit/jobs/5551234', location: { name: 'Remote - US' }, first_published: ago(5), content: '&lt;p&gt;React, TypeScript, WebGL.&lt;/p&gt;' },
      { id: 5551240, title: 'Senior Node.js Engineer', company_name: 'Orbit Robotics', absolute_url: 'https://boards.greenhouse.io/orbit/jobs/5551240', location: { name: 'Pittsburgh, PA' }, first_published: ago(2), content: '&lt;p&gt;Node.js and PostgreSQL. Hybrid, 2 days in office.&lt;/p&gt;' },
    ] }),
    // Only reachable by guessing from the company name "Northwind Labs" (remotive fixture).
    northwind: () => ({ jobs: [
      { id: 9101, title: 'Node.js Platform Engineer', company_name: 'Northwind Labs', absolute_url: 'https://job-boards.greenhouse.io/northwind/jobs/9101', location: { name: 'Austin, TX' }, first_published: ago(1), content: '&lt;p&gt;Node.js, AWS.&lt;/p&gt;' },
    ] }),
  },
  lever: {
    brightpath: () => ([
      { id: 'lv-1', text: 'Full Stack Developer', hostedUrl: 'https://jobs.lever.co/brightpath/lv-1', categories: { location: 'Chicago, IL', team: 'Engineering', commitment: 'Full-time', allLocations: ['Chicago, IL'] }, workplaceType: 'hybrid', country: 'US', createdAt: Date.now() - 2 * day, descriptionPlain: 'We use React and Node.js.', lists: [{ text: 'Requirements', content: '<li>3+ years TypeScript</li>' }], salaryRange: { min: 120000, max: 150000, currency: 'USD', interval: 'per-year-salary' } },
    ]),
  },
  ashby: {
    orbitly: () => ({ jobs: [
      { id: 'ab-1', title: 'Software Engineer, React Native', isListed: true, jobUrl: 'https://jobs.ashbyhq.com/orbitly/ab-1', location: 'Remote (US)', workplaceType: 'Remote', isRemote: true, address: { postalAddress: { addressCountry: 'United States' } }, publishedAt: ago(3), descriptionPlain: 'React Native and TypeScript.', department: 'Engineering', compensation: { summaryComponents: [{ compensationType: 'Salary', interval: '1 YEAR', currencyCode: 'USD', minValue: 140000, maxValue: 170000 }] } },
    ] }),
  },
  workable: {
    nimbusdata: () => ({ name: 'Nimbus Data', jobs: [
      { shortcode: 'NB1', title: 'Python Data Engineer', url: 'https://apply.workable.com/j/NB1', telecommuting: false, published_on: ago(4).slice(0, 10), locations: [{ city: 'Berlin', country: 'Germany', countryCode: 'DE' }], description: '<p>Python, Spark.</p>' },
    ] }),
  },
  smartrecruiters: {
    heliotech: () => ({ totalFound: 1, content: [
      { id: '7440001', name: 'React Developer', company: { name: 'Helio Tech', identifier: 'HelioTech' }, releasedDate: ago(2), location: { city: 'Denver', region: 'CO', country: 'us', remote: false, hybrid: false, fullLocation: 'Denver, CO, United States' }, department: { label: 'Engineering' } },
    ] }),
  },
  recruitee: {
    quantafin: () => ({ offers: [
      { id: 55, title: 'Senior Node.js Engineer', company_name: 'QuantaFin', careers_url: 'https://quantafin.recruitee.com/o/senior-node', location: 'Remote', country_code: 'US', remote: true, published_at: '2026-12-14 10:00:00 UTC', description: '<p>Node.js and Postgres.</p>', salary: { min: 70, max: 80, period: 'hour', currency: 'USD' } },
    ] }),
  },
};

// A Greenhouse posting's application questions (?questions=true), shaped like a real one (2026-12-18): standard fields,
// a yes/no "worked here before" select, current employer / title, how did you hear, a privacy-notice box, the
// deemed export rule, work authorization, sponsorship, a question nothing answers, and the location question.
const GH_QUESTIONS = {
  'acmecloud/9001': () => ({
    id: 9001, title: 'Senior Frontend Engineer (React)', absolute_url: 'https://job-boards.greenhouse.io/acmecloud/jobs/9001',
    questions: [
      { label: 'First Name', required: true, fields: [{ name: 'first_name', type: 'input_text', values: [] }] },
      { label: 'Last Name', required: true, fields: [{ name: 'last_name', type: 'input_text', values: [] }] },
      { label: 'Email', required: true, fields: [{ name: 'email', type: 'input_text', values: [] }] },
      { label: 'Phone', required: true, fields: [{ name: 'phone', type: 'input_text', values: [] }] },
      { label: 'Resume/CV', required: true, fields: [{ name: 'resume', type: 'input_file', values: [] }, { name: 'resume_text', type: 'textarea', values: [] }] },
      { label: 'Cover Letter', required: false, fields: [{ name: 'cover_letter', type: 'input_file', values: [] }, { name: 'cover_letter_text', type: 'textarea', values: [] }] },
      { label: 'Have you previously worked for Acme Cloud?', required: true, fields: [{ name: 'question_1', type: 'multi_value_single_select', values: [{ label: 'No', value: 1 }, { label: 'Yes', value: 2 }, { label: 'Current Contractor', value: 3 }] }] },
      { label: 'LinkedIn Profile', required: false, fields: [{ name: 'question_2', type: 'input_text', values: [] }] },
      { label: 'Who is your current (or most recent) employer?', required: true, fields: [{ name: 'question_3', type: 'input_text', values: [] }] },
      { label: 'How did you hear about this job?', required: false, fields: [{ name: 'question_4', type: 'input_text', values: [] }] },
      { label: 'Personal Information Policy', required: true, fields: [{ name: 'question_5[]', type: 'multi_value_multi_select', values: [{ label: 'Acknowledge/Confirm', value: 1 }] }] },
      { label: 'Does the deemed export rule affect your employment by Acme Cloud?', required: true, fields: [{ name: 'question_6', type: 'multi_value_single_select', values: [{ label: 'Yes', value: 1 }, { label: 'No', value: 0 }] }] },
      { label: 'Are you authorized to work in the country you are applying to work in?', required: true, fields: [{ name: 'question_7', type: 'multi_value_single_select', values: [{ label: 'Yes', value: 1 }, { label: 'No', value: 0 }] }] },
      { label: 'Will you now or in the future require sponsorship for employment visa status?', required: true, fields: [{ name: 'question_8', type: 'multi_value_single_select', values: [{ label: 'Yes', value: 1 }, { label: 'No', value: 0 }] }] },
      { label: 'Which of our office hubs would you report to?', required: true, fields: [{ name: 'question_9', type: 'multi_value_single_select', values: [{ label: 'Austin hub', value: 1 }, { label: 'Dublin hub', value: 2 }] }] },
    ],
    location_questions: [{ label: 'Location (City)', required: true, fields: [{ name: 'location', type: 'input_text', values: [] }, { name: 'latitude', type: 'input_hidden', values: [] }] }],
    compliance: [{ type: 'eeoc', questions: [{ label: 'Gender', required: false, fields: [] }] }],
  }),
};

function boardFixture(url) {
  const u = new URL(url);
  const seg = u.pathname.split('/').filter(Boolean);
  let ats; let token;
  if (u.host === 'boards-api.greenhouse.io' && seg[3] === 'jobs' && seg[4]) return GH_QUESTIONS[`${seg[2]}/${seg[4]}`]?.() ?? null;
  if (u.host === 'boards-api.greenhouse.io') [ats, token] = ['greenhouse', seg[2]];
  else if (u.host === 'api.lever.co') [ats, token] = ['lever', seg[2]];
  else if (u.host === 'api.ashbyhq.com') [ats, token] = ['ashby', seg[2]];
  else if (u.host === 'apply.workable.com') [ats, token] = ['workable', seg[4]];
  else if (u.host === 'api.smartrecruiters.com' && seg[3] === 'postings' && seg[4]) {
    // one posting (its list has no descriptions)
    return seg[2].toLowerCase() === 'heliotech' && seg[4] === '7440001' ? { id: '7440001', name: 'React Developer', jobAd: { sections: {
      companyDescription: { title: 'Company Description', text: '<p>Helio Tech builds solar monitoring software.</p>' },
      jobDescription: { title: 'Job Description', text: '<p>Build dashboards in React and TypeScript.</p><ul><li>Work with our Node.js API</li></ul>' },
      qualifications: { title: 'Qualifications', text: '<p>3+ years of React.</p>' },
    } } } : null;
  } else if (u.host === 'api.smartrecruiters.com') [ats, token] = ['smartrecruiters', seg[2]];
  else if (u.host.endsWith('.recruitee.com')) [ats, token] = ['recruitee', u.host.split('.')[0]];
  else return undefined;
  const fx = BOARDS[ats]?.[String(token).toLowerCase()];
  return fx ? fx() : null;
}

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

// Quota headers the real APIs send (RapidAPI; Brave "per-second, per-month").
const QUOTA_HEADERS = {
  'jsearch.p.rapidapi.com': { 'x-ratelimit-requests-limit': '200', 'x-ratelimit-requests-remaining': '187' },
  'api.search.brave.com': { 'X-RateLimit-Limit': '1, 2000', 'X-RateLimit-Remaining': '0, 1890' },
  'api.groq.com': { 'x-ratelimit-limit-requests': '1000', 'x-ratelimit-remaining-requests': '996' },
  'data.fantastic.jobs': { 'x-api-jobs-limit': '500', 'x-api-jobs-remaining': '448', 'x-api-requests-limit': '100', 'x-api-requests-remaining': '97' },
};

// What a Google search for job pages returns: LinkedIn / Indeed / ZipRecruiter / Dice pages, a company
// board not yet in the site DB (Greenhouse "orbit"), and pages that are not single jobs (skipped).
const WEB_RESULTS = [
  { title: 'Lumen Retail hiring Senior React Developer in Chicago, IL | LinkedIn', link: 'https://www.linkedin.com/jobs/view/senior-react-developer-at-lumen-retail-4012345678?trk=public_jobs', snippet: 'Hybrid, 3 days in office. $130K - $160K a year. React, TypeScript, GraphQL.', date: '2 days ago' },
  { title: 'Frontend Engineer (React) - Tidewater Labs - Remote - Indeed.com', link: 'https://www.indeed.com/viewjob?jk=web77&from=serp', snippet: 'Fully remote team in the US. React and Next.js.', date: '1 day ago' },
  { title: 'Harbor Logistics hiring Node.js Engineer in Dallas, TX | ZipRecruiter', link: 'https://www.ziprecruiter.com/c/Harbor-Logistics/Job/Node.js-Engineer/-in-Dallas,TX?jid=z9', snippet: 'On-site. Node.js and AWS.', date: '3 days ago' },
  { title: 'Senior React Native Developer - Austin, TX - Dice.com', link: 'https://www.dice.com/job-detail/5d1e2f3a-react-native', snippet: 'React Native, TypeScript. On-site in Austin.', date: '4 days ago' },
  { title: 'Job Application for Staff Frontend Engineer at Orbit Robotics', link: 'https://boards.greenhouse.io/orbit/jobs/5551234?gh_src=google', snippet: 'Remote (US). React, TypeScript, WebGL.', date: '5 days ago' },
  { title: '2,000+ React Developer jobs in United States', link: 'https://www.linkedin.com/jobs/react-developer-jobs', snippet: 'Today’s top React Developer jobs.' },
  { title: 'React Developer Jobs, Employment | Indeed.com', link: 'https://www.indeed.com/q-react-developer-jobs.html', snippet: 'Search React developer jobs.' },
];

// Claude Messages API (Tailor). The answer depends on which schema the request asks for:
// job fields only (parse), or job fields + cover letter (tailor). Key "sk-ant-bad" gets a 401.
const CLAUDE_JOB = {
  title: 'Senior .NET Developer', company: 'Cobalt Freight', location: 'Austin, TX', workType: 'hybrid',
  salaryMin: 125000, salaryMax: 150000, salaryText: '$125,000 - $150,000 a year',
  skills: ['C#', '.NET', 'ASP.NET Core', 'Azure', 'SQL Server', 'React'], yearsRequired: 5,
};
const CLAUDE_RESUME = {
  headline: 'Backend engineer · C#, .NET, Azure',
  contact: ['Austin, TX', 'alice.candidate@example.com', '555-0100'],
  summary: 'Backend engineer with six years of C# and ASP.NET Core, recently moving services to Azure. (tailored by the mock)',
  skills: [{ group: 'Languages & frameworks', items: ['C#', '.NET', 'ASP.NET Core'] }, { group: 'Cloud', items: ['Azure'] }],
  experience: [
    { title: 'Senior Software Engineer', company: 'Birch Payments', location: 'Austin, TX', dates: '2021 – present', bullets: ['Moved the billing services to Azure App Service', 'Built ASP.NET Core APIs used by 40 teams'] },
    { title: 'Software Engineer', company: 'Maple Systems', location: 'Remote', dates: '2018 – 2021', bullets: ['Wrote C# services for order processing', 'Cut report times from minutes to seconds'] },
  ],
  education: [{ degree: 'B.S. Computer Science', school: 'Texas State University', dates: '2018', details: '' }],
  extra: [{ heading: 'Certifications', items: ['Azure Developer Associate'] }],
  changes: ['Put Azure and ASP.NET Core first', 'Led with the Azure migration bullet'],
};
// form questions (form-answers.js): an option with "Yes" (else the first), checkboxes the first option, text a
// sentence naming the question; a question about "references" is left empty. Skill notes: one for C#.
function formAnswers(prompt) {
  const qs = JSON.parse(String(prompt).match(/<questions>\n([\s\S]*?)\n<\/questions>/)?.[1] || '[]');
  return { answers: qs.map((q) => (/reference/i.test(q.label) ? { id: q.id, value: '', values: [] }
    : q.kind === 'checkbox' ? { id: q.id, value: '', values: [q.options[0]] }
      : { id: q.id, value: q.options ? q.options.find((o) => /^yes/i.test(o)) || q.options[0] : `Mock answer to "${q.label}" from the resume.`, values: [] })) };
}
const SKILL_NOTES = { notes: [{ skill: 'C#', years: 6, text: 'I have written C# services for six years at Birch Payments and Maple Systems. (mock)' }] };
function claudeFixture(u, init) {
  if (u.pathname.startsWith('/v1/models/')) { const id = decodeURIComponent(u.pathname.split('/').pop()); return { id, type: 'model', display_name: id.replace(/^claude-/, 'Claude ').replace(/-(\d+)-(\d+)$/, ' $1.$2') }; }
  if (u.pathname.startsWith('/v1/models')) return { data: [{ id: 'claude-opus-5-5', type: 'model' }], has_more: false };
  const body = JSON.parse(init.body || '{}');
  const props = body.output_config?.format?.schema?.properties || {};
  const out = props.answers ? formAnswers(body.messages?.[0]?.content) : props.notes ? SKILL_NOTES : props.experience ? CLAUDE_RESUME : props.coverLetter
    ? {
      job: CLAUDE_JOB,
      coverLetter: 'Dear Cobalt Freight hiring team,\n\nI am applying for the Senior .NET Developer role. (tailored by the mock)\n\nBest regards,\nAlice Example',
      highlights: ['Six years of C# and ASP.NET Core', 'Moved services to Azure'],
      matchedSkills: ['C#', '.NET', 'Azure'], missingSkills: ['SQL Server'],
      keywords: ['microservices', 'Azure'], whyThisJob: 'Freight software at scale. A team that ships weekly.',
    }
    : CLAUDE_JOB;
  return {
    id: 'msg_mock', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn',
    content: [{ type: 'text', text: JSON.stringify(out) }],
    usage: { input_tokens: 900, output_tokens: 300 },
  };
}

// OpenAI-style chat completions (Gemini, Groq, OpenRouter, OpenAI, xAI, Mistral, DeepSeek): the same answers as Claude.
// Groq's answer comes in a ``` fence after a <think> block (some models do that); the JSON has to be dug out.
const CHAT_MODELS = {
  'generativelanguage.googleapis.com': ['models/gemini-mock-flash', 'models/gemini-mock-pro', 'models/text-embedding-mock'],
  'api.groq.com': ['openai/gpt-oss-mock', 'whisper-mock'],
  'api.openai.com': ['gpt-mock-mini', 'gpt-mock', 'dall-e-mock'],
  'api.x.ai': ['grok-mock-fast'], 'api.mistral.ai': ['mistral-small-mock'], 'api.deepseek.com': ['deepseek-chat'],
};
function tailorAnswer(props) {
  return props.experience ? CLAUDE_RESUME : props.coverLetter
    ? {
      job: CLAUDE_JOB,
      coverLetter: 'Dear Cobalt Freight hiring team,\n\nI am applying for the Senior .NET Developer role. (tailored by the mock)\n\nBest regards,\nAlice Example',
      highlights: ['Six years of C# and ASP.NET Core', 'Moved services to Azure'],
      matchedSkills: ['C#', '.NET', 'Azure'], missingSkills: ['SQL Server'],
      keywords: ['microservices', 'Azure'], whyThisJob: 'Freight software at scale. A team that ships weekly.',
    }
    : CLAUDE_JOB;
}
function chatFixture(u, init) {
  if (u.host === 'openrouter.ai' && u.pathname === '/api/v1/models') {
    return { data: [
      { id: 'meta-llama/llama-mock:free', name: 'Llama Mock (free)', pricing: { prompt: '0', completion: '0' }, context_length: 131072, architecture: { output_modalities: ['text'] } },
      { id: 'openai/gpt-mock', name: 'GPT Mock', pricing: { prompt: '0.000001', completion: '0.000004' }, context_length: 400000, architecture: { output_modalities: ['text'] } },
      { id: 'x-ai/grok-mock', name: 'Grok Mock', pricing: { prompt: '0.000002', completion: '0.00001' }, architecture: { output_modalities: ['text'] } },
      { id: 'google/image-mock', name: 'Image Mock', pricing: { prompt: '0', completion: '0' }, architecture: { output_modalities: ['image'] } },
    ] };
  }
  if (u.host === 'openrouter.ai' && u.pathname === '/api/v1/key') {
    return { data: { label: 'sk-or-v1-...', usage: 0, limit: null, is_free_tier: true, free_model_daily_requests: { used: 3, limit: 50, remaining: 47 } } };
  }
  if (u.pathname.endsWith('/models')) return { object: 'list', data: (CHAT_MODELS[u.host] || []).map((id) => ({ id, object: 'model' })) };
  const body = JSON.parse(init.body || '{}');
  const sys = body.messages?.[0]?.content || '';
  const props = body.response_format?.json_schema?.schema?.properties
    || { experience: /"experience"/.test(sys) || undefined, coverLetter: /"coverLetter"/.test(sys) || undefined };
  const user = body.messages?.find((x) => x.role === 'user')?.content || '';
  let text = JSON.stringify(props.answers ? formAnswers(user) : props.notes ? SKILL_NOTES : tailorAnswer(props));
  if (u.host === 'api.groq.com') text = `<think>Reading the posting.</think>\n\`\`\`json\n${text}\n\`\`\``;
  return {
    id: 'chatcmpl-mock', object: 'chat.completion', model: body.model,
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: text } }],
    usage: { prompt_tokens: 900, completion_tokens: 300 },
  };
}
// An administrator's OpenAI-compatible endpoint (ai-providers.js `custom`): /models, /chat/completions and /responses.
// It wants the extra header {"x-team":"jobs"} (CUSTOM_AI_HEADERS); a key with "bad" in it gets a 401.
function customAiFixture(u, init) {
  const h = init.headers || {};
  if (/bad/.test(h.authorization || h.Authorization || '')) return { __status: 401 };
  if (h['x-team'] !== 'jobs') return { __status: 403 };
  if (u.pathname === '/v1/models') return { object: 'list', data: [{ id: 'gpt-mock-sol', object: 'model' }, { id: 'text-embedding-mock', object: 'model' }] };
  if (u.pathname === '/v1/chat/completions') return chatFixture(u, init);
  if (u.pathname !== '/v1/responses') return { __status: 404 };
  const body = JSON.parse(init.body || '{}');
  const sys = body.instructions || '';
  const props = body.text?.format?.schema?.properties
    || { experience: /"experience"/.test(sys) || undefined, coverLetter: /"coverLetter"/.test(sys) || undefined };
  const user = body.input?.find((x) => x.role === 'user')?.content || '';
  const text = JSON.stringify(props.answers ? formAnswers(user) : props.notes ? SKILL_NOTES : tailorAnswer(props));
  return {
    id: 'resp_mock', object: 'response', status: 'completed', model: body.model,
    output: [
      { type: 'reasoning', id: 'rs_mock', summary: [] },
      { type: 'message', id: 'msg_mock', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] },
    ],
    usage: { input_tokens: 900, output_tokens: 300 },
  };
}
const CHAT_HOSTS = ['generativelanguage.googleapis.com', 'api.groq.com', 'openrouter.ai', 'api.openai.com', 'api.x.ai', 'api.mistral.ai', 'api.deepseek.com'];

// Key APIs (src/sources/key-apis.js), shaped like their docs
const KEY_API_FIXTURES = {
  // Active Jobs DB (Fantastic.jobs): a JSON array
  'data.fantastic.jobs': () => ([
    { id: 2506058001, title: 'Senior React Engineer', organization: 'Northwind Health', url: 'https://job-boards.greenhouse.io/northwind/jobs/5501', date_posted: ago(1).slice(0, 23), locations_normalized: ['Boston, Massachusetts, United States'], location_type: null, source: 'greenhouse', source_type: 'ats', ai_work_arrangement: 'Hybrid', ai_salary_min_value: 150000, ai_salary_max_value: 175000, ai_salary_unit_text: 'YEAR', ai_key_skills: ['React', 'TypeScript', 'GraphQL'], ai_employment_type: ['FULL_TIME'], description_text: 'Hybrid, 2 days in our Boston office. React and TypeScript.' },
    { id: 2506058002, title: 'Node.js Backend Developer', organization: 'Tidewater Payments', url: 'https://jobs.lever.co/tidewater/8c1d2e3f', date_posted: ago(2).slice(0, 23), locations_normalized: ['United States'], location_type: 'TELECOMMUTE', source: 'lever.co', source_type: 'ats', ai_work_arrangement: 'Remote Solely', ai_salary_value: 70, ai_salary_unit_text: 'HOUR', ai_key_skills: ['Node.js', 'PostgreSQL'], ai_employment_type: ['CONTRACTOR'], description_text: 'Fully remote contract. Node.js services on AWS.' },
  ]),
  // USAJOBS search
  'data.usajobs.gov': () => ({ LanguageCode: 'EN-US', SearchResult: { SearchResultCount: 1, SearchResultCountAll: 1, SearchResultItems: [
    { MatchedObjectId: '812345600', MatchedObjectDescriptor: { PositionID: 'GSA-26-0042', PositionTitle: 'IT Specialist (Application Software) - React', PositionURI: 'https://www.usajobs.gov:443/job/812345600', ApplyURI: ['https://www.usajobs.gov:443/job/812345600/apply'], PositionLocationDisplay: 'Anywhere in the U.S. (remote job)', PositionLocation: [{ LocationName: 'Anywhere in the U.S. (remote job)', CountryCode: 'United States' }], OrganizationName: 'Technology Transformation Services', DepartmentName: 'General Services Administration', JobCategory: [{ Name: 'Information Technology Management', Code: '2210' }], PositionSchedule: [{ Name: 'Full-time', Code: '1' }], QualificationSummary: 'Experience building web applications with React and Node.js.', PositionRemuneration: [{ MinimumRange: '117962', MaximumRange: '153354', RateIntervalCode: 'PA', Description: 'Per Year' }], PublicationStartDate: ago(3).slice(0, 19), UserArea: { Details: { JobSummary: 'Build digital services for the public with React and TypeScript.', RemoteIndicator: true } } } },
  ], UserArea: { NumberOfPages: '1', IsRadialSearch: false } } }),
  // Jooble: POST /api/<key>
  'jooble.org': (u, init) => (/bad/.test(u.pathname) ? { __status: 403 } : { totalCount: 2, jobs: [
    { id: 7120000001, title: '<b>React</b> Developer', location: 'Phoenix, AZ', snippet: '&nbsp;...build <b>React</b> apps for our clinics. On-site in Phoenix...', salary: '$95k - $115k', source: 'careers.desertmed.com', type: 'Full-time', link: 'https://jooble.org/desc/7120000001', company: 'Desert Medical Group', updated: ago(1).slice(0, 19) },
    { id: 7120000002, title: 'Remote Node.js Engineer', location: 'Remote', snippet: 'Fully remote Node.js role...', salary: '', source: 'example-board.com', type: 'Contract', link: 'https://jooble.org/desc/7120000002', company: 'Granite Apps', updated: ago(2).slice(0, 19) },
  ] }),
  // Apify: the limits API, and a run of the Career Site Job Listing actor (dataset items = Active Jobs DB fields).
  // A token with "bad" in it gets a 401, an actor run with "broke" in its input a 402 (credit used up).
  'api.apify.com': (u, init) => {
    const auth = init.headers?.Authorization || '';
    if (/bad/.test(auth)) return { __status: 401 };
    if (u.pathname === '/v2/users/me/limits') {
      return { data: { monthlyUsageCycle: { startAt: ago(10), endAt: ago(-20) }, limits: { maxMonthlyUsageUsd: 5, maxMonthlyActorComputeUnits: 25 }, current: { monthlyUsageUsd: 1.24, monthlyActorComputeUnits: 3.1 } } };
    }
    if (!/^\/v2\/acts\/[^/]+\/run-sync-get-dataset-items$/.test(u.pathname)) return { __status: 404 };
    if (/broke/.test(init.body || '')) return { __status: 402 };
    return [
      { id: 2507111001, title: 'Senior Frontend Engineer, React', organization: 'Cedar Analytics', url: 'https://job-boards.greenhouse.io/cedaranalytics/jobs/7701', date_posted: ago(1).slice(0, 23), locations_normalized: ['Denver, Colorado, United States'], location_type: null, source: 'greenhouse', source_type: 'ats', ai_work_arrangement: 'Remote OK', ai_salary_min_value: 140000, ai_salary_max_value: 165000, ai_salary_unit_text: 'YEAR', ai_key_skills: ['React', 'TypeScript'], ai_employment_type: ['FULL_TIME'], description_text: 'Remote in the US or in our Denver office. React and TypeScript.' },
      { id: 2507111002, title: 'Platform Engineer (Node.js)', organization: 'Bluefin Logistics', url: 'https://jobs.ashbyhq.com/bluefin/3f2e1d0c', date_posted: ago(3).slice(0, 23), locations_normalized: ['Atlanta, Georgia, United States'], location_type: null, source: 'ashby', source_type: 'ats', ai_work_arrangement: 'On-site', ai_salary_value: 60, ai_salary_unit_text: 'HOUR', ai_key_skills: ['Node.js', 'Kubernetes'], ai_employment_type: ['FULL_TIME'], description_text: 'On-site in Atlanta. Node.js services.' },
    ];
  },
  // Findwork.dev
  'findwork.dev': () => ({ count: 1, next: null, previous: null, results: [
    { id: 'fw-81234', role: 'Frontend Engineer (React)', company_name: 'Lattice Robotics', company_num_employees: '51-200', employment_type: 'full time', location: 'Seattle, WA', remote: true, logo: null, url: 'https://findwork.dev/81234/frontend-engineer-react-at-lattice-robotics', text: '<p>Remote-friendly. React, TypeScript and WebGL.</p>', date_posted: ago(2), keywords: ['react', 'typescript'], source: 'Hackernews' },
  ] }),
};

const FIXTURES_ALL = { ...FIXTURES, ...FIXTURES_MORE, ...KEY_API_FIXTURES, 'api.anthropic.com': claudeFixture, ...Object.fromEntries(CHAT_HOSTS.map((h) => [h, chatFixture])), 'ai.example.test': customAiFixture };

/** Every request the mock answered: { host, method, url, body } — lets tests count API calls. */
export const mockCalls = [];

export function installMockFetch() {
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    mockCalls.push({ host: u.host, method: init.method || 'GET', url: String(url), body: init.body, headers: init.headers || {} });
    if (mockCalls.length > 5000) mockCalls.splice(0, 1000);
    const board = boardFixture(url);
    if (board === null) return json({ error: 'not found' }, 404);
    if (board !== undefined) return json(board);
    if (u.host === 'api.anthropic.com' && /bad/.test(init.headers?.['x-api-key'] || '')) {
      return json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401);
    }
    // a model that doesn't exist (Models API lookup, or a message to it)
    if (u.host === 'api.anthropic.com' && (/\/v1\/models\/.*missing/.test(u.pathname) || /"model":"[^"]*missing/.test(init.body || ''))) {
      return json({ type: 'error', error: { type: 'not_found_error', message: 'model not found' } }, 404);
    }
    if (CHAT_HOSTS.includes(u.host)) {
      const auth = init.headers?.authorization || init.headers?.Authorization || '';
      if (/bad/.test(auth)) return json({ error: { message: 'Invalid API key', type: 'invalid_request_error' } }, 401);
      const sent = init.body || '';
      if (/"model":"[^"]*missing/.test(sent)) return json({ error: { message: 'The model does not exist', code: 'model_not_found' } }, 404);
      if (/"model":"[^"]*limited/.test(sent)) return json({ error: { message: 'Rate limit reached for requests per day' } }, 429, { 'retry-after': '30' });
      // a model that takes no response_format: 400, then the schema in the prompt works
      if (/"model":"[^"]*noformat/.test(sent) && /"response_format"/.test(sent)) return json({ error: { message: 'response_format is not supported by this model' } }, 400);
    }
    const fx = FIXTURES_ALL[u.host];
    if (!fx) return new Response('not mocked', { status: 503 });
    const body = fx(u, init);
    if (body?.__status) return json({ error: 'refused' }, body.__status);
    return json(body, 200, QUOTA_HEADERS[u.host]);
  };
}
