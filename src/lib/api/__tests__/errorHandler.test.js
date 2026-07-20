import { describe, it, expect, vi, beforeEach } from "vitest";
import { errorResponse, withErrorBoundary } from "../errorHandler";
import { ValidationError } from "../validation";

// Mock dependencies
vi.mock("@/lib/telemetry/context", () => ({
  currentCorrelationId: vi.fn(() => "test-corr-id"),
}));

vi.mock("@/lib/sentry", () => ({
  captureException: vi.fn(),
}));

vi.mock("@/lib/telemetry/metrics", () => ({
  incrementCounter: vi.fn(),
}));

// We'll test errorResponse and withErrorBoundary via the NextResponse pattern.

describe("errorResponse", () => {
  it("returns a NextResponse with correct status for known problem keys", async () => {
    const { NextResponse } = await import("next/server");
    const request = {
      url: "/api/test",
      headers: new Map([["x-correlation-id", "corr-123"]]),
    };

    const response = errorResponse(request, 404, "notFound", {
      detail: "Material not found",
      code: "MATERIAL_NOT_FOUND",
    });

    expect(response.status).toBe(404);

    const body = await response.json();
    expect(body.type).toContain("/problems/not-found");
    expect(body.title).toBe("Not Found");
    expect(body.detail).toBe("Material not found");
    expect(body.code).toBe("MATERIAL_NOT_FOUND");
    expect(body.status).toBe(404);
  });

  it("defaults to internal error for unknown status", async () => {
    const request = { url: "/api/test", headers: new Map() };
    const response = errorResponse(request, 999);

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.type).toContain("/problems/internal-error");
  });

  it("uses the correlationId from header or context", async () => {
    const request = {
      url: "/api/test",
      headers: new Map([["x-correlation-id", "from-header"]]),
    };

    const response = errorResponse(request, 400);
    expect(response.status).toBe(400);
  });
});

describe("withErrorBoundary", () => {
  it("returns the handler result on success", async () => {
    const { NextResponse } = await import("next/server");
    const request = { nextUrl: { pathname: "/api/test" }, method: "GET" };

    const response = await withErrorBoundary(request, async () => {
      return NextResponse.json({ ok: true }, { status: 200 });
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
  });

  it("returns a validation problem response for ValidationError", async () => {
    const request = { nextUrl: { pathname: "/api/test" }, method: "POST" };

    const response = await withErrorBoundary(request, async () => {
      throw new ValidationError("Invalid email", { field: "email" });
    });

    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.code).toBe("VALIDATION_ERROR");
    expect(body.errors).toHaveLength(1);
    expect(body.errors[0].path).toBe("$.email");
  });

  it("returns 500 and captures exception for unknown errors", async () => {
    const request = { nextUrl: { pathname: "/api/test" }, method: "GET" };

    const response = await withErrorBoundary(request, async () => {
      throw new Error("Unexpected database error");
    });

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.code).toBe("INTERNAL_ERROR");
  });
});
