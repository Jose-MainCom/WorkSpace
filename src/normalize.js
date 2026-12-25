// Shared helpers: stack matching, work-type detection, salary parsing.
import { SKILL_INDEX } from './skills-data.js';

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
  dotnet: ['.net', 'dotnet', 'asp.net', 'blazor'],
  '.net': ['.net', 'dotnet', 'asp.net', 'blazor'],
  'c#': ['c#', 'csharp', 'c sharp'],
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

// Stack items the short list above doesn't know ("REST APIs", "github actions", "tailwind") use the
// skills catalog's aliases. Its "strict" aliases are plain English words ("Express", "REST"), so they
// are left out here (this matching ignores case); a one-letter display name ("R") is left out too.
function catalogVariants(key) {
  const skill = SKILL_INDEX.get(key);
  if (!skill) return null;
  const v = new Set(skill.aliases);
  if (skill.display.length >= 3) v.add(skill.display.toLowerCase());
  if (skill.aliases.includes(key) || (!skill.strict.length && key === skill.name)) v.add(key);
  return v.size ? [...v] : null;
}

export function expandStack(stack) {
  return stack.map((raw) => {
    const key = raw.trim().toLowerCase();
    const variants = ALIASES[key] ?? catalogVariants(key) ?? [key];
    return { name: raw.trim(), regexes: variants.map((v) => ({ v, re: termRegex(v) })) };
  });
}

/**
 * Returns the list of stack names that a job matches.
 * Ambiguous short terms (e.g. "go") are only checked in title + tags.
 */
export function matchStack(job, expanded) {
  return matchDetails(job, expanded).hits;
}

/**
 * Like matchStack, plus a relevance score: 3 per stack item in the title, 2 in the tags,
 * 1 when it's only mentioned in the description.
 */
export function matchDetails(job, expanded) {
  const title = job.title || '';
  const tags = (job.tags || []).join(' ');
  let body = null; // stripped lazily: most jobs are decided by title/tags or not at all
  const hits = [];
  let score = 0;
  for (const item of expanded) {
    let s = 0;
    if (item.regexes.some(({ re }) => re.test(title))) s = 3;
    else if (item.regexes.some(({ re }) => re.test(tags))) s = 2;
    else {
      body ??= stripHtml(job.description || '');
      if (item.regexes.some(({ v, re }) => !AMBIGUOUS.has(v) && re.test(body))) s = 1;
    }
    if (s) { hits.push(item.name); score += s; }
  }
  return { hits, score };
}

/**
 * The company logo a listing carries (Himalayas companyLogo, RemoteOK logo, Jobicy companyLogo, Remotive
 * company_logo, Apify actors' companyLogo / company_logo_url / employer.squareLogoUrl…): an https image link, else ''.
 * Looks at the item and its company / employer / organization objects (2026-12-25 user request "show company icons").
 */
