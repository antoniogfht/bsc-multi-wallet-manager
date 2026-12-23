# Security Policy

BSC Multi-Wallet Manager holds private keys and sends transactions that cannot be reversed. This document explains how to report a vulnerability, what the app protects and what it does **not** protect.

The source code has not been audited by an independent security firm.

## Supported versions

| Version | Supported |
| --- | --- |
| Latest commit on the `main` branch | Yes |
| Older versions and modified copies | No |

Please check that the problem still exists on the latest version before you report it.

## Reporting a vulnerability

**Do not open a public issue for a security problem.** Use GitHub's private reporting:

1. Open the **Security** tab of this repository.
2. Click **Report a vulnerability** and describe the problem.

Only the maintainers can see the report. This is a volunteer project, so no response time is promised.

**Never include a real private key, seed phrase, vault password, API key or your `data` folder**, not even in a private report. Reproduce the problem with the demo, with a test network or with newly generated empty wallets. The maintainers will never ask for your keys.

### What to include

- the version or commit, and the versions of Windows, Node.js and the browser;
- what an attacker can do and what they need for it;
- the steps to reproduce it, or a minimal proof of concept with test data;
- the affected file or function, if you know it;
- a suggested fix, if you have one.

### Responsible disclosure

- Give the maintainers a reasonable chance to fix the problem before you publish details.
- Test only with your own wallets and your own copy of the app. Do not access other people's data or assets, and do not attack the third-party services the app uses.
- Tell us if you want to be named in the advisory.

### Scope

In scope: leaks of private keys, passwords or API keys; access to the local API from another website or computer; transfers the user did not confirm, duplicate transfers, wrong recipients, amounts or networks; weaknesses of the encrypted vault; vulnerable dependencies that affect the app.

Out of scope: attacks that need malware or administrator rights on the user's computer, problems in third-party services, and the known limitations listed below. Ideas that reduce those limitations are still welcome as normal issues.

## Safe use

1. **Do not use wallets that hold large assets.** These are hot wallets. Large assets belong in a hardware wallet.
2. **Use a separate Master Gas Wallet** with only enough BNB for gas.
3. **Keep a copy of your private keys somewhere else.** The app cannot recover keys or the vault password.
4. **Try one wallet and a small amount first** whenever you use a new destination or token.
5. **Compare the whole destination address** with your original record. Attackers create addresses with the same first and last characters.
6. **Click Lock wallets** when you leave the computer, and run `STOP.bat` when you finish.
7. **Do not let the browser save the vault password.** A saved password may sync to your online account.
8. **Be careful with browser extensions.** An extension that can read every page can also read the key input box. Set `CHROME_INCOGNITO=1` in `.env` to open an incognito window, where extensions are off by default.
9. **Delete the TXT or CSV file with your keys** after importing, and clear the clipboard history (Win+V).
10. **Turn on disk encryption** such as BitLocker.
11. **Ignore unknown tokens.** A token that appears by itself with a link in its name is almost certainly a scam.

## Where private keys go

```text
You paste a key → browser tab → http://127.0.0.1 → RAM of the Node.js process → signing
                                                        ↓ only if you create a vault
                                                  data/app.db (AES-256-GCM)
```

Signed transactions and wallet addresses go to the Internet. Private keys do not. [PRIVACY.md](PRIVACY.md) lists every service that is contacted.

## The web version

The web version signs in your browser and has no server that receives keys. It has the same transaction checks as the Windows app. These points are different:

| Point | Explanation |
| --- | --- |
| You trust the website each time you open it | The code is downloaded again on every visit. Someone who takes over the GitHub or Cloudflare account of the project could publish code that steals keys. The Windows app changes only when you update it |
| Copies of the website | A fake page looks the same and can take your keys. The only address is `https://bsc-wallet-manager.pages.dev/app/` |
| Browser extensions | An extension that can read every page can read a key while you paste it. Use a browser profile without extensions |
| Storage | The database is in the private file storage of the browser, for this website only. It is not encrypted, except for the vault. Clearing the browser data deletes it |
| Closing the tab | Without a vault, the keys are gone. A running batch stops at once and continues after **Resume**, with the same crash recovery as the Windows app |

