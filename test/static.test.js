import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The dev server serves any file; Cloudflare only does so for paths excluded from Functions.
test('every static folder and file bypasses Functions', () => {
  const root = new URL('../public/', import.meta.url);
  const { exclude } = JSON.parse(fs.readFileSync(new URL('_routes.json', root), 'utf8'));
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (e.name.startsWith('_')) continue;
    const path = '/' + e.name + (e.isDirectory() ? '/*' : '');
    assert.ok(exclude.includes(path), path + ' is missing from _routes.json');
  }
});
