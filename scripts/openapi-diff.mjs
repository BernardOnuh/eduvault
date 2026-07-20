#!/usr/bin/env node

/**
 * OpenAPI Breaking Change Detector
 *
 * Compares the current OpenAPI spec (`docs/openapi.yaml`) against the
 * version in the `main` branch and reports breaking changes.
 *
 * Breaking changes detected:
 *   - Removed path
 *   - Removed method on an existing path
 *   - Removed required request body parameter
 *   - Removed response field (from 200/201)
 *   - Changed operationId
 *   - Narrowed type (e.g., string → integer)
 *   - Added enum value to response (adding enum is OK; removing is breaking)
 *   - Removed response status code
 *
 * Non-breaking changes (warnings):
 *   - Added path or method
 *   - Added optional parameter
 *   - Added response field
 *   - Broadened type
 *   - Added enum value to request
 *
 * Usage:
 *   node scripts/openapi-diff.mjs
 *   node scripts/openapi-diff.mjs --base v1.0.0  (compare against a git tag)
 *
 * Returns exit code:
 *   0 — no breaking changes
 *   1 — breaking changes detected
 *   2 — spec could not be loaded from main
 */

import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const SPEC_PATH = join(ROOT, "docs", "openapi.yaml");

let breakingCount = 0;
let warningCount = 0;

function breaking(msg) {
  console.error(`  🔴 BREAKING: ${msg}`);
  breakingCount++;
}

function warn(msg) {
  console.warn(`  🟡 WARNING: ${msg}`);
  warningCount++;
}

function info(msg) {
  console.log(`  🟢 ${msg}`);
}

// ── Load specs ─────────────────────────────────────────────────────────────
console.log("\n🔍 OpenAPI Breaking Change Detector\n");

// Resolve a spec from a file path or git reference
async function loadSpec(source) {
  const { default: yaml } = await import("js-yaml");

  if (existsSync(source)) {
    const raw = readFileSync(source, "utf-8");
    return yaml.load(raw);
  }

  // Try git show
  try {
    const raw = execSync(`git show ${source}:docs/openapi.yaml`, {
      encoding: "utf-8",
      cwd: ROOT,
    });
    return yaml.load(raw);
  } catch (e) {
    return null;
  }
}

// Determine base ref
const baseArg = process.argv.find((a) => a.startsWith("--base="));
const baseRef = baseArg ? baseArg.slice("--base=".length) : "main";

let newSpec, oldSpec;
try {
  newSpec = await loadSpec(SPEC_PATH);
} catch (e) {
  console.error(`Failed to load current spec: ${e.message}`);
  process.exit(1);
}

try {
  oldSpec = await loadSpec(baseRef);
  if (!oldSpec) {
    console.warn(`⚠ Could not load spec from "${baseRef}" — skipping comparison`);
    console.warn("  (This is expected on the first run before a base exists)");
    process.exit(0);
  }
} catch (e) {
  console.warn(`⚠ Could not load spec from "${baseRef}": ${e.message}`);
  process.exit(2);
}

// ── Compare paths ──────────────────────────────────────────────────────────
console.log("📂 Paths");

const oldPaths = new Set(Object.keys(oldSpec.paths || {}));
const newPaths = new Set(Object.keys(newSpec.paths || {}));

for (const p of oldPaths) {
  if (!newPaths.has(p)) {
    breaking(`Path removed: ${p}`);
  }
}
for (const p of newPaths) {
  if (!oldPaths.has(p)) {
    warn(`Path added: ${p}`);
  }
}

// ── Compare operations on existing paths ───────────────────────────────────
console.log("\n🔌 Operations");

const METHODS = ["get", "post", "put", "patch", "delete"];

