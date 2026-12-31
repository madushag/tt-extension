# Cash Manager for tastytrade (Unofficial)

An **unofficial, community-built** Chrome extension for managing idle cash across your tastytrade accounts directly inside the tastytrade web platform (`my.tastytrade.com`). It is not affiliated with, endorsed by, or supported by tastytrade.

New here? Start with the [User Guide](USER_GUIDE.md). It walks through every screen and explains how to use the app.

## Contents

- [Overview](#overview)
- [Features](#features)
- [Auto-Invest warning](#auto-invest-warning)
- [Permissions](#permissions)
- [Privacy](#privacy)
- [Local Development](#local-development)
- [Changelog](#changelog)
- [Support](#support)
- [Disclaimer](#disclaimer)

---

## Overview

Cash Manager opens in two ways:

- **Embedded "Cash" sidebar module** — a **Cash** item with a green **EXT** badge in the left navigation on `my.tastytrade.com`
- **Chrome Side Panel** — click the extension icon in Chrome's toolbar

It uses your existing logged-in `my.tastytrade.com` session. No separate API keys or credentials are required or stored. An open, logged-in tastytrade tab is required for data, orders, and background checks.

On first use, the extension shows a privacy disclosure and asks for consent before retrieving brokerage data. See [PRIVACY.md](PRIVACY.md).

---

## Features

- **Cash Allocations** — idle-cash estimates, cash-ETF holdings, per-account target tickers, and cash-ETF order tickets
- **Auto-Invest** — optional per-account automatic cash-ETF orders
- **SPX Box Spreads** — build and submit 4-leg SPX box orders to borrow or lend cash
- **Settings** — check frequency, cash tickers, cash cushion, and automatic order caps

How to use these screens is in the [User Guide](USER_GUIDE.md).

---

## Auto-Invest warning

> **⚠️ CAUTION — DISCLAIMER & RISK WARNING**
>
> **Auto-Invest automatically submits real, live orders in your tastytrade account without asking for per-order confirmation.**
>
> Only enable Auto-Invest if you fully understand how it operates and are comfortable with the risks of automated order execution—including, but not limited to, unexpected fills, wide bid/ask spreads, settlement or margin interactions, API changes, and software bugs.
>
> **Use this feature strictly at your own discretion and risk.** This extension is provided "as is" under the MIT License without warranty of any kind. You are solely responsible for monitoring your accounts, open orders, and positions, and for any financial gains or losses resulting from its use.

Auto-Invest is off by default, saved on this device only, and can be stopped with **Stop all Auto-Invest**. Stopping Auto-Invest, or turning it off for an account, prevents new automatic orders and requests cancellation of unfilled Auto-Invest orders. Cancellation needs an open, logged-in tastytrade tab, and an order may still fill before it is cancelled.

---

## Permissions

- `alarms` — schedules periodic background checks for idle cash notifications, Auto-Invest, and unfilled automatic-order watches.
- `notifications` — alerts you to idle excess cash, submitted auto-trades, or orders needing manual review. Notification text is masked by default.
- `sidePanel` — provides the Chrome Side Panel interface.
- `storage` — saves account-specific data (account order, per-account target tickers, Auto-Invest toggles, auto-trade cooldowns, uncertain-order records, working automatic-order watch records, and notification cooldowns) **locally on this device only**, encrypted at rest with AES-GCM. Non-account preferences (check frequency, cash cushion, cash tickers, order caps, and SPX Box benchmark ticker) may sync through Chrome sync. Privacy consent is stored locally and is not synced. A local count of completed actions may highlight the Buy me a coffee link and show a Settings note; that count stays on this device.
- Host permissions (`https://my.tastytrade.com/*`, `https://api.tastytrade.com/*`, `https://home.treasury.gov/*`) — injects the native **Cash** sidebar module, communicates with tastytrade using your active web session, and reads the public U.S. Treasury daily par yield curve.

Requires Chrome 120 or later.

---

## Privacy

This extension does **not** operate a developer collection service and includes **no analytics or telemetry**. It does read and process brokerage data needed to show balances and place orders you request: account numbers and names, cash and margin fields, positions, live and filled orders, quotes, dry-run results, and order identifiers.

That data is processed in the browser only after first-run consent. Account identifiers, per-account settings, cooldowns, and order-reconciliation records are encrypted in Chrome local storage on this device and remain available after a browser restart so unconfirmed orders can still be reconciled. Non-account preferences may sync through Chrome sync. A local action count used only to highlight the Buy me a coffee link and show a Settings note stays on this device. Chrome notifications are shown on this device and omit account names, balances, and order IDs.

The extension communicates with `my.tastytrade.com` and `api.tastytrade.com` using your active logged-in session. It also reads the public U.S. Treasury daily par yield curve from `home.treasury.gov`.

---

## Local Development

```bash
npm install
npm run build
```

The build requires Node.js 22.22.2 or later in the 22 line, 24.15 or later in the 24 line, or 26 or later. Load the generated `dist/` folder as an unpacked extension at `chrome://extensions` with **Developer mode** enabled. Build from the exact release commit you intend to distribute. The MIT `LICENSE` file is copied into `dist/`.

`npm run package` builds, bumps the version, zips `cash-manager-v<version>.zip`, then uploads that zip to the Chrome Web Store and submits it for review. One-time setup:

1. Enable the Chrome Web Store API in a Google Cloud project and create a service account JSON key. Save it as `cws-service-account.json` in the repo root.
2. In the [Developer Dashboard](https://chrome.google.com/webstore/devconsole), add that service account email under Account, and copy the Publisher ID from Publisher > Settings.
3. Copy `webstore.local.example.json` to `webstore.local.json`. Fill in `publisherId` and `extensionId` (the 32-character item ID shown in the Developer Dashboard). Change `serviceAccountKeyPath` if you saved the key elsewhere.

`webstore.local.json` and the service account key stay local and are gitignored. Use `npm run upload-webstore` to upload an existing zip. Pass `--publish` to submit for review after upload.

---

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for changes and enhancements in each released version. Packaging promotes **Unreleased** notes to the new version automatically.

---

## Support

If this extension is useful to you, you can [buy me a coffee](https://buymeacoffee.com/madushag).

---

## Disclaimer

This project is an independent, community-built tool and is not affiliated with, endorsed by, or supported by tastytrade. Nothing in this extension constitutes financial, investment, or tax advice.