Protections: keys stay in the memory of a Web Worker, which scripts of the page cannot read. The Content Security Policy allows scripts only from the website itself and connections only to a fixed list of servers. There are no analytics and no scripts from other websites. Only one tab at a time can use the database, which prevents duplicate nonces.

The web version works with BSC Mainnet only, so every transaction uses real assets. It has been tested on a simulated chain and on a local copy of BSC Mainnet, not with real money.

## Protections in place

**Keys**

- Keys stay in RAM by default. They are written to disk only if you create an encrypted vault.
- The vault encrypts each key with AES-256-GCM and binds it to its address. The data key is wrapped with a key derived from your password with scrypt (N=131072, r=8, p=1, random salt). Password attempts run one at a time, and the waiting time grows after repeated failures.
- Locking the wallets overwrites the key buffers with zeros. By default this happens automatically after 15 idle minutes, except while a batch is running.
- No API returns a private key, and there is no key export.
- Logs and error messages go through a filter that hides long hexadecimal strings, URL paths and API keys. Import errors give the line number and never repeat the content.
- Seed phrases are refused, and text that looks like a secret is never saved as a wallet label.
- Publicly known private keys are refused on BSC Mainnet, also as a destination.

**Access**

- The server listens on `127.0.0.1` only.
- Every request is checked for Host, Origin and Sec-Fetch-Site, and every API call needs a random session token. This blocks other websites (CSRF, DNS rebinding).
- A strict Content Security Policy blocks external scripts and connections.
- Two copies of the app cannot use the same data folder, which prevents duplicate nonces.

**Transactions**

- The chain ID of every RPC endpoint is checked, and transactions are signed for one chain ID only.
- Wrong checksums, burn addresses and transfers of a token to its own contract are refused.
- Nothing is sent before you have seen a preview and typed the last 6 characters of the destination.
- Transfers are simulated before gas is funded, and the gas limit of a transaction is capped.
- A signed transaction is saved before it is broadcast. After a crash, the app asks the network what happened before it signs anything new. If the result stays unknown, you have to check and confirm it.

## Known limitations

| Risk | Explanation |
| --- | --- |
| Malware on the computer | Software running on your computer can read memory, the keyboard and the clipboard. No app on that computer can stop it |
| Other programs and users on the same computer | The session token protects against websites, not against local programs. While the wallets are unlocked, a program or another Windows user on this computer can connect to `127.0.0.1` and use the app. Do not use the app on a shared computer |
| Keys left in RAM | The main buffers are overwritten, but temporary copies made by JavaScript disappear only when memory is reclaimed or the app closes. Windows may also write RAM to the page file or the hibernation file |
| Weak vault password | Anyone who gets `data/app.db` can try passwords offline. Use a long sentence |
| The rest of the database is not encrypted | Addresses, labels, balances, settings and history are plain. Someone who can change the file can change them, including the address of the Master Gas Wallet. Compare addresses before you confirm |
| Signed transactions without a result | They are stored for crash recovery and deleted once the result is known. Whoever obtains one can broadcast it, but cannot change it |
| Dishonest RPC endpoints | An endpoint can report wrong balances or hide results. The app asks several endpoints before it decides that a transaction was dropped, but it does not verify the blockchain itself |
| Malicious tokens | A contract can block transfers, charge fees, imitate another token or behave differently after the simulation. Compare the contract address with an official source |
| Keys that leaked earlier | A bot can take BNB as soon as the Master Gas Wallet sends it. The app detects this and stops funding that wallet, but the BNB already sent is lost |
| API keys in URLs | Some providers expect the API key in the URL. It travels over HTTPS, but the provider may log it |
| Third-party packages | Versions are pinned, install scripts are turned off and known vulnerabilities are checked, but you still trust their publishers |

## If you think a key has leaked

1. From a **different computer**, create a new wallet and move your assets there.
2. Do not add BNB to the leaked wallet. Bots usually take it immediately.
3. Stop using that key for good. Changing the vault password does not help, because the leaked key still works.
