import { Networks } from '@stellar/stellar-sdk';
import logger from '@/lib/logger';
import { NETWORK_PASSPHRASE, STELLAR_RPC_URL, HORIZON_URL } from '@/lib/config/chain';

const DEFAULT_OPTS = {
  horizonTimeoutMs: 8_000,
  rpcTimeoutMs: 10_000,
  maxRetries: 2,
  circuitBreakerThreshold: 3,
  circuitBreakerResetMs: 30_000,
  healthDecayMs: 60_000,
  maxLedgerSkew: 3,
  dedupTtlMs: 120_000,
  concurrencyLimit: 10,
  jitterMaxMs: 1_000,
  probeIntervalMs: 15_000,
};

const CIRCUIT_STATE = { CLOSED: 'closed', OPEN: 'open', HALF_OPEN: 'half-open' };

let instance = null;

export function getRpcClient(opts) {
  if (!instance) instance = new RpcClient(opts);
  return instance;
}

export function resetRpcClient() {
  instance = null;
}

class EndpointHealth {
  constructor(url) {
    this.url = url;
    this.latencyMs = [];
    this.errors = 0;
    this.successes = 0;
    this.lastLedger = 0;
    this.lastContact = 0;
    this.ingestionLag = 0;
    this.circuitState = CIRCUIT_STATE.CLOSED;
    this.failureCount = 0;
    this.consecutiveTimeouts = 0;
    this.drained = false;
    this.activeRequests = 0;
  }

  get errorRate() {
    const total = this.errors + this.successes;
    return total === 0 ? 0 : this.errors / total;
  }

  get avgLatency() {
    if (this.latencyMs.length === 0) return 0;
    return this.latencyMs.reduce((a, b) => a + b, 0) / this.latencyMs.length;
  }

  get isAvailable() {
    if (this.drained) return false;
    if (this.circuitState === CIRCUIT_STATE.OPEN) return false;
    return true;
  }

  recordSuccess(latency, ledger) {
    this.latencyMs.push(latency);
    if (this.latencyMs.length > 100) this.latencyMs.shift();
    this.successes += 1;
    this.failureCount = 0;
    this.consecutiveTimeouts = 0;
    this.lastContact = Date.now();
    if (ledger) this.lastLedger = ledger;
    if (this.circuitState === CIRCUIT_STATE.HALF_OPEN) {
      this.circuitState = CIRCUIT_STATE.CLOSED;
    }
  }

  recordFailure(isTimeout) {
    this.errors += 1;
    this.failureCount += 1;
    if (isTimeout) this.consecutiveTimeouts += 1;
    if (this.failureCount >= DEFAULT_OPTS.circuitBreakerThreshold) {
      this.circuitState = CIRCUIT_STATE.OPEN;
    }
  }

  attemptProbe() {
    if (this.circuitState === CIRCUIT_STATE.OPEN &&
        Date.now() - this.lastContact > DEFAULT_OPTS.circuitBreakerResetMs) {
      this.circuitState = CIRCUIT_STATE.HALF_OPEN;
      return true;
    }
    return false;
  }
}

export class RpcClient {
  constructor(opts = {}) {
    this.opts = { ...DEFAULT_OPTS, ...opts };
    this.expectedPassphrase = NETWORK_PASSPHRASE;

    this.horizonUrls = this._collectEndpoints('horizon', HORIZON_URL);
    this.rpcUrls = this._collectEndpoints('rpc', STELLAR_RPC_URL);

    this.health = new Map();
    for (const url of [...this.horizonUrls, ...this.rpcUrls]) {
      this.health.set(url, new EndpointHealth(url));
    }

    this.submittedTxs = new Map();
    this.pendingRequests = 0;
    this.maxConcurrency = this.opts.concurrencyLimit;
  }

