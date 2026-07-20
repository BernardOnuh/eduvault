/**
 * Unified error handler that produces RFC 7807 problem responses.
 *
 * Replace ad-hoc `{ error: "message" }` returns with:
 *   ```
 *   return errorResponse(request, 400, "badRequest", { detail: "…", code: "…" });
 *   ```
 *
 * Every route handler that used to `return NextResponse.json({ error: … }, …)`
 * can migrate to this helper for consistent machine-readable errors.
 */

import { NextResponse } from "next/server";
import { problem } from "./problemResponse";
import { ValidationError } from "./validation";
import { currentCorrelationId } from "@/lib/telemetry/context";
import { captureException } from "@/lib/sentry";
import { incrementCounter } from "@/lib/telemetry/metrics";

const PROBLEM_KEY_BY_STATUS = {
  400: "badRequest",
  401: "unauthorized",
  403: "forbidden",
  404: "notFound",
  409: "conflict",
  422: "validationError",
  429: "rateLimited",
  500: "internal",
  503: "serviceUnavailable",
};

/**
 * Return a standard problem-detail response.
 *
 * @param {import("next/server").NextRequest} request
 * @param {number}  status  - HTTP status code.
 * @param {string}  [key]   - PROBLEM_TYPES key (auto-derived from status if omitted).
 * @param {object}  [opts]
 * @param {string}  [opts.detail]
 * @param {string}  [opts.code]
 * @param {Array}   [opts.errors]
 * @param {object}  [opts.extra]
 * @returns {NextResponse}
 */
export function errorResponse(request, status, key, opts = {}) {
  const correlationId =
    request?.headers?.get?.("x-correlation-id") || currentCorrelationId();
  const resolvedKey = key || PROBLEM_KEY_BY_STATUS[status] || "internal";

  const { body, headers } = problem({
    key: resolvedKey,
    detail: opts.detail,
    code: opts.code,
    errors: opts.errors,
    extra: opts.extra,
    instance: request?.url,
    correlationId,
  });

  return NextResponse.json(body, { status, headers });
}

/**
 * Route-level error boundary.
 *
 * Wrap the inner handler with this so that any thrown error produces a
 * consistent problem response instead of a raw 500.
 *
 * Usage:
 * ```
 * export async function POST(request) {
 *   return withErrorBoundary(request, async () => {
 *     // … handler logic …
 *   });
 * }
 * ```
 *
 * @param {import("next/server").NextRequest} request
 * @param {() => Promise<NextResponse>} handler
 * @param {object} [options]
 * @param {string} [options.route]
 * @param {boolean} [options.captureExceptions=true]
 * @returns {Promise<NextResponse>}
 */
export async function withErrorBoundary(request, handler, options = {}) {
  const route = options.route || request.nextUrl?.pathname || "unknown";
  const method = request.method || "GET";

  try {
    return await handler();
  } catch (err) {
    if (err instanceof ValidationError) {
      incrementCounter("http_requests_total", {
        route,
        method,
        outcome: "validation_error",
      });
      return errorResponse(request, 422, "validationError", {
        detail: err.message,
        code: err.code || "VALIDATION_ERROR",
        errors:
          err.details && Object.keys(err.details).length > 0
            ? [{ path: err.details.field, message: err.message }]
            : undefined,
      });
    }

    if (options.captureExceptions !== false) {
      captureException(err, { route, method });
    }

    incrementCounter("http_requests_total", { route, method, outcome: "error" });

    return errorResponse(request, 500, "internal", {
      detail:
        process.env.NODE_ENV === "development"
          ? err.message
          : "An unexpected error occurred",
      code: "INTERNAL_ERROR",
    });
  }
}
