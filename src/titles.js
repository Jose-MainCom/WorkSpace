// Job titles to search for (2026-12-22 user request: "the searched job title is not matching clearly … search by job
// title, e.g. .net engineer, several titles"). A job is kept only when its TITLE holds every word of one wanted title,
// in any order, with the usual ways of writing the same thing treated as one: .NET = ASP.NET = dotnet, C# = C sharp,
// Sr = Senior, Developer = Engineer = Programmer, Front-end = Frontend… "Quotes" ask for the words in that order.
// Pure: used by filterJobs (all sources), the sources' queries and the UI hints.

import { UserError } from './options.js'; // (a cycle: used only inside functions)

export const MAX_TITLES = 10;
export const MAX_TITLE_LENGTH = 80;

// whole phrases first (before punctuation goes), each to one word
const PHRASES = [
  [/\basp\.net\s+core\b|\.net\s+core\b|\basp\.net\b|(?<![\w.])\.net\b|\bdot\s?net\b|\bdotnet\b/gi, ' dotnet '],
  [/\bvb\.net\b/gi, ' vbnet '],
  [/(?<![\w])c\s?#|\bc\s+sharp\b|\bcsharp\b/gi, ' csharp '],
  [/(?<![\w])c\+\+|\bcpp\b/gi, ' cpp '],
  [/(?<![\w])f#/gi, ' fsharp '],
  [/\bnode\.?js\b/gi, ' node '],
  [/\breact\.?js\b/gi, ' react '],
  [/\bvue\.?js\b/gi, ' vue '],
  [/\bnext\.?js\b/gi, ' nextjs '],
  [/\bangular\.?js\b/gi, ' angular '],
  [/\bgolang\b/gi, ' go '],
  [/\bfront[\s-]?end\b/gi, ' frontend '],
  [/\bback[\s-]?end\b/gi, ' backend '],
  [/\bfull[\s-]?stack\b/gi, ' fullstack '],
  [/\bdev[\s-]?ops\b/gi, ' devops '],
  [/\bdev[\s-]?sec[\s-]?ops\b/gi, ' devsecops '],
  [/\bmachine[\s-]learning\b/gi, ' ml '],
  [/\bartificial intelligence\b/gi, ' ai '],
  [/\bsite reliability\b/gi, ' sre '],
  [/\bquality assurance\b/gi, ' qa '],
  [/\bsoftware development engineer\b/gi, ' software engineer '],
];
// single words written several ways
const SAME = {
  developer: 'engineer', programmer: 'engineer', dev: 'engineer', swe: 'software engineer', sde: 'software engineer',
  sr: 'senior', snr: 'senior', jr: 'junior', ii: '2', iii: '3', iv: '4', i: '1',
  javascript: 'javascript', js: 'javascript', ts: 'typescript', k8s: 'kubernetes', postgres: 'postgresql',
};
const STOP = new Set(['a', 'an', 'and', 'the', 'of', 'for', 'with', 'to', 'in', 'at', 'on', 'or', '&', '-', '/']);
const plain = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w); // engineers -> engineer

/** A title as its words, the way they are compared. */
export function titleWords(text) {
  let s = ` ${String(text ?? '')} `;
  for (const [re, to] of PHRASES) s = s.replace(re, to);
  return s.toLowerCase().replace(/[^a-z0-9+#]+/g, ' ').trim().split(/\s+/)
    .filter(Boolean).flatMap((w) => (SAME[w] ?? w).split(' ')).map(plain).filter((w) => !STOP.has(w));
}

/** The wanted titles, checked: [string] (≤ MAX_TITLES, each ≤ MAX_TITLE_LENGTH, with words to match). */
export function cleanTitles(input) {
  const out = [];
  for (const raw of (Array.isArray(input) ? input : String(input ?? '').split(/[,\n;]/))) {
    const t = String(raw).replace(/\s+/g, ' ').trim();
    if (!t) continue;
    if (t.length > MAX_TITLE_LENGTH) throw new UserError(`Job titles must be ${MAX_TITLE_LENGTH} characters or less.`);
    if (!titleWords(t.replace(/"/g, '')).length) throw new UserError(`"${t}" has no words to match in a job title.`);
    if (!out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  if (out.length > MAX_TITLES) throw new UserError(`Use at most ${MAX_TITLES} job titles.`);
  return out;
}

/**
 * (jobTitle) => the first wanted title it matches, or null. Every word of the wanted title must be in the job's
 * title; a quoted title ("software engineer") also needs them next to each other, in that order.
 */
export function titleMatcher(titles = []) {
  const wanted = titles.map((t) => ({ t, exact: /^".*"$/.test(t.trim()), words: titleWords(t.replace(/"/g, '')) })).filter((x) => x.words.length);
  if (!wanted.length) return () => null;
  return (jobTitle) => {
    const words = titleWords(jobTitle);
    if (!words.length) return null;
    const have = new Set(words);
    for (const w of wanted) {
      if (!w.words.every((x) => have.has(x))) continue;
      if (w.exact && !` ${words.join(' ')} `.includes(` ${w.words.join(' ')} `)) continue;
      return w.t.replace(/"/g, '');
    }
    return null;
  };
}

/** What keyword sources search for: the titles (without quotes) when there are any, else the skills. */
export const searchTerms = (opts = {}) => (opts.titles?.length ? opts.titles.map((t) => t.replace(/"/g, '')) : opts.stack || []);
