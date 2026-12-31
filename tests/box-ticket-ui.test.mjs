import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { ACCOUNT, failed, startPopup } from './ui-harness.mjs';

let popup;
const byId = (id) => popup.document.getElementById(id);
const submit = () => byId('box-submit');
const message = () => byId('box-preview').textContent;

before(async () => {
	popup = await startPopup();
	popup.document.querySelector('.tab-btn[data-tab="box"]').click();
	await popup.settle();
});
after(() => popup.close());

const ready = () => popup.waitFor(() => !submit().disabled, 'the dry run to enable Submit Box Order');
const says = (pattern) => popup.waitFor(() => pattern.test(message()), `${pattern}`);

/** Touches the price field, which forces a fresh preview. */
const repreview = (price = '980.00') => popup.edit(byId('box-price'), price);

beforeEach(async () => {
	popup.reset();
	repreview();
	await ready();
});

async function submitBox() {
	await ready();
	submit().click();
}

describe('SPX box ticket', () => {
	it('sends the previewed four-leg order once', async () => {
		submit().click();
		submit().click();
		await says(/Order #ORDER-1 \(Received\)/);

		assert.equal(popup.submits.length, 1);
		const [body] = popup.submits;
		assert.equal(body.price, '980.00');
		assert.equal(body['price-effect'], 'Debit');
		assert.equal(body.source, 'tw-cash-ext-box');
		assert.deepEqual(
			body.legs.map((leg) => leg.action),
			['Buy to Open', 'Sell to Open', 'Buy to Open', 'Sell to Open']
		);
		assert.equal(popup.local.uncertainOrders, undefined);
	});

	it('requires a new preview after the price changes', async () => {
		repreview('979.00');
		assert.equal(submit().disabled, true);

		await submitBox();
		await says(/Order #/);
		assert.equal(popup.submits[0].price, '979.00');
	});

	it('keeps Submit off when the dry run fails', async () => {
		popup.broker.onDryRun = () => failed(422, 'Not enough buying power');
		repreview('979.00');
		await says(/Not enough buying power/);

		assert.equal(submit().disabled, true);
	});

	const unknownOutcomes = [
		['the response has no order ID', () => ({ data: {} })],
		['the request fails in transit', () => failed(0, 'Network error')]
	];

	for (const [what, onSubmit] of unknownOutcomes) {
		it(`blocks further orders when ${what}`, async () => {
			popup.broker.onSubmit = onSubmit;
			await submitBox();
			await says(/did not confirm/);

			const record = popup.local.uncertainOrders[ACCOUNT];
			assert.equal(record.symbol, popup.submits[0].legs[0].symbol);
			assert.equal(record.quantity, popup.submits[0].legs[0].quantity);
			assert.equal(record.limitPrice, 980);
			assert.equal(record.source, 'tw-cash-ext-box');

			popup.broker.onSubmit = undefined;
			repreview();
			await submitBox();
			await says(/unconfirmed order is still open/);
			assert.equal(popup.submits.length, 1);
		});
	}

	it('shows a rejection without blocking the account', async () => {
		popup.broker.onSubmit = () => failed(422, 'Order rejected');
		await submitBox();
		await says(/Order rejected/);

		assert.equal(popup.local.uncertainOrders, undefined);
	});

	it('does not submit while another order is unconfirmed', async () => {
		popup.local.uncertainOrders = { [ACCOUNT]: { accountNumber: ACCOUNT, symbol: 'VBIL', quantity: 1 } };
		await submitBox();
		await says(/unconfirmed order is still open/);

		assert.equal(popup.submits.length, 0);
	});
});
