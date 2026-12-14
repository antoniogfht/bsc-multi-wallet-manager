import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newWallet, newWallets, Rig, until } from '../helpers/rig.ts';
import { BNB, FaultyRpc, TestChain } from '../helpers/testchain.ts';

describe('background tasks', () => {
  let chain: TestChain;
  let rig: Rig;
  beforeAll(async () => {
    chain = await TestChain.start();
  });
  afterAll(() => chain.stop());
  beforeEach(() => {
    rig = new Rig(chain);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rig.dispose();
  });

  it('locks itself and removes keys from RAM after inactivity', async () => {
    const [w] = newWallets(1);
    rig.importWallets([w!]);
    rig.configure({ security: { autoLockMinutes: 1 } });
    rig.services.touch();
    rig.services.startBackground();
    await new Promise((r) => setTimeout(r, 2300));
    expect(rig.services.vault.size).toBe(1);

    const real = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => real() + 61_000);
    await until(() => rig.services.vault.size === 0, 'auto-lock');
    expect(rig.services.portfolio.listWallets(31337)[0]).toMatchObject({ address: w!.address, hasKey: false });
  });

  it('does not lock itself while transactions are running', async () => {
    const token = await chain.deploy('TestToken', ['T', 'T', 18]);
    const sources = newWallets(2);
    for (const s of sources) await chain.mint(token, s.address, BNB);
    rig.importWallets(sources);
    await rig.setupMaster();
    rig.configure({ security: { autoLockMinutes: 1 } });
    const job = await rig.plan(token, sources, newWallet().address);
    rig.services.startBackground();
    await chain.automine(false);
    try {
      rig.services.engine.start(job.id);
      const real = Date.now;
      vi.spyOn(Date, 'now').mockImplementation(() => real() + 61_000);
      await new Promise((r) => setTimeout(r, 4500));
      expect(rig.services.vault.size).toBe(3);
      vi.restoreAllMocks();
    } finally {
      await chain.automine(true);
    }
    await until(async () => {
      await chain.mine();
      return rig.services.engine.activeJobId === null;
    }, 'the batch to finish');
    expect(rig.job(job.id).status).toBe('completed');
  });

  it('refreshes balances at the chosen interval', async () => {
    const [w] = newWallets(1);
    rig.importWallets([w!]);
    await rig.services.portfolio.scan(31337, { discover: false });
    await chain.setBalance(w!.address, 5n * BNB);
    rig.configure({ refresh: { autoRefreshSec: 1 } });
    rig.services.startBackground();
    await until(() => rig.services.portfolio.cachedBalance(31337, w!.address)?.amount === (5n * BNB).toString(), 'the automatic refresh');
  });

  it('when the RPC changes during a check, the old result does not overwrite the new one', async () => {
    const slow = await FaultyRpc.start(chain.url);
    const rig2 = new Rig(chain, slow.url);
    try {
      // The default RPC hangs; the user adds a working one while the first check is still waiting.
      slow.intercept = () => 'hang';
      const first = rig2.services.probeNetwork();
      rig2.services.setCustomRpcs(31337, [chain.url]);
      await first;
      const { networkStatus } = rig2.services.state();
      expect(networkStatus.connected).toBe(true);
      expect(networkStatus.endpoints[0]).toMatchObject({ custom: true, healthy: true });
    } finally {
      await rig2.dispose();
      await slow.stop();
    }
  });
});
