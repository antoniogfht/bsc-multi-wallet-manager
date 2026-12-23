import { describe, expect, it } from 'vitest';
import {
  addPercent,
  affordableGasPrice,
  allocateFunding,
  fundingAmount,
  NATIVE_TRANSFER_GAS,
  planNative,
  planSweep,
  requiredBnb,
  resolveGasPrice,
} from '../../server/core/gas.ts';
import { WindowQuota } from '../../server/core/sync.ts';
import { formatUnits, parseBnb, parseGwei, parseUnits, priceToDecimalString, usdMicros } from '../../server/core/units.ts';

describe('token decimals', () => {
  it('converts exactly with many kinds of decimals', () => {
    expect(parseUnits('1000', 18)).toBe(1000n * 10n ** 18n);
    expect(parseUnits('0.000001', 6)).toBe(1n);
    expect(parseUnits('12.34', 9)).toBe(12_340_000_000n);
    expect(parseUnits('7', 0)).toBe(7n);
    expect(parseUnits('1.500', 1)).toBe(15n);
  });

  it('keeps large numbers beyond the limit of number', () => {
    const text = '123456789012345678901234567890.123456789012345678';
    const units = parseUnits(text, 18);
    expect(units).toBe(123456789012345678901234567890123456789012345678n);
    expect(formatUnits(units, 18)).toBe(text);
  });

  it('refuses instead of rounding silently', () => {
    expect(() => parseUnits('0.1234567', 6)).toThrow(/at most 6/);
    for (const bad of ['', '-1', '1e18', '1,5', 'abc', '.', '1.', '0x10', ' ', 'NaN', 'Infinity']) {
      expect(() => parseUnits(bad, 18), bad).toThrow();
    }
  });

  it('formatting and parsing back gives the same value', () => {
    for (const v of [0n, 1n, 10n, 999_999n, 10n ** 18n, 10n ** 18n + 1n, 2n ** 256n - 1n]) {
      for (const d of [0, 6, 8, 9, 18]) expect(parseUnits(formatUnits(v, d), d)).toBe(v);
    }
    expect(formatUnits(-1_500_000n, 6)).toBe('-1.5');
  });
});

describe('USD value', () => {
  it('reads prices in exponent notation', () => {
    expect(priceToDecimalString(1.2e-9)).toBe('0.0000000012');
    expect(priceToDecimalString(450.638)).toBe('450.638');
    expect(priceToDecimalString(1.5e21)).toBe('1500000000000000000000');
    expect(priceToDecimalString('0.9996')).toBe('0.9996');
    expect(priceToDecimalString('not a number')).toBeNull();
    expect(priceToDecimalString(Number.NaN)).toBeNull();
    expect(priceToDecimalString(-1)).toBeNull();
  });

  it('uses integer arithmetic for any decimals', () => {
    expect(usdMicros(parseUnits('1000', 18), 18, '0.9996')).toBe(999_600_000n);
    expect(usdMicros(parseUnits('2.5', 6), 6, '4')).toBe(10_000_000n);
    expect(usdMicros(10n ** 30n, 18, '0.0000000012')).toBe(1_200_000_000n);
  });
});