export function logoOf(raw, depth = 0, inLogo = false) {
  if (!raw || typeof raw !== 'object' || depth > 2) return '';
  for (const [k, v] of Object.entries(raw)) {
    // a logo field, or inside a logo object ({ logo: { url } }) its url / src
    if (typeof v === 'string' && (/logo/i.test(k) || (inLogo && /^(url|src|href|link)$/i.test(k))) && /^https:\/\/[^\s"'<>]{6,800}$/.test(v.trim())) return v.trim();
  }
  for (const [k, v] of Object.entries(raw)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && /company|employer|organi[sz]ation|hiring|logo|_job/i.test(k)) {
      const l = logoOf(v, depth + 1, /logo/i.test(k));
      if (l) return l;
    }
  }
  return '';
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
  if (/(\/\s*h(ou)?r|per hour|an hour|hourly)/.test(s)) mult = 2080;
  else if (/(\/\s*mo(nth)?|per month|a month|monthly)/.test(s)) mult = 12;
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

/**
 * The job board's own id of a job page, the same however the link is written (2026-12-22, several Apify actors give
 * the same LinkedIn job as /jobs/view/<id>, /jobs/view/<slug>-<id>?trk=…, or the id alone):
 * 'li:<id>' for LinkedIn, 'in:<jk>' for Indeed, 'gd:<jl>' for Glassdoor, '' otherwise. Also takes a normalized key without the scheme.
 */
export function boardJobKey(u) {
  const s = String(u || '');
  if (!s) return '';
  let url;
  try { url = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`); } catch { return ''; }
  const host = url.hostname.toLowerCase();
  if (/(^|\.)linkedin\.com$/.test(host)) {
    const id = url.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})\/?$/i)?.[1] || url.searchParams.get('currentJobId');
    return id && /^\d{6,}$/.test(id) ? `li:${id}` : '';
  }
  if (/(^|\.)indeed\.[a-z.]+$/.test(host)) {
    const jk = url.searchParams.get('jk') || url.searchParams.get('vjk');
    return jk && /^[\w-]{8,}$/.test(jk) ? `in:${jk.toLowerCase()}` : '';
  }
  if (/(^|\.)glassdoor\.[a-z.]+$/.test(host)) {
    const jl = url.searchParams.get('jl') || url.searchParams.get('jobListingId');
    return jl && /^\d{6,}$/.test(jl) ? `gd:${jl}` : '';
  }
  return '';
}

/**
 * Short platform name from a link: www.indeed.com -> "indeed", uk.indeed.co.uk -> "indeed",
 * www.ziprecruiter.com -> "ziprecruiter", boards.greenhouse.io -> "greenhouse".
 */
export function platformOf(u) {
  let host;
  try { host = new URL(u).hostname.toLowerCase(); } catch { return ''; }
  const parts = host.split('.').filter(Boolean);
  if (parts.length > 1) parts.pop(); // TLD
  if (parts.length > 1 && ['co', 'com', 'org', 'net', 'ac', 'gov'].includes(parts.at(-1))) parts.pop(); // co.uk, com.au
  const name = parts.at(-1) || '';
  return { ashbyhq: 'ashby' }[name] || name;
}

/**
 * Pick the job's link on the most preferred platform.
 * `job.links` (optional) lists every apply link an aggregator found for the same job.
 * Returns { url, platform }.
 */
export function pickLink(job, platforms = []) {
  const candidates = [job.url, ...(job.links || []).map((l) => l.url)]
    .filter((u) => /^https?:\/\//i.test(u || ''));
  let best = { url: candidates[0] || job.url, platform: platformOf(candidates[0] || job.url) };
  let bestRank = platformRank(best.platform, platforms);
  for (const url of candidates) {
    const platform = platformOf(url);
    const rank = platformRank(platform, platforms);
    if (rank < bestRank) { best = { url, platform }; bestRank = rank; }
  }
  return best;
}

/** Index of the platform in the preference list, or the list length when it isn't preferred. */
export function platformRank(platform, platforms = []) {
  const i = platforms.indexOf(platform);
  return i === -1 ? platforms.length : i;
}

/** "3 days ago", "17 hours ago", "30+ days ago", "1 month ago" -> ISO date (or null). */
export function relativeDate(text, now = Date.now()) {
  const m = String(text || '').toLowerCase().match(/(\d+)\+?\s*(minute|hour|day|week|month)s?\s+ago/);
  if (!m) return /just posted|today/.test(String(text).toLowerCase()) ? new Date(now).toISOString() : null;
  const unit = { minute: 60e3, hour: 3600e3, day: 86400e3, week: 7 * 86400e3, month: 30 * 86400e3 }[m[2]];
  return new Date(now - Number(m[1]) * unit).toISOString();
}

const NAMED = {
  lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', bull: '•', ndash: '–', mdash: '—', hellip: '…',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™', zwnj: '', zwj: '', shy: '', euro: '€', pound: '£',
};
export function decodeEntities(s) {
  const cp = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
  return String(s ?? '')
    .replace(/&([a-z]+);/gi, (m, name) => NAMED[name.toLowerCase()] ?? m) // &amp; last, below
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => cp(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => cp(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

/** HTML (possibly entity-encoded, as Greenhouse sends it) -> plain text, capped. */
export function plainText(html, max = 6000) {
  return compactText(stripHtml(decodeEntities(decodeEntities(html))).trim(), max);
}

// Typographic marks -> plain ASCII. One ’ or — makes V8 keep the whole text at 2 bytes a character; most job texts
// have one. Zero-width marks, emoji and their variation selectors are dropped.
const ASCII_MARKS = {
  '\u2018': "'", '\u2019': "'", '\u201a': "'", '\u2032': "'", '\u201c': '"', '\u201d': '"', '\u201e': '"', '\u2033': '"',
  '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2013': '-', '\u2014': '-', '\u2015': '-', '\u2212': '-',
  '\u2022': '*', '\u2023': '*', '\u2043': '*', '\u25aa': '*', '\u25cf': '*', '\u25e6': '*', '\u25a0': '*', '\u2219': '*',
  '\u2026': '...', '\u2122': '(TM)', '\u2192': '->', '\u2190': '<-', '\u2713': 'v', '\u2714': 'v',
  '\u00a0': ' ', '\u2002': ' ', '\u2003': ' ', '\u2007': ' ', '\u2009': ' ', '\u200a': ' ', '\u202f': ' ', '\u3000': ' ',
};
const MARKS = new RegExp(`[${Object.keys(ASCII_MARKS).join('')}]`, 'g');
const DROP = /[\u200b-\u200d\u2060\ufeff\ufe0e\ufe0f]|\p{Extended_Pictographic}/gu;
/**
 * A job text as small as it can be held in memory (the company-board cache keeps ~30,000 of them): typographic marks
 * made ASCII, cut to `max`, and copied so it is a flat 1-byte string when it can be (a slice would keep the whole
 * original alive; V8 doesn't narrow a cleaned-up 2-byte string by itself).
 */
export function compactText(text, max = Infinity) {
  const s = String(text ?? '').replace(MARKS, (c) => ASCII_MARKS[c]).replace(DROP, '').replace(/ {2,}/g, ' ').slice(0, max);
  return /[^\x00-\xff]/.test(s) ? Buffer.from(s, 'utf8').toString('utf8') : Buffer.from(s, 'latin1').toString('latin1');
}

/** Find a pay range like "$150,000 - $190,000" or "$60–$75 per hour" in a description. */
export function payRange(text) {
  const m = String(text || '').match(
    /\$\s?\d[\d,]*(?:\.\d+)?\s?[kK]?\s*(?:-|–|—|to)\s*\$?\s?\d[\d,]*(?:\.\d+)?\s?[kK]?(?:\s*(?:USD|CAD))?(?:\s*(?:per hour|an hour|\/\s?(?:hr|hour)|hourly|per year|a year|\/\s?(?:yr|year)|annually))?/);
  if (!m) return { min: null, max: null };
  const r = parseSalary(m[0]);
  return r.max != null && r.max <= 2_000_000 && r.min >= 15_000 ? r : { min: null, max: null };
}

// Country detection for location strings ("San Francisco, CA", "Remote - EMEA", "London, UK").
const US_STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';
const COUNTRY_PATTERNS = [
  ['us', new RegExp(`\\b(US|USA|U\\.S\\.A?\\.?)\\b|,\\s*(${US_STATES})\\b`)],
  ['us', /\b(united states|america|americas|north america|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|nyc|san francisco|bay area|seattle|austin|boston|chicago|los angeles|denver|atlanta|miami|dallas|houston|san diego|san jose|palo alto|mountain view|menlo park|sunnyvale|portland|philadelphia|pittsburgh|phoenix|salt lake city|minneapolis|detroit|nashville|raleigh|charlotte|brooklyn)\b/i],
  ['ca', /\b(canada|americas|north america|toronto|vancouver|montreal|montréal|ottawa|calgary|waterloo|ontario|quebec|british columbia|alberta)\b/i],
  ['gb', /\b(united kingdom|UK|england|scotland|wales|london|manchester|edinburgh|bristol|cambridge, uk)\b/i],
  ['ie', /\b(ireland|dublin)\b/i],
  ['de', /\b(germany|deutschland|berlin|munich|münchen|hamburg|frankfurt|cologne|köln|düsseldorf|stuttgart|dortmund|essen|leipzig|dresden|hannover|nürnberg|nuremberg|bremen|bonn|karlsruhe|mannheim|heidelberg)\b/i],
  ['fr', /\b(france|paris|lyon|toulouse|marseille|lille|nantes|bordeaux)\b/i],
  ['nl', /\b(netherlands|nederland|holland|amsterdam|rotterdam|utrecht|den haag|the hague|eindhoven|groningen|zwolle|arnhem|nijmegen|breda|tilburg|haarlem|leiden|delft|amersfoort|apeldoorn|enschede|overijssel|gelderland|drenthe|friesland|flevoland|zeeland|noord-holland|zuid-holland|noord-brabant)\b/i],
  ['es', /\b(spain|españa|espana|madrid|barcelona|valencia|sevilla|seville|bilbao|málaga|malaga)\b/i],
  ['pt', /\b(portugal|lisbon|porto)\b/i],
  ['pl', /\b(poland|polska|warsaw|warszawa|krakow|kraków|wroclaw|wrocław|gdansk|gdańsk|poznan|poznań|lodz|łódź)\b/i],
  ['in', /\b(india|bangalore|bengaluru|hyderabad|pune|mumbai|delhi|chennai|gurgaon|gurugram|noida)\b/i],
  ['sg', /\bsingapore\b/i],
  ['jp', /\b(japan|tokyo)\b/i],
  ['au', /\b(australia|sydney|melbourne|brisbane)\b/i],
  ['nz', /\b(new zealand|auckland)\b/i],
  ['br', /\b(brazil|brasil|são paulo|sao paulo)\b/i],
  ['mx', /(?<!new )\b(mexico|méxico|guadalajara|monterrey)\b/i],
  ['ar', /\b(argentina|buenos aires)\b/i],
  ['co', /\b(colombia|bogota|bogotá|medellin|medellín)\b/i],
  ['il', /\b(israel|tel aviv)\b/i],
  ['se', /\b(sweden|sverige|stockholm|gothenburg|göteborg|malmö|malmo)\b/i],
  ['ch', /\b(switzerland|schweiz|zurich|zürich|geneva|bern|basel|lausanne|zug)\b/i],
  ['dk', /\b(denmark|danmark|copenhagen|københavn|aarhus)\b/i],
  ['it', /\b(italy|italia|milan|milano|rome|roma|turin|torino)\b/i],
  ['be', /\b(belgium|belgië|belgie|belgique|brussels|bruxelles|brussel|antwerp|antwerpen|ghent|gent)\b/i],
  ['at', /\b(austria|österreich|vienna|wien|graz|linz)\b/i],
  ['cz', /\b(czechia|czech republic|prague)\b/i],
  ['ro', /\b(romania|bucharest)\b/i],
  ['ae', /\b(uae|united arab emirates|dubai|abu dhabi)\b/i],
  ['kr', /\b(korea|seoul)\b/i],
  ['cn', /\b(china|shanghai|beijing|shenzhen)\b/i],
  ['ph', /\b(philippines|manila)\b/i],
  ['za', /\b(south africa|cape town|johannesburg)\b/i],
  ['fi', /\b(finland|suomi|helsinki|uusimaa|espoo|tampere)\b/i],
  ['no', /\b(norway|norge|oslo|bergen)\b/i],
  ['ee', /\b(estonia|tallinn)\b/i],
  ['lt', /\b(lithuania|vilnius)\b/i],
  ['lv', /\b(latvia|riga)\b/i],
  ['ua', /\b(ukraine|kyiv|kiev|lviv)\b/i],
  ['rs', /\b(serbia|belgrade)\b/i],
  ['bg', /\b(bulgaria|sofia)\b/i],
  ['hu', /\b(hungary|budapest)\b/i],
  ['gr', /\b(greece|athens)\b/i],
  ['tr', /\b(turkey|türkiye|istanbul|ankara)\b/i],
  ['lu', /\bluxembourg\b/i],
  ['hk', /\bhong kong\b/i],
  ['tw', /\b(taiwan|taipei)\b/i],
  ['vn', /\b(vietnam|viet nam|hanoi|ho chi minh)\b/i],
  ['id', /\b(indonesia|jakarta)\b/i],
  ['my', /\b(malaysia|kuala lumpur)\b/i],
  ['th', /\b(thailand|bangkok)\b/i],
  ['pk', /\b(pakistan|karachi|lahore|islamabad)\b/i],
  ['eg', /\b(egypt|cairo)\b/i],
  ['ng', /\b(nigeria|lagos)\b/i],
  ['ke', /\b(kenya|nairobi)\b/i],
  ['cl', /\b(chile|santiago)\b/i],
  ['pe', /\b(peru|lima)\b/i],
  ['uy', /\b(uruguay|montevideo)\b/i],
  ['cr', /\b(costa rica|san jose, costa rica)\b/i],
  ['emea', /\b(emea|europe|european union|apac|asia|latam|latin america|africa)\b/i],
];

/** Country codes mentioned in a location string; empty when unknown (e.g. plain "Remote"). */
export function countriesIn(text) {
  const s = String(text || '');
  const out = new Set();
  for (const [cc, re] of COUNTRY_PATTERNS) if (re.test(s)) out.add(cc);
  return [...out];
}

/** "US", "usa", "United States", "Canada" -> "us", "ca"… (null when unknown). */
export function countryCode(v) {
  const s = String(v || '').trim();
  if (/^[a-z]{2}$/i.test(s)) return s.toLowerCase() === 'uk' ? 'gb' : s.toLowerCase();
  return countriesIn(s).find((c) => c !== 'emea') || null;
}
