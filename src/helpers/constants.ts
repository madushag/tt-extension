export const TW_SITE_URL_PATTERNS = ['https://my.tastytrade.com/*'];

export const MSG_TW_API_GET = 'TW_API_GET';
export const MSG_TW_API_POST = 'TW_API_POST';
export const MSG_TW_API_DELETE = 'TW_API_DELETE';
export const MSG_AUTO_TRADE_EXECUTED = 'AUTO_TRADE_EXECUTED';
export const MSG_MODULE_SHOWN = 'IPM_MODULE_SHOWN';
export const TW_SITE_ORIGIN = 'https://my.tastytrade.com';
export const ACCOUNT_ORDER_STORAGE_KEY = 'twAccountOrder';

export const TARGET_TICKERS = ['VBIL', 'SGOV', 'BIL'] as const;
export const HOLDING_TICKERS = ['VBIL', 'BIL', 'SGOV'] as const;

export const ACCOUNT_CHECK_ALARM_NAME = 'excess-cash-check';
export const ACCOUNT_CHECK_INTERVAL_MINUTES = 0.5;
export const ACCOUNT_CHECK_SUB_INTERVAL_MS = 15_000;
export const EXCESS_CASH_NOTIFY_THRESHOLD = 1000;
export const AUTO_INVEST_CUSHION = 500;
export const AUTO_INVEST_TICKER = 'VBIL';
export const NOTIFY_REPEAT_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const AUTO_TRADE_COOLDOWN_MS = 15 * 60 * 1000;

export const NON_BLOCKING_ORDER_WARNING_CODES = new Set(['tif.next_valid_session']);
export const NOTIFIED_ACCOUNTS_STORAGE_KEY = 'notifiedAccounts';
export const AUTO_INVEST_ACCOUNTS_STORAGE_KEY = 'autoInvestAccounts';
export const ACCOUNT_TICKER_STORAGE_KEY = 'twAccountTickers';
export const AUTO_INVEST_SETTINGS_STORAGE_KEY = 'twAutoInvestSettings';
export const AUTO_TRADE_LOCKS_STORAGE_KEY = 'autoTradeLocks';
export const MIN_CHECK_INTERVAL_SECONDS = 5;
export const CHROME_ALARM_MIN_INTERVAL_MS = 30_000;
export const AUTO_ORDER_TAG = { source: 'tw-cash-ext-auto', automated: true } as const;
export const MANUAL_ORDER_TAG = { source: 'tw-cash-ext-manual', automated: false } as const;
export const BOX_ORDER_TAG = { source: 'tw-cash-ext-box', automated: false } as const;

export const ACTIVE_TAB_STORAGE_KEY = 'twActiveTab';
export const BOX_BENCHMARK_TICKER_STORAGE_KEY = 'twBoxBenchmarkTicker';

export const BOX_UNDERLYING = 'SPX';
export const BOX_PREFERRED_ROOT = 'SPX';
export const BOX_CONTRACT_MULTIPLIER = 100;
export const BOX_WIDTH_CANDIDATES = [100, 200, 250, 500, 1000, 1500, 2000, 2500, 3000, 4000, 5000] as const;
export const BOX_ROUND_STRIKE_STEPS = [500, 100] as const;
export const BOX_STRIKE_RANGE_PCT = 0.4;
export const BOX_NOTIONAL_TOLERANCE_PCT = 0.05;
export const BOX_MIN_DTE = 30;
export const BOX_PRICE_TICK = 0.05;
export const BOX_DEFAULT_TARGET_FACE = 100000;
