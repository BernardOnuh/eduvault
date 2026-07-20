import { NextResponse } from "next/server";
import { auditLog } from "./audit";
import { checkRateLimit } from "./rateLimit";
import { ValidationError } from "./validation";
import { captureException } from "@/lib/sentry";
import { runWithContext, currentTraceparent, currentCorrelationId } from "@/lib/telemetry/context";
import { withSpan } from "@/lib/telemetry/tracing";
import { incrementCounter, recordHistogram } from "@/lib/telemetry/metrics";

import { currentCorrelationId, currentTraceparent, runWithContext } from "@/lib/telemetry/context";
import { withSpan } from "@/lib/telemetry/tracing";
import { incrementCounter, recordHistogram } from "@/lib/telemetry/metrics";
import { PROBLEM_TYPES, problem } from "./problemResponse";

function clientKey(request) {
  const forwardedFor = request.headers.get("x-forwarded-for");
  return forwardedFor?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
}

/**
 * Deprecation registry.
 *
 * Routes nearing end-of-life register here with a sunset date so that
 * all responses include `Deprecation: true` and `Sunset: <HTTP-date>`.
 */
const DEPRECATED_ROUTES = new Map();

/**
 * Mark a route as deprecated.
 *
 * @param {string} route  — Route name used in `options.route`.
 * @param {string} sunset — ISO 8601 date when the route will be removed.
 * @param {string} [migration] — Suggested replacement route or doc link.
 */
export function deprecateRoute(route, sunset, migration) {
  DEPRECATED_ROUTES.set(route, { sunset, migration });
}

export async function withApiHardening(request, options, handler) {
  const route = options.route;
  const method = request.method || "GET";

  return runWithContext(
    {
      correlationId: request.headers.get("x-correlation-id") || undefined,
      traceparent: request.headers.get("traceparent") || undefined,
      route,
    },
    async () => {
      const rateLimit = checkRateLimit(`${route}:${method}:${clientKey(request)}`, options.rateLimit);

      if (!rateLimit.allowed) {
        auditLog({ event: "rate_limit_blocked", route, method, status: 429 });
        incrementCounter("http_requests_total", { route, method, outcome: "rate_limited" });
        return NextResponse.json(
          { error: "Too many requests", retryAfter: rateLimit.retryAfter },
          {
            status: 429,
            headers: { "x-correlation-id": currentCorrelationId() },
          }
        );
      }

      const startedAt = Date.now();

      try {
        const response = await withSpan("http.request", { route, method }, async (span) => {
          const result = await handler();
          span.setAttribute("http.status_code", result?.status || 200);
          return result;
        });

        recordHistogram("http_request_duration_ms", { route, method }, Date.now() - startedAt);
        incrementCounter("http_requests_total", { route, method, outcome: "success" });

        // Propagate correlation id back to the caller so it can be logged
        // client-side too, and carried forward if the caller calls another
        // EduVault service (acceptance criterion: crosses HTTP boundary).
        response.headers.set("x-correlation-id", currentCorrelationId());
        response.headers.set("traceparent", currentTraceparent());

        // API deprecation headers (Sunset pattern)
        const dep = DEPRECATED_ROUTES.get(route);
        if (dep) {
          response.headers.set("Deprecation", "true");
          response.headers.set("Sunset", dep.sunset);
          if (dep.migration) {
            response.headers.set("Link", `<${dep.migration}>; rel="deprecation"`);
          }
          incrementCounter("api_deprecation_hits_total", { route, method });
        }

        return response;
      } catch (error) {
        recordHistogram("http_request_duration_ms", { route, method }, Date.now() - startedAt);

        if (error instanceof ValidationError) {
          auditLog({ event: "validation_failed", route, method, status: 400, reason: error.message });
          incrementCounter("http_requests_total", { route, method, outcome: "validation_error" });

          const { body, status, headers } = problem({
            key: "validationError",
            detail: error.message,
            code: "VALIDATION_ERROR",
            errors: error.details?.field
              ? [{ path: `$.${error.details.field}`, message: error.message }]
              : undefined,
            correlationId: currentCorrelationId(),
          });
          const res = NextResponse.json(body, { status, headers });
          return res;
        }

        incrementCounter("http_requests_total", { route, method, outcome: "error" });
        captureException(error, { route, method, correlationId: currentCorrelationId() });
        throw error;
      }
    }
  );
}