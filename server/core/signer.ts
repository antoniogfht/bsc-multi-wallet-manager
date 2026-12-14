/**
 * Signs transactions directly from the bytes of the private key.
 *
 * viem's `privateKeyToAccount` is not used because it needs the key as a hex string: JavaScript
 * strings are immutable, cannot be overwritten and stay in memory, while a Buffer can be wiped
 * with fill(0) when the wallets are locked.
 */

import { secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, keccak256, serializeTransaction, toHex } from 'viem';
import type { Hex } from 'viem';
import { publicKeyToAddress } from 'viem/accounts';
import type { Address, Hash } from '../../shared/types.ts';

export interface LegacyTx {
  chainId: number;
  nonce: number;
  gasPrice: bigint;
  gas: bigint;
  to: Address;
  value: bigint;
  data: Hex;
}

export interface SignedTx {
  raw: Hex;
  hash: Hash;
}

export function isValidPrivateKey(key: Uint8Array): boolean {
  return key.length === 32 && secp256k1.utils.isValidPrivateKey(key);
}

export function addressFromKey(key: Uint8Array): Address {
  return publicKeyToAddress(bytesToHex(secp256k1.getPublicKey(key, false)));
}

/** Signs a legacy (type 0) transaction with EIP-155 protection: the signature is valid only on that chainId. */
export function signLegacyTx(tx: LegacyTx, key: Uint8Array): SignedTx {
  if (!Number.isInteger(tx.chainId) || tx.chainId <= 0) throw new Error('Invalid chainId');
  const request = { type: 'legacy' as const, ...tx };
  const digest = keccak256(serializeTransaction(request), 'bytes');
  const sig = secp256k1.sign(digest, key, { lowS: true });
  const raw = serializeTransaction(request, {
    r: toHex(sig.r, { size: 32 }),
    s: toHex(sig.s, { size: 32 }),
    v: sig.recovery === 0 ? 27n : 28n,
  });
  return { raw, hash: keccak256(raw) };
}
