import { Horizon } from "@stellar/stellar-sdk";
import { isMainnet } from "@/lib/config/chain";
import logger from "@/lib/logger";
import { getRpcClient } from "./rpcClient";

const DEFAULT_FEE_STATS = {
  fee_charged: {
    min: "100", p10: "100", p20: "100", p30: "100",
    p50: "100", p60: "100", p70: "100", p80: "100",
    p90: "100", p95: "100", p99: "100", max: "100",
  },
};

const KNOWN_USDC_ISSUERS = {
  testnet: "GBBD47IF6LWK7P7MDEVSCWRZDPOVPOFWLYERWFBN4JSE3OUQTISLV5EX",
  mainnet: "GA5ZSEJYB37JDD5G3LYVYF77RD7QFGHSXPJNKXJFUMIVYQ33HE6IGM4Y",
};

function buildServer(url) {
  return new Horizon.Server(url, { allowHttp: url.startsWith("http://") });
}

export function getConfiguredEndpoints() {
  const client = getRpcClient();
  return [...client.horizonUrls];
}

export async function loadAccount(publicKey) {
  if (!publicKey || typeof publicKey !== "string") {
    throw new TypeError("A valid Stellar public key is required.");
  }
  const client = getRpcClient();
  const res = await client.getAccount(publicKey.trim());
  const server = buildServer(publicKey.trim());
  return server.loadAccount(publicKey.trim());
}

export async function submitTransaction(transaction, txHash) {
  if (!transaction) {
    throw new TypeError("A signed Stellar transaction is required.");
  }
  const client = getRpcClient();
  const envelope = transaction.toEnvelope ? transaction.toEnvelope().toXDR("base64") : null;
  if (envelope) {
    return client.submitTransaction(envelope, txHash);
  }
  const server = buildServer(client.horizonUrls[0]);
  return server.submitTransaction(transaction);
}

export async function fetchFeeStats() {
  const client = getRpcClient();
  const res = await client.getFeeStats();
  return buildServer(client.horizonUrls[0]).feeStats();
}

export async function getFeeStats() {
  try {
    return await fetchFeeStats();
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : String(error) },
      "Unable to fetch Stellar fee statistics; using defaults",
    );
    return DEFAULT_FEE_STATS;
  }
}

export function calculateOptimalFees(feeStats) {
  const p10 = Number.parseInt(feeStats?.fee_charged?.p10 || "100", 10);
  const p50 = Number.parseInt(feeStats?.fee_charged?.p50 || "100", 10);
  const p95 = Number.parseInt(feeStats?.fee_charged?.p95 || "100", 10);
  return {
    low: String(Math.max(100, Number.isFinite(p10) ? p10 : 100)),
    medium: String(Math.max(100, Number.isFinite(p50) ? p50 : 100)),
    high: String(Math.max(100, Number.isFinite(p95) ? p95 : 100)),
  };
}

export async function getDynamicBaseFee(tier = "medium") {
  const feeStats = await getFeeStats();
  const optimalFees = calculateOptimalFees(feeStats);
  return optimalFees[tier] || optimalFees.medium;
}

export async function checkBuyerTrustline(publicKey, assetCode, issuerAddress) {
  if (!publicKey || typeof publicKey !== "string") {
    throw new TypeError("A Stellar public key is required.");
  }
  if (!assetCode || typeof assetCode !== "string") {
    throw new TypeError("An asset code is required.");
  }

  const normalizedAssetCode = assetCode.trim().toUpperCase();
  const issuer = issuerAddress?.trim() ||
    process.env.NEXT_PUBLIC_USDC_ISSUER?.trim() ||
    KNOWN_USDC_ISSUERS[isMainnet ? "mainnet" : "testnet"];

  const account = await loadAccount(publicKey.trim());
  const trustline = account.balances.find(
    (balance) =>
      balance.asset_type !== "native" &&
      balance.asset_code === normalizedAssetCode &&
      balance.asset_issuer === issuer,
  );

  if (!trustline) {
    logger.info({ publicKey, assetCode: normalizedAssetCode, issuer }, "Buyer is missing the required asset trustline");
    return {
      hasTrustline: false,
      issuer,
      instructions: {
        message: `Your wallet does not have an active trustline for ${normalizedAssetCode}.`,
        steps: [
          `Open your Stellar wallet and add ${normalizedAssetCode} issued by ${issuer}.`,
          "Confirm the issuer address before authorizing the asset.",
          `Network tool: ${isMainnet ? "https://accountviewer.stellar.org/" : "https://laboratory.stellar.org/"}`,
        ],
      },
    };
  }

  return { hasTrustline: true, balance: trustline.balance, issuer };
}

export async function validateEndpoints() {
  const client = getRpcClient();
  return client.validateEndpoints();
}

export async function drainEndpoint(url) {
  const client = getRpcClient();
  client.drainEndpoint(url);
}

export async function undrainEndpoint(url) {
  const client = getRpcClient();
  client.undrainEndpoint(url);
}

export function getRpcMetrics() {
  const client = getRpcClient();
  return client.getMetrics();
}

export async function testFailover(kind = "horizon") {
  const client = getRpcClient();
  return client.testFailover(kind);
}

export async function checkLedgerConsistency(minAgreement) {
  const client = getRpcClient();
  return client.checkLedgerConsistency(minAgreement);
}

export async function getLatestLedger() {
  const client = getRpcClient();
  return client.getLatestLedger();
}
