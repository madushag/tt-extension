import {
	AUTO_INVEST_CUSHION,
	AUTO_INVEST_TICKER,
	AUTO_ORDER_TAG,
	EXCESS_CASH_NOTIFY_THRESHOLD,
	MANUAL_ORDER_TAG,
	MSG_TW_API_DELETE,
	MSG_TW_API_GET,
	MSG_TW_API_POST,
	NON_BLOCKING_ORDER_WARNING_CODES,
	TW_SITE_URL_PATTERNS
} from './constants.js';
import type {
	AccountDividends,
	AccountExcessCash,
	AutoTradeProposal,
	DailyTradeRecord,
	LiveOrderItem,
	OrderTag,
	SymbolPosition,
	TickerQuotes,
	TwAccountSummary,
	TwAccountsResponse,
	TwApiGetResponse,
	TwBalanceResponse,
	TwOrderAction,
	TwOrderDryRunResponse,
	TwOrderRequest,
	TwOrderSubmitResponse,
	TwOrderType,
	TwTimeInForce,
	TwTransactionsResponse
} from '../types/tw.js';

interface TwMarketDataItem {
	symbol?: string;
	mark?: string | number;
	last?: string | number;
	bid?: string | number;
	mid?: string | number;
	ask?: string | number;
	close?: string | number;
}

interface TwMarketDataResponse {
	data?: {
		items?: TwMarketDataItem[];
	};
}

interface TwMarketMetricItem {
	symbol?: string;
	'dividend-yield'?: string | number;
	'annual-dividend-per-share'?: string | number;
}

interface TwMarketMetricsResponse {
	data?: {
		items?: TwMarketMetricItem[];
	};
}

interface TwRawPosition {
	symbol?: string;
	quantity?: string | number;
	'quantity-direction'?: string;
	'close-price'?: string | number;
	'average-open-price'?: string | number;
}

interface TwPositionsResponse {
	data?: {
		items?: TwRawPosition[];
	};
}

export class TwAuthError extends Error {
	constructor(message = 'Unauthorized') {
		super(message);
		this.name = 'TwAuthError';
	}
}

export type TwGet = <T>(path: string) => Promise<T>;
export type TwPost = <T>(path: string, body: unknown) => Promise<T>;
export type TwDelete = <T>(path: string) => Promise<T>;

export async function findTastytradeTabId(): Promise<number | null> {
	// When embedded as an iframe in the tastytrade page, use the hosting tab.
	if (typeof chrome.tabs.getCurrent === 'function') {
		try {
			const currentTab = await chrome.tabs.getCurrent();
			if (currentTab?.id !== undefined) return currentTab.id;
		} catch {
			// Not running in a tab context
		}
	}

	const tabs = await chrome.tabs.query({ url: TW_SITE_URL_PATTERNS });
	if (tabs.length === 0) return null;
	const activeTab = tabs.find((tab) => tab.active && tab.id !== undefined);
	return (activeTab ?? tabs[0]).id ?? null;
}

function parseAmount(value?: string): number {
	const parsed = Number.parseFloat(value ?? '0');
	return Number.isFinite(parsed) ? parsed : 0;
}

export function createTabTwGet(tabId: number): TwGet {
	return async <T>(path: string): Promise<T> => {
		const response = (await chrome.tabs.sendMessage(tabId, {
			type: MSG_TW_API_GET,
			path
		})) as TwApiGetResponse | undefined;

		if (!response) {
			throw new Error('No response from tastytrade tab');
		}

		if (response.status === 401 || response.status === 403) {
			throw new TwAuthError(`HTTP ${response.status}`);
		}

		if (!response.ok) {
			throw new Error(response.error || `TW API error: HTTP ${response.status}`);
		}

		return response.body as T;
	};
}

function extractApiErrorMessage(response: TwApiGetResponse): string {
	const body = response.body as {
		error?: { message?: string; errors?: Array<{ message?: string }> };
	} | null;
	const nested = body?.error?.errors?.map((e) => e.message).filter(Boolean).join('; ');
	return nested || body?.error?.message || response.error || `TW API error: HTTP ${response.status}`;
}

export function createTabTwPost(tabId: number): TwPost {
	return async <T>(path: string, body: unknown): Promise<T> => {
		const response = (await chrome.tabs.sendMessage(tabId, {
			type: MSG_TW_API_POST,
			path,
			body
		})) as TwApiGetResponse | undefined;

		if (!response) {
			throw new Error('No response from tastytrade tab');
		}

		if (response.status === 401 || response.status === 403) {
			throw new TwAuthError(`HTTP ${response.status}`);
		}

		if (!response.ok) {
			throw new Error(extractApiErrorMessage(response));
		}

		return response.body as T;
	};
}

