export const TW_SITE_URL_PATTERNS = ['https://my.tastytrade.com/*'];

export const MSG_TW_API_GET = 'TW_API_GET';
export const MSG_TW_API_POST = 'TW_API_POST';
export const MSG_TW_API_DELETE = 'TW_API_DELETE';
export const MSG_AUTO_TRADE_EXECUTED = 'AUTO_TRADE_EXECUTED';
export const MSG_SET_AUTO_INVEST = 'SET_AUTO_INVEST';
export const MSG_STOP_ALL_AUTO_INVEST = 'STOP_ALL_AUTO_INVEST';
export const MSG_RESOLVE_UNCERTAIN_ORDER = 'RESOLVE_UNCERTAIN_ORDER';
export const MSG_CLEAR_LOCAL_DATA = 'CLEAR_LOCAL_DATA';
export const MSG_GET_ORDER_COORDINATOR_STATE = 'GET_ORDER_COORDINATOR_STATE';
export const MSG_GRANT_PRIVACY_CONSENT = 'GRANT_PRIVACY_CONSENT';
export const MSG_MODULE_SHOWN = 'IPM_MODULE_SHOWN';
export const MSG_DIAG_LOG = 'DIAG_LOG';
export const TW_SITE_ORIGIN = 'https://my.tastytrade.com';
export const ACCOUNT_ORDER_STORAGE_KEY = 'twAccountOrder';

export const DEFAULT_CASH_TICKERS = ['BIL', 'SGOV', 'VBIL'] as const;
export const TARGET_TICKERS = DEFAULT_CASH_TICKERS;
export const HOLDING_TICKERS = DEFAULT_CASH_TICKERS;
export const MAX_CASH_TICKERS = 12;
export const CASH_TICKER_PATTERN = /^[A-Z][A-Z0-9.-]{0,9}$/;

export const ACCOUNT_CHECK_ALARM_NAME = 'excess-cash-check';
export const AUTO_ORDER_WATCH_ALARM_NAME = 'auto-order-watch';
export const ACCOUNT_CHECK_INTERVAL_MINUTES = 0.5;
export const AUTO_INVEST_CUSHION = 500;
export const AUTO_INVEST_TICKER = 'VBIL';
export const NOTIFY_REPEAT_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const AUTO_TRADE_COOLDOWN_MS = 15 * 60 * 1000;
export const AUTO_ORDER_REPRICE_AFTER_MS = 60 * 60 * 1000;
export const AUTO_ORDER_REPRICE_STEP = 0.01;
export const AUTO_ORDER_WATCH_PERIOD_MINUTES = 5;
export const AUTO_ORDER_ONE_CENT_REPRICE_AFTER_MS = 60 * 1000;
export const AUTO_ORDER_REPLACE_DELAY_MS = 1000;
export const AUTO_ORDER_FAST_WATCH_PERIOD_MINUTES = 0.5;
export const DEFAULT_MAX_ORDER_QUANTITY = 1000;
export const DEFAULT_MAX_ORDER_NOTIONAL = 25000;
export const QUOTE_MAX_AGE_MS = 15 * 60 * 1000;
export const MAX_AUTO_SPREAD_RATIO = 0.02;

export const NON_BLOCKING_ORDER_WARNING_CODES = new Set<string>();
export const NOTIFIED_ACCOUNTS_STORAGE_KEY = 'notifiedAccounts';
export const AUTO_INVEST_ACCOUNTS_STORAGE_KEY = 'autoInvestAccounts';
export const ACCOUNT_TICKER_STORAGE_KEY = 'twAccountTickers';
export const AUTO_INVEST_SETTINGS_STORAGE_KEY = 'twAutoInvestSettings';
export const AUTO_TRADE_LOCKS_STORAGE_KEY = 'autoTradeLocks';
export const UNCERTAIN_ORDERS_STORAGE_KEY = 'uncertainOrders';
export const IN_FLIGHT_ORDERS_STORAGE_KEY = 'inFlightOrders';
export const AUTO_ORDER_WATCHES_STORAGE_KEY = 'autoOrderWatches';
export const PRIVACY_CONSENT_STORAGE_KEY = 'privacyConsent';
export const PRIVACY_POLICY_VERSION = 1;
export const SENSITIVE_LOCAL_STORAGE_KEYS = [
	ACCOUNT_ORDER_STORAGE_KEY,
	ACCOUNT_TICKER_STORAGE_KEY,
	AUTO_INVEST_ACCOUNTS_STORAGE_KEY,
	NOTIFIED_ACCOUNTS_STORAGE_KEY,
	AUTO_TRADE_LOCKS_STORAGE_KEY,
	UNCERTAIN_ORDERS_STORAGE_KEY,
	IN_FLIGHT_ORDERS_STORAGE_KEY,
	AUTO_ORDER_WATCHES_STORAGE_KEY
] as const;
export const MIN_CHECK_INTERVAL_SECONDS = 30;
export const CHROME_ALARM_MIN_INTERVAL_MS = 30_000;
export const AUTO_ORDER_TAG = { source: 'tw-cash-ext-auto', automated: true } as const;
export const MANUAL_ORDER_TAG = { source: 'tw-cash-ext-manual', automated: false } as const;
export const BOX_ORDER_TAG = { source: 'tw-cash-ext-box', automated: false } as const;

export const ACTIVE_TAB_STORAGE_KEY = 'twActiveTab';
export const BOX_BENCHMARK_TICKER_STORAGE_KEY = 'twBoxBenchmarkTicker';
export const SUPPORT_NUDGE_STORAGE_KEY = 'twSupportNudge';
export const WHATS_NEW_SEEN_VERSION_STORAGE_KEY = 'whatsNewSeenVersion';
export const SUPPORT_NUDGE_ACTION_THRESHOLD = 10;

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
