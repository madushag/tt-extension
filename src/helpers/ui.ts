const currencyFormatter = new Intl.NumberFormat('en-US', {
	style: 'currency',
	currency: 'USD',
	minimumFractionDigits: 2,
	maximumFractionDigits: 2
});

export function formatCurrency(value: number): string {
	return currencyFormatter.format(value);
}

export function formatKnownCurrency(value: number | null | undefined): string {
	return value === null || value === undefined || !Number.isFinite(value) ? 'Unknown' : formatCurrency(value);
}

export function formatPercent(value: number | null): string {
	return value === null || !Number.isFinite(value) ? '--' : `${(value * 100).toFixed(2)}%`;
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
