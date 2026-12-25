import { MSG_TW_API_GET, TW_SITE_URL_PATTERNS } from './constants.js';
import type {
	AccountExcessCash,
	TickerPrices,
	TwAccountSummary,
	TwAccountsResponse,
	TwApiGetResponse,
	TwBalanceResponse
} from '../types/tw.js';

interface TwMarketDataItem {
	symbol?: string;
	mark?: string | number;
	last?: string | number;
	mid?: string | number;
	ask?: string | number;
	close?: string | number;
}

interface TwMarketDataResponse {
	data?: {
		items?: TwMarketDataItem[];
	};
}

export class TwAuthError extends Error {
	constructor(message = 'Unauthorized') {
		super(message);
		this.name = 'TwAuthError';
	}
}

export type TwGet = <T>(path: string) => Promise<T>;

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

export async function fetchAllAccountExcessCash(twGet: TwGet): Promise<AccountExcessCash[]> {
	const accounts = await fetchAccounts(twGet);
	return Promise.all(accounts.map((account) => fetchAccountBalance(account, twGet)));
}

function parsePositivePrice(value?: string | number): number | null {
	if (value === undefined || value === null) return null;
	const parsed = typeof value === 'number' ? value : Number.parseFloat(value);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export async function fetchTickerPrices(
	twGet: TwGet,
	tickers: readonly string[]
): Promise<TickerPrices> {
	const prices: TickerPrices = Object.fromEntries(tickers.map((t) => [t, null]));
	if (tickers.length === 0) return prices;

	try {
		const query = encodeURIComponent(tickers.join(','));
		const payload = await twGet<TwMarketDataResponse>(`/market-data/by-type?equity=${query}`);
		for (const item of payload.data?.items ?? []) {
			if (!item.symbol) continue;
			const price =
				parsePositivePrice(item.mark) ??
				parsePositivePrice(item.last) ??
				parsePositivePrice(item.mid) ??
				parsePositivePrice(item.ask) ??
				parsePositivePrice(item.close);
			if (price !== null) {
				prices[item.symbol] = price;
			}
		}
	} catch {
		// Leave unavailable prices as null so balances still render
	}

	return prices;
}
