import {
	ACCOUNT_CHECK_ALARM_NAME,
	ACCOUNT_CHECK_INTERVAL_MINUTES,
	EXCESS_CASH_NOTIFY_THRESHOLD,
	NOTIFIED_ACCOUNTS_STORAGE_KEY,
	NOTIFY_REPEAT_INTERVAL_MS
} from './helpers/constants.js';
import { createTabTwGet, fetchAllAccountExcessCash, findTastytradeTabId } from './helpers/tw-api.js';
import type { AccountExcessCash } from './types/tw.js';

const currencyFormatter = new Intl.NumberFormat('en-US', {
	style: 'currency',
	currency: 'USD',
	minimumFractionDigits: 2,
	maximumFractionDigits: 2
});

type NotifiedAccounts = Record<string, number>;

async function getNotifiedAccounts(): Promise<NotifiedAccounts> {
	const result = await chrome.storage.local.get(NOTIFIED_ACCOUNTS_STORAGE_KEY);
	return (result[NOTIFIED_ACCOUNTS_STORAGE_KEY] as NotifiedAccounts | undefined) ?? {};
}

function notifyExcessCash(account: AccountExcessCash): void {
	chrome.notifications.create(`excess-cash-${account.accountNumber}`, {
		type: 'basic',
		iconUrl: 'icons/icon_128x128.png',
		title: `${account.accountName}: ${currencyFormatter.format(account.excessCashBalance)} idle`,
		message: 'Put this excess cash to work in SGOV or VBIL.'
	});
}

async function checkExcessCash(): Promise<void> {
	const tabId = await findTastytradeTabId();
	if (tabId === null) return;

	let accounts: AccountExcessCash[];
	try {
		accounts = await fetchAllAccountExcessCash(createTabTwGet(tabId));
	} catch {
		return;
	}

	const notified = await getNotifiedAccounts();
	const now = Date.now();
	for (const account of accounts) {
		const key = account.accountNumber;
		if (account.excessCashBalance >= EXCESS_CASH_NOTIFY_THRESHOLD) {
			const lastNotifiedAt = notified[key];
			if (typeof lastNotifiedAt !== 'number' || now - lastNotifiedAt >= NOTIFY_REPEAT_INTERVAL_MS) {
				notifyExcessCash(account);
				notified[key] = now;
			}
		} else {
			delete notified[key];
		}
	}

	await chrome.storage.local.set({ [NOTIFIED_ACCOUNTS_STORAGE_KEY]: notified });
}

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

chrome.alarms.create(ACCOUNT_CHECK_ALARM_NAME, { periodInMinutes: ACCOUNT_CHECK_INTERVAL_MINUTES });

chrome.alarms.onAlarm.addListener((alarm) => {
	if (alarm.name === ACCOUNT_CHECK_ALARM_NAME) {
		void checkExcessCash();
	}
});