describe('gas arithmetic', () => {
  const gasPrice = parseGwei('0.05');

  it('adding a percentage always rounds up', () => {
    expect(addPercent(100n, 20)).toBe(120n);
    expect(addPercent(1n, 1)).toBe(2n);
    expect(addPercent(21_000n, 0)).toBe(21_000n);
    expect(addPercent(1000n, 12.5)).toBe(1125n);
  });

  it('Required BNB includes the transfer fee, the sweep fee and the buffer', () => {
    const required = requiredBnb({ transferGasLimit: 60_000n, sweepGasLimit: 21_000n, gasPrice, safetyBufferPct: 10 });
    expect(required).toBe((81_000n * gasPrice * 110n) / 100n);
    const noSweep = requiredBnb({ transferGasLimit: 60_000n, sweepGasLimit: 0n, gasPrice, safetyBufferPct: 0 });
    expect(noSweep).toBe(60_000n * gasPrice);
  });

  it('Funding = max(0, Required − Current)', () => {
    expect(fundingAmount(100n, 0n)).toBe(100n);
    expect(fundingAmount(100n, 30n)).toBe(70n);
    expect(fundingAmount(100n, 100n)).toBe(0n);
    expect(fundingAmount(100n, 500n)).toBe(0n);
  });

  it('picks the gas price from the floor, the factor and the ceiling', () => {
    const policy = { multiplierPct: 110, minWei: parseGwei('0.05'), maxWei: parseGwei('1') };
    expect(resolveGasPrice(parseGwei('0.05'), policy)).toBe(parseGwei('0.055'));
    expect(resolveGasPrice(1n, policy)).toBe(parseGwei('0.05'));
    expect(resolveGasPrice(parseGwei('0.95'), policy)).toBe(parseGwei('1'));
    expect(() => resolveGasPrice(parseGwei('1.1'), policy)).toThrow(/above your limit/);
  });

  it('the affordable gas price is never below the network floor', () => {
    const range = { floor: 50n, price: 60n };
    expect(affordableGasPrice(60_000n, 1000n, range)).toBe(60n);
    expect(affordableGasPrice(99_000n, 1000n, range)).toBe(60n);
    expect(affordableGasPrice(55_900n, 1000n, range)).toBe(55n);
    expect(affordableGasPrice(50_000n, 1000n, range)).toBe(50n);
    expect(affordableGasPrice(49_999n, 1000n, range)).toBeNull();
    // What the network takes on top of gas is not available for the gas price.
    expect(affordableGasPrice(60_000n, 1000n, range, 5_000n)).toBe(55n);
    expect(affordableGasPrice(60_000n, 1000n, range, 10_001n)).toBeNull();
    expect(affordableGasPrice(5n, 1000n, range, 10_000n)).toBeNull();
  });
});

describe('sweep arithmetic', () => {
  it('brings the balance to exactly 0 when gasUsed = gasLimit', () => {
    const balance = parseBnb('0.000123456789012345');
    const plan = planSweep(balance, NATIVE_TRANSFER_GAS, parseGwei('0.05'));
    expect(plan.value + plan.fee).toBe(balance);
    expect(plan.dust).toBe(0n);
  });

  it('reports dust when the balance does not cover the fee', () => {
    const fee = NATIVE_TRANSFER_GAS * 50_000_000n;
    expect(planSweep(fee, NATIVE_TRANSFER_GAS, 50_000_000n)).toEqual({ value: 0n, fee, dust: fee });
    expect(planSweep(fee + 1n, NATIVE_TRANSFER_GAS, 50_000_000n).value).toBe(1n);
    expect(planSweep(0n, NATIVE_TRANSFER_GAS, 50_000_000n)).toEqual({ value: 0n, fee, dust: 0n });
    expect(planSweep(fee + 100n, NATIVE_TRANSFER_GAS, 50_000_000n, 99n)).toEqual({ value: 1n, fee: fee + 99n, dust: 0n });
  });
});

