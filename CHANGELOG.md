# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Web version for BSC Mainnet: the same app, running completely in the browser, with nothing to install. The data stays in the browser.
- Project website in English and Vietnamese, in the `site` folder.

### Security

- An RPC that never stops sending is cut off after 10 MB. Before, it could fill the memory of the computer or the browser tab until the request timed out.

### Fixed

- `START.bat` compares the content of the source files instead of their dates. Before, an update copied from a ZIP file could keep the old interface running on the new server.

## [1.0.0] - 2026-12-14

First public version of the source code.

### Features

- Import of private keys from a text box, TXT or CSV, with duplicate detection and an optional address check.
- BNB and BEP-20 balances through Multicall3, with failover between several RPC endpoints and a chain ID check.
- Token discovery through Binplorer, Binance Web3 and the PancakeSwap token list, and optionally through Binplorer, Moralis, Ankr or NodeReal with your own API key.
- Reference prices in USD from DefiLlama and DexScreener.
- Batch transfers of BNB or one BEP-20 token from many wallets to one destination: full balance, fixed amount, or only wallets above a minimum.
- Automatic gas funding from a Master Gas Wallet, and a sweep of the leftover BNB back to it.
- Preview and separate confirmation before every batch. Cancel, retry and resume.
- Recovery after a crash or power cut without duplicate transactions.
- Optional encrypted vault, lock button and auto-lock.
- Transaction history and export to CSV and Excel.
- English and Vietnamese interface.
- Demo mode with a simulated chain.

### Security

Hardening done during the internal review before publication:

- Crash recovery and cancellation ask the network before a signed transaction is treated as not sent.
- The gas limit of a transaction is capped, so a malicious token cannot burn a large fee.
- Seed phrases in an import file are refused, and secrets are never saved as wallet labels.
- Publicly known private keys are refused on BSC Mainnet, also as a destination and as the Master Gas Wallet.
- The API guard works on the matched route and cannot be bypassed with an encoded path.
- Password attempts are processed one at a time, and the waiting time applies to every password check.
- Stricter filtering of logs and provider errors. Redirects from external services are not followed.
