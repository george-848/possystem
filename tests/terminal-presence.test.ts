import assert from 'node:assert/strict';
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

  console.log('ALL TERMINAL PRESENCE TESTS PASSED');
}

runTerminalPresenceTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