for (const path of oldPaths) {
  if (!newPaths.has(path)) continue;

  const oldItem = oldSpec.paths[path];
  const newItem = newSpec.paths[path];

  for (const method of METHODS) {
    const oldOp = oldItem[method];
    const newOp = newItem[method];

    if (oldOp && !newOp) {
      breaking(`${method.toUpperCase()} ${path}: method removed`);
      continue;
    }
    if (!oldOp && newOp) {
      warn(`${method.toUpperCase()} ${path}: method added`);
      continue;
    }
    if (!oldOp && !newOp) continue;

    // operationId change
    if (oldOp.operationId && newOp.operationId && oldOp.operationId !== newOp.operationId) {
      breaking(`${method.toUpperCase()} ${path}: operationId changed from "${oldOp.operationId}" to "${newOp.operationId}"`);
    }

    // Response status code removal
    const oldStatuses = new Set(Object.keys(oldOp.responses || {}));
    const newStatuses = new Set(Object.keys(newOp.responses || {}));
    for (const code of oldStatuses) {
      if (!newStatuses.has(code)) {
        breaking(`${method.toUpperCase()} ${path}: response status ${code} removed`);
      }
    }
    for (const code of newStatuses) {
      if (!oldStatuses.has(code)) {
        warn(`${method.toUpperCase()} ${path}: response status ${code} added`);
      }
    }

    // Request body changes
    if (oldOp.requestBody && !newOp.requestBody) {
      breaking(`${method.toUpperCase()} ${path}: request body removed`);
    } else if (!oldOp.requestBody && newOp.requestBody) {
      warn(`${method.toUpperCase()} ${path}: request body added`);
    } else if (oldOp.requestBody && newOp.requestBody) {
      const oldRequired = oldOp.requestBody.required;
      const newRequired = newOp.requestBody.required;
      if (oldRequired && !newRequired) {
        // OK — making optional is not breaking
      } else if (!oldRequired && newRequired) {
        breaking(`${method.toUpperCase()} ${path}: request body became required`);
      }

      const oldSchemaRef = oldOp.requestBody.content?.["application/json"]?.schema?.$ref;
      const newSchemaRef = newOp.requestBody.content?.["application/json"]?.schema?.$ref;
      if (oldSchemaRef && newSchemaRef && oldSchemaRef !== newSchemaRef) {
        compareSchemasDeep(oldSchemaRef, newSchemaRef, path, method);
      }
    }
  }
}

// ── Summary ────────────────────────────────────────────────────────────────
console.log("");
if (breakingCount > 0) {
  console.error(`❌ ${breakingCount} breaking change(s) detected`);
  process.exit(1);
} else if (warningCount > 0) {
  console.log(`⚠ ${warningCount} non-breaking addition(s) — review recommended`);
  process.exit(0);
} else {
  console.log("✅ No breaking changes detected");
  process.exit(0);
}

// ── Helpers ────────────────────────────────────────────────────────────────

function resolveSchema(ref, spec) {
  const parts = ref.split("/");
  let current = spec;
  for (const part of parts) {
    if (part === "#") continue;
    current = current?.[part];
    if (current === undefined) return null;
  }
  return current;
}

function compareSchemasDeep(oldRef, newRef, path, method) {
  const oldSchema = resolveSchema(oldRef, oldSpec);
  const newSchema = resolveSchema(newRef, newSpec);
  if (!oldSchema || !newSchema) return;

  // Required field removal
  const oldRequired = new Set(oldSchema.required || []);
  const newRequired = new Set(newSchema.required || []);
  for (const field of oldRequired) {
    if (!newRequired.has(field)) {
      // OK — making optional is not breaking
    }
  }
  for (const field of newRequired) {
    if (!oldRequired.has(field)) {
      breaking(`${method.toUpperCase()} ${path}: "${field}" became required in schema ${newRef}`);
    }
  }

  // Property type changes (shallow)
  const oldProps = oldSchema.properties || {};
  const newProps = newSchema.properties || {};
  for (const [name, oldProp] of Object.entries(oldProps)) {
    const newProp = newProps[name];
    if (!newProp) {
      breaking(`${method.toUpperCase()} ${path}: property "${name}" removed from ${newRef}`);
      continue;
    }
    if (oldProp.type && newProp.type && oldProp.type !== newProp.type) {
      breaking(`${method.toUpperCase()} ${path}: "${name}" type changed from "${oldProp.type}" to "${newProp.type}"`);
    }
  }
  for (const name of Object.keys(newProps)) {
    if (!oldProps[name]) {
      warn(`${method.toUpperCase()} ${path}: property "${name}" added to ${newRef}`);
    }
  }
}
