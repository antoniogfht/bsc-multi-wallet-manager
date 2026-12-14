/** Parses private keys from the text box, TXT or CSV. Never puts the content of a line into an error message. */

import type { Address, ImportLineError } from '../../shared/types.ts';
import { addressFromKey, isValidPrivateKey } from './signer.ts';

export interface ParsedKey {
  line: number;
  address: Address;
  key: Buffer;
  label: string;
}

export interface ParseOutcome {
  keys: ParsedKey[];
  duplicates: Address[];
  errors: ImportLineError[];
}

export const MAX_IMPORT_LINES = 5000;

const KEY_RE = /^(?:0x)?([0-9a-fA-F]{64})$/;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** Addresses of the public default keys (Anvil/Hardhat). Anyone has these private keys. */
const PUBLIC_TEST_ADDRESSES = new Set<string>([
  '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
  '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65',
  '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc',
  '0x976EA74026E726554dB657fA54763abd0C3a0aa9',
  '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
  '0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f',
  '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720',
]);

/** Anyone has the private key of this address, because it is printed in the documentation of developer tools. */
export const isPublicTestAddress = (address: string): boolean => PUBLIC_TEST_ADDRESSES.has(address);

export function isWeakKey(key: Uint8Array): boolean {
  return key.subarray(0, 26).every((b) => b === 0);
}

const LABEL_HEADER_RE = /^(?:wallet[ _-]?)?(?:label|name|alias|tag|note|nhãn|tên|tên ví|ghi chú)$/i;
/** The shortest seed phrase has 12 words. */
const SEED_WORDS = 12;

/**
 * Text that looks like a seed phrase, or one long string without spaces (another kind of key, a password,
 * an API key). Wallet labels are stored unencrypted, so such content is never accepted as a label.
 */
export function looksLikeSecret(text: string): boolean {
  const words = text.trim().split(/\s+/);
  return words.length >= SEED_WORDS || words.some((w) => w.length >= 32);
}

/** A seed phrase in a single column, or with one word per column. */
function hasSeedPhrase(fields: string[]): boolean {
  return (
    fields.some((f) => f.split(/\s+/).length >= SEED_WORDS) ||
    fields.filter((f) => /^[a-z]{3,8}$/i.test(f)).length >= SEED_WORDS
  );
}

function describeInvalid(fields: string[]): string {
  if (fields.some((f) => ADDRESS_RE.test(f))) {
    return 'This is a wallet address, not a private key';
  }
  if (hasSeedPhrase(fields)) {
    return 'This looks like a seed phrase. The app only accepts one private key per wallet, never a seed phrase';
  }
  const hexish = fields.find((f) => /^(?:0x)?[0-9a-fA-F]+$/.test(f) && f.length > 20);
  if (hexish) {
    const length = hexish.replace(/^0x/, '').length;
    return `A private key must have exactly 64 hex characters (this line has ${length})`;
  }
  return 'No valid private key found (64 hex characters)';
}

export function parseKeyList(text: string, options: { allowPublicTestKeys: boolean }): ParseOutcome {
  const out: ParseOutcome = { keys: [], duplicates: [], errors: [] };
  const seen = new Set<Address>();
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  /** Label column from the header row. undefined = no header, -1 = the header has no label column. */
  let labelColumn: number | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = i + 1;
    const cells = (lines[i] ?? '').split(/[,;\t]/).map((f) => f.trim().replace(/^["']|["']$/g, '').trim());
    const fields = cells.filter((f) => f !== '');
    if (fields.length === 0) continue;

    const matches = fields.map((f) => KEY_RE.exec(f)?.[1]).filter((m): m is string => m !== undefined);
    if (matches.length === 0) {
      const isHeader =
        line === 1 &&
        fields.some((f) => /private|key|address|label|name|khóa|ví/i.test(f)) &&
        !fields.some((f) => /^(?:0x)?[0-9a-f]{20,}$/i.test(f)) &&
        !hasSeedPhrase(fields);
      if (isHeader) labelColumn = cells.findIndex((c) => LABEL_HEADER_RE.test(c));
      else out.errors.push({ line, message: describeInvalid(fields) });
      continue;
    }
    if (matches.length > 1) {
      out.errors.push({ line, message: 'This line has more than one private key. Use one key per line' });
      continue;
    }
    if (hasSeedPhrase(fields)) {
      out.errors.push({
        line,
        message: 'This line contains a seed phrase. The app does not need it: remove it from the file and import again',
      });
      continue;
    }

    const key = Buffer.from(matches[0] as string, 'hex');
    if (!isValidPrivateKey(key)) {
      key.fill(0);
      out.errors.push({ line, message: 'Private key is outside the valid secp256k1 range' });
      continue;
    }
    const address = addressFromKey(key);
    if (!options.allowPublicTestKeys && (isWeakKey(key) || PUBLIC_TEST_ADDRESSES.has(address))) {
      key.fill(0);
      out.errors.push({
        line,
        message: 'This private key is public or easy to guess, so anyone could take the funds. Import refused',
      });
      continue;
    }
    const declared = fields.find((f) => ADDRESS_RE.test(f));
    if (declared && declared.toLowerCase() !== address.toLowerCase()) {
      key.fill(0);
      out.errors.push({ line, message: 'The address on this line does not match the private key' });
      continue;
    }
    if (seen.has(address)) {
      key.fill(0);
      out.duplicates.push(address);
      continue;
    }
    seen.add(address);
    const named = labelColumn === undefined ? undefined : (cells[labelColumn] ?? '');
    // A row that does not follow the header's column order (its label cell holds a key) is read as if there were no header.
    const candidate =
      named === undefined || KEY_RE.test(named)
        ? fields.find((f) => !KEY_RE.test(f) && !ADDRESS_RE.test(f) && !/^\d+$/.test(f))
        : named;
    const label = candidate && !looksLikeSecret(candidate) ? candidate : '';
    out.keys.push({ line, address, key, label: label.slice(0, 60) });
  }
  return out;
}

export function wipeParsed(keys: ParsedKey[]): void {
  for (const k of keys) k.key.fill(0);
}
