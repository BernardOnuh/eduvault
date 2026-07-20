/**
 * Legacy fetch wrapper — delegates to the typed client from client.js.
 *
 * Existing code that uses `import { apiClient } from "@/lib/api/apiClient"`
 * continues to work.  New code should import the typed methods from
 * `@/lib/api/client` instead.
 *
 * @deprecated Use `import api from "@/lib/api/client"` for typed methods.
 */

import * as typedClient from "./client";

/**
 * @deprecated Use typed methods from `@/lib/api/client`.
 */
export async function apiClient(endpoint, { body, ...customConfig } = {}) {
  const headers = { "Content-Type": "application/json" };

  const config = {
    method: body ? "POST" : "GET",
    ...customConfig,
    headers: {
      ...headers,
      ...customConfig.headers,
    },
  };

  // Remove Content-Type if explicitly set to undefined (e.g. for FormData)
  if (config.headers["Content-Type"] === undefined) {
    delete config.headers["Content-Type"];
  }

  if (body) {
    config.body = body instanceof FormData ? body : JSON.stringify(body);
  }

  try {
    const response = await fetch(endpoint, config);

    // Handle successful responses
    if (response.ok) {
      // Check if response is empty
      const contentType = response.headers.get("content-type");
      if (contentType && contentType.includes("application/json")) {
        return await response.json();
      }
      return await response.text();
    }

    // Handle specific error statuses
    if (response.status === 401) {
      console.warn("API Unauthorized: Possible session expiry");
    }

    let errorData;
    try {
      errorData = await response.json();
    } catch (e) {
      errorData = { error: "Unknown server error" };
    }

    const error = new Error(errorData.error || `HTTP error! status: ${response.status}`);
    error.status = response.status;
    error.data = errorData;

    console.error(`API Error [${response.status}] at ${endpoint}:`, error.message);
    throw error;
  } catch (err) {
    if (err.status) throw err;

    const wrappedError = new Error(err.message || "Network request failed");
    console.error(`API Network Error at ${endpoint}:`, wrappedError.message);
    throw wrappedError;
  }
}

// Re-export typed client for convenience
export const {
  ProblemError,
  listMyMaterials,
  createMaterial,
  updateMaterial,
  importMaterials,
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
  healthCheck,
  issueAuthChallenge,
  verifyAuthChallenge,
  refreshAuthToken,
  logout,
  adminApproveRefund,
  adminUserSuspend,
  adminListVerifications,
  adminProcessVerification,
  adminListDisputes,
  adminUpdateDispute,
} = typedClient;
