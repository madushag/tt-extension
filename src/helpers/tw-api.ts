import { MSG_TW_API_GET } from './constants.js';
import type {
	AccountExcessCash,
	TwAccountSummary,
	TwAccountsResponse,
	TwApiGetResponse,
	TwBalanceResponse
} from '../types/tw.js';

export class TwAuthError extends Error {
	constructor(message = 'Unauthorized') {
		super(message);
		this.name = 'TwAuthError';
	}
}

type TwGet = <T>(path: string) => Promise<T>;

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
