import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/config/chain', () => ({
  HORIZON_URL: 'https://horizon-testnet.stellar.org',
  isMainnet: false,
}));

vi.mock('@/lib/logger', () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

const mockRpcClient = {
  horizonUrls: ['https://horizon-testnet.stellar.org'],
  rpcUrls: ['https://rpc.testnet.stellar.org'],
  health: new Map(),
  getAccount: vi.fn(),
  getFeeStats: vi.fn(),
  submitTransaction: vi.fn(),
  validateEndpoints: vi.fn(),
  drainEndpoint: vi.fn(),
  undrainEndpoint: vi.fn(),
  getMetrics: vi.fn(),
  testFailover: vi.fn(),
  checkLedgerConsistency: vi.fn(),
  getLatestLedger: vi.fn(),
};

vi.mock('../rpcClient', () => ({
  getRpcClient: () => mockRpcClient,
  RpcClient: class {},
}));

const mockSubmit = vi.fn();
const mockLoadAccount = vi.fn();
const mockFeeStats = vi.fn();

vi.mock('@stellar/stellar-sdk', () => ({
  Horizon: {
    Server: vi.fn().mockImplementation(() => ({
      submitTransaction: mockSubmit,
      loadAccount: mockLoadAccount,
      feeStats: mockFeeStats,
    })),
  },
}));

import {
  loadAccount, submitTransaction, fetchFeeStats, getConfiguredEndpoints,
  checkBuyerTrustline, validateEndpoints, drainEndpoint, undrainEndpoint,
  getRpcMetrics, testFailover, checkLedgerConsistency, getLatestLedger,
} from '../horizonClient';

beforeEach(() => {
  vi.clearAllMocks();
  mockRpcClient.health.set('https://horizon-testnet.stellar.org', {
    isAvailable: true, circuitState: 'closed', drained: false,
    errorRate: 0, avgLatency: 10, lastLedger: 100, lastContact: Date.now(),
    activeRequests: 0, totalSuccesses: 10, totalErrors: 0,
  });
});

describe('getConfiguredEndpoints', () => {
  it('returns at least the primary URL', () => {
    const endpoints = getConfiguredEndpoints();
    expect(Array.isArray(endpoints)).toBe(true);
    expect(endpoints.length).toBeGreaterThan(0);
  });
});

describe('loadAccount', () => {
  it('loads account via RpcClient', async () => {
    mockLoadAccount.mockResolvedValue({ id: 'G123', sequence: '1' });
    const account = await loadAccount('G123');
    expect(account.id).toBe('G123');
  });

  it('throws on invalid public key', async () => {
    await expect(loadAccount('')).rejects.toThrow('Stellar public key');
  });
});

describe('submitTransaction', () => {
  it('submits via RpcClient with envelope', async () => {
    const tx = { toEnvelope: () => ({ toXDR: () => 'envelope_xdr' }) };
    mockRpcClient.submitTransaction.mockResolvedValue({ status: 'success' });
    const result = await submitTransaction(tx, 'txhash1');
    expect(result).toBeDefined();
  });
});

describe('fetchFeeStats', () => {
  it('fetches fee stats via RpcClient', async () => {
    mockFeeStats.mockResolvedValue({ fee_charged: { p95: '200' } });
    const stats = await fetchFeeStats();
    expect(stats).toBeDefined();
  });
});

describe('checkBuyerTrustline', () => {
  const KNOWN_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWRZDPOVPOFWLYERWFBN4JSE3OUQTISLV5EX';

  it('returns hasTrustline=true when account holds the asset', async () => {
    mockLoadAccount.mockResolvedValue({
      balances: [
        { asset_type: 'native', balance: '100.00' },
        { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: KNOWN_ISSUER, balance: '50.00' },
      ],
    });

    const result = await checkBuyerTrustline('GABC123', 'USDC');
    expect(result.hasTrustline).toBe(true);
    expect(result.balance).toBe('50.00');
    expect(result.issuer).toBe(KNOWN_ISSUER);
  });

  it('returns hasTrustline=false with instructions when asset is missing', async () => {
    mockLoadAccount.mockResolvedValue({ balances: [{ asset_type: 'native', balance: '100.00' }] });

    const result = await checkBuyerTrustline('GABC123', 'USDC');
    expect(result.hasTrustline).toBe(false);
    expect(result.instructions).toBeDefined();
    expect(result.instructions.message).toContain('trustline');
  });

  it('uses explicit issuer when provided', async () => {
    const customIssuer = 'GCUSTOM123';
    mockLoadAccount.mockResolvedValue({
      balances: [{ asset_type: 'native', balance: '100.00' }],
    });

    const result = await checkBuyerTrustline('GABC123', 'USDC', customIssuer);
    expect(result.hasTrustline).toBe(false);
    expect(result.issuer).toBe(customIssuer);
  });
});

describe('operator controls', () => {
  it('validateEndpoints calls RpcClient', async () => {
    mockRpcClient.validateEndpoints.mockResolvedValue([]);
    const result = await validateEndpoints();
    expect(result).toEqual([]);
  });

  it('drainEndpoint calls RpcClient', () => {
    drainEndpoint('https://horizon-testnet.stellar.org');
    expect(mockRpcClient.drainEndpoint).toHaveBeenCalled();
  });

  it('undrainEndpoint calls RpcClient', () => {
    undrainEndpoint('https://horizon-testnet.stellar.org');
    expect(mockRpcClient.undrainEndpoint).toHaveBeenCalled();
  });

  it('getRpcMetrics calls RpcClient', () => {
    mockRpcClient.getMetrics.mockReturnValue({ endpoints: {} });
    const m = getRpcMetrics();
    expect(m).toEqual({ endpoints: {} });
  });

  it('testFailover calls RpcClient', async () => {
    mockRpcClient.testFailover.mockResolvedValue([]);
    const r = await testFailover('horizon');
    expect(r).toEqual([]);
  });

  it('checkLedgerConsistency calls RpcClient', async () => {
    mockRpcClient.checkLedgerConsistency.mockResolvedValue({ ok: true, sequence: 100 });
    const r = await checkLedgerConsistency(2);
    expect(r.ok).toBe(true);
  });

  it('getLatestLedger calls RpcClient', async () => {
    mockRpcClient.getLatestLedger.mockResolvedValue(100);
    const r = await getLatestLedger();
    expect(r).toBe(100);
  });
});
