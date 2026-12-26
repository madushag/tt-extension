# Cash Manager User Guide

This guide explains how to use **Cash Manager for tastytrade (Unofficial)** and how the screens work.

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

Read the disclosure, tick **I understand what brokerage data this extension processes and agree to that use**, then click **Accept and continue**.

If you click **Decline**, Cash Manager stays closed to your account data. You can accept later from the panel.

You can withdraw consent later with **Settings → Clear local data**. After that, Cash Manager will ask again before reading brokerage data.

---

## Two ways to open Cash Manager

### 1. Inside tastytrade

On [my.tastytrade.com](https://my.tastytrade.com), look at the left sidebar. You should see a **Cash** item with a small green **EXT** badge. Click it. Cash Manager opens in the center of the page.

![Cash Manager opened from the tastytrade sidebar](screenshots/01-cash-allocations.png)

### 2. Chrome side panel

Click the Cash Manager icon in Chrome’s toolbar. The same app opens in a side panel next to your current tab.

![Cash Manager in the Chrome side panel](screenshots/03-chrome-side-panel.png)

Use whichever view you prefer. Both show the same accounts and the same three tabs.

---

## The main screen

**Refresh** reloads the current tab. **Updated …** at the bottom is the time the data was last loaded.

If Auto-Invest is on for any account, a yellow banner appears under the header. See [Auto-Invest](#auto-invest) below.

---

## Cash Allocations

This is the home tab. It shows every open tastytrade account, how much cash looks idle, and what you already hold in cash ETFs.

![Cash Allocations tab with sample accounts](screenshots/04-cash-allocations-panel.png)

### Summary bar

The bar at the top adds up **all** of your accounts. **Total Cash** is the combined cash tastytrade reports. **Total Excess Cash (est.)** is estimated idle cash after subtracting futures overnight margin and crypto margin; green usually means cash is available, and red means the estimate is negative. **Total Invested** is the current value of your cash-ETF holdings. **Earned YTD** is cash-ETF dividends received so far this year. **Est. Full Year** projects dividends already earned this year plus estimated remaining yield for the rest of the year. The year dropdown on that figure lets you look at a past year’s earned dividends instead. **Avg. Yield** is the average dividend yield of those holdings, weighted by how much is invested.

**Excess cash is an estimate.** It is not withdrawable cash, and it is not a full buying-power figure. If tastytrade does not return a usable number, Cash Manager shows **Unknown**.

### Each account card

Drag the **⋮⋮** handle to reorder accounts. That order is saved on this computer only.

A green **✓** means estimated excess cash is zero or positive. A red **!** means the estimate is negative, so the account is using margin. A yellow **?** means balance data is missing or incomplete.

Each card lists **Cash Balance**, **Futures Overnight Margin**, and **Crypto Margin**. **Excess Cash (est.)** is cash minus those two margin amounts. The small note under it is a reminder that this is an estimate, not withdrawable cash.

If the account holds cash ETFs, you will see a line such as **BIL Invested (219 sh)** with the current dollar value, then **Est. Interest** with estimated monthly and yearly dividend income at the current yield. **Dividends Earned YTD** is what this account has already received this year. Changing the year in the summary bar also updates that row.

### Auto-Invest, ticker, and Buy

On the right side of each account, or lower down in the side panel, the **Auto-Invest** checkbox turns automatic cash-ETF orders on or off for that account only. Next to it, the ticker dropdown, such as **VBIL**, is the cash ETF this account should buy. The list comes from Settings. The **($500 cushion)** label is the cash Auto-Invest tries to leave uninvested; you can change that amount in Settings.

When Auto-Invest is on and the account has extra cash, a green note appears. It explains that Auto-Invest is ready to buy, or why it cannot. **Review Buy …** opens the order ticket for that suggested buy. You still confirm before a manual order is sent. Automatic orders happen only if Auto-Invest is already enabled.

Below that, you will see the selected cash ETF and its current price, such as **VBIL ($75.50)**. The share count, such as **59 shares**, is how many shares the leftover cash after the cushion could buy. Click **Buy** to open a ticket for that many shares. **Est. …/mo** is the estimated monthly income if you bought those shares. The **Buy** button appears only when estimated excess cash is above the cash cushion.

### Pending orders and today’s trades

If the account has working orders or fills from today, they appear at the bottom of the card. **Pending Orders** are still working at tastytrade. **Cancel** asks tastytrade to cancel that order when this panel supports cancelling it. If the order cannot be cancelled here, the button says **Details** and shows the order information instead.

**Today’s Trades** lists cash-ETF buys and sells that filled today. **Reverse** opens a ticket for the opposite trade: a buy becomes a sell, and a sell becomes a buy. You still review and submit it yourself.

If you see **Unconfirmed order status**, Cash Manager could not confirm whether tastytrade accepted an order. New orders for that account stay blocked until you check tastytrade and click **Mark reconciled**.

---

## How to buy a cash ETF

1. Open **Cash Allocations**.
2. Find the account.
3. Choose the cash ETF in the ticker dropdown.
4. Click **Buy**.
5. Review the ticket, then click **Submit Trade** only if it looks right.

![Buy order ticket with dry-run preview](screenshots/06-buy-order.png)

**Limit Price** is the most you will pay on a buy, or the least you will accept on a sell. **Order Type** can be **Limit**, which uses your price, or **Market**, which fills at the available market price and can fill worse than the last quote. **Time in Force** controls how long the order stays open: **Day** expires at the end of the regular session, **GTC** stays open until filled or cancelled, and **Ext** or **GTC Ext** allow extended-hours trading.

The quote row shows **BID (OPP)**, **MID**, and **ASK (NAT)**. Mid is halfway between bid and ask. For a buy, the bid is the less aggressive price and the ask is the more aggressive “natural” price. You can click one of those prices, or drag the slider, to set the limit between bid and ask.

A **dry-run** is a practice check with tastytrade. It estimates fees and buying power. It does not place the order. The preview shows **Estimated Trade Cost**, **Est. Fees**, **Estimated Total**, and **Estimated BP Effect**, which is how much buying power tastytrade expects the order to use. **db** means debit: money leaving the account. If tastytrade returns a warning, it appears in a yellow box. Read it before submitting.

**Submit Trade** sends the order. It stays disabled until the dry-run preview succeeds. If you change quantity, price, type, or time in force, the old preview is thrown away and a new dry-run runs. Submit sends only the latest successful preview.

---

## Auto-Invest

Auto-Invest is optional and off by default.

> **Warning:** Auto-Invest can send **real, live orders** without asking you to confirm each one. Use it only if you understand that risk.

### Turning it on

Tick **Auto-Invest** on one account, read the warning dialog, tick the acknowledgement, then click **Enable Auto-Invest**.

![Enable Auto-Invest confirmation](screenshots/07-auto-invest-dialog.png)

Auto-Invest is saved on **this computer only**. Turning it on in one Chrome profile does not turn it on everywhere. Turning it on in two places can still create overlapping orders.

### What it does

While a logged-in tastytrade tab is open, Cash Manager checks accounts on the schedule in Settings. Automatic orders run only during regular U.S. market hours, weekdays 9:30 a.m. to 4:00 p.m. Eastern.

If estimated excess cash is above $1,000, it may buy the selected cash ETF, leaving the cash cushion uninvested. If estimated excess cash is negative, it may sell cash-ETF shares to restore the cushion.

Automatic orders are Day Limit orders. Buys use the current ask. Sells use the current bid. Quantity is also limited by the max quantity and max dollar amount in Settings.

### Stopping it

When Auto-Invest is on, the yellow banner at the top shows **Stop all Auto-Invest**. Stop prevents new automatic orders. It does not cancel orders already sent to tastytrade. Check working orders on tastytrade if you need them cancelled.

You can also untick **Auto-Invest** on a single account.

### Idle-cash notifications

If Auto-Invest is off for an account, and that account has $1,000 or more in estimated idle excess cash, Chrome may show a notification. The same account is not notified more than once every 24 hours. Notifications do not include account names or balances.

For notifications and Auto-Invest checks to run, Chrome must be open, you must have accepted the privacy disclosure, and a logged-in tastytrade tab must be available. Chrome’s timers are best-effort, so a check can happen later than the time you chose.

---

## SPX Box

A **box spread** is a four-option trade. In this tab, Cash Manager helps you build an SPX box to borrow or lend cash. **Borrow (sell box)** receives cash now and repays about the face value at expiration. **Lend (buy box)** pays cash now and receives about the face value at expiration.

SPX options used here are European and cash-settled. This tab is for people who already understand box spreads, assignment, margin, and the risks of multi-leg option orders.

![SPX Box tab](screenshots/08-spx-box.png)

Work from top to bottom: Position, Strikes, Price, then Review.

At the top, **SPX** is the current index level. **Benchmark** is a cash ETF used as a yield comparison, such as VBIL, and **yield** is that ETF’s current dividend yield. Compare it with the box rate.

### 1. Position

Choose the account that will hold the box. The dollar amount next to the account is estimated excess cash. Set **Direction** to borrow or lend, then enter **Face Value at Expiry**, the dollar amount the box is built around, such as $100,000.

**Expiration** is a dropdown of SPX expiration dates. Each line packs several facts into one row, for example `2027-03-19 (84d / 2.8mo) · 3.88% · Tsy 4.12% · SPX · AM · Regular`.

The date is the expiration. The values in parentheses are days to expiry and the same length in months. The next percentage is the estimated annual rate of an auto-selected box for that expiration, after fees, using your current account, direction, and face value. While that estimate is still loading, the line shows `…`. If a rate cannot be calculated, it shows `--`.

**Tsy** is a U.S. Treasury par yield matched to that expiration’s days to expiry. Cash Manager reads the public daily Treasury yield curve and interpolates between the published tenors, so a 84-day box is compared with a Treasury yield for about 84 days rather than only the nearest listed T-bill. That gives you a same-length government yield to compare with the box rate. While Treasury data is loading, this also shows `…`. If the curve cannot be read, it shows `--`.

The last items identify the contract family: **SPX** or **SPXW**, **AM** or **PM** settlement, and the expiration type such as Regular. AM-settled SPX contracts settle from the morning opening prices; PM-settled SPXW contracts settle from the afternoon close.

By default, the list prefers expirations at least 30 days away. Tick **Include SPXW** if you also want PM-settled weekly SPX expirations.

### 2. Strikes

Pick **Lower Strike**, **Upper Strike**, and **Qty**. A star next to a strike means it is a round strike, usually a multiple of 500. Round strikes often quote more tightly. Each box is 4 option legs, so quantity multiplies the number of contracts. **Auto-select best strikes** picks strikes that fit your face value, preferring round strikes around the current SPX level. The two strikes should sit on either side of the current SPX price.

### 3. Price

**Limit Price** is the box price, in $0.05 steps. **Annual Rate %** is the implied yearly rate for that price. Changing the price updates the rate, and changing the rate updates the price. **Time in Force** can be Day or GTC. **Use Mid** sets the price to the midpoint of the current box quote. **Use Natural** sets the more aggressive natural quote, which is more likely to fill and usually less favorable. **SPX box best practices** expands a short list of reminders.

### 4. Review

This column explains the box before you send it. It shows the strikes and width, face value at expiry, total contracts, and days to expiry. **Mid** and **Natural** show those prices and the rates they imply. **Cash Received Now** or **Cash Paid Now** is the cash in or out at the current limit price, before fees.

The dry-run then lists the four option legs, your limit, estimated fees, and **Borrow Rate incl. Fees** or **Lend Yield incl. Fees**. Compare that rate with the benchmark yield and, if you are borrowing, with your margin rate. **Estimated BP Effect** is tastytrade’s buying-power estimate.

**Submit Box Order** sends the order. It stays disabled until a successful dry-run matches the current inputs. If you change any input, the preview is discarded and Submit will check the order again instead of sending a stale one.

### Pending & open SPX boxes

The right-hand column lists boxes that are still working or already open. Each item shows the direction, strikes, quantity, account, expiration, days to expiry, status, and price. A pending box can be cancelled from this list. An open box may show unrealized profit or loss, a yield estimate, and the current marked price.

---

## Settings

![Settings tab](screenshots/09-settings.png)

Click **Save Settings** after you make changes.

**Auto-Invest Check Frequency** controls how often background checks run: once a day, once a week, or a custom interval. Custom uses **Every** and **Unit**. The shortest custom interval is 30 seconds.

**Cash Tickers** are the ETFs Cash Manager treats as cash. Separate symbols with commas. The defaults are BIL, SGOV, and VBIL. You can list 1 to 12 symbols.

**Cash Cushion ($)** is the cash left uninvested in each account. The default is $500. **Max Auto Order Quantity** is the largest share quantity Auto-Invest may send in one order; the default is 1000. **Max Auto Order Notional ($)** is the largest dollar amount Auto-Invest may send in one order; the default is $25,000.

**Clear local data** deletes this extension’s local data on this computer, including Auto-Invest settings and privacy consent. Clearing local data, logging out, or uninstalling the extension does not cancel orders already sent to tastytrade.

---

## Notifications you may see

Chrome notifications are short on purpose. They do not include account names, balances, or order IDs.

If you see **Idle cash available**, open Cash Manager and review the account. **Auto-trade submitted** means an automatic cash-ETF order was accepted; check the account. **Auto-trade not submitted** means Auto-Invest skipped the order, often because of a warning, fees, or the cash cushion, so review the account yourself. **Auto-trade needs review** means something needs a manual look, such as an unconfirmed order.

---

## If something looks wrong

If Cash Manager says **Open my.tastytrade.com and log in**, it cannot find a logged-in tastytrade tab. **Review and accept the privacy disclosure** means you have not accepted the first-run disclosure yet. **Unknown** means tastytrade did not return a usable number; click **Refresh**. **Price unavailable** means there is no usable quote for that ticker.

If **Submit Trade** or **Submit Box Order** stays disabled, the dry-run has not succeeded, or an input changed after the last preview. **Unconfirmed order status** means you should check the order on tastytrade, then click **Mark reconciled**.

If Auto-Invest did nothing, it may be outside market hours, inside the 15-minute cooldown, blocked by a pending cash-ETF order, or missing fresh quotes. If there is no **Cash** item in the sidebar, confirm the extension is enabled, then reload my.tastytrade.com.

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
