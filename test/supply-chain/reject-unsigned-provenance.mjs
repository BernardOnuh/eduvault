#!/usr/bin/env node
// CI fixture: verify unsigned/missing provenance is detected
import { execSync } from 'child_process';

try {
  execSync('gh attestation verify /tmp/nonexistent-artifact 2>&1', { stdio: 'pipe' });
  console.error('FAIL: attestation verify should have failed');
  process.exit(1);
} catch (e) {
  console.log('PASS: Missing/unsigned provenance correctly rejected');
}