describe('BNB transfer with the fee paid by the sender', () => {
  const range = { floor: 50n, price: 60n };
  const gas = 1000n;

  it('everything: the value plus the fee equals the balance exactly', () => {
    for (const balance of [60_001n, 99_999n, 10n ** 18n]) {
      const p = planNative(balance, null, gas, range);
      expect(p?.gasPrice).toBe(60n);
      expect((p?.value ?? 0n) + (p?.fee ?? 0n)).toBe(balance);
    }
  });

  it('a balance close to the fee lowers the gas price down to the floor, below the floor it is skipped', () => {
    expect(planNative(55_001n, null, gas, range)).toEqual({ value: 1n, fee: 55_000n, gasPrice: 55n });
    expect(planNative(50_001n, null, gas, range)).toEqual({ value: 1n, fee: 50_000n, gasPrice: 50n });
    expect(planNative(50_000n, null, gas, range)).toBeNull();
    expect(planNative(0n, null, gas, range)).toBeNull();
    expect(planNative(65_001n, null, gas, range, 10_000n)).toEqual({ value: 1n, fee: 65_000n, gasPrice: 55n });
    expect(planNative(60_000n, null, gas, range, 10_000n)).toBeNull();
  });

  it('fixed amount: the fee comes on top and never eats into the amount', () => {
    expect(planNative(160_000n, 100_000n, gas, range)).toEqual({ value: 100_000n, fee: 60_000n, gasPrice: 60n });
    expect(planNative(150_000n, 100_000n, gas, range)).toEqual({ value: 100_000n, fee: 50_000n, gasPrice: 50n });
    expect(planNative(149_999n, 100_000n, gas, range)).toBeNull();
    expect(planNative(100_000n, 100_000n, gas, range)).toBeNull();
    expect(planNative(5n, 100_000n, gas, range)).toBeNull();
  });
});

describe('stacked limits of the free sources', () => {
  it('waits for the window that stays blocked the longest', () => {
    const q = new WindowQuota([{ limit: 2, ms: 1000 }, { limit: 3, ms: 10_000 }]);
    expect(q.waitMs(0)).toBe(0);
    q.take(0);
    q.take(100);
    expect(q.waitMs(200)).toBe(800);
    expect(q.waitMs(1000)).toBe(0);
    q.take(1000);
    expect(q.waitMs(2500)).toBe(7500);
    expect(q.waitMs(10_000)).toBe(0);
  });

  it('never passes the limits, even when called continuously', () => {
    const windows = [{ limit: 2, ms: 100 }, { limit: 5, ms: 1000 }];
    const q = new WindowQuota(windows);
    const calls: number[] = [];
    for (let now = 0; now < 5000; now += 7) {
      if (q.waitMs(now) > 0) continue;
      q.take(now);
      calls.push(now);
    }
    for (const { limit, ms } of windows) {
      for (const start of calls) expect(calls.filter((t) => t >= start && t < start + ms).length).toBeLessThanOrEqual(limit);
    }
    expect(calls.length).toBeGreaterThanOrEqual(24);
  });

  it('when the provider says the quota is used up, waits as long as requested', () => {
    const q = new WindowQuota([{ limit: 5, ms: 1000 }]);
    q.block(61_000, 500);
    expect(q.waitMs(500)).toBe(61_000);
    expect(q.waitMs(61_500)).toBe(0);
  });
});

describe('sharing the Master Gas Wallet budget', () => {
  it('keeps the reserve and counts the sending fees of the Master Gas Wallet', () => {
    const r = allocateFunding(
      [
        { id: 1, funding: 100n, fee: 10n },
        { id: 2, funding: 0n, fee: 10n },
        { id: 3, funding: 100n, fee: 10n },
        { id: 4, funding: 50n, fee: 10n },
      ],
      1_000n,
      720n,
    );
    // Budget 280: wallet 1 costs 110, wallet 3 costs 110, the remaining 60 is just enough for wallet 4 (50 + 10).
    expect(r).toEqual({ funded: [1, 2, 3, 4], short: [], totalFunding: 250n, totalFundFee: 30n });
  });

  it('skips a wallet the budget cannot cover but still considers smaller ones after it', () => {
    const r = allocateFunding(
      [
        { id: 1, funding: 500n, fee: 10n },
        { id: 2, funding: 40n, fee: 10n },
        { id: 3, funding: 0n, fee: 10n },
      ],
      100n,
      0n);
    expect(r.short).toEqual([1]);
    expect(r.funded).toEqual([2, 3]);
  });

  it('funds nothing when the balance is below the reserve', () => {
    const r = allocateFunding([{ id: 1, funding: 1n, fee: 0n }], 99n, 100n);
    expect(r.short).toEqual([1]);
    expect(r.totalFunding).toBe(0n);
  });
});
