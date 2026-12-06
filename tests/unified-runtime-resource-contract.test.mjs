import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviderResources, providerResourcesFor } from '../lib/jobs/resources.js';

const owner = Symbol('resource-owner');
const externalBinding = (overrides = {}) => ({
  resourceRef: 'provider-requests',
  quotaDomainRef: 'quota-1',
  routes: ['free', 'paid'],
  limit: 2,
  providerObservation: 'external-request',
  ...overrides,
});
const validConfig = (overrides = {}) => ({
  owner,
  scopeId: 'audio.v1',
  sharedProviderQuota: true,
  queueTimeoutMs: 1000,
  bindings: [externalBinding()],
  ...overrides,
});

test('providerResourcesFor rejects forged handles and exposes internal adapters only for enabled real leases', async () => {
  assert.equal(providerResourcesFor(undefined), undefined);
  assert.throws(() => providerResourcesFor({ run() {} }), { code: 'resource-unbound' });

  const disabled = createProviderResources({ owner, scopeId: 'audio.v1', sharedProviderQuota: false });
  const offLease = disabled.scoped(owner, 'audio.v1').open();
  assert.equal(offLease.enabled, false);
  assert.equal(providerResourcesFor(offLease.resources), null);
  await offLease.finish();

  const enabled = createProviderResources(validConfig());
  const onLease = enabled.scoped(owner, 'audio.v1').open();
  assert.equal(onLease.enabled, true);
  const adapter = providerResourcesFor(onLease.resources);
  assert.equal(typeof adapter.run, 'function');
  assert.equal(typeof adapter.assertRoute, 'function');
  assert.equal(typeof adapter.cooldown, 'function');
  assert.throws(() => adapter.assertRoute('unbound-route'), { code: 'resource-unbound' });
  await onLease.finish();
});

test('createProviderResources refuses missing identity, non-boolean policy, and unbounded queue timeouts', () => {
  assert.throws(() => createProviderResources({ scopeId: 'audio.v1' }), { code: 'resource-unbound' });
  assert.throws(() => createProviderResources({ owner, scopeId: '' }), { code: 'resource-unbound' });
  assert.throws(() => createProviderResources({ owner, scopeId: 42 }), { code: 'resource-unbound' });
  assert.throws(() => createProviderResources(validConfig({ sharedProviderQuota: 'yes' })), { code: 'capability-unverified' });
  assert.throws(() => createProviderResources(validConfig({ bindings: [] })), { code: 'quota-domain-unresolved' });
  for (const badTimeout of [-1, Infinity, NaN, null, '10']) {
    assert.throws(() => createProviderResources(validConfig({ queueTimeoutMs: badTimeout })), { code: 'queue-timeout-invalid' });
  }
});

test('createProviderResources rejects non-opaque refs, invalid limits, duplicate resources, and duplicate routes', () => {
  for (const badDomain of ['', 'https://provider.invalid/account', 'domain with space']) {
    assert.throws(() => createProviderResources(validConfig({ bindings: [externalBinding({ quotaDomainRef: badDomain })] })), { code: 'quota-domain-unresolved' });
  }
  for (const badLimit of [0, -2, 1.5, Infinity, NaN, '2']) {
    assert.throws(() => createProviderResources(validConfig({ bindings: [externalBinding({ limit: badLimit })] })), { code: 'resource-limit-invalid' });
  }
  assert.throws(() => createProviderResources(validConfig({ bindings: [externalBinding({ resourceRef: 'bad/ref' })] })), { code: 'resource-unbound' });
  assert.throws(() => createProviderResources(validConfig({ bindings: [externalBinding({ routes: [] })] })), { code: 'resource-unbound' });
  assert.throws(() => createProviderResources(validConfig({ bindings: [externalBinding({ routes: ['bad route'] })] })), { code: 'resource-unbound' });
  assert.throws(() => createProviderResources(validConfig({
    bindings: [
      externalBinding({ resourceRef: 'same-ref', quotaDomainRef: 'q-1', routes: ['free'] }),
      externalBinding({ resourceRef: 'same-ref', quotaDomainRef: 'q-2', routes: ['paid'] }),
    ],
  })), { code: 'resource-unbound' });
  assert.throws(() => createProviderResources(validConfig({
    bindings: [
      externalBinding({ resourceRef: 'ref-1', quotaDomainRef: 'q-1', routes: ['free'] }),
      externalBinding({ resourceRef: 'ref-2', quotaDomainRef: 'q-1', routes: ['paid'] }),
    ],
  })), { code: 'resource-owner-conflict' });
  assert.throws(() => createProviderResources(validConfig({
    bindings: [
      externalBinding({ resourceRef: 'ref-1', quotaDomainRef: 'q-1', routes: ['free'] }),
      externalBinding({ resourceRef: 'ref-2', quotaDomainRef: 'q-2', routes: ['free'] }),
    ],
  })), { code: 'resource-unbound' });
});