export function computeAutoTradeProposal(
	account: AccountExcessCash,
	quotes: TickerQuotes,
	selectedTicker: string = AUTO_INVEST_TICKER,
	holdings: SymbolPosition[] = [],
	cashCushion: number = AUTO_INVEST_CUSHION
): AutoTradeProposal | null {
	if (account.excessCashBalance > EXCESS_CASH_NOTIFY_THRESHOLD) {
		const price = quotes[selectedTicker]?.price;
		if (!price || !Number.isFinite(price) || price <= 0) return null;
		const investable = account.excessCashBalance - cashCushion;
		const quantity = Math.floor(investable / price);
		if (quantity <= 0) return null;
		return {
			action: 'Buy to Open',
			symbol: selectedTicker,
			quantity,
			reason: `Excess > $${EXCESS_CASH_NOTIFY_THRESHOLD.toLocaleString()} (keeping $${cashCushion.toLocaleString()} cushion)`
		};
	}

	if (account.excessCashBalance < 0) {
		const needed = cashCushion - account.excessCashBalance;
		const candidates = holdings
			.map((pos) => ({ pos, price: quotes[pos.symbol]?.price ?? pos.closePrice ?? 0 }))
			.filter(({ pos, price }) => price > 0 && pos.quantity > 0);

		// Only a single ticker that fully covers the deficit is eligible for an automatic sell.
		const pick = candidates
			.filter(({ pos, price }) => pos.quantity * price >= needed)
			.sort((a, b) => {
				if (a.pos.symbol === selectedTicker) return -1;
				if (b.pos.symbol === selectedTicker) return 1;
				return b.pos.quantity * b.price - a.pos.quantity * a.price;
			})[0];

		if (!pick) {
			return {
				action: 'Sell to Close',
				symbol: '',
				quantity: 0,
				blocked: true,
				reason:
					candidates.length === 0
						? `Excess negative ($${needed.toFixed(2)} needed) — no cash ETF holdings to sell`
						: `Excess negative ($${needed.toFixed(2)} needed) — requires selling multiple tickers, review manually`
			};
		}

		const quantity = Math.min(pick.pos.quantity, Math.ceil(needed / pick.price));
		return {
			action: 'Sell to Close',
			symbol: pick.pos.symbol,
			quantity,
			reason: `Excess negative — sell ${pick.pos.symbol} to restore $${cashCushion.toLocaleString()} cushion`
		};
	}

	return null;
}

export function createTabTwDelete(tabId: number): TwDelete {
	return async <T>(path: string): Promise<T> => {
		const response = (await chrome.tabs.sendMessage(tabId, {
			type: MSG_TW_API_DELETE,
			path
		})) as TwApiGetResponse | undefined;

		if (!response) {
			throw new Error('No response from tastytrade tab');
		}

		if (response.status === 401 || response.status === 403) {
			throw new TwAuthError(`HTTP ${response.status}`);
		}

		if (!response.ok) {
			throw new Error(extractApiErrorMessage(response));
		}

		return response.body as T;
	};
}

export function isUsMarketHours(now = new Date()): boolean {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone: 'America/New_York',
		weekday: 'short',
		hour: '2-digit',
		minute: '2-digit',
		hour12: false
	}).formatToParts(now);

	const weekday = parts.find((p) => p.type === 'weekday')?.value;
	if (!weekday || weekday === 'Sat' || weekday === 'Sun') return false;

	const hour = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10);
	const minute = Number.parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10);
	const minutesSinceMidnight = hour * 60 + minute;
	return minutesSinceMidnight >= 9 * 60 + 30 && minutesSinceMidnight < 16 * 60;
}

