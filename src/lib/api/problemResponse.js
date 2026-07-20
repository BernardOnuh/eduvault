/**
 * RFC 7807 Problem Details for HTTP APIs
 *
 * Every error response SHOULD use `toProblemResponse()` to produce a
 * machine-readable body that is also human-friendly.  The format follows
 * https://tools.ietf.org/html/rfc7807.
 *
 * Non-2xx handlers in this codebase should call `toProblemResponse()` and
 * return `NextResponse.json(problem, { status, headers })` instead of
 * ad-hoc `{ error: … }` shapes so that clients have a single contract
 * to parse.
 */

export const PROBLEM_TYPE_BASE = "https://api.eduvault.app/problems";

/**
 * Well-known problem types shared across routes.
 *
 * Each entry maps a short camelCase key to the URI fragment and a
 * human-readable title.  Custom problem types can be registered here.
 */
export const PROBLEM_TYPES = {
  badRequest: {
    type: `${PROBLEM_TYPE_BASE}/bad-request`,
    title: "Bad Request",
    httpStatus: 400,
  },
  validationError: {
    type: `${PROBLEM_TYPE_BASE}/validation-error`,
    title: "Validation Error",
    httpStatus: 422,
  },
  unauthorized: {
    type: `${PROBLEM_TYPE_BASE}/unauthorized`,
    title: "Unauthorized",
    httpStatus: 401,
  },
  forbidden: {
    type: `${PROBLEM_TYPE_BASE}/forbidden`,
    title: "Forbidden",
    httpStatus: 403,
  },
  notFound: {
    type: `${PROBLEM_TYPE_BASE}/not-found`,
    title: "Not Found",
    httpStatus: 404,
  },
  conflict: {
    type: `${PROBLEM_TYPE_BASE}/conflict`,
    title: "Conflict",
    httpStatus: 409,
  },
  rateLimited: {
    type: `${PROBLEM_TYPE_BASE}/rate-limited`,
    title: "Too Many Requests",
    httpStatus: 429,
  },
  internal: {
    type: `${PROBLEM_TYPE_BASE}/internal-error`,
    title: "Internal Server Error",
    httpStatus: 500,
  },
  serviceUnavailable: {
    type: `${PROBLEM_TYPE_BASE}/service-unavailable`,
    title: "Service Unavailable",
    httpStatus: 503,
  },
  deprecated: {
    type: `${PROBLEM_TYPE_BASE}/deprecated`,
    title: "Deprecated Endpoint",
    httpStatus: 410,
  },
};

/**
 * Build an RFC 7807 problem response object.
 *
 * @param {object} options
 * @param {string}          options.type       — URI identifying the problem type.
 * @param {string}          options.title      — Short human-readable summary.
 * @param {number}          options.status     — HTTP status code.
 * @param {string}          [options.detail]   — Human-readable explanation.
 * @param {string}          [options.instance] — URI identifying the specific occurrence.
 * @param {string}          [options.code]     — Machine-readable error code (e.g. "INVALID_PRICE").
 * @param {Array<object>}   [options.errors]   — Per-field validation errors.
 * @param {Record<string,*>}[options.extra]    — Additional extensions.
 * @returns {object} RFC 7807 body.
 */
export function toProblemResponse({
  type,
  title,
  status,
  detail,
  instance,
  code,
  errors,
  extra,
}) {
  const body = {
    type,
    title,
    status,
    ...(detail && { detail }),
    ...(instance && { instance }),
    ...(code && { code }),
    ...(errors && { errors }),
    ...extra,
  };
  return body;
}

/**
 * Convenience wrapper that returns `{ body, status, headers }` for a
 * well-known problem type + optional customizations.
 */
export function problem({
  key = "badRequest",
  detail,
  instance,
  code,
  errors,
  extra,
  correlationId,
}) {
  const def = PROBLEM_TYPES[key];
  if (!def) throw new Error(`Unknown problem key: ${key}`);

  const body = toProblemResponse({
    type: def.type,
    title: def.title,
    status: def.httpStatus,
    detail,
    instance,
    code,
    errors,
    extra,
  });

  const headers = {};
  if (correlationId) headers["x-correlation-id"] = correlationId;

  return { body, status: def.httpStatus, headers };
}
