# Cash Manager User Guide

This guide explains how to use **Cash Manager for tastytrade (Unofficial)** and what each part of the screen means.

Cash Manager is a Chrome extension. It sits inside the tastytrade website and helps you:

- see idle cash across your accounts
- buy or sell short-term Treasury ETFs such as BIL, SGOV, and VBIL
- optionally let Auto-Invest do that automatically
- build SPX box spread orders to borrow or lend cash

It is **not** made by tastytrade. It is a community tool. Nothing here is financial, tax, or investment advice.

Screenshots in this guide use **sample accounts and sample numbers**. Your real balances will look different.

---

## Before you start

You need:

1. **Google Chrome** version 120 or later
2. The Cash Manager extension installed
3. A **logged-in** tab open at [my.tastytrade.com](https://my.tastytrade.com)

The extension uses the tastytrade login you already have in Chrome. It does not ask for your tastytrade password, and it does not store API keys.

Keep that tastytrade tab open while you use Cash Manager. Closing it, or logging out, stops live data and order actions.

---

## First launch: privacy disclosure

The first time you open Cash Manager, it shows a privacy disclosure. Brokerage data is not loaded until you agree.

![Privacy disclosure dialog](screenshots/05-privacy-disclosure.png)

What to do:

1. Read the disclosure.
2. Tick **I understand what brokerage data this extension processes and agree to that use.**
3. Click **Accept and continue**.

If you click **Decline**, Cash Manager stays closed to your account data. You can accept later from the panel.

You can withdraw consent later with **Settings → Clear local data**. After that, Cash Manager will ask again before reading brokerage data.

---

## Two ways to open Cash Manager

### 1. Inside tastytrade

On [my.tastytrade.com](https://my.tastytrade.com), look at the left sidebar. You should see a **Cash** item with a small green **EXT** badge. Click it. Cash Manager opens in the center of the page.

![Cash Manager opened from the tastytrade sidebar](screenshots/01-cash-allocations.png)

The **EXT** badge means the item was added by this extension, not by tastytrade.

### 2. Chrome side panel

Click the Cash Manager icon in Chrome’s toolbar. The same app opens in a side panel next to your current tab.

![Cash Manager in the Chrome side panel](screenshots/03-chrome-side-panel.png)

Use whichever view you prefer. Both show the same accounts and the same three tabs.

---

## The main screen

At the top of every view you will see:

| What you see | What it means |
| --- | --- |
| **Cash Manager** | The name of this extension. |
| **Unofficial** | This tool is not affiliated with or endorsed by tastytrade. |
| **Refresh** | Reloads the current tab from tastytrade. |
| **Cash Allocations** | Account cash, ETF holdings, and cash-ETF orders. |
| **SPX Box** | Tools for building SPX box spread orders. |
| **Settings** | Auto-Invest schedule, cash tickers, cushion, and order caps. |

At the bottom:

| What you see | What it means |
| --- | --- |
| **Unofficial extension · not affiliated with tastytrade** | Reminder that this is a third-party tool. |
| **Buy me a coffee** | Optional support link for the developer. |
| **Updated …** | The time the current data was last loaded. |

If Auto-Invest is on for any account, a yellow banner appears under the header. See [Auto-Invest](#auto-invest) below.

---

## Cash Allocations

This is the home tab. It shows every open tastytrade account, how much cash looks idle, and what you already hold in cash ETFs.

![Cash Allocations tab with sample accounts](screenshots/04-cash-allocations-panel.png)

### Summary bar

These numbers add up **all** of your accounts.

| Label | Meaning |
| --- | --- |
| **Total Cash** | Combined cash balance reported by tastytrade. |
| **Total Excess Cash (est.)** | Estimated idle cash after subtracting futures overnight margin and crypto margin. Green usually means cash is available. Red means the estimate is negative. |
| **Total Invested** | Current value of your cash-ETF holdings. |
| **Earned YTD** | Cash-ETF dividends received so far this year. |
| **Est. Full Year** | A projection: dividends already earned this year, plus estimated remaining yield for the rest of the year. Use the year dropdown to look at a past year’s earned dividends instead. |
| **Avg. Yield** | Average dividend yield of your cash-ETF holdings, weighted by how much is invested. |

**Excess cash is an estimate.** It is not “withdrawable cash,” and it is not a full buying-power figure. If tastytrade does not return a usable number, Cash Manager shows **Unknown**.

### Each account card

| What you see | What it means |
| --- | --- |
| **⋮⋮** drag handle | Drag the card up or down to reorder accounts. The order is saved on this computer only. |
| Account name | The tastytrade account nickname. |
| Account number | The tastytrade account number. |
| Green **✓** | Estimated excess cash is zero or positive. |
| Red **!** | Estimated excess cash is negative, so the account is using margin. |
| Yellow **?** | Balance data is missing or incomplete. |
| **Cash Balance** | Cash tastytrade reports for the account. |
| **Futures Overnight Margin** | Margin tastytrade reports for futures positions held overnight. |
| **Crypto Margin** | Margin tastytrade reports for crypto. |
| **Excess Cash (est.)** | Cash Balance minus those two margin amounts. |
| Small note under excess cash | Reminds you this is an estimate, not withdrawable cash. |
| **BIL Invested (219 sh)** | Example: you hold 219 shares of BIL, worth about the dollar amount shown. |
| **Est. Interest** | Estimated monthly and yearly dividend income from that holding, using the current yield. |
| **Dividends Earned YTD** | Dividends this account has already received this year from cash ETFs. The summary year dropdown also updates this row. |

### Auto-Invest, ticker, and Buy

On the right side of each account (or lower down in the side panel):

| What you see | What it means |
| --- | --- |
| **Auto-Invest** checkbox | Turns automatic cash-ETF orders on or off for **this account only**. |
| Ticker dropdown, such as **VBIL** | The cash ETF this account should buy. The list comes from Settings. |
| **($500 cushion)** | Cash Auto-Invest tries to leave uninvested. Change this in Settings. |
| Green Auto-Invest note | Auto-Invest sees extra cash and is ready to buy, or is explaining why it cannot. |
| **Review Buy …** | Opens the order ticket for that suggested Auto-Invest buy. You still confirm before a **manual** order is sent. Automatic orders happen only if Auto-Invest is already enabled. |
| **VBIL ($75.50)** | The selected cash ETF and its current price. |
| **59 shares** | How many shares the leftover cash (after the cushion) could buy. |
| **Buy** | Opens a buy ticket for that many shares. |
| **Est. …/mo** | Estimated monthly income if you bought those shares. |

The **Buy** button appears only when estimated excess cash is above the cash cushion.

### Pending orders and today’s trades

If the account has working orders or fills from today, they appear at the bottom of the card.

| What you see | What it means |
| --- | --- |
| **Pending Orders** | Orders that are still working at tastytrade. |
| **Cancel** | Asks tastytrade to cancel that order, if this extension supports cancelling it. |
| **Details** | Shown when the order cannot be cancelled from this panel. Clicking it shows the order details. |
| **Today’s Trades** | Cash-ETF buys and sells that filled today. |
| **Reverse** | Opens a ticket for the opposite trade: a buy becomes a sell, and a sell becomes a buy. You still review and submit it yourself. |

If you see **Unconfirmed order status**, Cash Manager could not confirm whether tastytrade accepted an order. New orders for that account stay blocked until you check tastytrade and click **Mark reconciled**.

---

## How to buy a cash ETF

1. Open **Cash Allocations**.
2. Find the account.
3. Choose the cash ETF in the ticker dropdown.
4. Click **Buy**.
5. Review the ticket, then click **Submit Trade** only if it looks right.

![Buy order ticket with dry-run preview](screenshots/06-buy-order.png)

| What you see | What it means |
| --- | --- |
| **Confirm 59 VBIL BUY STOCK** | The quantity, ticker, and side of the order. Buy text is red; sell text is green. |
| **Qty** | Number of shares. |
| **Limit Price** | The most you will pay on a buy, or the least you will accept on a sell. |
| **Order Type** | **Limit** uses your price. **Market** fills at the available market price and can fill worse than the last quote. |
| **Time in Force** | **Day** expires at the end of the regular session. **GTC** stays open until filled or cancelled. **Ext** and **GTC Ext** allow extended-hours trading. |
| **BID (OPP)** | The bid. For a buy, this is the less aggressive price. |
| **MID** | Halfway between bid and ask. |
| **ASK (NAT)** | The ask. For a buy, this is the more aggressive “natural” price. |
| Price slider | Drag to set a limit price between bid and ask. |
| **db** | Debit: money leaving the account. |
| **Estimated Trade Cost** | Shares × price. |
| **Est. Fees** | tastytrade’s fee estimate from the dry-run. |
| **Estimated Total** | Trade cost plus fees. |
| **Estimated BP Effect** | How much buying power tastytrade expects the order to use. |
| Yellow warning box | A tastytrade warning. Read it before submitting. |
| **Cancel** | Closes the ticket without sending an order. |
| **Submit Trade** | Sends the order. This button stays disabled until the dry-run preview succeeds. |

A **dry-run** is a practice check with tastytrade. It estimates fees and buying power. It does **not** place the order.

If you change quantity, price, type, or time in force, the old preview is thrown away and a new dry-run runs. **Submit Trade** sends only the latest successful preview.

---

## Auto-Invest

Auto-Invest is optional and off by default.

> **Warning:** Auto-Invest can send **real, live orders** without asking you to confirm each one. Use it only if you understand that risk.

### Turning it on

1. Tick **Auto-Invest** on one account.
2. Read the warning dialog.
3. Tick the acknowledgement.
4. Click **Enable Auto-Invest**.

![Enable Auto-Invest confirmation](screenshots/07-auto-invest-dialog.png)

Auto-Invest is saved on **this computer only**. Turning it on in one Chrome profile does not turn it on everywhere. Turning it on in two places can still create overlapping orders.

### What it does

While a logged-in tastytrade tab is open, Cash Manager checks accounts on the schedule in Settings. Automatic orders run only during regular U.S. market hours, weekdays 9:30 a.m. to 4:00 p.m. Eastern.

- If estimated excess cash is **above $1,000**, it may buy the selected cash ETF, leaving the cash cushion uninvested.
- If estimated excess cash is **negative**, it may sell cash-ETF shares to restore the cushion.

Automatic orders are Day Limit orders. Buys use the current ask. Sells use the current bid. Quantity is also limited by the max quantity and max dollar amount in Settings.

### Stopping it

When Auto-Invest is on, the yellow banner at the top shows **Stop all Auto-Invest**.

- **Stop** prevents **new** automatic orders.
- **Stop does not cancel** orders already sent to tastytrade. Check working orders on tastytrade if you need them cancelled.

You can also untick **Auto-Invest** on a single account.

### Idle-cash notifications

If Auto-Invest is **off** for an account, and that account has **$1,000 or more** in estimated idle excess cash, Chrome may show a notification. The same account is not notified more than once every 24 hours. Notifications do not include account names or balances.

For notifications and Auto-Invest checks to run, Chrome must be open, you must have accepted the privacy disclosure, and a logged-in tastytrade tab must be available. Chrome’s timers are best-effort, so a check can happen later than the time you chose.

---

## SPX Box

A **box spread** is a four-option trade. In this tab, Cash Manager helps you build an SPX box to:

- **Borrow (sell box):** receive cash now, and repay about the face value at expiration
- **Lend (buy box):** pay cash now, and receive about the face value at expiration

SPX options used here are European and cash-settled. This tab is for people who already understand box spreads, assignment, margin, and the risks of multi-leg option orders.

![SPX Box tab](screenshots/08-spx-box.png)

Work from top to bottom: Position, Strikes, Price, then Review.

### Market row

| What you see | What it means |
| --- | --- |
| **SPX** | Current SPX index level. |
| **Benchmark** | A cash ETF used as a yield comparison, such as VBIL. |
| **yield** | That ETF’s current dividend yield. Compare it with the box rate. |

### 1. Position

| What you see | What it means |
| --- | --- |
| **Account** | Which account will hold the box. The dollar amount is that account’s estimated excess cash. |
| **Direction** | **Borrow (sell box)** or **Lend (buy box)**. |
| **Face Value at Expiry** | The dollar amount the box is built around, such as $100,000. |
| **Expiration** | The option expiration date. Each line also shows days to expiry, the auto-selected box yield, and a Treasury yield (**Tsy**) matched to that length of time. |
| **Include SPXW** | Also show PM-settled weekly SPX expirations. Leave this off if you want the usual monthly/quarterly SPX expirations. |

By default, the list prefers expirations at least 30 days away.

### 2. Strikes

| What you see | What it means |
| --- | --- |
| **Lower Strike** | The lower SPX strike of the box. |
| **Upper Strike** | The upper SPX strike of the box. |
| **★** | A round strike, usually a multiple of 500. Round strikes often quote more tightly. |
| **Qty** | How many boxes to trade. Each box is 4 option legs. |
| **Auto-select best strikes** | Picks strikes that fit your face value, preferring round strikes around the current SPX level. |

The two strikes should sit on either side of the current SPX price.

### 3. Price

| What you see | What it means |
| --- | --- |
| **Limit Price** | The box price, in $0.05 steps. |
| **Annual Rate %** | The implied yearly rate for that price. Changing the price updates the rate, and changing the rate updates the price. |
| **Time in Force** | **Day** or **GTC**. |
| **Use Mid** | Sets the price to the midpoint of the current box quote. |
| **Use Natural** | Sets the price to the more aggressive “natural” quote, which is more likely to fill and usually less favorable. |
| **SPX box best practices** | Short reminders. Click to expand. |

### 4. Review

This column explains the box **before** you send it.

| What you see | What it means |
| --- | --- |
| **Strikes** | Lower and upper strike, and the width between them. |
| **Face Value at Expiry** | Strike width × 100 × quantity. |
| **Contracts** | Total option contracts. One box uses 4 legs. |
| **Days to Expiry** | Calendar days left, plus SPX or SPXW and AM or PM settlement. |
| **Mid** | Mid price and the rate that price implies. |
| **Natural** | Natural price and the rate that price implies. |
| **Cash Received Now** / **Cash Paid Now** | Cash in or out at the current limit price, before fees. |
| Four option legs | The exact contracts the order will trade. |
| **Limit** | Your box limit price, debit or credit, and time in force. |
| **Est. Fees** | tastytrade’s fee estimate. |
| **Borrow Rate incl. Fees** / **Lend Yield incl. Fees** | The implied rate after estimated fees. Compare this with the benchmark yield and, if you are borrowing, with your margin rate. |
| **Estimated BP Effect** | tastytrade’s buying-power estimate from the dry-run. |
| **Submit Box Order** | Sends the order. It stays disabled until a successful dry-run matches the current inputs. |

If you change any input, the preview is discarded and **Submit Box Order** will check the order again instead of sending a stale one.

### Pending & open SPX boxes

The right-hand column lists boxes that are still working or already open.

| What you see | What it means |
| --- | --- |
| **Lend SPX 5500/6500 × 1** | Direction, strikes, and quantity. |
| Account, expiration, DTE, status, price | Where the box lives and whether it is working or filled. |
| **Cancel** | Cancels a pending box order. |
| **+$120.00** | Unrealized profit or loss on an open box. |
| **yield** / **implied** | Yield estimate for that box. |
| **mark** | Current marked box price. |
| **No pending or open SPX boxes.** | Nothing to show yet. |

---

## Settings

![Settings tab](screenshots/09-settings.png)

Click **Save Settings** after you make changes.

| Setting | What it does |
| --- | --- |
| **Auto-Invest Check Frequency** | How often background checks run: **Once a day**, **Once a week**, or **Custom**. |
| **Every** / **Unit** | Used only for Custom. The shortest custom interval is 30 seconds. |
| **Cash Tickers** | The ETFs Cash Manager treats as cash. Separate symbols with commas. Defaults: `BIL, SGOV, VBIL`. You can list 1 to 12 symbols. |
| **Cash Cushion ($)** | Cash left uninvested in each account. Default: $500. |
| **Max Auto Order Quantity** | Largest share quantity Auto-Invest may send in one order. Default: 1000. |
| **Max Auto Order Notional ($)** | Largest dollar amount Auto-Invest may send in one order. Default: $25,000. |
| **Save Settings** | Stores these preferences. Some of them can sync through Chrome sync. They do not include account numbers. |
| **Clear local data** | Deletes this extension’s local data on this computer, including Auto-Invest settings and privacy consent. |

Clearing local data, logging out, or uninstalling the extension **does not cancel** orders already sent to tastytrade.

---

## Notifications you may see

Chrome notifications are short on purpose. They do not include account names, balances, or order IDs.

| Notification | What to do |
| --- | --- |
| **Idle cash available** | Open Cash Manager and review the account. |
| **Auto-trade submitted** | An automatic cash-ETF order was accepted. Check the account. |
| **Auto-trade not submitted** | Auto-Invest skipped the order, often because of a warning, fees, or the cash cushion. Review the account yourself. |
| **Auto-trade needs review** | Something needs a manual look, such as an unconfirmed order. |

---

## If something looks wrong

| Message or problem | What it usually means |
| --- | --- |
| **Open my.tastytrade.com and log in.** | Cash Manager cannot find a logged-in tastytrade tab. |
| **Review and accept the privacy disclosure…** | You have not accepted the first-run disclosure yet. |
| **Unknown** | tastytrade did not return a usable number. Click **Refresh**. |
| **Price unavailable** | No usable quote for that ticker. |
| **Submit Trade** or **Submit Box Order** stays disabled | The dry-run has not succeeded, or an input changed after the last preview. |
| **Unconfirmed order status** | Check the order on tastytrade, then click **Mark reconciled**. |
| Auto-Invest did nothing | It may be outside market hours, inside the 15-minute cooldown, blocked by a pending cash-ETF order, or missing fresh quotes. |
| No **Cash** item in the sidebar | Confirm the extension is enabled, then reload my.tastytrade.com. |

---

## Safety reminders

- Cash Manager can place real orders in your brokerage account.
- Always read the dry-run preview before you submit.
- Auto-Invest can trade without a per-order confirmation.
- Stopping Auto-Invest does not cancel orders already sent.
- Excess cash is an estimate. Check tastytrade before you trade.
- SPX box spreads are complex option orders. Do not use that tab unless you understand them.
- This extension is provided as-is, with no warranty.

For privacy details, see [PRIVACY.md](PRIVACY.md). For developer and install notes, see [README.md](README.md).
