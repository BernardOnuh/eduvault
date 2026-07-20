#!/usr/bin/env node
import { existsSync, readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const forbidden = ['pnpm-lock.yaml', 'bun.lock', 'yarn.lock'];
let failed = false;

for (const f of forbidden) {
  const p = resolve(root, f);
  if (existsSync(p)) {
    console.error(`FAIL: Forbidden lockfile found: ${f}`);
    failed = true;
  }
}

const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf-8'));
if (!pkg.packageManager || !pkg.packageManager.startsWith('npm')) {
  console.error(`FAIL: package.json must declare "packageManager" as npm`);
  failed = true;
}

if (failed) {
  console.error('\nOnly npm (package-lock.json) is allowed. Delete pnpm-lock.yaml, bun.lock, yarn.lock.');
  process.exit(1);
}
console.log('OK: npm is the sole package manager');
