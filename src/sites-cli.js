#!/usr/bin/env node
// Manage the job-site DB from the terminal.
//   npm run sites -- list                         show every site and its last check
//   npm run sites -- add <url|ats:token> ...      add boards (checked first)
//   npm run sites -- guess "Company" ...          try company names on Greenhouse/Lever/Ashby/Workable
//   npm run sites -- guess --file names.txt       same, one company per line
//   npm run sites -- check [--all]                fetch every enabled (or every) board now
//   npm run sites -- remove <ats:token> ...
import { readFile } from 'node:fs/promises';
import { getStore, parseSiteRef, siteId } from './sites.js';
import { checkBoard, guessCompany } from './sources/boards.js';

const [cmd, ...rest] = process.argv.slice(2);
const store = getStore();

const pad = (s, n) => String(s ?? '').slice(0, n).padEnd(n);

async function pool(items, n, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => {
    while (queue.length) await fn(queue.shift());
  }));
}

async function check(site) {
  try {
    const r = await checkBoard(site);
    store.record(site.id, { count: r.jobs.length, total: r.total, company: r.company });
    return r;
  } catch (e) {
    store.record(site.id, { error: e.message, status: e.status });
    return { error: e.message };
  }
}

async function main() {
  if (!cmd || cmd === 'list') {
    const sites = store.list().sort((a, b) => a.ats.localeCompare(b.ats) || a.token.localeCompare(b.token));
    for (const s of sites) {
      console.log(`${s.enabled ? ' ' : 'x'} ${pad(s.id, 40)} ${pad(s.company, 28)} ${pad(s.jobs ?? '-', 5)} tech / ${pad(s.total ?? '-', 5)} ${pad(s.addedBy, 10)} ${s.lastError ? `! ${s.lastError}` : ''}`);
    }
    const on = sites.filter((s) => s.enabled);
    console.log(`\n${sites.length} sites, ${on.length} enabled, ${on.reduce((a, s) => a + (s.jobs || 0), 0)} tech jobs at last check. DB: ${store.file}`);
    return;
  }

  if (cmd === 'add') {
    for (const ref of rest) {
      const r = parseSiteRef(ref);
      if (!r) { console.log(`? ${ref}: not a Greenhouse/Lever/Ashby/Workable/SmartRecruiters/Recruitee link`); continue; }
      const res = await checkBoard({ id: siteId(r.ats, r.token), ...r }).catch((e) => ({ error: e.message }));
      if (res.error || !res.total) { console.log(`! ${r.ats}:${r.token}: ${res.error || 'no open jobs'} (not added)`); continue; }
      const { site } = store.add({ ...r, company: res.company, addedBy: 'user' });
      store.record(site.id, { count: res.jobs.length, total: res.total, company: res.company });
      console.log(`+ ${site.id} (${site.company || '?'}): ${res.jobs.length} tech jobs of ${res.total}`);
    }
    return;
  }

  if (cmd === 'guess') {
    let names = rest;
    const f = rest.indexOf('--file');
    if (f !== -1) names = (await readFile(rest[f + 1], 'utf8')).split('\n');
    names = names.map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
    let n = 0;
    await pool(names, 3, async (name) => {
      const added = await guessCompany(name, { force: true });
      n += added.length;
      for (const s of added) console.log(`+ ${pad(s.id, 40)} ${name}`);
    });
    console.log(`\n${n} boards added from ${names.length} companies.`);
    return;
  }

  if (cmd === 'check') {
    const sites = rest.includes('--all') ? store.list() : store.enabled();
    let ok = 0; let jobs = 0;
    await pool(sites, 6, async (s) => {
      const r = await check(s);
      if (r.error) console.log(`! ${pad(s.id, 40)} ${r.error}`);
      else { ok++; jobs += r.jobs.length; }
    });
    console.log(`\n${ok}/${sites.length} boards OK, ${jobs} tech jobs.`);
    return;
  }

  if (cmd === 'remove') {
    for (const ref of rest) {
      const r = parseSiteRef(ref);
      console.log(r && store.remove(siteId(r.ats, r.token)) ? `- ${ref}` : `? ${ref}: not in the DB`);
    }
    return;
  }

  console.log('Commands: list | add <url|ats:token>... | guess <company>... | guess --file f | check [--all] | remove <ats:token>...');
}

main().then(() => store.flush()).catch((e) => {
  console.error(`Error: ${e.message}`);
  process.exit(1);
});
