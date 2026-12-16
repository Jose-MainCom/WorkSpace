import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('.env loader: values, quotes, comments; real environment wins', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'jc-env-'));
  const file = path.join(dir, '.env');
  writeFileSync(file, [
    '# comment', '', 'JC_T_A=plain value  # note', 'JC_T_B="quoted # not a comment"', "JC_T_C='x=y!'",
    'export JC_T_D=exported', 'JC_T_E=from-file', 'JC_T_F=Shrek!2001', 'JC_T_G=',
  ].join('\n'));
  process.env.JC_T_E = 'from-env';
  const { loadEnv } = await import('../src/env.js');
  try {
    assert.equal(loadEnv(file), true);
    assert.deepEqual(['A', 'B', 'C', 'D', 'E', 'F'].map((k) => process.env[`JC_T_${k}`]),
      ['plain value', 'quoted # not a comment', 'x=y!', 'exported', 'from-env', 'Shrek!2001']);
    assert.equal(process.env.JC_T_G, undefined, 'empty value = not set');
    assert.equal(loadEnv(path.join(dir, 'missing')), false);
  } finally {
    for (const k of 'ABCDEF') delete process.env[`JC_T_${k}`];
    rmSync(dir, { recursive: true, force: true });
  }
});
