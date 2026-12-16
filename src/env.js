// Reads ./.env (if there is one) into process.env. src/load-env.js calls it before anything else runs:
// `node --import ./src/load-env.js src/server.js` (what npm start, cli, users and sites do).
// Variables already set in the environment win, so systemd / Docker settings still take precedence.
// Supports KEY=value, KEY="value" / 'value', blank lines and # comments.
import { readFileSync } from 'node:fs';
import path from 'node:path';

export function loadEnv(file = path.resolve('.env')) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return false; // no .env: nothing to do
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    let value = m[2];
    const q = value[0];
    if ((q === '"' || q === "'") && value.endsWith(q) && value.length >= 2) {
      value = value.slice(1, -1);
      if (q === '"') value = value.replace(/\\n/g, '\n');
    } else {
      value = value.replace(/\s+#.*$/, ''); // "value  # comment"
    }
    if (value === '') continue; // "KEY=" in .env.example style files means "not set": keep the default
    process.env[m[1]] = value;
  }
  return true;
}

