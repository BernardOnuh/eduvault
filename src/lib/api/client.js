/**
 * Generated API client sourced from the OpenAPI spec.
 *
 * This client mirrors every operation defined in `docs/openapi.yaml`.
 * It is NOT auto-generated from a CLI (yet) — it is manually maintained
 * to stay in sync with the spec. Each method corresponds to an
 * `operationId` from the spec.
 *
 * When openapi-generator or orval is introduced, this file becomes the
 * generated output.  For now, it serves as a typed convenience layer
 * that can be verified against the spec by `openapi-validate.mjs`.
 *
 * Usage:
 * ```
 * import api from "@/lib/api/client";
 *
 * const materials = await api.listMyMaterials();
 * const created   = await api.createMaterial({ title: "…", storageKey: "…" });
 * ```
 */

const BASE_URL = typeof window !== "undefined" ? "" : process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000";

class ProblemError extends Error {
  constructor(problem) {
    super(problem.detail || problem.title || "API Error");
    this.name = "ProblemError";
    this.type = problem.type;
    this.title = problem.title;
    this.status = problem.status;
    this.code = problem.code;
    this.errors = problem.errors;
    this.problem = problem;
  }
}

function buildQuery(params) {
  if (!params) return "";
  const entries = Object.entries(params).filter(
    ([, v]) => v !== undefined && v !== null
  );
  if (entries.length === 0) return "";
  return "?" + new URLSearchParams(entries).toString();
}

