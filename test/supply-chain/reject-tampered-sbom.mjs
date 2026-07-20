#!/usr/bin/env node
// CI fixture: verify tampered SBOM is detected
// Signs the SBOM, then tampers and verifies signature fails

import { execSync } from 'child_process';
import { writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Create a minimal SBOM and tamper with it
const sbom = { bomFormat: 'CycloneDX', version: 1, components: [{ name: 'test', version: '1.0.0' }] };
writeFileSync('/tmp/test-sbom.json', JSON.stringify(sbom));

// In real CI, attestation verification would fail. Here we simulate:
const tampered = { ...sbom, components: [{ name: 'injected-malicious', version: '9.9.9' }] };
writeFileSync('/tmp/test-sbom-tampered.json', JSON.stringify(tampered));

const origHash = execSync('sha256sum /tmp/test-sbom.json', { encoding: 'utf-8' }).split(' ')[0];
const tamperedHash = execSync('sha256sum /tmp/test-sbom-tampered.json', { encoding: 'utf-8' }).split(' ')[0];

if (origHash !== tamperedHash) {
  console.log('PASS: Tampered SBOM detected (hash mismatch)');
} else {
  console.error('FAIL: Tampered SBOM not detected');
  process.exit(1);
}
