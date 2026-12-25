import {
	ACCOUNT_CHECK_ALARM_NAME,
	ACCOUNT_CHECK_INTERVAL_MINUTES,
	ACCOUNT_CHECK_SUB_INTERVAL_MS,
	ACCOUNT_TICKER_STORAGE_KEY,
	AUTO_INVEST_ACCOUNTS_STORAGE_KEY,
	AUTO_INVEST_TICKER,
	AUTO_ORDER_TAG,
	EXCESS_CASH_NOTIFY_THRESHOLD,
	HOLDING_TICKERS,
	MSG_AUTO_TRADE_EXECUTED,
	NOTIFIED_ACCOUNTS_STORAGE_KEY,
	NOTIFY_REPEAT_INTERVAL_MS
} from './helpers/constants.js';
import {
	computeAutoTradeProposal,
	createTabTwGet,
	createTabTwPost,
	dryRunEquityOrder,
	fetchAllAccountExcessCash,
	fetchAllLiveOrders,
	fetchTickerQuotes,
	findTastytradeTabId,
	hasBlockingWarnings,
	submitEquityOrder
} from './helpers/tw-api.js';
import type { AccountExcessCash, AutoTradeProposal, LiveOrderItem, TickerQuote } from './types/tw.js';

const currencyFormatter = new Intl.NumberFormat('en-US', {
	style: 'currency',
	currency: 'USD',
	minimumFractionDigits: 2,
	maximumFractionDigits: 2
});

type NotifiedAccounts = Record<string, number>;
type AutoInvestAccounts = Record<string, boolean>;

let isChecking = false;

async function getNotifiedAccounts(): Promise<NotifiedAccounts> {
	const result = await chrome.storage.local.get(NOTIFIED_ACCOUNTS_STORAGE_KEY);
	return (result[NOTIFIED_ACCOUNTS_STORAGE_KEY] as NotifiedAccounts | undefined) ?? {};
}

async function getAutoInvestAccounts(): Promise<AutoInvestAccounts> {
	const result = await chrome.storage.sync.get(AUTO_INVEST_ACCOUNTS_STORAGE_KEY);
	return (result[AUTO_INVEST_ACCOUNTS_STORAGE_KEY] as AutoInvestAccounts | undefined) ?? {};
}

async function getAccountTickers(): Promise<Record<string, string>> {
	const result = await chrome.storage.sync.get(ACCOUNT_TICKER_STORAGE_KEY);
	return (result[ACCOUNT_TICKER_STORAGE_KEY] as Record<string, string> | undefined) ?? {};
}

function notifyExcessCash(account: AccountExcessCash): void {
	chrome.notifications.create(`excess-cash-${account.accountNumber}`, {
		type: 'basic',
		iconUrl: 'icons/icon_128x128.png',
		title: `${account.accountName}: ${currencyFormatter.format(account.excessCashBalance)} idle`,
		message: `Put this excess cash to work in ${AUTO_INVEST_TICKER}.`
	});
}

function notifyAutoTradeResult(title: string, message: string): void {
	chrome.notifications.create(`auto-result-${Date.now()}`, {
		type: 'basic',
		iconUrl: 'icons/icon_128x128.png',
		title,
		message
	});
}

function limitPriceFor(proposal: AutoTradeProposal, quote: TickerQuote): number {
	if (proposal.action === 'Buy to Open') return quote.ask ?? quote.price;
	return quote.bid ?? quote.price;
}

function hasMatchingPendingOrder(
	liveOrders: LiveOrderItem[],
	accountNumber: string,
	proposal: AutoTradeProposal
): boolean {
	return liveOrders.some(
		(order) =>
			order.accountNumber === accountNumber &&
			order.symbol === proposal.symbol &&
			order.action === proposal.action &&
			order.quantity === proposal.quantity
	);
}