  _collectEndpoints(type, primary) {
    const envVar = type === 'horizon' ? 'STELLAR_HORIZON_FALLBACKS' : 'STELLAR_RPC_FALLBACKS';
    const extra = (process.env[envVar] || '').split(/[\s,]+/).map(s => s.trim()).filter(Boolean);
    const urls = [primary, ...extra].filter(Boolean);
    return [...new Set(urls)];
  }

  _jitter() {
    return Math.random() * this.opts.jitterMaxMs;
  }

  _backoff(attempt) {
    const base = Math.min(100 * Math.pow(2, attempt), 10_000);
    return base + this._jitter();
  }

  async _checkNetworkIdentity(url) {
    try {
      const res = await fetch(`${url.replace(/\/+$/, '')}/.well-known/stellar.toml`, {
        signal: AbortSignal.timeout(5_000),
      });
      const text = await res.text();
      if (text.includes(this.expectedPassphrase)) return true;
    } catch {}
    try {
      const res = await fetch(url.replace(/\/+$/, ''), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'getNetworkInformation',
          params: {},
        }),
        signal: AbortSignal.timeout(5_000),
      });
      const payload = await res.json();
      if (payload.result?.passphrase === this.expectedPassphrase) return true;
      if (payload.result?.networkPassphrase === this.expectedPassphrase) return true;
    } catch {}
    return false;
  }

  async validateEndpoints() {
    const results = [];
    for (const url of [...this.horizonUrls, ...this.rpcUrls]) {
      const ok = await this._checkNetworkIdentity(url);
      results.push({ url, ok });
      if (!ok) {
        logger.warn({ url }, 'Endpoint network identity mismatch — marking unavailable');
        const ep = this.health.get(url);
        if (ep) ep.drained = true;
      }
    }
    return results;
  }

  _selectEndpoint(urls, preferIndex) {
    const candidates = urls.filter(url => {
      const ep = this.health.get(url);
      return ep && ep.isAvailable;
    });
    if (candidates.length === 0) {
      const anyAvailable = urls.filter(url => {
        const ep = this.health.get(url);
        return ep && !ep.drained && ep.attemptProbe();
      });
      if (anyAvailable.length === 0) {
        urls.forEach(url => {
          const ep = this.health.get(url);
          if (ep && ep.drained) return;
          if (ep) ep.attemptProbe();
        });
        const recovered = urls.find(url => {
          const ep = this.health.get(url);
          return ep && ep.circuitState !== CIRCUIT_STATE.OPEN && !ep.drained;
        });
        if (recovered) return recovered;
        return null;
      }
      return anyAvailable[0];
    }
    const scored = candidates.map(url => {
      const ep = this.health.get(url);
      const score = (1 - ep.errorRate) * 100 - ep.avgLatency / 10;
      return { url, score };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored[0].url;
  }

  _canAcceptRequest() {
    return this.pendingRequests < this.maxConcurrency;
  }

  _isDuplicateSubmission(txHash) {
    if (!txHash) return false;
    if (this.submittedTxs.has(txHash)) {
      const entry = this.submittedTxs.get(txHash);
      if (Date.now() - entry.ts < this.opts.dedupTtlMs) {
        return entry;
      }
      this.submittedTxs.delete(txHash);
    }
    return false;
  }

  _trackSubmission(txHash, result) {
    if (!txHash) return;
    this.submittedTxs.set(txHash, { result, ts: Date.now() });
    if (this.submittedTxs.size > 1000) {
      const now = Date.now();
      for (const [hash, entry] of this.submittedTxs) {
        if (now - entry.ts > this.opts.dedupTtlMs) this.submittedTxs.delete(hash);
      }
    }
  }

  async _fetch(method, url, body, opts = {}) {
    const ep = this.health.get(url);
    if (ep) ep.activeRequests += 1;
    this.pendingRequests += 1;
    const start = Date.now();
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), opts.timeout || this.opts.horizonTimeoutMs);
      const res = await fetch(url, {
        method: method || 'GET',
        headers: { 'content-type': 'application/json', ...opts.headers },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      const latency = Date.now() - start;
      if (ep) {
        ep.recordSuccess(latency, null);
        ep.activeRequests -= 1;
      }
      this.pendingRequests -= 1;
      return res;
    } catch (err) {
      const latency = Date.now() - start;
      const isTimeout = err.name === 'AbortError' || err.message?.includes('timeout');
      if (ep) {
        ep.recordFailure(isTimeout);
        ep.activeRequests -= 1;
      }
      this.pendingRequests -= 1;
      throw err;
    }
  }

  async _resolve(method, url, body, opts = {}) {
    const urls = url ? [url] : (opts.kind === 'rpc' ? this.rpcUrls : this.horizonUrls);
    const maxRetries = opts.retries ?? this.opts.maxRetries;
    const isWrite = opts.write === true;

    if (!this._canAcceptRequest()) {
      throw new Error('RpcClient: concurrency limit reached');
    }

    const tried = new Set();

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const selected = this._selectEndpoint(urls.filter(u => !tried.has(u)));
      if (!selected) break;

      try {
        const res = await this._fetch(method, selected, body, opts);
        if (!res.ok && res.status >= 500) {
          throw Object.assign(new Error(`Server error ${res.status}`), { status: res.status, transient: true });
        }
        if (!res.ok && res.status === 429) {
          throw Object.assign(new Error('Rate limited'), { status: 429, transient: true });
        }
        const data = res.ok && res.headers.get('content-type')?.includes('json')
          ? await res.json()
          : await res.text();
        return { url: selected, status: res.status, data };
      } catch (err) {
        const isTransient = err.transient || err.status === 429 || err.status >= 500 ||
          ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'AbortError'].includes(err.name) ||
          err.message?.includes('timeout') || err.message?.includes('fetch failed');

        if (!isTransient) throw err;

        if (isWrite) {
          if (attempt < maxRetries) {
            await new Promise(r => setTimeout(r, this._backoff(attempt)));
            continue;
          }
          throw err;
        }

        tried.add(selected);
        if (attempt < maxRetries) {
          await new Promise(r => setTimeout(r, this._backoff(attempt)));
          continue;
        }
      }
    }

    throw new Error(`RpcClient: all endpoints exhausted after ${maxRetries + 1} attempts`);
  }

  async horizonGet(path, opts = {}) {
    const url = `${this._selectEndpoint(this.horizonUrls)}${path}`;
    return this._resolve('GET', url, null, { ...opts, kind: 'horizon' });
  }

  async rpcCall(method, params, opts = {}) {
    const body = { jsonrpc: '2.0', id: 1, method, params };
    return this._resolve('POST', null, body, { ...opts, kind: 'rpc', timeout: opts.timeout || this.opts.rpcTimeoutMs });
  }

  async submitTransaction(txEnvelope, txHash, opts = {}) {
    const dup = this._isDuplicateSubmission(txHash);
    if (dup) {
      logger.info({ txHash }, 'Duplicate transaction submission blocked');
      return dup.result;
    }
    if (!this._canAcceptRequest()) {
      throw new Error('RpcClient: concurrency limit — cannot submit transaction');
    }
    const result = await this.rpcCall('sendTransaction', { transaction: txEnvelope }, { ...opts, write: true, retries: 1 });
    if (txHash) this._trackSubmission(txHash, result);
    return result;
  }

  async getAccount(publicKey, opts = {}) {
    return this.horizonGet(`/accounts/${publicKey}`, opts);
  }

  async getFeeStats(opts = {}) {
    return this.horizonGet('/fee_stats', opts);
  }

  async getEvents(params, opts = {}) {
    return this.rpcCall('getEvents', params, opts);
  }

  async getLedgerEntry(params, opts = {}) {
    return this.rpcCall('getLedgerEntry', params, opts);
  }

  async getNetworkInformation(opts = {}) {
    return this.rpcCall('getNetworkInformation', {}, opts);
  }

  async getLatestLedger() {
    try {
      const ledger = await this.rpcCall('getLatestLedger', {});
      if (ledger?.data?.result?.sequence) return ledger.data.result.sequence;
      const info = await this.horizonGet('/');
      if (info?.data?.history_latest_ledger) return info.data.history_latest_ledger;
    } catch {}
    return 0;
  }

  async checkLedgerConsistency(minAgreement = 2) {
    const ledgers = await Promise.allSettled(
      this.rpcUrls.map(url => {
        const ep = this.health.get(url);
        if (!ep || !ep.isAvailable) return Promise.resolve(null);
        return this.rpcCall('getLatestLedger', {}, { kind: 'rpc' });
      })
    );
    const sequences = ledgers
      .filter(r => r.status === 'fulfilled' && r.value?.data?.result?.sequence)
      .map(r => r.value.data.result.sequence);
    if (sequences.length === 0) return { ok: false, reason: 'no_responses', sequences: [] };
    const counts = {};
    for (const seq of sequences) counts[seq] = (counts[seq] || 0) + 1;
    const maxCount = Math.max(...Object.values(counts));
    const majoritySeq = Object.keys(counts).find(k => counts[k] >= minAgreement);
    if (!majoritySeq) return { ok: false, reason: 'disagreement', sequences };
    const maxSeq = Math.max(...sequences);
    const skew = maxSeq - Number(majoritySeq);
    if (skew > this.opts.maxLedgerSkew) return { ok: false, reason: 'excessive_skew', sequences, majority: Number(majoritySeq), max: maxSeq };
    return { ok: true, sequence: Number(majoritySeq), sequences };
  }

  drainEndpoint(url) {
    const ep = this.health.get(url);
    if (ep) {
      ep.drained = true;
      logger.info({ url }, 'Endpoint drained');
    }
  }

  undrainEndpoint(url) {
    const ep = this.health.get(url);
    if (ep) {
      ep.drained = false;
      ep.circuitState = CIRCUIT_STATE.CLOSED;
      ep.failureCount = 0;
      logger.info({ url }, 'Endpoint restored');
    }
  }

  getMetrics() {
    const summary = {};
    for (const [url, ep] of this.health) {
      summary[url] = {
        available: ep.isAvailable,
        circuitState: ep.circuitState,
        drained: ep.drained,
        errorRate: ep.errorRate,
        avgLatencyMs: Math.round(ep.avgLatency),
        lastLedger: ep.lastLedger,
        lastContactAgo: ep.lastContact ? Date.now() - ep.lastContact : null,
        activeRequests: ep.activeRequests,
        totalSuccesses: ep.successes,
        totalErrors: ep.errors,
      };
    }
    return {
      endpoints: summary,
      pendingRequests: this.pendingRequests,
      maxConcurrency: this.maxConcurrency,
      dedupCacheSize: this.submittedTxs.size,
      selectedHorizon: this._selectEndpoint(this.horizonUrls),
      selectedRpc: this._selectEndpoint(this.rpcUrls),
    };
  }

  async testFailover(kind = 'horizon') {
    const urls = kind === 'rpc' ? this.rpcUrls : this.horizonUrls;
    const results = [];
    for (const url of urls) {
      const start = Date.now();
      try {
        const ep = this.health.get(url);
        const originalDrained = ep?.drained;
        if (ep) ep.drained = false;
        const method = kind === 'rpc' ? 'getLatestLedger' : 'getFeeStats';
        const res = await this._resolve('POST', kind === 'rpc' ? undefined : url, kind === 'rpc' ? { jsonrpc: '2.0', id: 1, method: 'getLatestLedger', params: {} } : undefined, { kind, timeout: 5_000 });
        results.push({ url, ok: true, latencyMs: Date.now() - start, status: res.status });
        if (ep) ep.drained = originalDrained;
      } catch (err) {
        results.push({ url, ok: false, latencyMs: Date.now() - start, error: err.message });
      }
    }
    return results;
  }
}
