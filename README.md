# Cash Manager for tastytrade (Unofficial)

An **unofficial, community-built** Chrome extension for managing idle cash across your tastytrade accounts directly inside the tastytrade web platform (`my.tastytrade.com`). It is not affiliated with, endorsed by, or supported by tastytrade.

New here? Start with the [User Guide](USER_GUIDE.md). It walks through every screen and explains what each control means.

## Contents

- [Overview](#overview)
  - [How it opens](#how-it-opens)
  - [Session and first-run consent](#session-and-first-run-consent)
- [Features](#features)
  - [Cash Allocations](#1-cash-allocations)
    - [Excess cash and account summary](#excess-cash-and-account-summary)
    - [Cash ETF holdings and yield estimates](#cash-etf-holdings-and-yield-estimates)
    - [Per-account target ticker](#per-account-target-ticker)
    - [Drag-and-drop account ordering](#drag-and-drop-account-ordering)
    - [Quick order entry and dry-run preview](#quick-order-entry-and-dry-run-preview)
    - [Idle cash notifications](#idle-cash-notifications)
  - [Auto-Invest](#2-auto-invest-opt-in-per-account)
    - [Enabling and stopping Auto-Invest](#enabling-and-stopping-auto-invest)
    - [How Auto-Invest works](#how-auto-invest-works)
    - [Safeguards](#safeguards)
  - [SPX Box Spreads](#3-spx-box-spreads)
    - [Market and benchmark context](#market-and-benchmark-context)
    - [Borrow or lend](#borrow-or-lend)
    - [Expiration selection](#expiration-selection)
    - [Strikes](#strikes)
    - [Price and rate controls](#price-and-rate-controls)
    - [Dry-run verification and submit](#dry-run-verification-and-submit)
  - [Settings](#4-settings)
- [Permissions](#permissions)
- [Privacy](#privacy)
- [Local Development](#local-development)
- [Support](#support)
- [Disclaimer](#disclaimer)

---

## Overview

### How it opens

It integrates into the tastytrade web interface in two ways:
- **Embedded "Cash" sidebar module** — adds a **Cash** item, marked with a green **EXT** badge, to the left navigation bar on `my.tastytrade.com` that opens in the center pane.
- **Chrome Side Panel** — click the extension icon in Chrome's toolbar to open it alongside any tab.

Both views show an **Unofficial** badge in the header and an unofficial-extension notice in the footer.

### Session and first-run consent

The extension uses your existing logged-in `my.tastytrade.com` session—no separate API keys or credentials are required or stored. An open, logged-in `my.tastytrade.com` tab is required for data fetching, order submission, and background checks.

On first use, the extension shows a privacy disclosure and asks for affirmative consent before retrieving brokerage data. Background checks do not run until that consent is granted. See [PRIVACY.md](PRIVACY.md).

---

## Features

### 1. Cash Allocations

Monitor idle cash and manage short-term Treasury ETF allocations across all of your tastytrade accounts in one view. Cash tickers default to `BIL`, `SGOV`, and `VBIL`, and can be changed in Settings.

#### Excess cash and account summary

Displays an **estimate** of excess cash: cash balance minus reported futures overnight and cryptocurrency margin requirements. This is not all-margin availability or withdrawable cash. Missing or invalid broker values are shown as **Unknown**.

#### Cash ETF holdings and yield estimates

Tracks your existing positions in the configured cash tickers, showing current dividend yields, estimated monthly interest, and dividend tracking.

#### Per-account target ticker

Choose a preferred target cash ETF from the configured ticker list independently for each account.

#### Drag-and-drop account ordering

Reorder your accounts in the list; the order is saved on this device only.

#### Quick order entry and dry-run preview

Calculate share quantities from available excess cash, preview the order via tastytrade's dry-run endpoint (buying power effect, estimated fees, and warnings), and submit or cancel supported live orders from the panel. Previews are discarded if inputs change, and submit sends only the latest successful preview.

#### Idle cash notifications

For accounts without Auto-Invest enabled, the background service worker checks balances periodically and sends a Chrome notification when an account has **$1,000 or more** in idle excess cash (at most once every 24 hours per account). Notifications omit account names, balances, and order IDs.

---

### 2. Auto-Invest (Opt-In per Account)

> **⚠️ CAUTION — DISCLAIMER & RISK WARNING**
>
> **Auto-Invest automatically submits real, live orders in your tastytrade account without asking for per-order confirmation.**
>
> Only enable Auto-Invest if you fully understand how it operates and are comfortable with the risks of automated order execution—including, but not limited to, unexpected fills, wide bid/ask spreads, settlement or margin interactions, API changes, and software bugs.
>
> **Use this feature strictly at your own discretion and risk.** This extension is provided "as is" under the MIT License without warranty of any kind. You are solely responsible for monitoring your accounts, open orders, and positions, and for any financial gains or losses resulting from its use.

#### Enabling and stopping Auto-Invest

- **Explicit consent** — checking **Auto-Invest** on an account opens a confirmation dialog describing the risks. Auto-Invest is only enabled after you tick the acknowledgement and click **Enable Auto-Invest**. Consent is recorded by the background worker.
- **This device only** — Auto-Invest toggles are stored locally and never synced to other Chrome profiles or devices. Each device requires its own consent. Independently enabling Auto-Invest on two devices can still produce concurrent orders; the worker re-reads broker pending orders immediately before each write.
- **Kill switch** — whenever Auto-Invest is active on any account, a banner shows at the top of the panel with a **Stop all Auto-Invest** button. Stop prevents **new** submissions. It does **not** cancel orders already dispatched to tastytrade.

#### How Auto-Invest works

When Auto-Invest is enabled on an account:

- While a logged-in `my.tastytrade.com` tab is open, the background service worker checks account balances and positions on your configured schedule (configurable in the **Settings** tab; defaults to **Once a day**). Chrome alarms are best-effort and may fire later than requested.
- Automatic orders run only during regular US market hours (weekdays 9:30–16:00 America/New_York).
- **Buying:** When estimated excess cash exceeds the **$1,000** threshold, it keeps your configured **cash cushion** ($500 by default) uninvested and proposes a **Buy to Open** Day Limit order at the current ask, sized from that ask plus dry-run fees, subject to your quantity and notional caps.
- **Selling:** When estimated excess cash is negative, it proposes a **Sell to Close** Day Limit order at the current bid from your held cash ETF shares to restore the configured cash cushion.

#### Safeguards

- **Fails closed on incomplete data** — missing or malformed balances, positions, live orders, quotes, or dry-run payloads block automated writes.
- **Duplicate-order protection** — no order is placed while the account has any pending order whose legs include a configured cash ticker, an unknown live-order status, or any pending order previously placed by Auto-Invest.
- **Per-account cooldown** — each account is locked for **15 minutes** before an auto-order is submitted. A cooldown is a minimum delay, not proof of idempotency.
- **Unconfirmed submissions** — if the broker does not return a confirmed order ID and status, the result is recorded as unknown and further orders for that account stay blocked until broker data or you mark the item reconciled.
- **Dry-run check** — a tastytrade dry-run must return a structurally valid preview with buying-power and fee data. Blocking warnings or an unverifiable preview prevent submission.

---

### 3. SPX Box Spreads

Build and submit 4-leg SPX box spread orders to **borrow** (sell a box) or **lend** (buy a box) cash using European, cash-settled SPX options.

#### Market and benchmark context

Displays live SPX spot price alongside a selectable Cash ETF yield benchmark from the configured cash tickers (your choice is saved) so you can compare the box's implied annual financing rate against T-bill yields.

#### Borrow or lend

Choose **Borrow (sell box)** or **Lend (buy box)** and enter your target **Face Value at Expiry**.

#### Expiration selection

Defaults to AM-settled SPX monthly/quarterly expirations (≥ 30 DTE) with an optional toggle to include **SPXW** (PM-settled weeklies). Each expiration shows the auto-selected box yield after fees and a Treasury par yield interpolated to that expiration's DTE.

#### Strikes

Automatically picks round strikes (prioritizing multiples of 500) bracketing SPX spot to match your target notional while minimizing leg count and fees, or lets you pick Lower Strike, Upper Strike, and Quantity manually.

#### Price and rate controls

Edit either the **Limit Price** (in $0.05 ticks) or the **Annual Rate %** and the other updates automatically, with **Use Mid** and **Use Natural** shortcuts and **Day** / **GTC** time-in-force selection.

#### Dry-run verification and submit

Previews buying-power effect, fees, and warnings from tastytrade before you click **Submit Box Order**. Previews that finish after you have changed any input are discarded.

**Submit Box Order** sends the exact order shown in the latest successful preview. If any input changed since then, the order is re-validated instead of submitted. The same order is dry-run once more immediately before submission. A missing broker order ID is treated as unknown, not success.

---

### 4. Settings

Configure background check behavior and Auto-Invest defaults in the **Settings** tab (synced via Chrome sync storage; these contain no account information):

- **Auto-Invest Check Frequency** — choose **Once a day**, **Once a week**, or a **Custom** interval in **seconds**, **minutes**, or **days** (minimum 30 seconds, matching Chrome's alarm floor).
- **Cash Tickers** — set the symbols used to park cash (defaults to **BIL, SGOV, VBIL**).
- **Cash Cushion** — set the minimum estimated excess cash kept uninvested per account (defaults to **$500**).
- **Order caps** — set maximum automatic order quantity and notional.
- **Clear local data** — removes locally stored extension data on this device. Logging out, clearing data, or uninstalling does **not** cancel orders already sent to tastytrade.

---

## Permissions

- `alarms` — schedules periodic background checks for idle cash notifications and Auto-Invest.
- `notifications` — alerts you to idle excess cash, submitted auto-trades, or orders needing manual review. Notification text is masked by default.
- `sidePanel` — provides the Chrome Side Panel interface.
- `storage` — saves account-specific data (account order, per-account target tickers, Auto-Invest toggles, auto-trade cooldowns, uncertain-order records, and notification cooldowns) **locally on this device only**, encrypted at rest with AES-GCM. Non-account preferences (check frequency, cash cushion, cash tickers, order caps, and SPX Box benchmark ticker) may sync through Chrome sync. Privacy consent is stored locally and is not synced.
- Host permissions (`https://my.tastytrade.com/*`, `https://api.tastytrade.com/*`, `https://home.treasury.gov/*`) — injects the native **Cash** sidebar module, communicates with tastytrade using your active web session, and reads the public U.S. Treasury daily par yield curve.

Requires Chrome 120 or later.

---

## Privacy

This extension does **not** operate a developer collection service and includes **no analytics or telemetry**. It does read and process brokerage data needed to show balances and place orders you request: account numbers and names, cash and margin fields, positions, live and filled orders, quotes, dry-run results, and order identifiers.

That data is processed in the browser only after first-run consent. Account identifiers, per-account settings, cooldowns, and order-reconciliation records are encrypted in Chrome local storage on this device and remain available after a browser restart so unconfirmed orders can still be reconciled. Non-account preferences may sync through Chrome sync. Chrome notifications are shown on this device and omit account names, balances, and order IDs.

The extension communicates with `my.tastytrade.com` and `api.tastytrade.com` using your active logged-in session. It also reads the public U.S. Treasury daily par yield curve from `home.treasury.gov`.

---

## Local Development

```bash
npm install
npm run build
```

The build requires Node.js 22 or later. Load the generated `dist/` folder as an unpacked extension at `chrome://extensions` with **Developer mode** enabled. Build from the exact release commit you intend to distribute. The MIT `LICENSE` file is copied into `dist/`.

---

## Support

If this extension is useful to you, you can [buy me a coffee](https://buymeacoffee.com/madushag).

---

## Disclaimer

This project is an independent, community-built tool and is not affiliated with, endorsed by, or supported by tastytrade. Nothing in this extension constitutes financial, investment, or tax advice.
