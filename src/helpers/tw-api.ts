import { MSG_TW_API_GET, MSG_TW_API_POST, TW_SITE_URL_PATTERNS } from './constants.js';
import type {
	AccountExcessCash,
	TickerQuotes,
	TwAccountSummary,
	TwAccountsResponse,
	TwApiGetResponse,
	TwBalanceResponse,
	TwOrderDryRunResponse,
	TwOrderRequest,
	TwOrderSubmitResponse,
	TwOrderType,
	TwTimeInForce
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

export class TwAuthError extends Error {
	constructor(message = 'Unauthorized') {
		super(message);
		this.name = 'TwAuthError';
	}
}

export type TwGet = <T>(path: string) => Promise<T>;
export type TwPost = <T>(path: string, body: unknown) => Promise<T>;

export async function findTastytradeTabId(): Promise<number | null> {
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

export function buildEquityBuyOrder(
	symbol: string,
	quantity: number,
	orderType: TwOrderType,
	timeInForce: TwTimeInForce,
	price?: number
): TwOrderRequest {
	const order: TwOrderRequest = {
		'order-type': orderType,
		'time-in-force': timeInForce,
		'price-effect': 'Debit',
		legs: [
			{
				'instrument-type': 'Equity',
				symbol,
				quantity,
				action: 'Buy to Open'
			}
		]
	};
	if (orderType === 'Limit' && price !== undefined) {
		order.price = price.toFixed(2);
	}
	return order;
}

export async function dryRunEquityBuyOrder(
	twPost: TwPost,
	accountNumber: string,
	symbol: string,
	quantity: number,
	orderType: TwOrderType,
	timeInForce: TwTimeInForce,
	price?: number
): Promise<TwOrderDryRunResponse> {
	const order = buildEquityBuyOrder(symbol, quantity, orderType, timeInForce, price);
	return twPost<TwOrderDryRunResponse>(
		`/accounts/${encodeURIComponent(accountNumber)}/orders/dry-run`,
		order
	);
}

export async function submitEquityBuyOrder(
	twPost: TwPost,
	accountNumber: string,
	symbol: string,
	quantity: number,
	orderType: TwOrderType,
	timeInForce: TwTimeInForce,
	price?: number
): Promise<TwOrderSubmitResponse> {
	const order = buildEquityBuyOrder(symbol, quantity, orderType, timeInForce, price);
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