test('host-attempt observation is permitted only for allowlisted routes and never for external audio routes', async () => {
  assert.throws(() => createProviderResources(validConfig({
    bindings: [externalBinding({ providerObservation: 'none' })],
  })), { code: 'capability-unverified' });
  assert.throws(() => createProviderResources(validConfig({
    bindings: [externalBinding({ providerObservation: 'host-attempt', routes: ['free'] })],
  })), { code: 'capability-unverified' });
  assert.throws(() => createProviderResources(validConfig({
    bindings: [externalBinding({ providerObservation: 'host-attempt', routes: ['instant-text', 'free'] })],
  })), { code: 'capability-unverified' });

  const hub = createProviderResources(validConfig({
    bindings: [externalBinding({ providerObservation: 'host-attempt', routes: ['instant-text', 'vision-triage', 'vision-deep'] })],
  }));
  const lease = hub.scoped(owner, 'audio.v1').open();
  const adapter = providerResourcesFor(lease.resources);
  const result = await adapter.run('vision-triage', () => 'admitted-host-attempt');
  assert.equal(result, 'admitted-host-attempt');
  await lease.finish();
});

test('forDomain enforces owner identity, setLimit updates live capacity, and dispose aborts active leases', async () => {
  const hub = createProviderResources(validConfig({ bindings: [externalBinding({ limit: 1 })] }));
  assert.equal(hub.forDomain(owner, 'other.v1'), undefined);
  assert.throws(() => hub.forDomain(Symbol('intruder'), 'audio.v1'), { code: 'resource-unbound' });
  assert.throws(() => hub.setLimit('unknown-domain', 2), { code: 'resource-unbound' });

  const lease = hub.forDomain(owner, 'audio.v1').open();
  const firstHeld = Promise.withResolvers();
  const secondEntered = Promise.withResolvers();
  const secondHeld = Promise.withResolvers();
  let observedSignal = null;
  let abortedReason = null;

  try {
    const first = lease.resources.run('provider-requests', async signal => {
      observedSignal = signal;
      signal.addEventListener('abort', () => { abortedReason = signal.reason; }, { once: true });
      await firstHeld.promise;
    }, { queueTimeoutMs: 1000 });
    const second = lease.resources.run('provider-requests', async () => {
      secondEntered.resolve();
      await secondHeld.promise;
    }, { queueTimeoutMs: 1000 });

    hub.setLimit('quota-1', 2);
    await secondEntered.promise;

    const disposing = hub.dispose();
    assert.equal(observedSignal.aborted, true);
    assert.equal(abortedReason?.code, 'scope-unloaded');
    assert.throws(() => hub.scoped(owner, 'audio.v1').open(), { code: 'scope-unloaded' });

    firstHeld.resolve();
    secondHeld.resolve();
    await Promise.all([first, second]);
    await lease.finish();
    await disposing;
    assert.equal(hub.enabled, false);
  } finally {
    firstHeld.resolve();
    secondHeld.resolve();
  }
});
