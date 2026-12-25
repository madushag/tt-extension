export interface TwAccountSummary {
	'account-number': string;
	nickname?: string;
	'account-type-name'?: string;
	'is-closed'?: boolean;
}

export interface TwAccountsResponse {
	data?: {
		items?: Array<{
			account?: TwAccountSummary;
		}>;
	};
}

export interface TwBalanceData {
	'account-number': string;
	'cash-balance'?: string;
	'futures-overnight-margin-requirement'?: string;
	'cryptocurrency-margin-requirement'?: string;
}

export interface TwBalanceResponse {
	data?: TwBalanceData;
}

export interface AccountExcessCash {
	accountNumber: string;
	accountName: string;
	cashBalance: number;
	futuresOvernightMargin: number;
	cryptoMargin: number;
	excessCashBalance: number;
}

export interface TwApiGetResponse {
	ok: boolean;
	status: number;
	body?: unknown;
	error?: string;
}

export type TickerPrices = Record<string, number | null>;
