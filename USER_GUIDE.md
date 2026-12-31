# Cash Manager User Guide

This guide explains how to use **Cash Manager for tastytrade (Unofficial)** and how the screens work.

Cash Manager is a Chrome extension. It sits inside the tastytrade website and helps you:

- see idle cash across your accounts
- buy or sell short-term Treasury ETFs such as BIL, SGOV, and VBIL
- optionally let Auto-Invest do that automatically
- build SPX box spread orders to borrow or lend cash

It is **not** made by tastytrade. It is a community tool. Nothing here is financial, tax, or investment advice.

Screenshots in this guide use **sample accounts and sample numbers**. Your real balances will look different.

## Contents

- [Before you start](#before-you-start)
  - [What you need](#what-you-need)
  - [Stay logged in](#stay-logged-in)
- [First launch: privacy disclosure](#first-launch-privacy-disclosure)
  - [Accept or decline](#accept-or-decline)
  - [Withdraw consent](#withdraw-consent)
- [Two ways to open Cash Manager](#two-ways-to-open-cash-manager)
  - [Inside tastytrade](#1-inside-tastytrade)
  - [Chrome side panel](#2-chrome-side-panel)
- [The main screen](#the-main-screen)
  - [Refresh and last update](#refresh-and-last-update)
  - [Auto-Invest banner](#auto-invest-banner)
- [Cash Allocations](#cash-allocations)
  - [Summary bar](#summary-bar)
    - [Cash totals](#cash-totals)
    - [Invested cash and yield](#invested-cash-and-yield)
    - [Excess cash is an estimate](#excess-cash-is-an-estimate)
  - [Each account card](#each-account-card)
    - [Reorder accounts](#reorder-accounts)
    - [Status badges](#status-badges)
    - [Balances and excess cash](#balances-and-excess-cash)
    - [Cash ETF holdings](#cash-etf-holdings)
  - [Auto-Invest, ticker, and Buy](#auto-invest-ticker-and-buy)
    - [Auto-Invest, ticker, and cushion](#auto-invest-ticker-and-cushion)
    - [Suggested Auto-Invest order](#suggested-auto-invest-order)
    - [Buy shares](#buy-shares)
  - [Pending orders and today’s trades](#pending-orders-and-todays-trades)
    - [Pending orders](#pending-orders)
    - [Today’s trades](#todays-trades)
    - [Unconfirmed order status](#unconfirmed-order-status)
- [How to buy a cash ETF](#how-to-buy-a-cash-etf)
  - [Steps](#steps)
  - [Order ticket](#order-ticket)
  - [Quotes and the price slider](#quotes-and-the-price-slider)
  - [Dry-run preview](#dry-run-preview)
  - [Submit Trade](#submit-trade)
- [Auto-Invest](#auto-invest)
  - [Turning it on](#turning-it-on)
  - [What it does](#what-it-does)
    - [When it runs](#when-it-runs)
    - [Buying and selling](#buying-and-selling)
    - [Order type and size](#order-type-and-size)
  - [Stopping it](#stopping-it)
  - [Safeguards](#safeguards)
    - [Incomplete data](#incomplete-data)
    - [Duplicate-order protection](#duplicate-order-protection)
    - [Cooldown](#cooldown)
    - [Unconfirmed submissions](#unconfirmed-submissions)
    - [Dry-run check](#dry-run-check)
  - [Idle-cash notifications](#idle-cash-notifications)
- [SPX Box](#spx-box)
  - [Borrow and lend](#borrow-and-lend)
  - [Market row](#market-row)
  - [1. Position](#1-position)
    - [Account, direction, and face value](#account-direction-and-face-value)
    - [Expiration dropdown](#expiration-dropdown)
    - [Date and time to expiry](#date-and-time-to-expiry)
    - [Box rate](#box-rate)
    - [Treasury yield (Tsy)](#treasury-yield-tsy)
    - [Contract details](#contract-details)
    - [Which expirations appear](#which-expirations-appear)
  - [2. Strikes](#2-strikes)
    - [Lower strike, upper strike, and quantity](#lower-strike-upper-strike-and-quantity)
    - [Round strikes](#round-strikes)
    - [Auto-select best strikes](#auto-select-best-strikes)
  - [3. Price](#3-price)
    - [Limit price and annual rate](#limit-price-and-annual-rate)
    - [Time in force](#time-in-force)
    - [Mid and natural shortcuts](#mid-and-natural-shortcuts)
    - [Best practices](#best-practices)
  - [4. Review](#4-review)
    - [Box summary](#box-summary)
    - [Dry-run preview](#dry-run-preview-1)
    - [Submit Box Order](#submit-box-order)
  - [Pending & open SPX boxes](#pending--open-spx-boxes)
- [Settings](#settings)
  - [Check frequency](#check-frequency)
  - [Cash tickers](#cash-tickers)
  - [Cash cushion and order caps](#cash-cushion-and-order-caps)
  - [Clear local data](#clear-local-data)
- [Notifications you may see](#notifications-you-may-see)
- [If something looks wrong](#if-something-looks-wrong)
  - [Login and data](#login-and-data)
  - [Orders](#orders)
  - [Auto-Invest and the sidebar](#auto-invest-and-the-sidebar)
- [Safety reminders](#safety-reminders)

---

## Before you start

### What you need

You need:

1. **Google Chrome** version 120 or later
2. The Cash Manager extension installed
3. A **logged-in** tab open at [my.tastytrade.com](https://my.tastytrade.com)

The extension uses the tastytrade login you already have in Chrome. It does not ask for your tastytrade password, and it does not store API keys.

### Stay logged in

Keep that tastytrade tab open while you use Cash Manager. Closing it, or logging out, stops live data and order actions.

---

## First launch: privacy disclosure

The first time you open Cash Manager, it shows a privacy disclosure. Brokerage data is not loaded until you agree.

![Privacy disclosure dialog](screenshots/05-privacy-disclosure.png)

### Accept or decline

Read the disclosure, tick **I understand what brokerage data this extension processes and agree to that use**, then click **Accept and continue**.

If you click **Decline**, Cash Manager stays closed to your account data. You can accept later from the panel.

### Withdraw consent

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

### Refresh and last update

**Refresh** reloads the current tab. **Updated …** at the bottom is the time the data was last loaded.

### Auto-Invest banner

If Auto-Invest is on for any account, a yellow banner appears under the header. See [Auto-Invest](#auto-invest) below.

---

## Cash Allocations

This is the home tab. It shows every open tastytrade account, how much cash looks idle, and what you already hold in cash ETFs.

![Cash Allocations tab with sample accounts](screenshots/04-cash-allocations-panel.png)

### Summary bar

The bar at the top adds up **all** of your accounts.

#### Cash totals

**Total Cash** is the combined cash tastytrade reports. **Total Excess Cash (est.)** is estimated idle cash after subtracting futures overnight margin and crypto margin. Green usually means cash is available, and red means the estimate is negative.

#### Invested cash and yield

**Total Invested** is the current value of your cash-ETF holdings. **Earned YTD** is cash-ETF dividends received so far this year. **Est. Full Year** projects dividends already earned this year plus estimated remaining yield for the rest of the year. The year dropdown on that figure lets you look at a past year’s earned dividends instead. **Avg. Yield** is the average dividend yield of those holdings, weighted by how much is invested.

#### Excess cash is an estimate

**Excess cash is an estimate.** It is not withdrawable cash, not all-margin availability, and not a full buying-power figure. If tastytrade does not return a usable number, Cash Manager shows **Unknown**.

### Each account card

#### Reorder accounts

Drag the **⋮⋮** handle to reorder accounts. That order is saved on this computer only.

#### Status badges

A green **✓** means estimated excess cash is zero or positive. A red **!** means the estimate is negative, so the account is using margin. A yellow **?** means balance data is missing or incomplete.

#### Balances and excess cash

Each card lists **Cash Balance**, **Futures Overnight Margin**, and **Crypto Margin**. **Excess Cash (est.)** is cash minus those two margin amounts. Its help tooltip explains that this is an estimate, not withdrawable cash.

#### Cash ETF holdings

If the account holds cash ETFs, you will see a line such as **BIL Invested (219 sh)** with the current dollar value, then **Est. Interest** with estimated monthly and yearly dividend income at the current yield. **Dividends Earned YTD** is what this account has already received this year. Changing the year in the summary bar also updates that row.

### Auto-Invest, ticker, and Buy

On the right side of each account, or lower down in the side panel:

#### Auto-Invest, ticker, and cushion

The **Auto-Invest** checkbox turns automatic cash-ETF orders on or off for that account only. Next to it, the ticker dropdown, such as **VBIL**, is the cash ETF this account should buy. The list comes from Settings. The **($500 cushion)** label is the cash Auto-Invest tries to leave uninvested; you can change that amount in Settings.

#### Suggested Auto-Invest order

When Auto-Invest is on and the account has extra cash, a green note appears. It explains that Auto-Invest is ready to buy, or why it cannot. **Review Buy …** opens the order ticket for that suggested buy. You still confirm before a manual order is sent. Automatic orders happen only if Auto-Invest is already enabled.

#### Buy shares

Below that, you will see the selected cash ETF and its current price, such as **VBIL ($75.50)**. The share count, such as **59 shares**, is how many shares the leftover cash after the cushion could buy. Click **Buy** to open a ticket for that many shares. **Est. …/mo** is the estimated monthly income if you bought those shares. The **Buy** button appears only when estimated excess cash is above the cash cushion.

### Pending orders and today’s trades

If the account has working orders or fills from today, they appear at the bottom of the card.

#### Pending orders

**Pending Orders** are still working at tastytrade. **Cancel** asks tastytrade to cancel that order when this panel supports cancelling it. If the order cannot be cancelled here, the button says **Details** and shows the order information instead.

#### Today’s trades

**Today’s Trades** lists cash-ETF buys and sells that filled today. **Reverse** opens a ticket for the opposite trade: a buy becomes a sell, and a sell becomes a buy. You still review and submit it yourself.

#### Unconfirmed order status

If you see **Unconfirmed order status**, Cash Manager could not confirm whether tastytrade accepted an order. New orders for that account stay blocked until you check tastytrade and click **Mark reconciled**.

---

## How to buy a cash ETF

### Steps

1. Open **Cash Allocations**.
2. Find the account.
3. Choose the cash ETF in the ticker dropdown.
4. Click **Buy**.
5. Review the ticket, then click **Submit Trade** only if it looks right.

![Buy order ticket with dry-run preview](screenshots/06-buy-order.png)

### Order ticket

**Limit Price** is the most you will pay on a buy, or the least you will accept on a sell. It starts at the mid price when a quote is available. **Order Type** can be **Limit**, which uses your price, or **Market**, which fills at the available market price and can fill worse than the last quote. **Time in Force** controls how long the order stays open: **Day** expires at the end of the regular session, **GTC** stays open until filled or cancelled, and **Ext** or **GTC Ext** allow extended-hours trading.

### Quotes and the price slider

The quote row shows the bid, mid, and ask. Mid is halfway between bid and ask. If it falls between cents, buys round down and sells round up. **NAT** is the more aggressive “natural” price and **OPP** is the less aggressive one. For a buy, the ask is NAT. For a sell, the bid is NAT. You can click one of those prices, or drag the slider, to set the limit between bid and ask.

### Dry-run preview

A **dry-run** is a practice check with tastytrade. It estimates fees and buying power. It does not place the order. The preview shows **Estimated Trade Cost** for a buy or **Estimated Proceeds** for a sell, **Est. Fees**, **Estimated Total**, and **Estimated BP Effect**, which is how tastytrade expects the order to change buying power. Fees are added to a buy total and subtracted from a sell total. **db** means debit: money leaving the account. **cr** means credit: money coming in. If tastytrade returns a warning, it appears in a yellow box. Read it before submitting.

### Submit Trade

**Submit Trade** sends the order. It stays disabled until the dry-run preview succeeds. If you change quantity, price, type, or time in force, the old preview is thrown away and a new dry-run runs. Submit sends only the latest successful preview.

---

## Auto-Invest

Auto-Invest is optional and off by default.

> **Warning:** Auto-Invest can send **real, live orders** without asking you to confirm each one. Risks include unexpected fills, wide bid/ask spreads, settlement or margin interactions, API changes, and software bugs. Use it only if you understand those risks. You are responsible for monitoring your accounts, open orders, and positions.

### Turning it on

Tick **Auto-Invest** on one account, read the warning dialog, tick the acknowledgement, then click **Enable Auto-Invest**.

![Enable Auto-Invest confirmation](screenshots/07-auto-invest-dialog.png)

Auto-Invest is saved on **this computer only**. Turning it on in one Chrome profile does not turn it on everywhere. Each device needs its own consent. Turning it on in two places can still create overlapping orders. Before each automatic write, Cash Manager re-reads pending broker orders.

### What it does

#### When it runs

While a logged-in tastytrade tab is open, Cash Manager checks accounts on the schedule in Settings. The default is once a day. Chrome’s timers are best-effort, so a check can happen later than the time you chose. Automatic orders run only during regular U.S. market hours, weekdays 9:30 a.m. to 4:00 p.m. Eastern.

#### Buying and selling

If estimated excess cash is above the cash cushion and can cover at least one share, it may buy the selected cash ETF, leaving the cash cushion uninvested. The buy is sized from the mid price, with room for a later one-cent reprice, plus estimated dry-run fees. If estimated excess cash is negative, it may sell cash-ETF shares at the mid price to restore the cushion.

#### Order type and size

Automatic orders are Day Limit orders. Buys and sells start at the current mid. If the mid falls between cents, buys round down and sells round up. If an automatic order is still unfilled after about a minute and the bid and ask are currently one cent apart, Cash Manager cancels the unfilled remainder and replaces it at the current ask for buys or the current bid for sells. This happens only when that price is more aggressive than the original order. Otherwise, if an automatic order is still unfilled after about an hour, Cash Manager cancels the unfilled remainder and replaces it one cent more aggressive: buys go up $0.01, sells go down $0.01. Quantity is also limited by the max quantity and max dollar amount in Settings. Stopping Auto-Invest prevents that replacement and requests cancellation of the unfilled order.

### Stopping it

When Auto-Invest is on, the yellow banner at the top shows **Stop all Auto-Invest**. Stop prevents new automatic orders and requests cancellation of unfilled Auto-Invest orders. Manual orders are left alone.

You can also untick **Auto-Invest** on a single account. That does the same for that account only.

Cancellation needs an open, logged-in tastytrade tab. An order may still fill before it is cancelled, and shares already filled stay filled. If Cash Manager cannot confirm cancellation, check your working orders on tastytrade.

### Safeguards

Auto-Invest skips an order rather than guessing when something looks incomplete or unsafe.

#### Incomplete data

Missing or malformed balances, positions, live orders, quotes, or dry-run results block automatic orders.

#### Duplicate-order protection

No automatic order is placed while the account has a pending order that includes a configured cash ticker, a live order whose status is unknown, a pending order previously placed by Auto-Invest, or an automatic order still being watched for a fill or reprice.

#### Cooldown

Each account waits at least **15 minutes** before Auto-Invest submits another order. The cooldown is a minimum delay. It does not prove that a second order cannot happen.

#### Unconfirmed submissions

If tastytrade does not return a confirmed order ID and status, or the submission fails without a clear answer, Cash Manager records the result as unknown. Further orders for that account stay blocked until broker data confirms the order, or you mark it reconciled.

#### Dry-run check

A tastytrade dry-run must return a usable preview with buying-power and fee data. Blocking warnings, or a preview that cannot be verified, prevent submission.

### Idle-cash notifications

If Auto-Invest is off for an account, and that account's estimated idle excess cash is above the cash cushion, Chrome may show a notification. The same account is not notified more than once every 24 hours. Notifications do not include account names or balances.

For notifications and Auto-Invest checks to run, Chrome must be open, you must have accepted the privacy disclosure, and a logged-in tastytrade tab must be available. Chrome’s timers are best-effort, so a check can happen later than the time you chose.

---

## SPX Box

### Borrow and lend

A **box spread** is a four-option trade. In this tab, Cash Manager helps you build an SPX box to borrow or lend cash. **Borrow (sell box)** receives cash now and repays about the face value at expiration. **Lend (buy box)** pays cash now and receives about the face value at expiration.

SPX options used here are European and cash-settled. This tab is for people who already understand box spreads, assignment, margin, and the risks of multi-leg option orders.

![SPX Box tab](screenshots/08-spx-box.png)

Work from top to bottom: Position, Strikes, Price, then Review.

### Market row

At the top, **SPX** is the current index level. **Benchmark** is a cash ETF used as a yield comparison, such as VBIL, and **yield** is that ETF’s current dividend yield. Compare it with the box rate. Your benchmark choice is saved.

### 1. Position

#### Account, direction, and face value

Choose the account that will hold the box. The dollar amount next to the account is estimated excess cash. Set **Direction** to borrow or lend, then enter **Face Value at Expiry**, the dollar amount the box is built around, such as $100,000.

#### Expiration dropdown

**Expiration** is a dropdown of SPX expiration dates. Each line packs several facts into one row, for example `2027-03-19 (84d / 2.8mo) · 3.88% · Tsy 4.12% · SPX · AM · Regular`.

#### Date and time to expiry

The date is the expiration. The values in parentheses are days to expiry and the same length in months.

#### Box rate

The next percentage is the estimated annual rate of an auto-selected box for that expiration, after fees, using your current account, direction, and face value. While that estimate is still loading, the line shows `…`. If a rate cannot be calculated, it shows `--`.

#### Treasury yield (Tsy)

**Tsy** is a U.S. Treasury par yield matched to that expiration’s days to expiry. Cash Manager reads the public daily Treasury yield curve and interpolates between the published tenors, so an 84-day box is compared with a Treasury yield for about 84 days rather than only the nearest listed T-bill. That gives you a same-length government yield to compare with the box rate. While Treasury data is loading, this also shows `…`. If the curve cannot be read, it shows `--`.

#### Contract details

The last items identify the contract family: **SPX** or **SPXW**, **AM** or **PM** settlement, and the expiration type such as Regular. AM-settled SPX contracts settle from the morning opening prices; PM-settled SPXW contracts settle from the afternoon close.

#### Which expirations appear

By default, the list prefers expirations at least 30 days away. Tick **Include SPXW** if you also want PM-settled weekly SPX expirations.

### 2. Strikes

#### Lower strike, upper strike, and quantity

Pick **Lower Strike**, **Upper Strike**, and **Qty**. Each box is 4 option legs, so quantity multiplies the number of contracts. The two strikes should sit on either side of the current SPX price.

#### Round strikes

A star next to a strike means it is a round strike, usually a multiple of 500. Round strikes often quote more tightly.

#### Auto-select best strikes

**Auto-select best strikes** picks strikes that fit your face value, preferring round strikes around the current SPX level and aiming to keep the number of legs and fees down. You can still pick Lower Strike, Upper Strike, and Qty yourself.

### 3. Price

#### Limit price and annual rate

**Limit Price** is the box price, in $0.05 steps. **Annual Rate %** is the implied yearly rate for that price. Changing the price updates the rate, and changing the rate updates the price.

#### Time in force

**Time in Force** can be Day or GTC.

#### Mid and natural shortcuts

**Use Mid** sets the price to the midpoint of the current box quote. **Use Natural** sets the more aggressive natural quote, which is more likely to fill and usually less favorable.

#### Best practices

**SPX box best practices** expands a short list of reminders.

### 4. Review

#### Box summary

This column explains the box before you send it. It shows the strikes and width, face value at expiry, total contracts, and days to expiry. **Mid** and **Natural** show those prices and the rates they imply. **Cash Received Now** or **Cash Paid Now** is the cash in or out at the current limit price, before fees.

#### Dry-run preview

The dry-run then lists the four option legs, your limit, estimated fees, and **Borrow Rate incl. Fees** or **Lend Yield incl. Fees**. Compare that rate with the benchmark yield and, if you are borrowing, with your margin rate. **Estimated BP Effect** is tastytrade’s buying-power estimate.

#### Submit Box Order

**Submit Box Order** sends the exact order shown in the latest successful preview. It stays disabled until that preview matches the current inputs. If you change any input, the preview is discarded and Submit will check the order again instead of sending a stale one. Immediately before submission, Cash Manager dry-runs the same order once more. If tastytrade does not return an order ID, the result is treated as unknown, not as success.

### Pending & open SPX boxes

The right-hand column lists boxes that are still working or already open. Each item shows the direction, strikes, quantity, account, expiration, days to expiry, status, and price. A pending box can be cancelled from this list. An open box may show unrealized profit or loss, a yield estimate, and the current marked price.

---

## Settings

![Settings tab](screenshots/09-settings.png)

Click **Save Settings** after you make changes.

These preferences can sync through Chrome sync. They do not include account numbers or other account-specific data.

### Check frequency

**Auto-Invest Check Frequency** controls how often background checks run: once a day, once a week, or a custom interval. Custom uses **Every** and **Unit**, in seconds, minutes, or days. The shortest custom interval is 30 seconds, which is Chrome’s minimum alarm interval.

### Cash tickers

**Cash Tickers** are the ETFs Cash Manager treats as cash. Separate symbols with commas. The defaults are BIL, SGOV, and VBIL. You can list 1 to 12 symbols.

### Cash cushion and order caps

**Cash Cushion ($)** is the cash left uninvested in each account. The default is $500. **Max Auto Order Quantity** is the largest share quantity Auto-Invest may send in one order; the default is 1000. **Max Auto Order Notional ($)** is the largest dollar amount Auto-Invest may send in one order; the default is $25,000.

### Clear local data

**Clear local data** deletes this extension’s local data on this computer, including Auto-Invest settings and privacy consent. Clearing local data, logging out, or uninstalling the extension does not cancel orders already sent to tastytrade.

---

## Notifications you may see

Chrome notifications are short on purpose. They do not include account names, balances, or order IDs.

If you see **Idle cash available**, open Cash Manager and review the account. **Auto-trade submitted** means an automatic cash-ETF order was accepted; check the account. **Auto-trade not submitted** means Auto-Invest skipped the order, often because of a warning, fees, or the cash cushion, so review the account yourself. **Auto-trade needs review** means something needs a manual look, such as an unconfirmed order.

---

## If something looks wrong

### Login and data

If Cash Manager says **Open my.tastytrade.com and log in**, it cannot find a logged-in tastytrade tab. **Review and accept the privacy disclosure** means you have not accepted the first-run disclosure yet. **Unknown** means tastytrade did not return a usable number; click **Refresh**. **Price unavailable** means there is no usable quote for that ticker.

### Orders

If **Submit Trade** or **Submit Box Order** stays disabled, the dry-run has not succeeded, or an input changed after the last preview. **Unconfirmed order status** means you should check the order on tastytrade, then click **Mark reconciled**.

### Auto-Invest and the sidebar

If Auto-Invest did nothing, it may be outside market hours, inside the 15-minute cooldown, blocked by incomplete data, a pending cash-ETF order, an unconfirmed earlier submission, a failed dry-run, or missing fresh quotes. If there is no **Cash** item in the sidebar, confirm the extension is enabled, then reload my.tastytrade.com.

---

## Safety reminders

- Cash Manager can place real orders in your brokerage account.
- Always read the dry-run preview before you submit.
- Auto-Invest can trade without a per-order confirmation.
- Stopping Auto-Invest requests cancellation of unfilled Auto-Invest orders, but an order may still fill first.
- Excess cash is an estimate. Check tastytrade before you trade.
- SPX box spreads are complex option orders. Do not use that tab unless you understand them.
- This extension is provided as-is, with no warranty.

For privacy details, see [PRIVACY.md](PRIVACY.md). For developer and install notes, see [README.md](README.md).