async function executeAutoTrade(
	tabId: number,
	account: AccountExcessCash,
	proposal: AutoTradeProposal,
	quote: TickerQuote
): Promise<void> {
	const verb = proposal.action === 'Buy to Open' ? 'Buy' : 'Sell';
	const limitPrice = limitPriceFor(proposal, quote);
	const twPost = createTabTwPost(tabId);

	try {
		const dryRun = await dryRunEquityOrder(
			twPost,
			account.accountNumber,
			proposal.symbol,
			proposal.quantity,
			proposal.action,
			'Limit',
			'Day',
			limitPrice,
			AUTO_ORDER_TAG
		);

		if (hasBlockingWarnings(dryRun)) {
			notifyAutoTradeResult(
				`${account.accountName}: auto-trade not submitted`,
				`${verb} ${proposal.quantity} ${proposal.symbol} dry-run returned warnings. Review manually.`
			);
			return;
		}

		const res = await submitEquityOrder(
			twPost,
			account.accountNumber,
			proposal.symbol,
			proposal.quantity,
			proposal.action,
			'Limit',
			'Day',
			limitPrice,
			AUTO_ORDER_TAG
		);
		const orderId = res.data?.order?.id ? String(res.data.order.id) : `auto-${Date.now()}`;
		notifyAutoTradeResult(
			`${account.accountName}: ${verb} ${proposal.quantity} ${proposal.symbol} submitted`,
			`Limit $${limitPrice.toFixed(2)} (order #${orderId})`
		);
		chrome.runtime
			.sendMessage({ type: MSG_AUTO_TRADE_EXECUTED, accountNumber: account.accountNumber })
			.catch(() => {
				// Side panel may not be open
			});
	} catch (error) {
		notifyAutoTradeResult(
			`${account.accountName}: auto-trade failed`,
			error instanceof Error ? error.message : 'Unknown error'
		);
	}
}

async function checkExcessCash(): Promise<void> {
	if (isChecking) return;
	isChecking = true;

	try {
		const tabId = await findTastytradeTabId();
		if (tabId === null) return;

		const twGet = createTabTwGet(tabId);
		let accounts: AccountExcessCash[];
		let quotes: Record<string, TickerQuote | null>;
		let liveOrders: LiveOrderItem[];
		try {
			const [fetchedAccounts, fetchedQuotes] = await Promise.all([
				fetchAllAccountExcessCash(twGet),
				fetchTickerQuotes(twGet, HOLDING_TICKERS)
			]);
			accounts = fetchedAccounts;
			quotes = fetchedQuotes;
			liveOrders = await fetchAllLiveOrders(twGet, accounts);
		} catch {
			return;
		}

		const [notified, autoInvest, accountTickers] = await Promise.all([
			getNotifiedAccounts(),
			getAutoInvestAccounts(),
			getAccountTickers()
		]);
		const now = Date.now();

		for (const account of accounts) {
			const key = account.accountNumber;
			const isAutoInvest = Boolean(autoInvest[key]);
			const ticker = accountTickers[key] || AUTO_INVEST_TICKER;
			const tickerQuote = quotes[ticker] ?? null;

			if (isAutoInvest && tickerQuote !== null) {
				const proposal = computeAutoTradeProposal(account, tickerQuote.price, ticker);
				if (proposal && !hasMatchingPendingOrder(liveOrders, key, proposal)) {
					await executeAutoTrade(tabId, account, proposal, tickerQuote);
				}
				continue;
			}

			if (account.excessCashBalance >= EXCESS_CASH_NOTIFY_THRESHOLD) {
				const lastNotifiedAt = notified[key];
				if (typeof lastNotifiedAt !== 'number' || now - lastNotifiedAt >= NOTIFY_REPEAT_INTERVAL_MS) {
					notifyExcessCash(account);
					notified[key] = now;
				}
			} else {
				delete notified[key];
			}
		}

		await chrome.storage.local.set({
			[NOTIFIED_ACCOUNTS_STORAGE_KEY]: notified
		});
	} finally {
		isChecking = false;
	}
}

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

chrome.alarms.create(ACCOUNT_CHECK_ALARM_NAME, { periodInMinutes: ACCOUNT_CHECK_INTERVAL_MINUTES });

chrome.alarms.onAlarm.addListener((alarm) => {
	if (alarm.name === ACCOUNT_CHECK_ALARM_NAME) {
		void checkExcessCash();
		setTimeout(() => {
			void checkExcessCash();
		}, ACCOUNT_CHECK_SUB_INTERVAL_MS);
	}
});
