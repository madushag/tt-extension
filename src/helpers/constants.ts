export const TW_SITE_URL_PATTERNS = ['https://my.tastytrade.com/*'];

export const MSG_TW_API_GET = 'TW_API_GET';
export const MSG_TW_API_POST = 'TW_API_POST';
export const ACCOUNT_ORDER_STORAGE_KEY = 'twAccountOrder';

export const TARGET_TICKERS = ['VBIL', 'SGOV'] as const;

export const ACCOUNT_CHECK_ALARM_NAME = 'excess-cash-check';
export const ACCOUNT_CHECK_INTERVAL_MINUTES = 1;
export const EXCESS_CASH_NOTIFY_THRESHOLD = 1000;
export const NOTIFY_REPEAT_INTERVAL_MS = 24 * 60 * 60 * 1000;

export const NON_BLOCKING_ORDER_WARNING_CODES = new Set(['tif.next_valid_session']);
export const NOTIFIED_ACCOUNTS_STORAGE_KEY = 'notifiedAccounts';
