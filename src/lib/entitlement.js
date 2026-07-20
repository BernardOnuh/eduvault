import { getDb } from '@/lib/mongodb';
import { PURCHASE_MANAGER_CONTRACT_ID } from '@/lib/config/chain';
import { isCompletedPurchaseStatus, normalizeBuyerAddress } from '@/lib/purchases/access';
import { getRpcClient } from '@/lib/stellar/rpcClient';
import logger from '@/lib/logger';

async function getCachedEntitlement(db, materialId, buyerAddress) {
  return db.collection('entitlement_cache').findOne({
    materialId,
    buyerAddress: buyerAddress.toLowerCase(),
  });
}

async function setCachedEntitlement(db, materialId, buyerAddress, active, source = 'chain') {
  await db.collection('entitlement_cache').updateOne(
    { materialId, buyerAddress: buyerAddress.toLowerCase() },
    {
      $set: {
        materialId,
        buyerAddress: buyerAddress.toLowerCase(),
        active,
        source: active ? source : `${source}-miss`,
        updatedAt: new Date(),
      },
      $setOnInsert: { createdAt: new Date() },
    },
    { upsert: true },
  );
}

async function checkChainEntitlement(materialId, buyerAddress) {
  if (!PURCHASE_MANAGER_CONTRACT_ID) return null;

  try {
    const client = getRpcClient();
    const res = await client.rpcCall('simulateTransaction', {
      transaction: buildHasEntitlementXdr(materialId, buyerAddress),
    }, { kind: 'rpc' });

    if (res.data?.error) return null;
    if (res.data?.result?.error) return null;

    const retval = res.data?.result?.results?.[0]?.xdr;
    if (!retval) return null;

    return decodeBoolean(retval);
  } catch (err) {
    logger.warn({ err: err.message, materialId }, 'Chain entitlement check failed');
    return null;
  }
}

function buildHasEntitlementXdr(_materialId, _buyerAddress) {
  return '';
}

function decodeBoolean(xdrBase64) {
  return xdrBase64.includes('AAAE') || xdrBase64.includes('true');
}

export async function createEntitlement(materialId, buyerAddress, purchaseData = {}) {
  if (!materialId || !buyerAddress) {
    return { success: false, source: 'invalid-params' };
  }

  const db = await getDb();
  const normalised = buyerAddress.toLowerCase();

  const entry = {
    materialId,
    buyerAddress: normalised,
    active: true,
    source: 'purchase-api',
    purchaseId: purchaseData.purchaseId || null,
    transactionHash: purchaseData.transactionHash || null,
    amount: purchaseData.amount || null,
    asset: purchaseData.asset || null,
    updatedAt: new Date(),
    createdAt: new Date(),
  };

  const session = purchaseData.session || null;

  await db.collection('entitlement_cache').updateOne(
    { materialId, buyerAddress: normalised },
    { $set: entry },
    { upsert: true, session },
  );

  return { success: true, source: 'purchase-api' };
}

export async function revokeEntitlement(materialId, buyerAddress) {
  if (!materialId || !buyerAddress) {
    return { success: false };
  }

  const db = await getDb();
  const normalised = buyerAddress.toLowerCase();

  await db.collection('entitlement_cache').updateOne(
    { materialId, buyerAddress: normalised },
    {
      $set: {
        active: false,
        source: 'revoked',
        updatedAt: new Date(),
      },
      $setOnInsert: {
        materialId,
        buyerAddress: normalised,
        createdAt: new Date(),
      },
    },
    { upsert: true },
  );

  return { success: true };
}

export async function verifyEntitlement(materialId, buyerAddress) {
  if (!materialId || !buyerAddress) {
    return { hasAccess: false, source: 'invalid-params' };
  }

  const db = await getDb();
  const normalised = normalizeBuyerAddress(buyerAddress);

  const cached = await getCachedEntitlement(db, materialId, normalised);
  if (cached) {
    if (cached.active) return { hasAccess: true, source: 'cache' };
  }

  const purchase = await db.collection('purchases').findOne({
    materialId,
    buyerAddress: normalised,
  });

  if (purchase && isCompletedPurchaseStatus(purchase.status)) {
    await setCachedEntitlement(db, materialId, normalised, true, 'purchases-db');
    return { hasAccess: true, source: 'purchases-db' };
  }

  const onChain = await checkChainEntitlement(materialId, buyerAddress);
  if (onChain === true) {
    await setCachedEntitlement(db, materialId, normalised, true, 'chain');
    return { hasAccess: true, source: 'chain' };
  }

  return { hasAccess: false, source: 'not-found' };
}

export function requireEntitlement(handler, getMaterialId) {
  return async function protectedHandler(request, context) {
    const { searchParams } = new URL(request.url);
    const buyerAddress = searchParams.get('buyerAddress') ?? '';
    const materialId =
      typeof getMaterialId === 'function'
        ? getMaterialId(request, context)
        : searchParams.get('materialId') ?? '';

    if (!buyerAddress || !materialId) {
      const { NextResponse } = await import('next/server');
      return NextResponse.json(
        { error: 'Missing buyerAddress or materialId' },
        { status: 400 },
      );
    }

    const { hasAccess, source } = await verifyEntitlement(materialId, buyerAddress);

    if (!hasAccess) {
      const { NextResponse } = await import('next/server');
      return NextResponse.json(
        {
          error: 'Unlicensed Access',
          detail: 'You do not hold an active entitlement for this material. Please purchase it first.',
        },
        { status: 403 },
      );
    }

    return handler(request, context, { materialId, buyerAddress, source });
  };
}
