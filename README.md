# tastytrade Cash Manager

A Chrome extension for managing idle cash across your tastytrade accounts directly inside the tastytrade web platform (`my.tastytrade.com`).

It integrates into the tastytrade web interface in two ways:
- **Embedded "Cash" sidebar module** — adds a native-looking **Cash** item to the left navigation bar on `my.tastytrade.com` that opens in the center pane.
- **Chrome Side Panel** — click the extension icon in Chrome's toolbar to open it alongside any tab.

The extension uses your existing logged-in `my.tastytrade.com` session—no separate API keys or credentials are required or stored. An open, logged-in `my.tastytrade.com` tab is required for data fetching, order submission, and background checks.

---

## Features

### 1. Cash Allocations

Monitor idle cash and manage short-term Treasury ETF allocations (`VBIL`, `SGOV`, `BIL`) across all of your tastytrade accounts in one view:

- **Excess Cash & Account Summary** — displays available excess cash per account (cash after margin requirements) along with a combined summary across accounts.
- **Cash ETF Holdings & Yield Estimates** — tracks your existing positions in `VBIL`, `SGOV`, and `BIL`, showing current dividend yields, estimated monthly interest, and dividend tracking.
- **Per-Account Target Ticker** — choose a preferred target cash ETF (`VBIL`, `SGOV`, or `BIL`) independently for each account.
- **Drag-and-Drop Account Ordering** — reorder your accounts in the list; the order is saved to Chrome sync storage.
- **Quick Order Entry & Dry-Run Preview** — calculate share quantities from available excess cash, preview the order via tastytrade's dry-run endpoint (buying power effect, estimated fees, and warnings), and submit or cancel live orders directly from the panel.
- **Idle Cash Notifications** — for accounts without Auto-Invest enabled, the background service worker checks balances periodically and sends a Chrome notification when an account has **$1,000 or more** in idle excess cash (at most once every 24 hours per account).

---

### 2. Auto-Invest (Opt-In per Account)

> **⚠️ CAUTION — DISCLAIMER & RISK WARNING**
>
> **Auto-Invest automatically submits real, live orders in your tastytrade account without asking for per-order confirmation.**
>
> Only enable Auto-Invest if you fully understand how it operates and are comfortable with the risks of automated order execution—including, but not limited to, unexpected fills, wide bid/ask spreads, settlement or margin interactions, API changes, and software bugs.
>
> **Use this feature strictly at your own discretion and risk.** This extension is provided "as is" under the MIT License without warranty of any kind. You are solely responsible for monitoring your accounts, open orders, and positions, and for any financial gains or losses resulting from its use.

**How Auto-Invest works when enabled on an account:**
- While a logged-in `my.tastytrade.com` tab is open, the background service worker checks account balances and positions on your configured schedule (configurable in the **Settings** tab; defaults to **Once a day**).
- **Buying:** When excess cash exceeds the **$1,000** threshold, it keeps your configured **cash cushion** ($500 by default) uninvested and proposes a **Buy to Open** Day Limit order at the current ask for the account's configured target ticker (`VBIL` by default).
- **Selling:** When excess cash is negative, it proposes a **Sell to Close** Day Limit order at the current bid from your held cash ETF shares to restore the configured cash cushion.
- **Safeguards:** Before submitting, it checks for an existing matching live order and runs a tastytrade dry-run. If the dry-run returns blocking warnings, the order is not submitted and you receive a notification to review manually.

---

### 3. SPX Box Spreads

Build and submit 4-leg SPX box spread orders to **borrow** (sell a box) or **lend** (buy a box) cash using European, cash-settled SPX options:

- **Market & Benchmark Context** — displays live SPX spot price alongside a selectable Cash ETF yield benchmark (`BIL`, `VBIL`, or `SGOV`; your choice is saved) so you can compare the box's implied annual financing rate against T-bill yields.
- **Borrow or Lend Direction** — choose **Borrow (sell box)** or **Lend (buy box)** and enter your target **Face Value at Expiry**.
- **Expiration Selection** — defaults to AM-settled SPX monthly/quarterly expirations (≥ 30 DTE) with an optional toggle to include **SPXW** (PM-settled weeklies).
- **Auto-Select Best Strikes** — automatically picks round strikes (prioritizing multiples of 500) bracketing SPX spot to match your target notional while minimizing leg count and fees, or lets you pick Lower Strike, Upper Strike, and Quantity manually.
- **Two-Way Price & Rate Controls** — edit either the **Limit Price** (in $0.05 ticks) or the **Annual Rate %** and the other updates automatically, with **Use Mid** and **Use Natural** shortcuts and **Day** / **GTC** time-in-force selection.
- **Dry-Run Verification** — previews buying-power effect, fees, and warnings from tastytrade before you click **Submit Box Order**.

---

### 4. Settings

Configure background check behavior and Auto-Invest defaults in the **Settings** tab (synced via Chrome storage):

- **Auto-Invest Check Frequency** — choose **Once a day**, **Once a week**, or a **Custom** interval in **seconds**, **minutes**, or **days** (minimum 5 seconds).
- **Cash Cushion** — set the minimum excess cash kept uninvested per account (defaults to **$500**).

---

## Permissions

- `alarms` — schedules periodic background checks for idle cash notifications and Auto-Invest.
- `notifications` — alerts you to idle excess cash, submitted auto-trades, or orders needing manual review.
- `sidePanel` — provides the Chrome Side Panel interface.
- `storage` — saves your account order, per-account target tickers, Auto-Invest toggles, settings (check frequency and cash cushion), SPX Box benchmark ticker, and notification cooldowns.
- Host permissions (`https://my.tastytrade.com/*`, `https://api.tastytrade.com/*`) — injects the native **Cash** sidebar module and communicates with tastytrade using your active web session.

---

## Privacy

This extension collects **no analytics, telemetry, or personal data**. It communicates only with `my.tastytrade.com` and `api.tastytrade.com` using your active logged-in session, and stores preferences locally via Chrome storage.

---

## Local Development

```bash
npm install
npm run build
```

Load the generated `dist/` folder as an unpacked extension at `chrome://extensions` with **Developer mode** enabled.

---

## Disclaimer

This project is an independent, community-built tool and is not affiliated with, endorsed by, or supported by tastytrade. Nothing in this extension constitutes financial, investment, or tax advice.
