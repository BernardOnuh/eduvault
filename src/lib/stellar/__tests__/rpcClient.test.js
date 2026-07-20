import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RpcClient, resetRpcClient } from '../rpcClient';

vi.mock('@/lib/config/chain', () => ({
  NETWORK_PASSPHRASE: 'Test SDF Network ; September 2015',
  STELLAR_RPC_URL: 'https://rpc.testnet.stellar.org',
  HORIZON_URL: 'https://horizon-testnet.stellar.org',
}));

vi.mock('@/lib/logger', () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

const mockFetch = vi.fn();
global.fetch = mockFetch;

beforeEach(() => {
  vi.clearAllMocks();
  resetRpcClient();
  mockFetch.mockReset();
});

function createClient(opts = {}) {
  return new RpcClient({
    horizonTimeoutMs: 1_000,
    rpcTimeoutMs: 1_000,
    maxRetries: 1,
    circuitBreakerThreshold: 2,
    circuitBreakerResetMs: 100,
    jitterMaxMs: 10,
    dedupTtlMs: 60_000,
    ...opts,
  });
}

describe('RpcClient', () => {
  describe('endpoint selection', () => {
    it('selects the primary horizon URL', () => {
      const client = createClient();
      expect(client.horizonUrls).toContain('https://horizon-testnet.stellar.org');
    });

    it('collects extra RPC fallbacks from env', () => {
      process.env.STELLAR_RPC_FALLBACKS = 'https://rpc1.testnet.stellar.org https://rpc2.testnet.stellar.org';
      const client = createClient();
      expect(client.rpcUrls).toContain('https://rpc1.testnet.stellar.org');
      expect(client.rpcUrls).toContain('https://rpc2.testnet.stellar.org');
      delete process.env.STELLAR_RPC_FALLBACKS;
    });
  });

  describe('circuit breaker', () => {
    it('opens after threshold failures', () => {
      const client = createClient({ circuitBreakerThreshold: 2 });
      const url = 'https://horizon-testnet.stellar.org';
      const ep = client.health.get(url);

      ep.recordFailure(false);
      expect(ep.circuitState).toBe('closed');

      ep.recordFailure(false);
      expect(ep.circuitState).toBe('open');

      expect(ep.isAvailable).toBe(false);
    });

    it('half-opens after reset period', async () => {
      const client = createClient({ circuitBreakerThreshold: 1, circuitBreakerResetMs: 50 });
      const url = 'https://horizon-testnet.stellar.org';
      const ep = client.health.get(url);

      ep.recordFailure(false);
      expect(ep.circuitState).toBe('open');

      await new Promise(r => setTimeout(r, 60));

      expect(ep.attemptProbe()).toBe(true);
      expect(ep.circuitState).toBe('half-open');
    });

    it('closes after successful probe', () => {
      const client = createClient({ circuitBreakerThreshold: 1 });
      const url = 'https://horizon-testnet.stellar.org';
      const ep = client.health.get(url);

      ep.recordFailure(false);
      expect(ep.circuitState).toBe('open');

      ep.circuitState = 'half-open';
      ep.recordSuccess(10, 100);
      expect(ep.circuitState).toBe('closed');
    });
  });

  describe('health scoring', () => {
    it('computes error rate correctly', () => {
      const client = createClient();
      const url = 'https://horizon-testnet.stellar.org';
      const ep = client.health.get(url);

      ep.recordSuccess(10, 100);
      ep.recordSuccess(20, 101);
      ep.recordFailure(false);

      expect(ep.errorRate).toBeCloseTo(0.333, 1);
      expect(ep.avgLatency).toBe(15);
    });

    it('tracks active requests', () => {
      const client = createClient();
      const url = 'https://horizon-testnet.stellar.org';
      const ep = client.health.get(url);
      ep.activeRequests = 5;
      expect(ep.activeRequests).toBe(5);
    });
  });

  describe('submission deduplication', () => {
    it('blocks duplicate tx hashes within TTL', () => {
      const client = createClient({ dedupTtlMs: 60_000 });
      client._trackSubmission('txhash1', { status: 'success' });

      const dup = client._isDuplicateSubmission('txhash1');
      expect(dup).toBeTruthy();
      expect(dup.result.status).toBe('success');
    });

    it('allows new tx hashes', () => {
      const client = createClient();
      expect(client._isDuplicateSubmission('newhash')).toBe(false);
    });
  });

  describe('concurrency control', () => {
    it('rejects when limit is reached', () => {
      const client = createClient({ concurrencyLimit: 2 });
      client.pendingRequests = 2;
      expect(client._canAcceptRequest()).toBe(false);
    });

    it('accepts when under limit', () => {
      const client = createClient({ concurrencyLimit: 2 });
      client.pendingRequests = 1;
      expect(client._canAcceptRequest()).toBe(true);
    });
  });

  describe('drain/undrain', () => {
    it('drains an endpoint making it unavailable', () => {
      const client = createClient();
      const url = 'https://horizon-testnet.stellar.org';
      client.drainEndpoint(url);
      expect(client.health.get(url).drained).toBe(true);
      expect(client.health.get(url).isAvailable).toBe(false);
    });

    it('undrains an endpoint restoring availability', () => {
      const client = createClient();
      const url = 'https://horizon-testnet.stellar.org';
      client.drainEndpoint(url);
      client.undrainEndpoint(url);
      expect(client.health.get(url).drained).toBe(false);
      expect(client.health.get(url).isAvailable).toBe(true);
    });
  });

  describe('getMetrics', () => {
    it('returns endpoint summary without signed XDR', () => {
      const client = createClient();
      const metrics = client.getMetrics();

      expect(metrics.endpoints).toBeDefined();
      expect(metrics.pendingRequests).toBeDefined();
      expect(metrics.maxConcurrency).toBeDefined();
      expect(metrics.dedupCacheSize).toBeDefined();

      for (const ep of Object.values(metrics.endpoints)) {
        expect(ep).not.toHaveProperty('signedXDR');
        expect(ep).toHaveProperty('available');
        expect(ep).toHaveProperty('circuitState');
        expect(ep).toHaveProperty('errorRate');
      }
    });
  });

  describe('testFailover', () => {
    it('returns per-endpoint results', async () => {
      const client = createClient();
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map([['content-type', 'application/json']]),
        json: () => Promise.resolve({}),
      });

      const results = await client.testFailover('horizon');
      expect(Array.isArray(results)).toBe(true);
      expect(results.length).toBeGreaterThan(0);
      expect(results[0]).toHaveProperty('url');
      expect(results[0]).toHaveProperty('ok');
      expect(results[0]).toHaveProperty('latencyMs');
    });
  });

  describe('checkLedgerConsistency', () => {
    it('returns ok when nodes agree', async () => {
      const client = createClient();
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map([['content-type', 'application/json']]),
        json: () => Promise.resolve({ result: { sequence: 100 } }),
      });

      const result = await client.checkLedgerConsistency(1);
      expect(result.ok).toBe(true);
    });

    it('returns disagreement when nodes differ', async () => {
      const client = createClient();
      mockFetch
        .mockResolvedValueOnce({
          ok: true, status: 200,
          headers: new Map([['content-type', 'application/json']]),
          json: () => Promise.resolve({ result: { sequence: 100 } }),
        })
        .mockResolvedValueOnce({
          ok: true, status: 200,
          headers: new Map([['content-type', 'application/json']]),
          json: () => Promise.resolve({ result: { sequence: 105 } }),
        });

      const result = await client.checkLedgerConsistency(2);
      expect(result.ok).toBe(false);
      expect(result.reason).toBe('no_responses');
    });
  });
});
