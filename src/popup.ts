import { TW_SITE_URL_PATTERNS } from './helpers/constants.js';
import { createTabTwGet, fetchAllAccountExcessCash, TwAuthError } from './helpers/tw-api.js';
import type { AccountExcessCash } from './types/tw.js';

const currencyFormatter = new Intl.NumberFormat('en-US', {
	style: 'currency',
	currency: 'USD',
	minimumFractionDigits: 2,
	maximumFractionDigits: 2
});

function formatCurrency(value: number): string {
	return currencyFormatter.format(value);
}

function createMetricRow(label: string, value: number, isHighlight = false, isWarning = false): HTMLDivElement {
	const row = document.createElement('div');
	row.className = 'metric-row';
	if (isHighlight) {
		row.classList.add('metric-row-highlight');
		if (isWarning) {
			row.classList.add('metric-warning');
		}
	}

	const labelEl = document.createElement('span');
	labelEl.textContent = label;

	const valueEl = document.createElement('span');
	valueEl.className = 'metric-value';
	valueEl.textContent = formatCurrency(value);

	row.appendChild(labelEl);
	row.appendChild(valueEl);
	return row;
}

function renderAccountCard(account: AccountExcessCash): HTMLDivElement {
	const card = document.createElement('div');
	card.className = 'account-card';

	const header = document.createElement('div');
	header.className = 'account-header';

	const nameEl = document.createElement('span');
	nameEl.className = 'account-name';
	nameEl.textContent = account.accountName;

	const numberEl = document.createElement('span');
	numberEl.className = 'account-number';
	numberEl.textContent = account.accountNumber;

	header.appendChild(nameEl);
	header.appendChild(numberEl);
	card.appendChild(header);

	card.appendChild(createMetricRow('Cash Balance', account.cashBalance));
	card.appendChild(createMetricRow('Futures Overnight Margin', account.futuresOvernightMargin));
	card.appendChild(createMetricRow('Crypto Margin', account.cryptoMargin));

	const isNegative = account.excessCashBalance < 0;
	const displayExcess = isNegative ? 0 : account.excessCashBalance;
	card.appendChild(createMetricRow('Excess Cash Balance', displayExcess, true, isNegative));

	return card;
}

function setStatus(message: string, isError = false): void {
	const statusEl = document.getElementById('status');
	const listEl = document.getElementById('accounts-list');
	if (!statusEl || !listEl) return;

	listEl.innerHTML = '';
	statusEl.textContent = message;
	statusEl.className = isError ? 'status status-error' : 'status';
}

function renderAccounts(accounts: AccountExcessCash[], updatedAt: number): void {
	const statusEl = document.getElementById('status');
	const listEl = document.getElementById('accounts-list');
	const updatedEl = document.getElementById('updated-at');
	if (!statusEl || !listEl || !updatedEl) return;

	if (accounts.length === 0) {
		setStatus('No open accounts found.');
		updatedEl.textContent = '';
		return;
	}

	statusEl.classList.add('hidden');
	listEl.innerHTML = '';
	for (const account of accounts) {
		listEl.appendChild(renderAccountCard(account));
	}

	updatedEl.textContent = `Updated ${new Date(updatedAt).toLocaleTimeString()}`;
}

async function findTastytradeTabId(): Promise<number | null> {
	const tabs = await chrome.tabs.query({ url: TW_SITE_URL_PATTERNS });
	if (tabs.length === 0) return null;
	const activeTab = tabs.find((tab) => tab.active && tab.id !== undefined);
	return (activeTab ?? tabs[0]).id ?? null;
}

function isMissingReceiverError(error: unknown): boolean {
	return error instanceof Error && error.message.includes('Receiving end does not exist');
}

async function loadBalances(): Promise<void> {
	const refreshBtn = document.getElementById('refresh-btn') as HTMLButtonElement | null;
	const updatedEl = document.getElementById('updated-at');
	if (refreshBtn) refreshBtn.disabled = true;
	setStatus('Loading balances...');

	try {
		const tabId = await findTastytradeTabId();
		if (tabId === null) {
			if (updatedEl) updatedEl.textContent = '';
			setStatus('Open my.tastytrade.com and log in.');
			return;
		}

		const accounts = await fetchAllAccountExcessCash(createTabTwGet(tabId));
		renderAccounts(accounts, Date.now());
	} catch (error) {
		if (updatedEl) updatedEl.textContent = '';
		if (error instanceof TwAuthError) {
			setStatus('Session expired. Log in to my.tastytrade.com.', true);
		} else if (isMissingReceiverError(error)) {
			setStatus('Reload the tastytrade tab and try again.', true);
		} else {
			setStatus(error instanceof Error ? error.message : 'Failed to load balances.', true);
		}
	} finally {
		if (refreshBtn) refreshBtn.disabled = false;
	}
}

document.addEventListener('DOMContentLoaded', () => {
	const refreshBtn = document.getElementById('refresh-btn');
	refreshBtn?.addEventListener('click', () => {
		void loadBalances();
	});
	void loadBalances();
});
