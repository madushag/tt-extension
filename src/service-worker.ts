import {
	ACCOUNT_CHECK_ALARM_NAME,
	ACCOUNT_TICKER_STORAGE_KEY,
	AUTO_INVEST_ACCOUNTS_STORAGE_KEY,
	AUTO_INVEST_SETTINGS_STORAGE_KEY,
	AUTO_INVEST_TICKER,
	AUTO_ORDER_TAG,
	CHROME_ALARM_MIN_INTERVAL_MS,
	EXCESS_CASH_NOTIFY_THRESHOLD,
	HOLDING_TICKERS,
	MSG_AUTO_TRADE_EXECUTED,
	NOTIFIED_ACCOUNTS_STORAGE_KEY,
	NOTIFY_REPEAT_INTERVAL_MS
} from './helpers/constants.js';
import { getAutoInvestSettings, getCheckIntervalMs } from './helpers/settings.js';
import {
	computeAutoTradeProposal,
	createTabTwGet,
	createTabTwPost,
	dryRunEquityOrder,
	fetchAllAccountExcessCash,
	fetchAllLiveOrders,
	fetchSymbolPositions,
	fetchTickerQuotes,
	findTastytradeTabId,
	hasBlockingWarnings,
	submitEquityOrder
} from './helpers/tw-api.js';
import type { AccountExcessCash, AutoTradeProposal, LiveOrderItem, SymbolPosition, TickerQuote } from './types/tw.js';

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

function notifyExcessCash(account: AccountExcessCash, ticker: string): void {
	chrome.notifications.create(`excess-cash-${account.accountNumber}`, {
		type: 'basic',
		iconUrl: 'icons/icon_128x128.png',
		title: `${account.accountName}: ${currencyFormatter.format(account.excessCashBalance)} idle`,
		message: `Put this excess cash to work in ${ticker}.`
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
		let holdingsByAccount: Map<string, SymbolPosition[]>;
		try {
			const [fetchedAccounts, fetchedQuotes] = await Promise.all([
				fetchAllAccountExcessCash(twGet),
				fetchTickerQuotes(twGet, HOLDING_TICKERS)
			]);
			accounts = fetchedAccounts;
			quotes = fetchedQuotes;
			[liveOrders, holdingsByAccount] = await Promise.all([
				fetchAllLiveOrders(twGet, accounts),
				fetchSymbolPositions(twGet, accounts, HOLDING_TICKERS)
			]);
		} catch {
			return;
		}

		const [notified, autoInvest, accountTickers, settings] = await Promise.all([
			getNotifiedAccounts(),
			getAutoInvestAccounts(),
			getAccountTickers(),
			getAutoInvestSettings()
		]);
		const now = Date.now();

		for (const account of accounts) {
			const key = account.accountNumber;
			const blockedKey = `blocked-${key}`;
			const isAutoInvest = Boolean(autoInvest[key]);
			const ticker = accountTickers[key] || AUTO_INVEST_TICKER;

			if (isAutoInvest) {
				const proposal = computeAutoTradeProposal(
					account,
					quotes,
					ticker,
					holdingsByAccount.get(key) ?? [],
					settings.cashCushion
				);
				if (proposal?.blocked) {
					const lastWarnedAt = notified[blockedKey];
					if (typeof lastWarnedAt !== 'number' || now - lastWarnedAt >= NOTIFY_REPEAT_INTERVAL_MS) {
						notifyAutoTradeResult(`${account.accountName}: auto-trade needs review`, proposal.reason);
						notified[blockedKey] = now;
					}
					continue;
				}
				delete notified[blockedKey];

				const proposalQuote = proposal ? quotes[proposal.symbol] ?? null : null;
				if (proposal && proposalQuote && !hasMatchingPendingOrder(liveOrders, key, proposal)) {
					await executeAutoTrade(tabId, account, proposal, proposalQuote);
				}
				continue;
			}

			if (account.excessCashBalance >= EXCESS_CASH_NOTIFY_THRESHOLD) {
				const lastNotifiedAt = notified[key];
				if (typeof lastNotifiedAt !== 'number' || now - lastNotifiedAt >= NOTIFY_REPEAT_INTERVAL_MS) {
					notifyExcessCash(account, ticker);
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

let subIntervalTimers: ReturnType<typeof setTimeout>[] = [];

function clearSubIntervalTimers(): void {
	for (const timer of subIntervalTimers) {
		clearTimeout(timer);
	}
	subIntervalTimers = [];
}

async function scheduleCheckAlarm(): Promise<void> {
	clearSubIntervalTimers();
	const settings = await getAutoInvestSettings();
	const intervalMs = getCheckIntervalMs(settings);
	const periodInMinutes = Math.max(CHROME_ALARM_MIN_INTERVAL_MS, intervalMs) / 60_000;
	await chrome.alarms.clear(ACCOUNT_CHECK_ALARM_NAME);
	chrome.alarms.create(ACCOUNT_CHECK_ALARM_NAME, { periodInMinutes });
}

chrome.alarms.onAlarm.addListener((alarm) => {
	if (alarm.name !== ACCOUNT_CHECK_ALARM_NAME) return;
	clearSubIntervalTimers();
	void checkExcessCash();

	void getAutoInvestSettings().then((settings) => {
		const intervalMs = getCheckIntervalMs(settings);
		if (intervalMs < CHROME_ALARM_MIN_INTERVAL_MS) {
			for (let delay = intervalMs; delay < CHROME_ALARM_MIN_INTERVAL_MS; delay += intervalMs) {
				subIntervalTimers.push(
					setTimeout(() => {
						void checkExcessCash();
					}, delay)
				);
			}
		}
	});
});

chrome.storage.onChanged.addListener((changes, area) => {
	if (area === 'sync' && changes[AUTO_INVEST_SETTINGS_STORAGE_KEY]) {
		void scheduleCheckAlarm();
	}
});

chrome.runtime.onInstalled.addListener(() => {
	void scheduleCheckAlarm();
});

chrome.runtime.onStartup.addListener(() => {
	void scheduleCheckAlarm();
});

void scheduleCheckAlarm();
