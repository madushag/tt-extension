import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { ACCOUNT, failed, startPopup } from './ui-harness.mjs';

let popup;

before(async () => {
	popup = await startPopup();
});
after(() => popup.close());

beforeEach(async () => {
	popup.reset();
	popup.document.getElementById('refresh-btn').click();
	await popup.settle();
});

/** Clicks Buy on the account card and returns the ticket's controls. */
function openTicket() {
	const buy = [...popup.document.querySelectorAll('.buy-btn')].find((button) => button.textContent === 'Buy');
	assert.ok(buy, 'the account card has no Buy button');
	buy.click();
	const panel = popup.document.querySelector('.order-panel');
	const [quantity, price] = panel.querySelectorAll('.order-input');
	const [type] = panel.querySelectorAll('.order-select');
	return {
		quantity,
		price,
		type,
		submit: panel.querySelector('.order-btn-confirm'),
		message: () => panel.querySelector('.order-preview').textContent
	};
}

const ready = (ticket) => popup.waitFor(() => !ticket.submit.disabled, 'the dry run to enable Submit');
const says = (ticket, pattern) => popup.waitFor(() => pattern.test(ticket.message()), `${pattern}`);

async function submitTicket(ticket) {
	await ready(ticket);
	ticket.submit.click();
}

describe('cash ETF order ticket', () => {
	it('enables Submit only after the dry run, then sends one order', async () => {
		const ticket = openTicket();
		assert.equal(ticket.submit.disabled, true);

		await submitTicket(ticket);
		await says(ticket, /Order #ORDER-1 \(Received\)/);

		assert.equal(popup.submits.length, 1);
		const [body] = popup.submits;
		assert.equal(body.price, '100.00');
		assert.equal(body.source, 'tw-cash-ext-manual');
		assert.equal(body.legs[0].symbol, 'VBIL');
		assert.equal(body.legs[0].action, 'Buy to Open');
		assert.equal(popup.local.uncertainOrders, undefined);
	});

	it('requires a new preview after an edit and sends the edited order', async () => {
		const ticket = openTicket();
		await ready(ticket);

		popup.edit(ticket.quantity, '3');
		assert.equal(ticket.submit.disabled, true);

		await submitTicket(ticket);
		await says(ticket, /Order #/);
		assert.equal(popup.submits[0].legs[0].quantity, 3);
	});

	it('leaves out the price on a market order', async () => {
		const ticket = openTicket();
		await ready(ticket);
		popup.edit(ticket.type, 'Market', 'change');
		await submitTicket(ticket);
		await says(ticket, /Order #/);

		assert.equal(popup.submits[0]['order-type'], 'Market');
		assert.equal('price' in popup.submits[0], false);
	});

	it('keeps Submit off when the dry run fails', async () => {
		popup.broker.onDryRun = () => failed(422, 'Market is closed');
		const ticket = openTicket();
		await says(ticket, /Market is closed/);

		assert.equal(ticket.submit.disabled, true);
		assert.equal(popup.submits.length, 0);
	});

	it('sends one order for a double click', async () => {
		const ticket = openTicket();
		await ready(ticket);
		ticket.submit.click();
		ticket.submit.click();
		await says(ticket, /Order #/);

		assert.equal(popup.submits.length, 1);
	});

	const unknownOutcomes = [
		['the response has no order ID', () => ({ data: {} })],
		['the request fails in transit', () => failed(0, 'Network error')],
		['the broker returns a server error', () => failed(502)]
	];

	for (const [what, onSubmit] of unknownOutcomes) {
		it(`blocks further orders when ${what}`, async () => {
			popup.broker.onSubmit = onSubmit;
			const ticket = openTicket();
			await submitTicket(ticket);
			await says(ticket, /did not confirm/);

			const record = popup.local.uncertainOrders[ACCOUNT];
			assert.equal(record.symbol, 'VBIL');
			assert.equal(record.source, 'tw-cash-ext-manual');

			popup.broker.onSubmit = undefined;
			popup.edit(ticket.quantity, '2');
			await submitTicket(ticket);
			await says(ticket, /unconfirmed order is still open/);
			assert.equal(popup.submits.length, 1);
		});
	}

	it('shows a rejection without blocking the account', async () => {
		popup.broker.onSubmit = () => failed(422, 'Insufficient buying power');
		const ticket = openTicket();
		await submitTicket(ticket);
		await says(ticket, /Insufficient buying power/);

		assert.equal(popup.local.uncertainOrders, undefined);
	});

	it('offers to mark an unconfirmed order reconciled', async () => {
		popup.local.uncertainOrders = { [ACCOUNT]: { accountNumber: ACCOUNT, symbol: 'VBIL', quantity: 1 } };
		popup.document.getElementById('refresh-btn').click();
		await popup.settle();

		const button = [...popup.document.querySelectorAll('button')].find((b) => b.textContent === 'Mark reconciled');
		button.click();
		await popup.settle();

		assert.deepEqual(popup.messages, [{ type: 'RESOLVE_UNCERTAIN_ORDER', accountNumber: ACCOUNT }]);
	});
});
