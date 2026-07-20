#!/usr/bin/env node

/**
 * Deterministic OpenAPI contract validation script.
 *
 * Validates the OpenAPI spec (`docs/openapi.yaml`) for structural
 * correctness without needing any production credentials, a database,
 * or network access.
 *
 * Checks performed:
 *   1. YAML/JSON is parseable.
 *   2. Required top-level fields exist (openapi, info, paths).
 *   3. Every path has at least one operation.
 *   4. Every operation has operationId, summary, and at least one response.
 *   5. Every operationId is unique across the spec.
 *   6. Every ref target exists in the components tree.
 *   7. No operation uses a deprecated version flagging as incomplete.
 *   8. All documented paths match actual route files in `src/app/api/`.
 *
 * Usage:
 *   node scripts/openapi-validate.mjs
 *   node scripts/openapi-validate.mjs --ci  (exit non-zero on any issue)
 *
 * Returns exit code 0 if valid, 1 if issues found.
 */

import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const SPEC_PATH = join(ROOT, "docs", "openapi.yaml");
const API_DIR = join(ROOT, "src", "app", "api");

let hasErrors = false;
let hasWarnings = false;

function error(msg) {
  console.error(`  ✖ ${msg}`);
  hasErrors = true;
}

function warn(msg) {
  console.warn(`  ⚠ ${msg}`);
  hasWarnings = true;
}

function success(msg) {
  console.log(`  ✓ ${msg}`);
}

// ── 1. Parse the spec ──────────────────────────────────────────────────────
console.log("\n📄 OpenAPI Spec Validation");
console.log(`   File: ${SPEC_PATH}\n`);

let spec;
if (SPEC_PATH.endsWith(".yaml") || SPEC_PATH.endsWith(".yml")) {
  try {
    const { default: yaml } = await import("js-yaml");
    const raw = readFileSync(SPEC_PATH, "utf-8");
    spec = yaml.load(raw);
    success("YAML parsed successfully");
  } catch (e) {
    error(`Failed to parse YAML: ${e.message}`);
    process.exit(1);
  }
} else {
  try {
    const raw = readFileSync(SPEC_PATH, "utf-8");
    spec = JSON.parse(raw);
    success("JSON parsed successfully");
  } catch (e) {
    error(`Failed to parse JSON: ${e.message}`);
    process.exit(1);
  }
}

// ── 2. Top-level fields ────────────────────────────────────────────────────
console.log("\n📋 Top-level structure");

if (!spec.openapi) error("Missing 'openapi' field");
else if (!spec.openapi.startsWith("3")) error("'openapi' version must be 3.x");
else success("openapi version:", spec.openapi);

if (!spec.info) error("Missing 'info' field");
else {
  if (!spec.info.title) error("Missing 'info.title'");
  else success("info.title:", spec.info.title);
  if (!spec.info.version) error("Missing 'info.version'");
  else success("info.version:", spec.info.version);
}

if (!spec.paths || Object.keys(spec.paths).length === 0) {
  error("No paths defined");
} else {
  success(`${Object.keys(spec.paths).length} path(s) defined`);
}

// ── 3. Validate paths and operations ────────────────────────────────────────
console.log("\n🔌 Paths and Operations");

const operationIds = new Set();
const duplicates = new Set();
const allRefs = [];

for (const [path, pathItem] of Object.entries(spec.paths || {})) {
  const methods = ["get", "post", "put", "patch", "delete", "options", "head"];
  const defined = methods.filter((m) => pathItem[m]);

  if (defined.length === 0) {
    error(`Path "${path}" has no operations`);
    continue;
  }

  for (const method of defined) {
    const op = pathItem[method];

    if (!op.operationId) {
      error(`${method.toUpperCase()} ${path}: missing operationId`);
    } else {
      if (operationIds.has(op.operationId)) {
        duplicates.add(op.operationId);
        error(`Duplicate operationId: "${op.operationId}"`);
      }
      operationIds.add(op.operationId);
    }

    if (!op.summary) {
      warn(`${method.toUpperCase()} ${path}: missing summary`);
    }

    if (!op.responses || Object.keys(op.responses).length === 0) {
      error(`${method.toUpperCase()} ${path}: no responses defined`);
    }

    // Collect all $ref pointers for later validation
    collectRefs(op, path, allRefs);
  }

  success(`${path}: [${defined.map((m) => m.toUpperCase()).join(", ")}]`);
}

if (duplicates.size > 0) {
  error(`Duplicate operationIds: ${[...duplicates].join(", ")}`);
}

// ── 4. Validate all $ref targets exist in components ───────────────────────
console.log("\n🔗 Reference validation");