export function getTodayDateKey(now = new Date()): string {
	return now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

interface TwRawOrder {
	id?: string | number;
	'order-type'?: string;
	'time-in-force'?: string;
	price?: string;
	status?: string;
	source?: string;
	'received-at'?: string;
	'updated-at'?: string;
	legs?: Array<{
		symbol?: string;
		action?: string;
		quantity?: number | string;
		fills?: Array<{
			'fill-price'?: string;
			'filled-at'?: string;
		}>;
	}>;
}

interface TwLiveOrdersResponse {
	data?: {
		items?: TwRawOrder[];
	};
}

const PENDING_STATUSES = new Set(['Received', 'Routed', 'In Flight', 'Live', 'Contingent']);

export async function fetchTodayFilledOrders(
	twGet: TwGet,
	accounts: AccountExcessCash[]
): Promise<DailyTradeRecord[]> {
	const today = getTodayDateKey();

	const perAccount = await Promise.all(
		accounts.map(async (account) => {
			try {
				const payload = await twGet<TwLiveOrdersResponse>(
					`/accounts/${encodeURIComponent(account.accountNumber)}/orders?start-date=${encodeURIComponent(today)}&status[]=Filled`
				);
				const items: DailyTradeRecord[] = [];
				for (const raw of payload.data?.items ?? []) {
					if (!raw.id || raw.status !== 'Filled') continue;
					const source = raw.source;
					if (source !== AUTO_ORDER_TAG.source && source !== MANUAL_ORDER_TAG.source) continue;
					const id = String(raw.id);
					const leg = raw.legs?.[0];
					if (!leg?.symbol) continue;
					const qty = typeof leg.quantity === 'number' ? leg.quantity : Number.parseFloat(leg.quantity ?? '0');
					const fill = leg.fills?.[0];
					const priceStr = fill?.['fill-price'] ?? raw.price ?? '0';
					const price = Number.parseFloat(priceStr);
					const timeStr = fill?.['filled-at'] ?? raw['updated-at'] ?? raw['received-at'];
					const placedAt = timeStr ? Date.parse(timeStr) : Date.now();
					items.push({
						orderId: id,
						accountNumber: account.accountNumber,
						accountName: account.accountName,
						symbol: leg.symbol,
						action: (leg.action as TwOrderAction) || 'Buy to Open',
						quantity: Number.isFinite(qty) ? qty : 0,
						price: Number.isFinite(price) ? price : 0,
						orderType: (raw['order-type'] as TwOrderType) || 'Limit',
						timeInForce: (raw['time-in-force'] as TwTimeInForce) || 'Day',
						source: source === AUTO_ORDER_TAG.source ? 'auto' : 'manual',
						placedAt: Number.isFinite(placedAt) ? placedAt : Date.now(),
						date: today
					});
				}
				return items;
			} catch {
				return [];
			}
		})
	);
	return perAccount.flat().sort((a, b) => b.placedAt - a.placedAt);
}

export async function fetchAllLiveOrders(
	twGet: TwGet,
	accounts: AccountExcessCash[],
	{ strict = false }: { strict?: boolean } = {}
): Promise<LiveOrderItem[]> {
	const perAccount = await Promise.all(
		accounts.map(async (account) => {
			try {
				const payload = await twGet<TwLiveOrdersResponse>(
					`/accounts/${encodeURIComponent(account.accountNumber)}/orders/live`
				);
				const items: LiveOrderItem[] = [];
				for (const raw of payload.data?.items ?? []) {
					if (!raw.id || !raw.status || !PENDING_STATUSES.has(raw.status)) continue;
					const leg = raw.legs?.[0];
					if (!leg?.symbol) continue;
					const qty = typeof leg.quantity === 'number' ? leg.quantity : Number.parseFloat(leg.quantity ?? '0');
					items.push({
						id: String(raw.id),
						accountNumber: account.accountNumber,
						accountName: account.accountName,
						symbol: leg.symbol,
						action: leg.action || 'Order',
						quantity: Number.isFinite(qty) ? qty : 0,
						price: raw.price,
						orderType: raw['order-type'] || 'Limit',
						timeInForce: raw['time-in-force'] || 'Day',
						status: raw.status,
						source: raw.source
					});
				}
				return items;
			} catch (error) {
				if (strict) throw error;
				return [];
			}
		})
	);
	return perAccount.flat();
}

export async function cancelOrder(
	twDelete: TwDelete,
	accountNumber: string,
	orderId: string
): Promise<void> {
	await twDelete(`/accounts/${encodeURIComponent(accountNumber)}/orders/${encodeURIComponent(orderId)}`);
}

export function hasBlockingWarnings(result: TwOrderDryRunResponse): boolean {
	return (result.data?.warnings ?? []).some(
		(w) => !w.code || !NON_BLOCKING_ORDER_WARNING_CODES.has(w.code)
	);
}

export function buildEquityOrder(
	symbol: string,
	quantity: number,
	action: TwOrderAction,
	orderType: TwOrderType,
	timeInForce: TwTimeInForce,
	price?: number,
	tag?: OrderTag
): TwOrderRequest {
	const order: TwOrderRequest = {
		'order-type': orderType,
		'time-in-force': timeInForce,
		'price-effect': action === 'Buy to Open' ? 'Debit' : 'Credit',
		legs: [
			{
				'instrument-type': 'Equity',
				symbol,
				quantity,
				action
			}
		]
	};
	if (orderType === 'Limit' && price !== undefined) {
		order.price = price.toFixed(2);
	}
	if (tag) {
		order.source = tag.source;
		order['automated-source'] = tag.automated;
	}
	return order;
}

export async function dryRunEquityOrder(
	twPost: TwPost,
	accountNumber: string,
	symbol: string,
	quantity: number,
	action: TwOrderAction,
	orderType: TwOrderType,
	timeInForce: TwTimeInForce,
	price?: number,
	tag?: OrderTag
): Promise<TwOrderDryRunResponse> {
	const order = buildEquityOrder(symbol, quantity, action, orderType, timeInForce, price, tag);
	return twPost<TwOrderDryRunResponse>(
		`/accounts/${encodeURIComponent(accountNumber)}/orders/dry-run`,
		order
	);
}

export async function submitEquityOrder(
	twPost: TwPost,
	accountNumber: string,
	symbol: string,
	quantity: number,
	action: TwOrderAction,
	orderType: TwOrderType,
	timeInForce: TwTimeInForce,
	price?: number,
	tag?: OrderTag
): Promise<TwOrderSubmitResponse> {
	const order = buildEquityOrder(symbol, quantity, action, orderType, timeInForce, price, tag);
	return twPost<TwOrderSubmitResponse>(
		`/accounts/${encodeURIComponent(accountNumber)}/orders`,
		order
	);
}

async function fetchAccounts(twGet: TwGet): Promise<TwAccountSummary[]> {
	const payload = await twGet<TwAccountsResponse>('/customers/me/accounts');
	const items = payload.data?.items ?? [];
	return items
		.map((item) => item.account)
		.filter((acct): acct is TwAccountSummary => Boolean(acct && acct['account-number'] && !acct['is-closed']));
}

async function fetchAccountBalance(account: TwAccountSummary, twGet: TwGet): Promise<AccountExcessCash> {
	const accountNumber = account['account-number'];
	const payload = await twGet<TwBalanceResponse>(`/accounts/${encodeURIComponent(accountNumber)}/balances`);

	const data = payload.data;
	const cashBalance = parseAmount(data?.['cash-balance']);
	const futuresOvernightMargin = parseAmount(data?.['futures-overnight-margin-requirement']);
	const cryptoMargin = parseAmount(data?.['cryptocurrency-margin-requirement']);
	const excessCashBalance = cashBalance - futuresOvernightMargin - cryptoMargin;

	const accountName = account.nickname || account['account-type-name'] || accountNumber;

	return {
		accountNumber,
		accountName,
		cashBalance,
		futuresOvernightMargin,
		cryptoMargin,
		excessCashBalance
	};
}

export async function fetchSingleAccountExcessCash(
	twGet: TwGet,
	accountNumber: string,
	accountName: string
): Promise<AccountExcessCash> {
	return fetchAccountBalance(
		{ 'account-number': accountNumber, nickname: accountName },
		twGet
	);
}

export async function fetchAllAccountExcessCash(twGet: TwGet): Promise<AccountExcessCash[]> {
	const accounts = await fetchAccounts(twGet);
	return Promise.all(accounts.map((account) => fetchAccountBalance(account, twGet)));
}

export async function fetchSymbolPositions(
	twGet: TwGet,
	accounts: AccountExcessCash[],
	symbols: readonly string[]
): Promise<Map<string, SymbolPosition[]>> {
	const symbolSet = new Set(symbols);
	const entries = await Promise.all(
		accounts.map(async (account): Promise<[string, SymbolPosition[]] | null> => {
			try {
				const payload = await twGet<TwPositionsResponse>(
					`/accounts/${encodeURIComponent(account.accountNumber)}/positions`
				);
				const bySymbol = new Map<string, SymbolPosition>();
				for (const item of payload.data?.items ?? []) {
					if (!item.symbol || !symbolSet.has(item.symbol)) continue;
					const rawQty =
						typeof item.quantity === 'number'
							? item.quantity
							: Number.parseFloat(item.quantity ?? '0');
					if (!Number.isFinite(rawQty) || rawQty === 0) continue;
					const sign = item['quantity-direction'] === 'Short' ? -1 : 1;
					const signedQty = sign * Math.abs(rawQty);
					const closePrice =
						parsePositivePrice(item['close-price']) ??
						parsePositivePrice(item['average-open-price']);
					const existing = bySymbol.get(item.symbol);
					if (existing) {
						existing.quantity += signedQty;
						existing.closePrice = closePrice ?? existing.closePrice;
					} else {
						bySymbol.set(item.symbol, {
							accountNumber: account.accountNumber,
							symbol: item.symbol,
							quantity: signedQty,
							closePrice
						});
					}
				}
				const ordered = symbols
					.map((sym) => bySymbol.get(sym))
					.filter((pos): pos is SymbolPosition => Boolean(pos && pos.quantity > 0));
				return [account.accountNumber, ordered];
			} catch {
				return null;
			}
		})
	);

	const map = new Map<string, SymbolPosition[]>();
	for (const entry of entries) {
		if (entry) map.set(entry[0], entry[1]);
	}
	return map;
}

function parsePositivePrice(value?: string | number): number | null {
	if (value === undefined || value === null) return null;
	const parsed = typeof value === 'number' ? value : Number.parseFloat(value);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export async function fetchTickerQuotes(
	twGet: TwGet,
	tickers: readonly string[]
): Promise<TickerQuotes> {
	const quotes: TickerQuotes = Object.fromEntries(tickers.map((t) => [t, null]));
	if (tickers.length === 0) return quotes;

	try {
		const query = encodeURIComponent(tickers.join(','));
		const [marketPayload, metricsPayload] = await Promise.all([
			twGet<TwMarketDataResponse>(`/market-data/by-type?equity=${query}`),
			twGet<TwMarketMetricsResponse>(`/market-metrics?symbols=${query}`).catch(() => null)
		]);

		const metricsBySymbol = new Map<string, TwMarketMetricItem>();
		for (const metric of metricsPayload?.data?.items ?? []) {
			if (metric.symbol) {
				metricsBySymbol.set(metric.symbol, metric);
			}
		}

		for (const item of marketPayload.data?.items ?? []) {
			if (!item.symbol) continue;
			const bid = parsePositivePrice(item.bid);
			const ask = parsePositivePrice(item.ask);
			const mid = parsePositivePrice(item.mid) ?? (bid && ask ? (bid + ask) / 2 : null);
			const price =
				parsePositivePrice(item.mark) ??
				parsePositivePrice(item.last) ??
				mid ??
				ask ??
				parsePositivePrice(item.close);
			if (price !== null) {
				const metric = metricsBySymbol.get(item.symbol);
				const rawYield = parsePositivePrice(metric?.['dividend-yield']);
				const annualDiv = parsePositivePrice(metric?.['annual-dividend-per-share']);
				const dividendYield = rawYield ?? (annualDiv ? annualDiv / price : null);
				quotes[item.symbol] = { price, bid, mid, ask, dividendYield };
			}
		}
	} catch {
		// Leave unavailable quotes as null so balances still render
	}

	return quotes;
}

export async function fetchAccountDividends(
	twGet: TwGet,
	accounts: AccountExcessCash[],
	symbols: readonly string[]
): Promise<Map<string, AccountDividends>> {
	const symbolSet = new Set(symbols.map((s) => s.toUpperCase()));
	const MAX_PAGES = 20;

	const entries = await Promise.all(
		accounts.map(async (account): Promise<[string, AccountDividends] | null> => {
			try {
				const byYear: Record<number, number> = {};
				let page = 0;
				let totalPages = 1;

				while (page < totalPages && page < MAX_PAGES) {
					const payload = await twGet<TwTransactionsResponse>(
						`/accounts/${encodeURIComponent(account.accountNumber)}/transactions?type=Money%20Movement&sub-type=Dividend&per-page=250&page-offset=${page}`
					);
					for (const item of payload.data?.items ?? []) {
						const sym = item.symbol?.toUpperCase();
						if (!sym || !symbolSet.has(sym)) continue;

						const rawVal = item['net-value'] ?? item.value;
						const mag = typeof rawVal === 'number' ? rawVal : Number.parseFloat(rawVal ?? '0');
						if (!Number.isFinite(mag) || mag === 0) continue;

						const effect = (item['net-value-effect'] ?? item['value-effect'] ?? 'Credit').toLowerCase();
						const signed = effect === 'debit' ? -Math.abs(mag) : Math.abs(mag);

						const dateStr = item['transaction-date'] ?? item['executed-at'] ?? '';
						const yr = Number.parseInt(dateStr.slice(0, 4), 10);
						if (Number.isInteger(yr)) {
							byYear[yr] = (byYear[yr] ?? 0) + signed;
						}
					}

					totalPages = payload.pagination?.['total-pages'] ?? 1;
					page += 1;
				}

				return [account.accountNumber, { byYear }];
			} catch {
				return null;
			}
		})
	);

	const result = new Map<string, AccountDividends>();
	for (const entry of entries) {
		if (entry) result.set(entry[0], entry[1]);
	}
	return result;
}
