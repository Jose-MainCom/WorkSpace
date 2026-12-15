// Replaces global fetch with canned API responses so the service can run offline.
// Used by the tests and by `npm run demo`.

const day = 86400000;
const ago = (d) => new Date(Date.now() - d * day).toISOString();
const unix = (d) => Math.floor((Date.now() - d * day) / 1000);

const FIXTURES = {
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
  'jobicy.com': () => ({ jobs: [
    { id: 7, url: 'https://jobicy.com/jobs/7-react-native', jobTitle: 'React Native Developer', companyName: 'Appwise', jobGeo: 'Americas', annualSalaryMin: '85000', annualSalaryMax: '105000', salaryCurrency: 'USD', pubDate: ago(2), jobExcerpt: 'React Native' },
  ] }),
  'www.themuse.com': () => ({ page_count: 1, results: [
    { id: 5, name: 'Software Engineer, Web (React)', company: { name: 'Bluebird Health' }, refs: { landing_page: 'https://www.themuse.com/jobs/bluebird/se-web' }, locations: [{ name: 'New York, NY' }], contents: '<p>Hybrid — 3 days in our NYC office. React, Node.</p>', publication_date: ago(3) },
    { id: 6, name: 'Node.js Developer', company: { name: 'Cobalt Freight' }, refs: { landing_page: 'https://www.themuse.com/jobs/cobalt/node' }, locations: [{ name: 'Austin, TX' }], contents: '<p>On-site role. Node, AWS.</p>', publication_date: ago(8) },
  ] }),
};

export function installMockFetch() {
  globalThis.fetch = async (url) => {
    const host = new URL(url).host;
    const fx = FIXTURES[host];
    if (!fx) return new Response('not mocked', { status: 503 });
    return new Response(JSON.stringify(fx()), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}
