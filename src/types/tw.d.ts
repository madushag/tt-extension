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
	accountType?: string;
	cashBalance: number | null;
	futuresOvernightMargin: number | null;
	cryptoMargin: number | null;
	excessCashBalance: number | null;
	balancesKnown: boolean;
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
	updatedAt: number | null;
	tradingHalted: boolean;
}

export type TickerQuotes = Record<string, TickerQuote | null>;

export interface SymbolPosition {
	accountNumber: string;
	symbol: string;
	quantity: number;
	closePrice: number | null;
}

export interface SpxOptionPosition {
	accountNumber: string;
	accountName: string;
	symbol: string;
	quantity: number;
	averageOpenPrice: number | null;
	expiration: string;
	right: 'C' | 'P';
	strike: number;
	root: string;
}

export interface ParsedOccSymbol {
	root: string;
	expiration: string;
	right: 'C' | 'P';
	strike: number;
}

export interface DetectedBox {
	direction: BoxDirection | 'close';
	root: string;
	expiration: string;
	lowerStrike: number;
	upperStrike: number;
	quantity: number;
	symbols: {
		lowerCall: string;
		upperCall: string;
		lowerPut: string;
		upperPut: string;
	};
}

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

export type TwOptionAction = 'Buy to Open' | 'Sell to Open';

export interface TwOptionOrderLeg {
	'instrument-type': 'Equity Option';
	symbol: string;
	quantity: number;
	action: TwOptionAction;
}

export interface TwMultiLegOrderRequest {
	'order-type': 'Limit';
	'time-in-force': TwTimeInForce;
	price: string;
	'price-effect': TwPriceEffect;
	legs: TwOptionOrderLeg[];
	source?: string;
	'automated-source'?: boolean;
}

export type BoxDirection = 'borrow' | 'lend';

export interface SpxStrike {
	strike: number;
	call: string;
	put: string;
}

export interface SpxExpiration {
	root: string;
	date: string;
	dte: number;
	expirationType: string;
	settlementType: string;
	strikes: SpxStrike[];
}

export interface OptionQuote {
	bid: number | null;
	ask: number | null;
	mid: number | null;
}

export interface BoxLegs {
	lower: SpxStrike;
	upper: SpxStrike;
}

export interface BoxStrikeSelection extends BoxLegs {
	width: number;
	quantity: number;
	faceValue: number;
}

export interface BoxPricing {
	mid: number | null;
	natural: number | null;
}

export interface AutoTradeProposal {
	action: TwOrderAction;
	symbol: string;
	quantity: number;
	reason: string;
	blocked?: boolean;
	limitPrice?: number;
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

export interface LiveOrderLeg {
	symbol: string;
	action: string;
	quantity: number;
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
	source?: string;
	legs: LiveOrderLeg[];
	statusKnown: boolean;
	supportedCancel: boolean;
	receivedAt: number | null;
	remainingQuantity: number | null;
}

export interface BrokerOrderSnapshot {
	id: string;
	status: string;
	price: number | null;
	filledQuantity: number | null;
	remainingQuantity: number | null;
	receivedAt: number | null;
	source?: string;
	symbol: string;
	action: string;
	quantity: number;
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

export interface TwTransactionItem {
	symbol?: string;
	'transaction-type'?: string;
	'transaction-sub-type'?: string;
	'net-value'?: string | number;
	'net-value-effect'?: string;
	value?: string | number;
	'value-effect'?: string;
	'transaction-date'?: string;
	'executed-at'?: string;
}

export interface TwTransactionsResponse {
	data?: {
		items?: TwTransactionItem[];
	};
	pagination?: {
		'page-offset'?: number;
		'total-pages'?: number;
	};
}

export interface AccountDividends {
	byYear: Record<number, number>;
}

export type CheckFrequencyPreset = 'daily' | 'weekly' | 'custom';
export type CheckFrequencyUnit = 'seconds' | 'minutes' | 'days';

export interface AutoInvestSettings {
	frequencyPreset: CheckFrequencyPreset;
	customValue: number;
	customUnit: CheckFrequencyUnit;
	cashCushion: number;
	maxOrderQuantity: number;
	maxOrderNotional: number;
	cashTickers: string[];
}

export interface UncertainOrderRecord {
	accountNumber: string;
	symbol: string;
	action: string;
	quantity: number;
	limitPrice?: number;
	source: string;
	recordedAt: number;
	reason: string;
}

export interface AutoOrderWatch {
	accountNumber: string;
	orderId: string;
	symbol: string;
	action: TwOrderAction;
	quantity: number;
	startLimitPrice: number;
	currentLimitPrice: number;
	submittedAt: number;
	repriced: boolean;
	cancelRequested: boolean;
	replacementLimitPrice?: number;
	stopped?: boolean;
}
