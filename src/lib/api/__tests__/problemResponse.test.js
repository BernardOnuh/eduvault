import { describe, it, expect } from "vitest";
import { toProblemResponse, problem, PROBLEM_TYPES, PROBLEM_TYPE_BASE } from "../problemResponse";

describe("toProblemResponse", () => {
  it("returns a valid RFC 7807 body with required fields", () => {
    const result = toProblemResponse({
      type: PROBLEM_TYPES.validationError.type,
      title: PROBLEM_TYPES.validationError.title,
      status: 422,
    });
    expect(result).toEqual({
      type: `${PROBLEM_TYPE_BASE}/validation-error`,
      title: "Validation Error",
      status: 422,
    });
  });

  it("includes optional fields when provided", () => {
    const result = toProblemResponse({
      type: PROBLEM_TYPES.badRequest.type,
      title: PROBLEM_TYPES.badRequest.title,
      status: 400,
      detail: "Material title is required",
      instance: "/api/materials",
      code: "MISSING_TITLE",
      errors: [{ path: "$.title", message: "Field is required" }],
      extra: { requestId: "abc-123" },
    });
    expect(result.detail).toBe("Material title is required");
    expect(result.instance).toBe("/api/materials");
    expect(result.code).toBe("MISSING_TITLE");
    expect(result.errors).toHaveLength(1);
    expect(result.requestId).toBe("abc-123");
  });

  it("omits optional fields when not provided", () => {
    const result = toProblemResponse({
      type: PROBLEM_TYPES.notFound.type,
      title: PROBLEM_TYPES.notFound.title,
      status: 404,
    });
    expect(result.detail).toBeUndefined();
    expect(result.instance).toBeUndefined();
    expect(result.errors).toBeUndefined();
  });
});

describe("problem", () => {
  it("returns body, status, and headers for a known key", () => {
    const { body, status, headers } = problem({ key: "notFound" });
    expect(status).toBe(404);
    expect(body.type).toBe(`${PROBLEM_TYPE_BASE}/not-found`);
    expect(body.title).toBe("Not Found");
    expect(headers).toEqual({});
  });

  it("includes correlationId in headers when provided", () => {
    const { headers } = problem({
      key: "unauthorized",
      correlationId: "abc-123",
    });
    expect(headers["x-correlation-id"]).toBe("abc-123");
  });

  it("passes detail, code, and errors through", () => {
    const { body } = problem({
      key: "validationError",
      detail: "Invalid email",
      code: "INVALID_EMAIL",
      errors: [{ path: "$.email", message: "Must be a valid email" }],
    });
    expect(body.detail).toBe("Invalid email");
    expect(body.code).toBe("INVALID_EMAIL");
    expect(body.errors).toHaveLength(1);
  });

  it("throws for unknown key", () => {
    expect(() => problem({ key: "unknown_key" })).toThrow();
  });
});

describe("PROBLEM_TYPES", () => {
  it("every entry has type, title, and httpStatus", () => {
    for (const [key, entry] of Object.entries(PROBLEM_TYPES)) {
      expect(entry.type).toContain("/problems/");
      expect(entry.title).toBeTruthy();
      expect(typeof entry.httpStatus).toBe("number");
    }
  });

  it("has all common HTTP error codes", () => {
    const statuses = Object.values(PROBLEM_TYPES).map((e) => e.httpStatus);
    expect(statuses).toContain(400);
    expect(statuses).toContain(401);
    expect(statuses).toContain(403);
    expect(statuses).toContain(404);
    expect(statuses).toContain(409);
    expect(statuses).toContain(422);
    expect(statuses).toContain(429);
    expect(statuses).toContain(500);
    expect(statuses).toContain(503);
  });
});
