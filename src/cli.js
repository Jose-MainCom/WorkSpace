#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { fetchAll, filterJobs } from './collect.js';
import { writeOutputs, salaryLabel } from './output.js';
import { ALL_SOURCES } from './sources/index.js';
import { buildOptions, list } from './options.js';
import { resumeText } from './resume-text.js';
import { readResume } from './skills.js';

const HELP = `
job-collector — collect job links that match your tech stack

Usage:
  node src/cli.js --stack "react,node,typescript" [options]
  node src/cli.js --resume my-cv.pdf [options]   (skills and years from your resume, jobs ranked by fit)
  node src/cli.js                      (asks you interactively)

Options:
  -t, --titles <list>       Job titles, e.g. ".net engineer,c# developer": a job's title must hold every word of
                            one of them (Sr = Senior, Developer = Engineer, ASP.NET = .NET…)
  -s, --stack <list>        Comma-separated stack, e.g. "react,node,postgres"   (required, unless --titles or --resume)
  -r, --resume <file>       PDF, .docx or .txt resume: fills --stack (top 10 skills), --known and --years
      --known <list>        Other skills you have; jobs are ranked by how many of their skills you have
      --years <n>           Years of experience (jobs asking for much more rank lower)
      --min-fit <0-100>     Drop jobs that fit less than this %
  -m, --match <any|all>     Job must mention ANY stack item (default) or ALL of them
  -w, --work <list>         remote,hybrid,onsite (default: all three)
      --salary-min <n>      Optional, e.g. 90000 or 90k (yearly)
      --salary-max <n>      Optional, e.g. 160k
      --strict-salary       Drop jobs that don't list a salary (default: keep them, marked "not listed")
  -d, --days <n>            Only jobs posted in the last n days
  -x, --exclude <list>      Skip titles containing these words, e.g. "senior,lead,intern"
      --sources <list>      Limit sources: ${Object.keys(ALL_SOURCES).join(',')}
      --country <cc>        Adzuna country code (default: us)
      --pages <n>           Max pages per paged source (default: 3)
      --platforms <list>    Job sites whose links rank first (default: ziprecruiter,indeed,jobright,linkedin,lensa)
      --platforms-only      Keep only jobs with a link on those sites
      --block <list>        Job sites not to search, e.g. "linkedin,dice.com"
      --wide                Wider search: also Google (LinkedIn, Indeed, ZipRecruiter, Dice, career sites)
                            and 5 pages per paid API. Needs BRAVE_API_KEY or SERPAPI_KEY
      --deep                Deep search: --wide plus one Google query per skill on each job site
                            (ZipRecruiter, Indeed, LinkedIn first) and more pages; up to WEB_SEARCH_MAX_QUERIES (40)
  -f, --format <list>       json,csv,html (default: all)
  -o, --out <dir>           Output folder (default: ./output)
  -c, --config <file>       Load options from a JSON file (CLI flags override it)
      --input <file>        Re-filter a saved jobs JSON instead of fetching
  -h, --help

Env (optional):
  SERPAPI_KEY                SerpApi key (Google Jobs) — Indeed/ZipRecruiter links
  BRAVE_API_KEY / SERPAPI_KEY  Google web search for --wide (LinkedIn, Indeed, ZipRecruiter… job pages)
  ADZUNA_APP_ID, ADZUNA_APP_KEY  free key at developer.adzuna.com, onsite/hybrid jobs with salaries
  PREFERRED_PLATFORMS        default for --platforms
`;

async function ask() {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    const stack = await rl.question('Tech stack (comma separated, e.g. react,node,typescript): ');
    const work = await rl.question('Work type — remote, hybrid, onsite (comma separated, Enter = all): ');
    const smin = await rl.question('Min salary per year (optional, e.g. 80k): ');
    const smax = await rl.question('Max salary per year (optional): ');
    return { stack, work, 'salary-min': smin, 'salary-max': smax };
  } finally {
    rl.close();
  }
}