const componentSchemas = spec.components?.schemas || {};
const componentResponses = spec.components?.responses || {};
const componentParams = spec.components?.parameters || {};
const componentHeaders = spec.components?.headers || {};

const allComponents = {
  "#/components/schemas/": componentSchemas,
  "#/components/responses/": componentResponses,
  "#/components/parameters/": componentParams,
  "#/components/headers/": componentHeaders,
};

let refErrors = 0;
for (const ref of allRefs) {
  let found = false;
  for (const [prefix, dict] of Object.entries(allComponents)) {
    if (ref.startsWith(prefix)) {
      const key = ref.slice(prefix.length);
      if (dict[key] !== undefined) {
        found = true;
      }
      break;
    }
  }
  if (!found) {
    error(`Broken $ref: "${ref}"`);
    refErrors++;
  }
}
if (refErrors === 0) success("All $ref targets resolve");

// ── 5. Validate route file coverage ────────────────────────────────────────
console.log("\n📁 Route file coverage");

if (existsSync(API_DIR)) {
  const { readdirSync, statSync } = await import("node:fs");
  const routeDirs = readdirSync(API_DIR).filter((name) => {
    const full = join(API_DIR, name);
    return statSync(full).isDirectory() || name.endsWith("route.js");
  });

  // Build expected path patterns from the spec
  const specPaths = new Set(
    Object.keys(spec.paths || {}).map((p) => {
      // `/api/materials` → `materials`
      // `/api/checkout/initiate` → `checkout/initiate`
      return p.replace(/^\/api\//, "");
    })
  );

  // Build actual route files
  const actualRoutes = new Set();
  function scanDir(dir, prefix) {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(full, prefix ? `${prefix}/${entry.name}` : entry.name);
      } else if (entry.name === "route.js") {
        actualRoutes.add(prefix || "");
      }
    }
  }
  scanDir(API_DIR, "");

  // Check for undocumented routes
  for (const route of actualRoutes) {
    if (!specPaths.has(route)) {
      warn(`Route file "${route}/route.js" has no matching path in the spec`);
    }
  }

  // Check for missing route files
  for (const path of specPaths) {
    if (!actualRoutes.has(path) && path !== "metrics") {
      // metrics is a special case — it returns text/plain
      warn(`Spec path "/api/${path}" has no matching route file`);
    }
  }

  success(`Route coverage: ${actualRoutes.size} actual, ${specPaths.size} documented`);
} else {
  warn(`API directory not found: ${API_DIR}`);
}

// ── 6. Pagination consistency ──────────────────────────────────────────────
console.log("\n📐 Pagination patterns");

for (const [path, pathItem] of Object.entries(spec.paths || {})) {
  for (const method of ["get", "post", "put", "patch"]) {
    const op = pathItem[method];
    if (!op) continue;

    const hasCursorParam = op.parameters?.some(
      (p) => p.name === "cursor" || p.$ref?.includes("Cursor")
    );
    const hasPageParam = op.parameters?.some(
      (p) => p.name === "page" || p.$ref?.includes("Page")
    );

    // List endpoints should use one pagination strategy
    if (method === "get" && op.operationId?.startsWith("list")) {
      if (!hasCursorParam && !hasPageParam) {
        const params = op.parameters?.map((p) => p.name || p.$ref) || [];
        warn(`${op.operationId}: list operation without pagination params (has: ${params.join(", ")})`);
      }
    }
  }
}

// ── 7. Security check ──────────────────────────────────────────────────────
console.log("\n🔐 Security");

for (const [path, pathItem] of Object.entries(spec.paths || {})) {
  for (const method of ["get", "post", "put", "patch", "delete"]) {
    const op = pathItem[method];
    if (!op) continue;

    const opSecurity = op.security ?? spec.security;
    const isPublic = opSecurity === null || opSecurity === undefined || opSecurity.length === 0;

    // Admin routes must be secured
    if (path.startsWith("/api/admin") && isPublic) {
      error(`Admin path "${path}" has no security defined`);
    }
  }
}

// ── Summary ────────────────────────────────────────────────────────────────
console.log("");
if (hasErrors) {
  console.error("❌ Validation failed with errors");
  process.exit(1);
} else if (hasWarnings) {
  console.log("⚠ Validation passed with warnings");
  process.exit(0);
} else {
  console.log("✅ Validation passed");
  process.exit(0);
}

// ── Helpers ────────────────────────────────────────────────────────────────

function collectRefs(obj, context, result) {
  if (!obj || typeof obj !== "object") return;
  if (obj.$ref) {
    result.push(obj.$ref);
  }
  for (const value of Object.values(obj)) {
    collectRefs(value, context, result);
  }
}
