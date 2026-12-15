// Shared helpers: stack matching, work-type detection, salary parsing.

const ALIASES = {
  javascript: ['javascript', 'js', 'ecmascript'],
  typescript: ['typescript', 'ts'],
  node: ['node', 'node.js', 'nodejs'],
  react: ['react', 'react.js', 'reactjs'],
  'react native': ['react native', 'react-native'],
  vue: ['vue', 'vue.js', 'vuejs'],
  next: ['next', 'next.js', 'nextjs'],
  nuxt: ['nuxt', 'nuxt.js', 'nuxtjs'],
  angular: ['angular', 'angularjs'],
  golang: ['golang', 'go'],
  go: ['go', 'golang'],
  python: ['python', 'py'],
  postgres: ['postgres', 'postgresql'],
  postgresql: ['postgresql', 'postgres'],
  k8s: ['k8s', 'kubernetes'],
  kubernetes: ['kubernetes', 'k8s'],
  dotnet: ['.net', 'dotnet', 'asp.net'],
  '.net': ['.net', 'dotnet', 'asp.net'],
  'c#': ['c#', 'csharp'],
  aws: ['aws', 'amazon web services'],
  gcp: ['gcp', 'google cloud'],
};

// Short tokens that are too ambiguous to search in free text (only title/tags).
const AMBIGUOUS = new Set(['go', 'js', 'ts', 'py', 'next', 'c']);

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Word-boundary match that also works for tokens like "c++", ".net", "node.js".
function termRegex(term) {
  return new RegExp(`(^|[^a-z0-9+#.])${escapeRe(term.toLowerCase())}(?=$|[^a-z0-9+#])`, 'i');
}

export function expandStack(stack) {
  return stack.map((raw) => {
    const key = raw.trim().toLowerCase();
    const variants = ALIASES[key] ?? [key];
    return { name: raw.trim(), regexes: variants.map((v) => ({ v, re: termRegex(v) })) };
  });
}

/**
 * Returns the list of stack names that a job matches.
 * Ambiguous short terms (e.g. "go") are only checked in title + tags.
 */
export function matchStack(job, expanded) {
  const head = `${job.title} ${(job.tags || []).join(' ')}`;
  const body = stripHtml(job.description || '');
  const hits = [];
  for (const item of expanded) {
    const found = item.regexes.some(({ v, re }) =>
      re.test(head) || (!AMBIGUOUS.has(v) && re.test(body)));
    if (found) hits.push(item.name);
  }
  return hits;
}

export function stripHtml(s) {
  return String(s).replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&amp;|&#\d+;/g, ' ').replace(/\s+/g, ' ');
}

/**
 * Decide remote / hybrid / onsite.
 * `hint` is what the source itself says (remote-only boards pass 'remote').
 */
export function detectWorkType({ title = '', location = '', description = '', hint } = {}) {
  const head = `${title} ${location}`.toLowerCase();
  if (/\bhybrid\b/.test(head)) return 'hybrid';
  if (hint) return hint;
  if (/\b(remote|anywhere|work from home|wfh|flexible \/ remote)\b/.test(head)) return 'remote';
  const body = stripHtml(description).toLowerCase();
  if (/\bhybrid\b/.test(body)) return 'hybrid';
  if (/\b(fully remote|100% remote|remote[- ]first)\b/.test(body)) return 'remote';
  return 'onsite';
}

/** Parse things like "$120k - $150k", "USD 100,000–130,000/yr", "$55/hr". */
export function parseSalary(text) {
  if (!text) return { min: null, max: null };
  const s = String(text).toLowerCase().replace(/,/g, '');
  const nums = [...s.matchAll(/(\d+(?:\.\d+)?)\s*(k)?/g)]
    .map((m) => Number(m[1]) * (m[2] ? 1000 : 1))
    .filter((n) => n > 0);
  if (!nums.length) return { min: null, max: null };
  let mult = 1;
  if (/(\/\s*h(ou)?r|per hour|hourly)/.test(s)) mult = 2080;
  else if (/(\/\s*mo(nth)?|per month|monthly)/.test(s)) mult = 12;
  const vals = nums.map((n) => n * mult).filter((n) => n >= 1000);
  if (!vals.length) return { min: null, max: null };
  return { min: Math.min(...vals), max: Math.max(...vals) };
}

export function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Range-overlap check. Returns true / false, or null when the job has no salary.
 */
export function salaryMatches(job, min, max) {
  if (min == null && max == null) return true;
  const jMin = job.salaryMin ?? job.salaryMax;
  const jMax = job.salaryMax ?? job.salaryMin;
  if (jMin == null) return null;
  if (min != null && jMax < min) return false;
  if (max != null && jMin > max) return false;
  return true;
}

export function normalizeUrl(u) {
  try {
    const url = new URL(u);
    for (const k of [...url.searchParams.keys()]) {
      if (/^(utm_|ref$|source$)/i.test(k)) url.searchParams.delete(k);
    }
    return `${url.host}${url.pathname}`.replace(/\/$/, '').toLowerCase() + url.search;
  } catch {
    return String(u).toLowerCase();
  }
}
