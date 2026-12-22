import assert from 'node:assert/strict';
import {
  evaluateTrackedTerminals,
  makeHeartbeatDocId,
  mergeRemoteTerminalLists,
  reconcileTrackedHeartbeat,
  TERMINAL_CLIENT_OFFLINE_THRESHOLD_MS,
} from '../server/../src/services/terminalPresenceEvaluator.ts';
import {
  getAllOfflineTerminalPresences,
  getOfflineSalesQueue,
  getOfflineTerminalPresences,
  isOfflineStorageKeyForOrg,
} from '../src/lib/offlineQueue.ts';
import {
  listTerminalStatusesServer,
  recordTerminalHeartbeatServer,
  resetTerminalPresenceMemoryForTests,
  TERMINAL_DISCONNECT_GRACE_MS,
  TERMINAL_OFFLINE_THRESHOLD_MS,
} from '../server/services/terminalPresenceServer.ts';

async function runTerminalPresenceTests() {
  resetTerminalPresenceMemoryForTests();
  const t0 = 1_700_000_000_000;

  // 1. Register cashier terminal online with 0 queued sales
  const reg = await recordTerminalHeartbeatServer(
    {
      tabId: 'tab_cashier_1',
      organizationId: 'org_alpha',
      organizationName: 'Alpha Mart',
      branchId: 'br_accra',
      branchCode: 'ACC',
      branchName: 'Accra Main',
      userId: 'uid_cashier_1',
      userName: 'Ama Cashier',
      roleName: 'Cashier',
      cashSessionId: 'cs_101',
      terminalName: 'POS Terminal',
      route: '/pos',
      status: 'online',
      queuedCount: 0,
    },
    t0
  );
  assert.ok(reg);
  assert.equal(reg.isOnline, true);
  assert.equal(reg.queuedCount, 0);

  // Register second org terminal
  await recordTerminalHeartbeatServer(
    {
      tabId: 'tab_cashier_beta',
      organizationId: 'org_beta',
      organizationName: 'Beta Retail',
      branchId: 'br_kumasi',
      branchCode: 'KSI',
      branchName: 'Kumasi Branch',
      userId: 'uid_beta_1',
      userName: 'Kojo Staff',
      status: 'online',
      queuedCount: 0,
    },
    t0
  );

  // Within threshold: still online
  const listOnline = await listTerminalStatusesServer(
    { organizationId: 'org_alpha' },
    t0 + TERMINAL_OFFLINE_THRESHOLD_MS - 1000
  );
  assert.equal(listOnline.length, 1);
  assert.equal(listOnline[0].isOnline, true);

  // 2. Heartbeat stops (device totally offline) -> transitions to offline even with 0 queued sales
  const tOffline = t0 + TERMINAL_OFFLINE_THRESHOLD_MS + 1000;
  const listAfterTimeout = await listTerminalStatusesServer(
    { organizationId: 'org_alpha' },
    tOffline
  );
  assert.equal(listAfterTimeout.length, 1);
  assert.equal(listAfterTimeout[0].isOnline, false);
  assert.equal(listAfterTimeout[0].queuedCount, 0);
  assert.equal(listAfterTimeout[0].branchName, 'Accra Main');
  assert.equal(listAfterTimeout[0].cashSessionId, 'cs_101');
  assert.ok(listAfterTimeout[0].offlineSinceIso);

  // 3. Cross-tenant isolation check: org_alpha never sees org_beta; Platform Admin sees both
  const betaOnly = await listTerminalStatusesServer({ organizationId: 'org_beta' }, tOffline);
  assert.equal(betaOnly.length, 1);
  assert.equal(betaOnly[0].organizationId, 'org_beta');

  const allOrgs = await listTerminalStatusesServer({ includeAllOrgs: true }, tOffline);
  assert.equal(allOrgs.length, 2);

  // 4. Cashier comes back online with 2 queued sales syncing -> shows online + queuedCount = 2
  const reconnected = await recordTerminalHeartbeatServer(
    {
      tabId: 'tab_cashier_1',
      organizationId: 'org_alpha',
      branchId: 'br_accra',
      userId: 'uid_cashier_1',
      status: 'online',
      queuedCount: 2,
    },
    tOffline + 5000
  );
  assert.ok(reconnected);
  assert.equal(reconnected.isOnline, true);
  assert.equal(reconnected.queuedCount, 2);

  // 5. Clean online tab close ('disconnecting') hides immediately and prunes after grace window
  await recordTerminalHeartbeatServer(
    {
      tabId: 'tab_cashier_1',
      organizationId: 'org_alpha',
      branchId: 'br_accra',
      userId: 'uid_cashier_1',
      status: 'disconnecting',
      queuedCount: 0,
    },
    tOffline + 6000
  );
  const duringGrace = await listTerminalStatusesServer(
    { organizationId: 'org_alpha' },
    tOffline + 7000
  );
  assert.equal(duringGrace.length, 0);

  const afterGrace = await listTerminalStatusesServer(
    { organizationId: 'org_alpha' },
    tOffline + 6000 + TERMINAL_DISCONNECT_GRACE_MS + 100
  );
  assert.equal(afterGrace.length, 0);

  // 6. Explicit sign-out removes immediately
  await recordTerminalHeartbeatServer(
    {
      tabId: 'tab_cashier_beta',
      organizationId: 'org_beta',
      branchId: 'br_kumasi',
      userId: 'uid_beta_1',
      status: 'signed_out',
      queuedCount: 0,
    },
    tOffline + 8000
  );
  const betaAfterSignOut = await listTerminalStatusesServer(
    { organizationId: 'org_beta' },
    tOffline + 8001
  );
  assert.equal(betaAfterSignOut.length, 0);

  // 7. Client Firestore evaluator tests (clock skew immunity + live offline transition)
  const docId = makeHeartbeatDocId('org/alpha:1', 'tab_123');
  assert.match(docId, /^[a-zA-Z0-9_-]{2,128}$/);

  const baseDoc = {
    heartbeatId: docId,
    tabId: 'tab_123',
    organizationId: 'org_alpha',
    organizationName: 'Alpha Mart',
    branchId: 'br_accra',
    branchName: 'Accra Main',
    userId: 'uid_cashier_1',
    userName: 'Ama Cashier',
    cashSessionId: 'cs_101',
    status: 'online' as const,
    queuedCount: 0,
    updatedAtMs: t0,
  };

  // Even if server timestamp appears 5 minutes ahead of local clock, observedLiveAdvance eliminates skew
  const s1 = reconcileTrackedHeartbeat(undefined, { ...baseDoc, updatedAtMs: t0 + 300_000 }, t0);
  const s2 = reconcileTrackedHeartbeat(s1, { ...baseDoc, updatedAtMs: t0 + 307_000 }, t0 + 7_000);
  assert.equal(s2.observedLiveAdvance, true);

  const onlineEval = evaluateTrackedTerminals([s2], t0 + 14_000, 0);
  assert.equal(onlineEval.length, 1);
  assert.equal(onlineEval[0].isOnline, true);

  // Once > TERMINAL_CLIENT_OFFLINE_THRESHOLD_MS passes without a new advance -> Offline!
  const offlineEval = evaluateTrackedTerminals(
    [s2],
    t0 + 7_000 + TERMINAL_CLIENT_OFFLINE_THRESHOLD_MS + 1_000,
    0
  );
  assert.equal(offlineEval.length, 1);
  assert.equal(offlineEval[0].isOnline, false);
  assert.equal(offlineEval[0].cashSessionId, 'cs_101');

  // If terminal already stopped heartbeats 35s BEFORE Admin opened page, immediate Offline on load
  const staleOnLoad = reconcileTrackedHeartbeat(
    undefined,
    { ...baseDoc, updatedAtMs: t0 - 35_000 },
    t0
  );
  const staleEval = evaluateTrackedTerminals([staleOnLoad], t0, 0);
  assert.equal(staleEval[0].isOnline, false);

  // Merge Firestore + Express respects faster Express offline signal when no newer Firestore heartbeat exists
  const merged = mergeRemoteTerminalLists(
    [{ ...onlineEval[0], lastSeenIso: new Date(t0).toISOString(), updatedAtIso: new Date(t0).toISOString() }],
    [{ ...onlineEval[0], isOnline: false, branchCode: 'ACC', lastSeenIso: new Date(t0).toISOString(), offlineSinceIso: new Date(t0 + 14_000).toISOString(), updatedAtIso: new Date(t0 + 15_000).toISOString() }]
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].isOnline, false);
  assert.equal(merged[0].branchCode, 'ACC');

  // 8. Laptop Admin / Branch Terminal presence on non-POS route goes offline when heartbeat expires
  await recordTerminalHeartbeatServer(
    {
      tabId: 'tab_laptop_admin',
      organizationId: 'org_alpha',
      organizationName: 'Alpha Mart',
      branchId: 'br_accra',
      branchCode: 'ACC',
      branchName: 'Accra Main',
      userId: 'uid_admin_laptop',
      userName: 'Kwame Admin',
      roleName: 'Super Admin',
      terminalName: 'Admin / Branch Terminal',
      route: '/dashboard',
      status: 'online',
      queuedCount: 0,
    },
    t0
  );
  const laptopOfflineList = await listTerminalStatusesServer(
    { organizationId: 'org_alpha' },
    t0 + TERMINAL_OFFLINE_THRESHOLD_MS + 1000
  );
  assert.equal(laptopOfflineList.length, 1);
  assert.equal(laptopOfflineList[0].tabId, 'tab_laptop_admin');
  assert.equal(laptopOfflineList[0].terminalName, 'Admin / Branch Terminal');
  assert.equal(laptopOfflineList[0].isOnline, false);

  // 9. Laptop whose local clock lags 60s behind server still detects stale terminal immediately via serverClockOffsetMs
  const laggedLaptopLocalNow = t0 - 60_000;
  const serverClockOffsetMs = 60_000;
  const staleForLaggedLaptop = reconcileTrackedHeartbeat(
    undefined,
    { ...baseDoc, updatedAtMs: t0 - 30_000 },
    laggedLaptopLocalNow
  );
  const skewedEval = evaluateTrackedTerminals(
    [staleForLaggedLaptop],
    laggedLaptopLocalNow,
    serverClockOffsetMs
  );
  assert.equal(skewedEval[0].isOnline, false);

  // 10. Strict fail-closed & cross-tenant isolation checks
  resetTerminalPresenceMemoryForTests();
  await recordTerminalHeartbeatServer(
    {
      tabId: 'shared_browser_tab_1',
      organizationId: 'tenant_a',
      organizationName: 'Tenant A Shop',
      branchId: 'HQ',
      branchName: 'Main Branch',
      userId: 'uid_a_cashier',
      userName: 'Alice A',
      status: 'offline',
      queuedCount: 3,
    },
    t0
  );
  await recordTerminalHeartbeatServer(
    {
      tabId: 'shared_browser_tab_1',
      organizationId: 'tenant_b',
      organizationName: 'Tenant B Market',
      branchId: 'HQ',
      branchName: 'Main Branch',
      userId: 'uid_b_cashier',
      userName: 'Bob B',
      status: 'online',
      queuedCount: 0,
    },
    t0
  );

  // Missing / empty organizationId must NEVER scan all tenants
  assert.equal((await listTerminalStatusesServer({}, t0)).length, 0);
  assert.equal((await listTerminalStatusesServer({ organizationId: '' }, t0)).length, 0);
  assert.equal((await listTerminalStatusesServer({ organizationId: '   ' }, t0)).length, 0);

  // Tenant A sees ONLY Tenant A's offline cashier; Tenant B sees ONLY Tenant B's online cashier
  const tenantAOnly = await listTerminalStatusesServer({ organizationId: 'tenant_a' }, t0);
  assert.equal(tenantAOnly.length, 1);
  assert.equal(tenantAOnly[0].organizationId, 'tenant_a');
  assert.equal(tenantAOnly[0].userName, 'Alice A');
  assert.equal(tenantAOnly[0].isOnline, false);
  assert.equal(tenantAOnly[0].queuedCount, 3);

  const tenantBOnly = await listTerminalStatusesServer({ organizationId: 'tenant_b' }, t0);
  assert.equal(tenantBOnly.length, 1);
  assert.equal(tenantBOnly[0].organizationId, 'tenant_b');
  assert.equal(tenantBOnly[0].userName, 'Bob B');
  assert.equal(tenantBOnly[0].isOnline, true);
  assert.equal(tenantBOnly[0].queuedCount, 0);

  // Local storage queue/presence isolation & storage-key matching
  const store = new Map<string, string>();
  const mockStorage = {
    get length() {
      return store.size;
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    getItem(k: string) {
      return store.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
    removeItem(k: string) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { localStorage: mockStorage };
  try {
    const freshIso = new Date().toISOString();
    mockStorage.setItem(
      'skymaxpos_offline_terminals_v1_tenant_a',
      JSON.stringify({
        tab_a: {
          tabId: 'tab_a',
          organizationId: 'tenant_a',
          branchId: 'HQ',
          userId: 'uid_a',
          userName: 'Alice A',
          isOnline: false,
          queuedCount: 2,
          updatedAtIso: freshIso,
        },
        injected_b: {
          tabId: 'tab_b',
          organizationId: 'tenant_b',
          branchId: 'HQ',
          userId: 'uid_b',
          userName: 'Bob B',
          isOnline: false,
          queuedCount: 5,
          updatedAtIso: freshIso,
        },
      })
    );
    mockStorage.setItem(
      'skymaxpos_offline_terminals_v1_tenant_b',
      JSON.stringify({
        tab_b: {
          tabId: 'tab_b',
          organizationId: 'tenant_b',
          branchId: 'HQ',
          userId: 'uid_b',
          userName: 'Bob B',
          isOnline: false,
          queuedCount: 1,
          updatedAtIso: freshIso,
        },
      })
    );
    mockStorage.setItem(
      'skymaxpos_offline_sales_v1_tenant_a',
      JSON.stringify([
        { queueId: 'q_a', organizationId: 'tenant_a', branchId: 'HQ', cashierId: 'uid_a', totalMinor: 100 },
        { queueId: 'q_b_leak', organizationId: 'tenant_b', branchId: 'HQ', cashierId: 'uid_b', totalMinor: 999 },
      ])
    );

    assert.equal(getOfflineTerminalPresences('').length, 0);
    const localA = getOfflineTerminalPresences('tenant_a');
    assert.equal(localA.length, 1);
    assert.equal(localA[0].organizationId, 'tenant_a');
    const localB = getOfflineTerminalPresences('tenant_b');
    assert.equal(localB.length, 1);
    assert.equal(localB[0].organizationId, 'tenant_b');
    assert.equal(getAllOfflineTerminalPresences().length, 2);

    const queueA = getOfflineSalesQueue('tenant_a');
    assert.equal(queueA.length, 1);
    assert.equal(queueA[0].queueId, 'q_a');

    assert.equal(isOfflineStorageKeyForOrg('skymaxpos_offline_sales_v1_tenant_a', 'tenant_a'), true);
    assert.equal(isOfflineStorageKeyForOrg('skymaxpos_offline_sales_v1_tenant_b', 'tenant_a'), false);
    assert.equal(isOfflineStorageKeyForOrg('skymaxpos_offline_terminals_v1_tenant_a', 'tenant_a'), true);
    assert.equal(isOfflineStorageKeyForOrg('skymaxpos_offline_terminals_v1_tenant_b', 'tenant_a'), false);
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }

  console.log('ALL TERMINAL PRESENCE TESTS PASSED');
}

runTerminalPresenceTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
