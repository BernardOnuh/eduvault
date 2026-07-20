#!/usr/bin/env node
// CI fixture: verify that lockfile drift is detected
// Simulates: package.json changed without updating package-lock.json

import { execSync } from 'child_process';
import { writeFileSync, readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkgPath = resolve(root, 'package.json');

const original = readFileSync(pkgPath, 'utf-8');
const pkg = JSON.parse(original);
const origVersion = pkg.dependencies.next;

try {
  // Simulate a dep change without updating lockfile
  pkg.dependencies.next = '^999.0.0';
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));

  try {
    execSync('npx --yes npm@11.6.0 ci 2>&1', { cwd: root, stdio: 'pipe' });
    console.error('FAIL: npm ci should have failed with lockfile drift');
    process.exit(1);
  } catch (_e) {
    console.log('PASS: npm ci correctly rejected lockfile drift');
  }
} finally {
  writeFileSync(pkgPath, original);
}
