// Turns raw input (CLI flags, config file or URL query) into validated search options.
import { ALL_SOURCES } from './sources/index.js';

export const WORK_TYPES = ['remote', 'hybrid', 'onsite'];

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

  const stack = list(get('stack'));
  if (!stack.length) throw new UserError('Enter at least one technology in your stack.');
  if (stack.length > 10) throw new UserError('Use at most 10 stack items.');
  if (stack.some((s) => s.length > 30)) throw new UserError('Stack items must be 30 characters or less.');

  const workTypes = list(get('work')).map((w) => w.toLowerCase().replace('on-site', 'onsite'));
  const bad = workTypes.filter((w) => !WORK_TYPES.includes(w));
  if (bad.length) throw new UserError(`Unknown work type: ${bad.join(', ')}`);

  const sources = list(get('sources'));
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
  if (!/^[a-z]{2}$/.test(country)) throw new UserError('Country must be a 2-letter code like us, gb, de.');

  const maxPages = Math.min(Math.max(Number(get('pages') || 3), 1), 5);

  return {
    stack,
    match: get('match') === 'all' ? 'all' : 'any',
    workTypes: workTypes.length ? workTypes : [...WORK_TYPES],
    salaryMin,
    salaryMax,
    strictSalary: bool(get('strict-salary', 'strictSalary', 'strict')),
    days,
    exclude: list(get('exclude')).slice(0, 20),
    sources,
    country,
    maxPages,
  };
}
