#!/usr/bin/env node
import { execSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Production dependency paths — adjust as needed
const PROD_PATHS = [
  'src/app/api',
  'src/lib',
  'src/components',
  'src/providers',
  'src/utils',
  'src/hooks',
];

// Severity thresholds
const SEVERITY_SLA = {
  critical: { fail: true, sla: '0 days' },
  high:     { fail: false, sla: '14 days' },
  moderate: { fail: false, sla: '30 days' },
  low:      { fail: false, sla: '90 days' },
};

// Load time-bounded exceptions
const EXCEPTIONS_FILE = resolve(root, 'DEPENDENCY_EXCEPTIONS.json');
let exceptions = [];
if (existsSync(EXCEPTIONS_FILE)) {
  exceptions = JSON.parse(readFileSync(EXCEPTIONS_FILE, 'utf-8'));
}

function isProdDep(packageName, advisory) {
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf-8'));
  return !!(pkg.dependencies && pkg.dependencies[packageName]);
}

function isDevDep(packageName, advisory) {
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf-8'));
  return !!(pkg.devDependencies && pkg.devDependencies[packageName]);
}

function isExempted(advisory) {
  return exceptions.some(e =>
    e.id === advisory.id &&
    e.expires_at &&
    new Date(e.expires_at) > new Date()
  );
}

console.log('\n=== Dependency Policy Check ===\n');

const auditOutput = execSync('npm audit --json', { cwd: root, encoding: 'utf-8' });
const audit = JSON.parse(auditOutput);

if (!audit.vulnerabilities || Object.keys(audit.vulnerabilities).length === 0) {
  console.log('No vulnerabilities found.');
  process.exit(0);
}

let failed = false;

for (const [pkgName, vuln] of Object.entries(audit.vulnerabilities)) {
  const isProd = isProdDep(pkgName, vuln);
  const isDev = isDevDep(pkgName, vuln);
  const severity = vuln.severity;
  const sla = SEVERITY_SLA[severity];
  const exempted = isExempted(vuln);

  if (!sla) continue;

  const location = isProd ? 'PRODUCTION' : isDev ? 'DEV' : 'TRANSITIVE';

  if (isProd && sla.fail) {
    const via = vuln.via.map(v => typeof v === 'string' ? v : v.title || v.source).join(', ');

    if (exempted) {
      console.log(`EXEMPTED: ${pkgName} (${severity}) — ${via}`);
    } else {
      console.error(`FAIL: ${pkgName} (${location}, ${severity}) — ${via}`);
      failed = true;
    }
  } else {
    console.log(`OK: ${pkgName} (${location}, ${severity}) — within policy`);
  }
}

if (failed) {
  console.error('\nDependency policy violations found. Fix or add to DEPENDENCY_EXCEPTIONS.json');
  process.exit(1);
}
console.log('\nDependency policy check passed.');
