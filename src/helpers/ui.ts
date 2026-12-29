const currencyFormatter = new Intl.NumberFormat('en-US', {
	style: 'currency',
	currency: 'USD',
	minimumFractionDigits: 2,
	maximumFractionDigits: 2
});

const HELP_TIPS: Record<string, { topic: string; text: string }> = {
	'auto-invest-banner': {
		topic: 'Auto-Invest banner',
		text: 'Auto-Invest is on for one or more accounts and can send live orders. Stop all Auto-Invest blocks new automatic orders and requests cancellation of unfilled Auto-Invest orders. An order may still fill before it is cancelled.'
	},
	'summary-bar': {
		topic: 'summary bar',
		text: 'These totals add up all accounts. Total Excess Cash is estimated idle cash after futures and crypto margin, not withdrawable cash.'
	},
	'excess-cash': {
		topic: 'excess cash',
		text: 'Cash balance minus futures overnight and crypto margin. This is an estimate, not withdrawable cash or full buying power.'
	},
	'auto-invest-row': {
		topic: 'Auto-Invest',
		text: 'Turns automatic cash-ETF orders on or off for this account. Turning it off requests cancellation of this account’s unfilled Auto-Invest orders. Automatic orders start at mid. On a one-cent spread, an order unfilled after about a minute is replaced at the ask for buys or the bid for sells. Otherwise, if unfilled after about an hour, the remainder is cancelled and replaced one cent more aggressive.'
	},
	'buy-shares': {
		topic: 'Buy shares',
		text: 'Shows how many shares leftover cash after the cushion could buy. Buy opens a ticket. Nothing is sent until you submit.'
	},
	'pending-orders': {
		topic: 'pending orders',
		text: 'Orders still working at tastytrade. Cancel asks the broker to cancel when this panel can do that.'
	},
	'todays-trades': {
		topic: "today's trades",
		text: 'Cash-ETF fills from today. Reverse opens a ticket for the opposite trade. You still review and submit it yourself.'
	},
	'unconfirmed-order-status': {
		topic: 'unconfirmed order status',
		text: 'Cash Manager could not confirm that tastytrade accepted an order. New orders stay blocked until you check tastytrade and mark it reconciled.'
	},
	'order-ticket': {
		topic: 'order ticket',
		text: 'Review quantity, limit, type, and time in force. Submit stays off until the dry-run preview succeeds.'
	},
	'market-row': {
		topic: 'market row',
		text: 'SPX is the current index level. Benchmark yield is a cash-ETF comparison for the box rate.'
	},
	'box-position': {
		topic: 'Position',
		text: 'Choose the account, borrow or lend, face value, and expiration for the box.'
	},
	'expiration-dropdown': {
		topic: 'expiration dropdown',
		text: 'Each row shows the date, time left, estimated box rate, matching Treasury yield (Tsy), and contract details such as SPX AM.'
	},
	'include-weeklies': {
		topic: 'SPXW weeklies',
		text: 'By default the list prefers expirations at least 30 days out. Include SPXW to also show PM-settled weeklies.'
	},
	'box-strikes': {
		topic: 'Strikes',
		text: 'Pick lower and upper strikes on either side of SPX, plus quantity. Each box is four option legs.'
	},
	'auto-select-strikes': {
		topic: 'auto-select strikes',
		text: 'Picks strikes that fit the face value, preferring round strikes and fewer legs. You can still change them yourself.'
	},
	'box-price': {
		topic: 'Price',
		text: 'Limit price and annual rate stay linked. Use Mid or Use Natural to fill the price from the current quote.'
	},
	'best-practices': {
		topic: 'best practices',
		text: 'Reminders for round strikes, fewer boxes, AM expirations, limit orders, and checking the dry-run.'
	},
	'box-review': {
		topic: 'Review',
		text: 'Shows the box cash, implied rate, and dry-run. Submit sends only the latest matching preview.'
	},
	'open-boxes': {
		topic: 'pending and open boxes',
		text: 'Lists boxes that are still working or already open. A pending box can be cancelled from this list.'
	},
	'check-frequency': {
		topic: 'check frequency',
		text: 'How often Auto-Invest checks run. Custom intervals cannot be shorter than 30 seconds.'
	},
	'cash-tickers': {
		topic: 'cash tickers',
		text: 'Comma-separated ETFs treated as cash. The defaults are BIL, SGOV, and VBIL.'
	},
	'cash-cushion': {
		topic: 'cash cushion',
		text: 'Cash left uninvested in each account. The order caps below limit automatic order size.'
	},
	'clear-local-data': {
		topic: 'clear local data',
		text: 'Deletes this extension’s local data, including Auto-Invest and privacy consent. It does not cancel orders already sent to tastytrade.'
	},
	privacy: {
		topic: 'privacy disclosure',
		text: 'Brokerage data is read from your logged-in tastytrade session only after you agree.'
	},
	'auto-invest-enable': {
		topic: 'Auto-Invest',
		text: 'Auto-Invest can send real live orders without asking you to confirm each one. This setting stays on this computer only.'
	}
};

let helpTipSeq = 0;
let helpTipsWired = false;
let helpTipObserver: MutationObserver | null = null;
let helpHideTimer = 0;

export function formatCurrency(value: number): string {
	return currencyFormatter.format(value);
}

export function formatKnownCurrency(value: number | null | undefined): string {
	return value === null || value === undefined || !Number.isFinite(value) ? 'Unknown' : formatCurrency(value);
}

