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

export interface TickerQuote {
	price: number;
	bid: number | null;
	mid: number | null;
	ask: number | null;
	dividendYield: number | null;
}

export type TickerQuotes = Record<string, TickerQuote | null>;

export type TwOrderType = 'Limit' | 'Market';
export type TwTimeInForce = 'Day' | 'GTC' | 'Ext' | 'GTC Ext';
export type TwOrderAction = 'Buy to Open' | 'Sell to Close';
export type TwPriceEffect = 'Debit' | 'Credit';

export interface TwOrderLeg {
	'instrument-type': 'Equity';
	symbol: string;
	quantity: number;
	action: TwOrderAction;
}

export interface TwOrderRequest {
	'order-type': TwOrderType;
	'time-in-force': TwTimeInForce;
	price?: string;
	'price-effect': TwPriceEffect;
	legs: TwOrderLeg[];
	source?: string;
	'automated-source'?: boolean;
}

export interface OrderTag {
	source: string;
	automated: boolean;
}

export interface AutoTradeProposal {
	action: TwOrderAction;
	symbol: string;
	quantity: number;
	reason: string;
}

export interface DailyTradeRecord {
	orderId: string;
	accountNumber: string;
	accountName: string;
	symbol: string;
	action: TwOrderAction;
	quantity: number;
	price: number;
	orderType: TwOrderType;
	timeInForce: TwTimeInForce;
	source: 'auto' | 'manual';
	placedAt: number;
	date: string;
}

export interface LiveOrderItem {
	id: string;
	accountNumber: string;
	accountName: string;
	symbol: string;
	action: string;
	quantity: number;
	price?: string;
	orderType: string;
	timeInForce: string;
	status: string;
}

export interface TwOrderDryRunData {
	'buying-power-effect'?: {
		'change-in-buying-power'?: string;
		'change-in-buying-power-effect'?: string;
	};
	'fee-calculation'?: {
		'total-fees'?: string;
	};
	warnings?: Array<{ code?: string; message?: string }>;
}

export interface TwOrderDryRunResponse {
	data?: TwOrderDryRunData;
}

export interface TwOrderSubmitResponse {
	data?: {
		order?: {
			id?: string | number;
			status?: string;
		};
	};
}
