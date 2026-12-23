# Import many wallets

Vietnamese version: [docs/vi/import-wallets.md](vi/import-wallets.md).

Page **Wallets → Import wallets**.

## Steps

1. Paste a list of private keys, or click **Choose TXT / CSV file** (1 MB at most).
2. Click **Check**. The app derives the address of each key and reports bad lines and duplicates. Nothing is saved yet.
3. **Compare the addresses shown with your own wallets.** This is the surest way to know you did not paste the wrong keys.
4. Click **Import … wallets**.
5. Click **Scan for new tokens** to find the tokens in your wallets.

You import a wallet once. It then appears on every network, because a private key has the same address on all EVM networks.

Keys are hidden in the input box and are never shown again after the import.

## Format

TXT, one key per line, with or without `0x`:

```text
0x<64 hex characters>
<64 hex characters>
```

CSV, with optional label and address, columns in any order, separated by commas, semicolons or tabs:

```text
private_key,label,address
0x<64 hex characters>,Marketing wallet,0x<wallet address>
0x<64 hex characters>,Backup wallet,
```

An address column is recommended: if the address does not match the key, that line is refused. Each import takes 5,000 lines at most.

## What is refused

| Message | Meaning |
| --- | --- |
| This is a wallet address, not a private key | You pasted the address column |
| This looks like a seed phrase | The app does not accept seed phrases |
| This line contains a seed phrase | One column holds a seed phrase. Remove it from the file, the app does not need it |
| A private key must have exactly 64 hex characters | The key has missing or extra characters |
| The address on this line does not match the private key | Wrong key or wrong address |
| This private key is public or easy to guess | A well-known sample key. Money sent to it is lost |
| Skipped … duplicate keys | The key repeats in the list, or the wallet already has its key |

Bad lines do not block the valid ones.

## Using the same wallets next time

- **Default:** keys stay in RAM only. Closing the app or locking the wallets removes them, while the address list stays. Import the same file again and the keys attach to the right wallets, with labels and history kept.
- **Encrypted vault:** Settings → Security → **Create encrypted vault**, with a password of at least 10 characters. Next time you only enter the password. If you forget it, you have to import again from your own copy.

## After the import

- Click a column header to sort, search by address or label, or filter the wallets that hold a token.
- Select several wallets to copy their addresses or delete them together. Deleting only removes them from the app. Assets on the blockchain do not change, but make sure you still have a copy of the keys.
- **Export CSV** contains only addresses and balances, no private keys.
- Delete the TXT/CSV file with your keys when you no longer need it.
