/**
 * Runtime boundary validation using JSON Schema.
 *
 * Instead of ad-hoc per-route checks, each route declares a JSON Schema
 * fragment (convention: a `schema` export or an inline object) and this
 * middleware validates the incoming body / query / params against it.
 *
 * Schemas are kept *alongside* the OpenAPI spec; you can either:
 *   a) Duplicate the relevant fragment here (simpler, no build step), or
 *   b) Compile the OpenAPI spec at build time and extract path-level schemas.
 *
 * This module implements option (a) — lightweight, no extra deps.
 */

import { problem } from "./problemResponse";
import { currentCorrelationId } from "@/lib/telemetry/context";

/**
 * Validate `data` against a JSON Schema fragment.
 *
 * Because we avoid pulling in a heavy JSON Schema library like `ajv` for
 * a single purpose, this is a **minimal** validator that covers the
 * patterns we actually use:
 *   - required
 *   - type (string, number, integer, boolean, array, object)
 *   - minLength / maxLength
 *   - minimum / maximum
 *   - enum
 *   - pattern (regex)
 *   - items (array item type)
 *   - properties (nested object validation)
 *
 * Complex schemas (allOf, oneOf, if/then, etc.) fall through — if you
 * need those, add `ajv` and swap this out.
 *
 * @param {unknown}  data   - Value to validate.
 * @param {object}   schema - JSON Schema fragment.
 * @param {string}   [path = "$"] - JSON path for error reporting.
 * @returns {Array<{ path: string, message: string }>}
 */
export function validateAgainstSchema(data, schema, path = "$") {
  const errors = [];

  if (!schema || typeof schema !== "object") return errors;

  // --- null / undefined ---
  if (data === null || data === undefined) {
    if (schema.nullable) return errors;
    if (schema.type === "null") return errors;
    errors.push({ path, message: "Value is required" });
    return errors;
  }

  // --- type check ---
  if (schema.type) {
    const expected = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = typeOf(data);
    if (!expected.includes(actual) && !expected.includes(typeOf(data))) {
      errors.push({
        path,
        message: `Expected type ${expected.join(" | ")} but got ${actual}`,
      });
      return errors; // further checks don't make sense
    }
  }

  // --- string checks ---
  if (typeof data === "string") {
    if (schema.minLength != null && data.length < schema.minLength) {
      errors.push({
        path,
        message: `Must be at least ${schema.minLength} characters`,
      });
    }
    if (schema.maxLength != null && data.length > schema.maxLength) {
      errors.push({
        path,
        message: `Must be at most ${schema.maxLength} characters`,
      });
    }
    if (schema.pattern) {
      const re = new RegExp(schema.pattern);
      if (!re.test(data)) {
        errors.push({
          path,
          message: `Does not match pattern ${schema.pattern}`,
        });
      }
    }
    if (schema.enum && !schema.enum.includes(data)) {
      errors.push({
        path,
        message: `Must be one of: ${schema.enum.join(", ")}`,
      });
    }
    if (schema.format === "uri" || schema.format === "uri-reference") {
      try {
        new URL(data);
      } catch {
        errors.push({ path, message: `Must be a valid URI` });
      }
    }
    if (schema.format === "date-time") {
      if (Number.isNaN(Date.parse(data))) {
        errors.push({ path, message: "Must be a valid ISO 8601 date-time" });
      }
    }
    if (schema.format === "email") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data)) {
        errors.push({ path, message: "Must be a valid email address" });
      }
    }
  }

  // --- number checks ---
  if (typeof data === "number") {
    if (schema.minimum != null && data < schema.minimum) {
      errors.push({ path, message: `Must be >= ${schema.minimum}` });
    }
    if (schema.maximum != null && data > schema.maximum) {
      errors.push({ path, message: `Must be <= ${schema.maximum}` });
    }
    if (schema.type === "integer" && !Number.isInteger(data)) {
      errors.push({ path, message: "Must be an integer" });
    }
    if (schema.enum && !schema.enum.includes(data)) {
      errors.push({
        path,
        message: `Must be one of: ${schema.enum.join(", ")}`,
      });
    }
  }

  // --- array checks ---
  if (Array.isArray(data)) {
    if (schema.minItems != null && data.length < schema.minItems) {
      errors.push({ path, message: `Must have at least ${schema.minItems} items` });
    }
    if (schema.maxItems != null && data.length > schema.maxItems) {
      errors.push({ path, message: `Must have at most ${schema.maxItems} items` });
    }
    if (schema.items) {
      data.forEach((item, i) => {
        const itemErrors = validateAgainstSchema(item, schema.items, `${path}[${i}]`);
        errors.push(...itemErrors);
      });
    }
  }

  // --- object checks ---
  if (data && typeof data === "object" && !Array.isArray(data)) {
    if (schema.required) {
      for (const key of schema.required) {
        if (data[key] === undefined || data[key] === null) {
          errors.push({
            path: `${path}.${key}`,
            message: `Missing required field: ${key}`,
          });
        }
      }
    }

    if (schema.properties) {
      for (const [key, propSchema] of Object.entries(schema.properties)) {
        if (data[key] !== undefined) {
          const propErrors = validateAgainstSchema(data[key], propSchema, `${path}.${key}`);
          errors.push(...propErrors);
        }
      }
    }

    if (schema.additionalProperties === false && schema.properties) {
      const allowed = new Set(Object.keys(schema.properties));
      for (const key of Object.keys(data)) {
        if (!allowed.has(key)) {
          errors.push({
            path: `${path}.${key}`,
            message: `Unexpected field: ${key}`,
          });
        }
      }
    }
  }

  return errors;
}

function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

/**
 * Higher-order function that returns a middleware-style validator for
 * a given Request body schema.
 *
 * Usage in a route:
 * ```
 * const validateCreateMaterial = createValidator(materialInputSchema);
 *
 * export async function POST(request) {
 *   return withApiHardening(request, …, async () => {
 *     const body = await request.json();
 *     const failure = validateCreateMaterial(body);
 *     if (failure) return failure;
 *     …
 *   });
 * }
 * ```
 *
 * @param {object} schema — JSON Schema for the request body.
 * @returns {(body: unknown) => NextResponse | null}
 */
export function createValidator(schema) {
  return (body) => {
    const errors = validateAgainstSchema(body, schema);
    if (errors.length === 0) return null;

    const correlationId = currentCorrelationId();
    const { body: problemBody, status, headers } = problem({
      key: "validationError",
      detail: "Request body failed schema validation",
      code: "SCHEMA_VALIDATION_FAILED",
      errors,
      correlationId,
    });

    const { NextResponse } = require("next/server");
    return NextResponse.json(problemBody, { status, headers });
  };
}
