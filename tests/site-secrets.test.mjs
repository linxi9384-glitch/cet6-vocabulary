import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const checker = fileURLToPath(new URL('../scripts/check-site-secrets.mjs', import.meta.url));

test('only public site assets pass the deployment credential check', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cet6-site-'));
  const secret = 'synthetic-value-without-a-recognized-prefix';
  const check = () => spawnSync(process.execPath, [checker, directory], {
    encoding: 'utf8',
    env: { ...process.env, CET6_READING_API_KEY: secret },
  });
  try {
    const file = join(directory, 'public.mjs');
    writeFileSync(file, 'export const key = "sb_publishable_test";');
    assert.equal(check().status, 0);
    for (const value of [secret, 'sk-' + 'x'.repeat(48), 'sb_secret_' + 'x'.repeat(48)]) {
      writeFileSync(file, JSON.stringify(value));
      const result = check();
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Potential credential/);
      assert.ok(!result.stderr.includes(value));
    }
    writeFileSync(file, '');
    writeFileSync(join(directory, '.env.local'), '');
    assert.equal(check().status, 1);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