async function request(method, path, { body, query, headers, formData } = {}) {
  const url = `${BASE_URL}${path}${buildQuery(query)}`;

  const opts = {
    method,
    credentials: "include",
    headers: {
      ...(formData ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
  };

  if (formData) {
    opts.body = formData;
  } else if (body !== undefined) {
    opts.body = JSON.stringify(body);
  }

  const res = await fetch(url, opts);

  // Handle non-JSON responses (CSV export, metrics, etc.)
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json") && !contentType.includes("text/csv")) {
    if (res.ok) {
      return { raw: true, data: await res.text(), headers: res.headers };
    }
    const text = await res.text();
    const err = new Error(text || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  if (contentType.includes("text/csv")) {
    return { raw: true, data: await res.text(), headers: res.headers };
  }

  const data = await res.json();

  if (!res.ok) {
    // RFC 7807 problem response
    if (data.type && data.title && data.status) {
      throw new ProblemError(data);
    }
    const err = new Error(data.detail || data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

// ────────────────────────────────────────────────────────────────────────────
// Auth
// ────────────────────────────────────────────────────────────────────────────

export async function issueAuthChallenge(address) {
  return request("GET", "/api/auth/challenge", {
    query: { address },
  });
}

export async function verifyAuthChallenge(body) {
  return request("POST", "/api/auth/verify", { body });
}

export async function refreshAuthToken() {
  return request("POST", "/api/auth/refresh");
}

export async function logout() {
  return request("POST", "/api/auth/logout");
}

// ────────────────────────────────────────────────────────────────────────────
// Health
// ────────────────────────────────────────────────────────────────────────────

export async function healthCheck() {
  return request("GET", "/api/health");
}

// ────────────────────────────────────────────────────────────────────────────
// Materials
// ────────────────────────────────────────────────────────────────────────────

export async function listMyMaterials() {
  return request("GET", "/api/materials");
}

export async function createMaterial(body) {
  return request("POST", "/api/materials", { body });
}

export async function updateMaterial(id, body) {
  return request("PUT", "/api/materials", { body, query: { id } });
}

export async function importMaterials(body) {
  return request("POST", "/api/materials/import", { body });
}

export async function checkMaterialReady(materialId) {
  return request("GET", "/api/ready", { query: { materialId } });
}

// ────────────────────────────────────────────────────────────────────────────
// Market
// ────────────────────────────────────────────────────────────────────────────

export async function browseMarketMaterials(params = {}) {
  return request("GET", "/api/market-materials", { query: params });
}

// ────────────────────────────────────────────────────────────────────────────
// Upload
// ────────────────────────────────────────────────────────────────────────────

export async function uploadMaterialFile(file) {
  const formData = new FormData();
  formData.append("file", file);
  return request("POST", "/api/upload", { formData });
}

// ────────────────────────────────────────────────────────────────────────────
// Purchase
// ────────────────────────────────────────────────────────────────────────────

export async function listPurchases(params = {}) {
  return request("GET", "/api/purchase", { query: params });
}

export async function recordPurchase(body) {
  return request("POST", "/api/purchase", { body });
}

export async function listTransactionHistory(params = {}) {
  return request("GET", "/api/transactions/history", { query: params });
}

// ────────────────────────────────────────────────────────────────────────────
// Checkout
// ────────────────────────────────────────────────────────────────────────────

export async function estimateCheckout(params = {}) {
  return request("GET", "/api/checkout/initiate", { query: params });
}

export async function initiateCheckout(body) {
  return request("POST", "/api/checkout/initiate", { body });
}

export async function verifyCheckoutAddress(body) {
  return request("POST", "/api/checkout/verify", { body });
}

export async function processRefund(body) {
  return request("POST", "/api/checkout/refund", { body });
}

export async function verifyPromoCode(body) {
  return request("POST", "/api/checkout/verify-promo", { body });
}

// ────────────────────────────────────────────────────────────────────────────
// Entitlements
// ────────────────────────────────────────────────────────────────────────────

export async function listEntitlements() {
  return request("GET", "/api/entitlements");
}

// ────────────────────────────────────────────────────────────────────────────
// Download
// ────────────────────────────────────────────────────────────────────────────

export async function getDownloadUrl(materialId, buyerAddress) {
  return request("GET", "/api/download", {
    query: { materialId, buyerAddress },
  });
}

// ────────────────────────────────────────────────────────────────────────────
// Profile
// ────────────────────────────────────────────────────────────────────────────

export async function getProfile() {
  return request("GET", "/api/profile");
}

export async function updateProfile(body) {
  return request("PATCH", "/api/profile", { body });
}

// ────────────────────────────────────────────────────────────────────────────
// Collections
// ────────────────────────────────────────────────────────────────────────────

export async function listCollections() {
  return request("GET", "/api/collections");
}

export async function createCollection(body) {
  return request("POST", "/api/collections", { body });
}

// ────────────────────────────────────────────────────────────────────────────
// Creator Dashboard
// ────────────────────────────────────────────────────────────────────────────

export async function listCreatorMaterials(params = {}) {
  return request("GET", "/api/creator/materials", { query: params });
}

export async function getCreatorAnalytics(params = {}) {
  return request("GET", "/api/creator/analytics", { query: params });
}

export async function exportCreatorAnalytics() {
  return request("GET", "/api/creator/analytics/export");
}

// ────────────────────────────────────────────────────────────────────────────
// Reviews
// ────────────────────────────────────────────────────────────────────────────

export async function publishReview(body) {
  return request("POST", "/api/reviews/publish", { body });
}

export async function reportReview(body) {
  return request("POST", "/api/reviews/report", { body });
}

export async function listReviewReports() {
  return request("GET", "/api/reviews/report");
}

// ────────────────────────────────────────────────────────────────────────────
// Progress
// ────────────────────────────────────────────────────────────────────────────

export async function listProgress() {
  return request("GET", "/api/progress");
}

export async function markProgress(materialId) {
  return request("POST", "/api/progress", { body: { materialId } });
}

// ────────────────────────────────────────────────────────────────────────────
// Saved Materials
// ────────────────────────────────────────────────────────────────────────────

export async function listSavedMaterials() {
  return request("GET", "/api/saved-materials");
}

export async function saveMaterial(materialId) {
  return request("POST", "/api/saved-materials", { body: { materialId } });
}

// ────────────────────────────────────────────────────────────────────────────
// Purchased Materials
// ────────────────────────────────────────────────────────────────────────────

export async function listPurchasedMaterials() {
  return request("GET", "/api/purchased-materials");
}

// ────────────────────────────────────────────────────────────────────────────
// Subjects
// ────────────────────────────────────────────────────────────────────────────

export async function listSubjects() {
  return request("GET", "/api/subjects");
}

// ────────────────────────────────────────────────────────────────────────────
// Workflows
// ────────────────────────────────────────────────────────────────────────────

export async function listWorkflows() {
  return request("GET", "/api/workflows");
}

// ────────────────────────────────────────────────────────────────────────────
// Verification
// ────────────────────────────────────────────────────────────────────────────

export async function getStudentVerificationStatus() {
  return request("GET", "/api/verification/student");
}

export async function submitStudentVerification(formData) {
  return request("POST", "/api/verification/student", { formData });
}

// ────────────────────────────────────────────────────────────────────────────
// Indexer
// ────────────────────────────────────────────────────────────────────────────

export async function getIndexerStatus() {
  return request("GET", "/api/indexer");
}

// ────────────────────────────────────────────────────────────────────────────
// Admin
// ────────────────────────────────────────────────────────────────────────────

export async function adminApproveRefund(refundId) {
  return request("POST", "/api/admin/refunds/approve", {
    body: { refundId },
  });
}

export async function adminUserSuspend(userId, action, reason) {
  return request("POST", "/api/admin/users/suspend", {
    body: { userId, action, reason },
  });
}

export async function adminListVerifications() {
  return request("GET", "/api/admin/verification");
}

export async function adminProcessVerification(applicationId, action) {
  return request("POST", "/api/admin/verification", {
    body: { applicationId, action },
  });
}

export async function adminListDisputes() {
  return request("GET", "/api/admin/disputes");
}

export async function adminUpdateDispute(disputeId, status, resolution) {
  return request("PATCH", "/api/admin/disputes", {
    body: { disputeId, status, resolution },
  });
}

// ────────────────────────────────────────────────────────────────────────────
// Convenience re-exports for the legacy apiClient wrapper
// ────────────────────────────────────────────────────────────────────────────

export { ProblemError };
export default {
  issueAuthChallenge,
  verifyAuthChallenge,
  refreshAuthToken,
  logout,
  healthCheck,
  listMyMaterials,
  createMaterial,
  updateMaterial,
  importMaterials,
  checkMaterialReady,
  browseMarketMaterials,
  uploadMaterialFile,
  listPurchases,
  recordPurchase,
  listTransactionHistory,
  estimateCheckout,
  initiateCheckout,
  verifyCheckoutAddress,
  processRefund,
  verifyPromoCode,
  listEntitlements,
  getDownloadUrl,
  getProfile,
  updateProfile,
  listCollections,
  createCollection,
  listCreatorMaterials,
  getCreatorAnalytics,
  exportCreatorAnalytics,
  publishReview,
  reportReview,
  listReviewReports,
  listProgress,
  markProgress,
  listSavedMaterials,
  saveMaterial,
  listPurchasedMaterials,
  listSubjects,
  listWorkflows,
  getStudentVerificationStatus,
  submitStudentVerification,
  getIndexerStatus,
  adminApproveRefund,
  adminUserSuspend,
  adminListVerifications,
  adminProcessVerification,
  adminListDisputes,
  adminUpdateDispute,
};
