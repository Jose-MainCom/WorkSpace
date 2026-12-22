// Turns raw input (CLI flags, config file or URL query) into validated search options.
import { ALL_SOURCES } from './sources/index.js';
import { cleanBlockedSites } from './blocked-sites.js';
import { cleanTitles } from './titles.js';

const REMOVED_SOURCES = new Set(['jsearch', 'ziprecruiter', 'usajobs', 'findwork']);

export const WORK_TYPES = ['remote', 'hybrid', 'onsite'];
export const DEFAULT_PLATFORMS = 'ziprecruiter,indeed,jobright,linkedin,lensa';
export const DEPTHS = ['standard', 'wide', 'deep'];

// Regions offered in the UI (any 2-letter country code works through the API).
export const REGIONS = {
  us: 'United States', ca: 'Canada', gb: 'United Kingdom', ie: 'Ireland', de: 'Germany', fr: 'France',
  nl: 'Netherlands', es: 'Spain', pt: 'Portugal', pl: 'Poland', se: 'Sweden', ch: 'Switzerland',
  in: 'India', sg: 'Singapore', au: 'Australia', nz: 'New Zealand', br: 'Brazil', mx: 'Mexico',
  any: 'Any region',
};

export const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(','))
  .map((s) => String(s).trim()).filter(Boolean);

export function parseMoney(v) {
  if (v == null || v === '') return null;
  const m = String(v).toLowerCase().replace(/[$,\s]/g, '').match(/^(\d+(?:\.\d+)?)(k)?$/);
  if (!m) throw new UserError(`Can't read salary "${v}". Use e.g. 90000 or 90k.`);
  return Number(m[1]) * (m[2] ? 1000 : 1);
}

export class UserError extends Error {}

const bool = (v) => v === true || v === 'true' || v === '1' || v === 'on';

/**
 * Accepts both kebab-case (CLI / query) and camelCase (config file) keys.
 */
export function buildOptions(v) {
  const get = (...keys) => keys.map((k) => v[k]).find((x) => x !== undefined && x !== '');

  // job titles (".net engineer, c# developer"): a job's title must hold one of them (src/titles.js)
  const titles = cleanTitles(get('titles', 'title') ?? []);
  const stack = list(get('stack'));
  if (!stack.length && !titles.length) throw new UserError('Enter at least one job title or technology.');
  if (stack.length > 10) throw new UserError('Use at most 10 stack items.');
  if (stack.some((s) => s.length > 30)) throw new UserError('Stack items must be 30 characters or less.');

  const workTypes = list(get('work')).map((w) => w.toLowerCase().replace('on-site', 'onsite'));
  const bad = workTypes.filter((w) => !WORK_TYPES.includes(w));
  if (bad.length) throw new UserError(`Unknown work type: ${bad.join(', ')}`);

  // sources removed 2026-12-21 are left out quietly (saved links and bots may still name them)
  const sources = list(get('sources')).filter((s) => !REMOVED_SOURCES.has(s));
  const badSrc = sources.filter((s) => !ALL_SOURCES[s]);
  if (badSrc.length) throw new UserError(`Unknown source: ${badSrc.join(', ')}`);

  const salaryMin = parseMoney(get('salary-min', 'salaryMin'));
  const salaryMax = parseMoney(get('salary-max', 'salaryMax'));
  if (salaryMin && salaryMax && salaryMin > salaryMax) {
    throw new UserError('Minimum salary is bigger than maximum salary.');
  }

  const days = get('days') != null ? Number(get('days')) : null;
  if (days != null && !(days > 0 && days <= 365)) throw new UserError('Days must be between 1 and 365.');

  const country = String(get('country') || 'us').toLowerCase();
  if (!/^([a-z]{2}|any)$/.test(country)) throw new UserError('Country must be a 2-letter code like us, gb, de (or "any").');

  // Search depth (costs more API credits the deeper it goes, so it's opt-in):
  //   standard  job boards and APIs
  //   wide      + Google web search (LinkedIn, Indeed, ZipRecruiter… job pages; company boards), more pages
  //   deep      + one Google query per skill on each job site, more Google pages
  // depth=standard|wide|deep, or the flags wide=1 / deep=1.
  const depthIn = String(get('depth') || '').toLowerCase();
  if (depthIn && !DEPTHS.includes(depthIn)) throw new UserError(`Depth must be one of: ${DEPTHS.join(', ')}.`);
  const depth = depthIn || (bool(get('deep')) ? 'deep' : bool(get('wide')) ? 'wide' : 'standard');
  const wide = depth !== 'standard';
  const deep = depth === 'deep';
  const maxPages = Math.min(Math.max(Number(get('pages') || (wide ? 5 : 3)), 1), 5);

  // Job sites whose links are preferred (ranked first), e.g. ziprecruiter,indeed,jobright. "none" = no preference.
  const platforms = list(get('platforms') || process.env.PREFERRED_PLATFORMS || DEFAULT_PLATFORMS)
    .map((p) => p.toLowerCase().replace(/\.(com|co\.uk)$/, '').replace(/[^a-z0-9-]/g, ''))
    .filter(Boolean).slice(0, 10);

  // Resume fit: score each job by how many of the skills it asks for you have (stack + known skills)
  // and whether its seniority suits your years of experience.
  const known = list(get('known', 'knownSkills')).slice(0, 60).map((k) => k.slice(0, 40));
  const yearsRaw = get('years');
  const years = yearsRaw != null ? Number(yearsRaw) : null;
  if (years != null && !(Number.isFinite(years) && years >= 0 && years <= 50)) throw new UserError('Years of experience must be between 0 and 50.');
  const minFitRaw = get('min-fit', 'minFit');
  const minFit = minFitRaw != null ? Number(minFitRaw) : 0;
  if (!(Number.isFinite(minFit) && minFit >= 0 && minFit <= 100)) throw new UserError('Minimum fit must be between 0 and 100.');
  const fit = bool(get('fit')) || known.length > 0 || years != null || minFit > 0;

  // Job sites not to search (on top of the account's blocked sites): block=linkedin,dice.com
  const blockIn = cleanBlockedSites(list(get('block', 'blockSites')));
  if (blockIn.bad.length) throw new UserError(`Not a job site: ${blockIn.bad.slice(0, 3).join(', ')} (use a name like LinkedIn or a domain like dice.com).`);

  return {
    stack,
    titles,
    match: get('match') === 'all' ? 'all' : 'any',
    workTypes: workTypes.length ? workTypes : [...WORK_TYPES],
    salaryMin,
    salaryMax,
    strictSalary: bool(get('strict-salary', 'strictSalary', 'strict')),
    days,
    exclude: list(get('exclude')).slice(0, 20),
    sources,
    country: country === 'any' ? undefined : country, // undefined = no country filter; APIs default to us
    maxPages,
    platforms,
    platformsOnly: bool(get('platforms-only', 'platformsOnly')),
    depth,
    wide,
    deep,
    fit,
    knownSkills: known,
    years,
    minFit,
    ...(blockIn.sites.length && { blockSites: blockIn.sites }),
  };
}
