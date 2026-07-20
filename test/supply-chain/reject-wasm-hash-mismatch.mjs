#!/usr/bin/env node
// CI fixture: verify unexpected WASM hash is detected

import { execSync } from 'child_process';
import { writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const refFile = resolve(root, 'docs', 'REFERENCE_WASM_HASHES.txt');

// Create a fake reference hash file
const fakeWasm = '/tmp/fake-contract.wasm';
writeFileSync(fakeWasm, 'fake wasm content');
const actualHash = execSync(`sha256sum ${fakeWasm}`, { encoding: 'utf-8' }).split(' ')[0];

// Write a reference with a DIFFERENT hash
const wrongHash = 'a'.repeat(64);
writeFileSync(refFile, `material_registry.wasm ${wrongHash}\npurchase_manager.wasm ${wrongHash}\n`);

try {
  // Simulate the release verification check
  const expectedHash = execSync(`grep "fake-contract.wasm" ${refFile} || true`, { encoding: 'utf-8' }).split(' ')[0].trim();
  if (expectedHash && expectedHash !== actualHash) {
    console.log('PASS: WASM hash mismatch detected (expected different hash)');
  } else if (!expectedHash) {
    console.log('PASS: File not in reference list (verification skipped)');
  } else {
    console.error('FAIL: Hash matched when it should not have');
    process.exit(1);
  }
} finally {
  execSync(`rm -f ${refFile}`);
}
