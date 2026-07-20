/**
 * Schema Versioning for Workflow and Outbox Payloads
 *
 * Background workers (workflowWorker, outboxWorker) process records that
 * may be hours or days old.  As we evolve the schema of `payload` and
 * `metadata` fields, older records need to be *upcast* to the current
 * schema before they reach handler code.
 *
 * Each payload type has a *version* field (integer, starts at 1) and a
 * registry of upcast functions.  When a record is loaded, we apply all
 * upcasts between its stored version and the current version.
 *
 * Usage:
 * ```
 * import { upcast } from "@/lib/backend/schemaVersioning";
 *
 * const payload = upcast("workflow.material_registration", storedPayload);
 * ```
 */

const REGISTRY = new Map();

/**
 * Register an upcast function for a payload type and source version.
 *
 * @param {string}   type      — Dot-separated type, e.g. `"workflow.material_registration"`
 * @param {number}   from      — Source version (applied when stored version === `from`)
 * @param {number}   to        — Target version after this upcast
 * @param {Function} fn        — `(payload) => payload`
 */
export function registerUpcast(type, from, to, fn) {
  const key = `${type}:${from}->${to}`;
  if (REGISTRY.has(key)) {
    throw new Error(`Duplicate upcast: ${key}`);
  }
  REGISTRY.set(key, { type, from, to, fn });
}

/**
 * Determine the current (latest) version for a payload type.
 *
 * @param {string} type
 * @returns {number}
 */
export function currentVersion(type) {
  let version = 1;
  for (const [, entry] of REGISTRY) {
    if (entry.type === type && entry.to > version) {
      version = entry.to;
    }
  }
  return version;
}

/**
 * Upcast a stored payload to the current schema version.
 *
 * @param {string}  type     — Payload type identifier.
 * @param {object}  payload  — Raw stored payload (must have a `schemaVersion` field).
 * @returns {object} Upcasted payload.
 */
export function upcast(type, payload) {
  let version = payload?.schemaVersion ?? 1;
  let result = { ...payload };

  // Apply upcasts sequentially until we reach the current version
  let applied = 0;
  const maxIter = 100; // safety limit
  while (applied < maxIter) {
    let progressed = false;
    for (const [, entry] of REGISTRY) {
      if (entry.type === type && entry.from === version) {
        result = entry.fn(result);
        version = entry.to;
        progressed = true;
        break;
      }
    }
    if (!progressed) break;
    applied++;
  }

  result.schemaVersion = currentVersion(type);
  return result;
}

/**
 * Stamp the current schema version onto a payload before storing.
 *
 * @param {string} type
 * @param {object} payload
 * @returns {object}
 */
export function stampSchemaVersion(type, payload) {
  return {
    ...payload,
    schemaVersion: currentVersion(type),
  };
}

// ---------------------------------------------------------------------------
// Built-in upcasts
// ---------------------------------------------------------------------------
// When you change a workflow or outbox payload structure, add a new upcast
// here.  Example:
//
// registerUpcast("workflow.material_registration", 1, 2, (payload) => ({
//   ...payload,
//   // In version 2 we added `metadata.source` and renamed `txHash` → `transactionHash`
//   transactionHash: payload.txHash ?? payload.transactionHash,
//   metadata: {
//     ...payload.metadata,
//     source: payload.metadata?.source ?? "unknown",
//   },
// }));
//
// registerUpcast("outbox.grant_entitlement", 1, 2, (payload) => ({
//   ...payload,
//   retryPolicy: payload.retryPolicy ?? { maxRetries: 5, backoffMs: 1000 },
// }));