export function formatPercent(value: number | null): string {
	return value === null || !Number.isFinite(value) ? '--' : `${(value * 100).toFixed(2)}%`;
}

export function createHelpLink(key: string): HTMLButtonElement {
	const tip = HELP_TIPS[key];
	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'help-link';
	button.dataset.help = key;
	button.setAttribute('aria-label', tip ? `More about ${tip.topic}` : 'More information');
	button.textContent = '?';
	return button;
}

function placeHelpTip(button: HTMLElement, tip: HTMLElement): void {
	const trigger = button.getBoundingClientRect();
	const width = Math.min(280, window.innerWidth - 16);
	tip.style.position = 'fixed';
	tip.style.inset = 'auto';
	tip.style.margin = '0';
	tip.style.maxInlineSize = `${width}px`;
	const box = tip.getBoundingClientRect();
	let top = trigger.bottom + 6;
	if (top + box.height > window.innerHeight - 8) top = trigger.top - box.height - 6;
	let left = trigger.left;
	if (left + box.width > window.innerWidth - 8) left = window.innerWidth - box.width - 8;
	tip.style.top = `${Math.max(8, top)}px`;
	tip.style.left = `${Math.max(8, left)}px`;
}

function showHelpTip(button: HTMLButtonElement, tip: HTMLElement): void {
	window.clearTimeout(helpHideTimer);
	if (!tip.matches(':popover-open')) tip.showPopover();
	placeHelpTip(button, tip);
}

function hideHelpTip(tip: HTMLElement): void {
	window.clearTimeout(helpHideTimer);
	helpHideTimer = window.setTimeout(() => {
		if (tip.matches(':popover-open')) tip.hidePopover();
	}, 180);
}

function wireHelpButton(button: HTMLButtonElement): void {
	if (button.dataset.helpWired === '1') return;
	const key = button.dataset.help;
	const copy = key ? HELP_TIPS[key] : undefined;
	if (!copy) return;

	const tip = document.createElement('div');
	tip.id = `help-tip-${++helpTipSeq}`;
	tip.className = 'help-tip';
	tip.setAttribute('popover', 'auto');
	tip.setAttribute('role', 'tooltip');
	tip.textContent = copy.text;

	button.dataset.helpWired = '1';
	button.setAttribute('aria-label', `More about ${copy.topic}`);
	button.setAttribute('aria-expanded', 'false');
	button.setAttribute('popovertarget', tip.id);
	button.setAttribute('popovertargetaction', 'show');
	button.after(tip);

	button.addEventListener('pointerenter', () => showHelpTip(button, tip));
	button.addEventListener('pointerleave', () => hideHelpTip(tip));
	button.addEventListener('focus', () => showHelpTip(button, tip));
	button.addEventListener('blur', () => hideHelpTip(tip));
	button.addEventListener('click', (event) => {
		event.stopPropagation();
		showHelpTip(button, tip);
	});
	tip.addEventListener('pointerenter', () => window.clearTimeout(helpHideTimer));
	tip.addEventListener('pointerleave', () => hideHelpTip(tip));
	tip.addEventListener('toggle', () => {
		const open = tip.matches(':popover-open');
		button.setAttribute('aria-expanded', open ? 'true' : 'false');
		if (open) placeHelpTip(button, tip);
	});
}

export function wireHelpTips(root: ParentNode = document): void {
	for (const button of root.querySelectorAll<HTMLButtonElement>('button.help-link[data-help]')) {
		wireHelpButton(button);
	}

	if (helpTipsWired) return;
	helpTipsWired = true;

	document.addEventListener('keydown', (event) => {
		if (event.key !== 'Escape') return;
		for (const tip of document.querySelectorAll<HTMLElement>('.help-tip')) {
			if (tip.matches(':popover-open')) tip.hidePopover();
		}
	});

	document.addEventListener(
		'toggle',
		(event) => {
			const tip = event.target;
			if (!(tip instanceof HTMLElement) || !tip.classList.contains('help-tip')) return;
			const button = document.querySelector<HTMLButtonElement>(`button.help-link[popovertarget="${CSS.escape(tip.id)}"]`);
			if (!button) return;
			const open = tip.matches(':popover-open');
			button.setAttribute('aria-expanded', open ? 'true' : 'false');
			if (open) placeHelpTip(button, tip);
		},
		true
	);

	helpTipObserver = new MutationObserver(() => {
		helpTipObserver?.disconnect();
		wireHelpTips(document);
		helpTipObserver?.observe(document.body, { childList: true, subtree: true });
	});
	helpTipObserver.observe(document.body, { childList: true, subtree: true });
}

export function createOrderDetailRow(
	label: string,
	valueText: string,
	suffixText?: string,
	suffixClass?: string
): HTMLDivElement {
	const row = document.createElement('div');
	row.className = 'order-detail-row';

	const labelEl = document.createElement('span');
	labelEl.className = 'order-detail-label';
	labelEl.textContent = label;

	const valueWrap = document.createElement('span');
	valueWrap.className = 'order-detail-value';
	valueWrap.textContent = valueText;

	if (suffixText) {
		const suffixEl = document.createElement('span');
		suffixEl.className = suffixClass || 'order-debit-tag';
		suffixEl.textContent = ` ${suffixText}`;
		valueWrap.appendChild(suffixEl);
	}

	row.appendChild(labelEl);
	row.appendChild(valueWrap);
	return row;
}

export function isMissingReceiverError(error: unknown): boolean {
	return error instanceof Error && error.message.includes('Receiving end does not exist');
}