async function main() {
  // The CLI runs once: wait for every company board instead of answering early.
  process.env.BOARD_WAIT_SECONDS ||= '120';
  const { values: cli } = parseArgs({
    options: {
      stack: { type: 'string', short: 's' },
      titles: { type: 'string', short: 't' },
      resume: { type: 'string', short: 'r' },
      known: { type: 'string' },
      years: { type: 'string' },
      'min-fit': { type: 'string' },
      match: { type: 'string', short: 'm' },
      work: { type: 'string', short: 'w' },
      'salary-min': { type: 'string' },
      'salary-max': { type: 'string' },
      'strict-salary': { type: 'boolean' },
      days: { type: 'string', short: 'd' },
      exclude: { type: 'string', short: 'x' },
      sources: { type: 'string' },
      country: { type: 'string' },
      pages: { type: 'string' },
      platforms: { type: 'string' },
      'platforms-only': { type: 'boolean' },
      block: { type: 'string' },
      wide: { type: 'boolean' },
      deep: { type: 'boolean' },
      format: { type: 'string', short: 'f' },
      out: { type: 'string', short: 'o' },
      config: { type: 'string', short: 'c' },
      input: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (cli.help) return console.log(HELP);

  let cfg = {};
  const cfgPath = cli.config ?? (existsSync('jobs.config.json') ? 'jobs.config.json' : null);
  if (cfgPath) cfg = JSON.parse(await readFile(cfgPath, 'utf8'));

  let v = { ...cfg, ...Object.fromEntries(Object.entries(cli).filter(([, x]) => x !== undefined)) };
  if (v.resume) {
    const r = readResume(resumeText(await readFile(v.resume), v.resume));
    if (!r.skills.length) throw new Error(`No technical skills found in ${v.resume}.`);
    const top = r.skills.slice(0, 10).map((x) => x.display);
    console.error(`Resume: ${r.skills.length} skills (${top.join(', ')}${r.skills.length > 10 ? ', …' : ''})`
      + (r.years != null ? ` · ${r.years} years · ${r.level}` : ''));
    v = { stack: top.join(','), known: r.skills.map((x) => x.name).join(','), years: r.years ?? undefined, ...v, fit: true };
  }
  if ((!v.stack || !list(v.stack).length) && !list(v.titles).length) {
    if (!stdin.isTTY) throw new Error('--stack is required (see --help)');
    v = { ...v, ...(await ask()) };
  }

  const opts = buildOptions(v);

  console.error(`\n${opts.titles.length ? `Titles: ${opts.titles.join(', ')} · ` : ''}Stack: ${opts.stack.join(', ') || '(any)'} (${opts.match}) · Work: ${opts.workTypes.join(', ')}` +
    (opts.salaryMin || opts.salaryMax ? ` · Salary: ${opts.salaryMin ?? 'any'}–${opts.salaryMax ?? 'any'}` : ''));

  let raw;
  if (v.input) {
    const saved = JSON.parse(await readFile(v.input, 'utf8'));
    raw = (saved.jobs || saved).map((j) => ({ ...j, salaryKnown: undefined }));
    console.error(`  Loaded ${raw.length} jobs from ${v.input}`);
  } else {
    console.error('Fetching…');
    raw = await fetchAll(opts);
  }

  const jobs = filterJobs(raw, opts);
  const files = await writeOutputs(jobs, {
    outDir: v.out || 'output',
    formats: list(v.format).length ? list(v.format) : ['json', 'csv', 'html'],
    opts,
  });

  console.error(`\n${jobs.length} matching jobs (from ${raw.length} fetched)`);
  for (const j of jobs.slice(0, 10)) {
    const fit = j.fit != null ? `${j.fit}% fit · ` : '';
    console.log(`- ${fit}[${j.workType}] ${j.title} @ ${j.company} · ${salaryLabel(j)} · ${j.platform}\n  ${j.url}`);
  }
  if (jobs.length > 10) console.log(`  …and ${jobs.length - 10} more`);
  console.error(`\nSaved: ${files.join(', ')}`);
}

main().catch((e) => {
  console.error(`Error: ${e.message}`);
  process.exit(1);
});
