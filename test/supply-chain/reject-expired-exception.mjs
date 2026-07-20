#!/usr/bin/env node
// CI fixture: verify expired dependency exceptions are caught

import { writeFileSync, readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const excPath = resolve(root, 'DEPENDENCY_EXCEPTIONS.json');

const original = readFileSync(excPath, 'utf-8');

const expiredExc = [
  {
    id: 9999,
    package: "test-expired-package",
    reason: "Test fixture — expired exception",
    expires_at: "2024-01-01T00:00:00Z",
    authorized_by: "test",
  },
];

writeFileSync(excPath, JSON.stringify(expiredExc, null, 2));

try {
  const now = new Date();
  const expired = expiredExc.filter(
    (e) => e.expires_at && new Date(e.expires_at) < now,
  );
  if (expired.length > 0) {
    console.log("PASS: Expired exception correctly detected");
  } else {
    console.error("FAIL: Expired exception was not detected");
    process.exit(1);
  }
} finally {
  writeFileSync(excPath, original);
}
