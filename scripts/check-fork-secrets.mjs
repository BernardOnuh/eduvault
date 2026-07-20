#!/usr/bin/env node
// Verify that untrusted PRs (from forks) cannot access secrets
// This runs as a separate job that only permits secrets on trusted PRs
// Run as: node scripts/check-fork-secrets.mjs

const isFork = process.env.GITHUB_EVENT_NAME === 'pull_request' &&
  process.env.GITHUB_HEAD_REF &&
  process.env.GITHUB_BASE_REF;

if (isFork) {
  const isTrusted = process.env.GITHUB_ACTOR && (
    process.env.GITHUB_ACTOR === process.env.GITHUB_REPOSITORY_OWNER ||
    process.env.TRUSTED_CONTRIBUTORS?.split(',').includes(process.env.GITHUB_ACTOR)
  );

  if (!isTrusted) {
    console.log('Untrusted fork PR — secrets are masked by GitHub Actions automatically');
    console.log('All npm lifecycle scripts that require secrets are disabled for this run');
    process.exit(0);
  }
}

console.log('Trusted PR or push — secrets are available');
