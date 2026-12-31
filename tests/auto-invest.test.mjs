import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ACCOUNT, MINUTE, dryRunResult, failed, order, startWorker, watch } from './sw-harness.mjs';

const at = (iso) => Date.parse(iso);
const quantities = (worker) => worker.submits.map((body) => body.legs[0].quantity);
const uncertainRecord = (overrides = {}) => ({
	accountNumber: ACCOUNT,
	symbol: 'VBIL',
	action: 'Buy to Open',
	quantity: 19,
	limitPrice: 100,
	source: 'tw-cash-ext-auto',
	recordedAt: 0,
	reason: 'test',
	...overrides
});

describe('Auto-Invest submission', () => {
	it('submits one tagged limit order and watches it', async () => {
		const worker = await startWorker();
		await worker.runCheck();

		assert.deepEqual(worker.submits, [
			{
				'order-type': 'Limit',
				'time-in-force': 'Day',
				'price-effect': 'Debit',
				legs: [{ 'instrument-type': 'Equity', symbol: 'VBIL', quantity: 19, action: 'Buy to Open' }],
				price: '100.00',
				source: 'tw-cash-ext-auto',
				'automated-source': true
			}
		]);
		const saved = worker.local.autoOrderWatches[ACCOUNT];
		assert.equal(saved.orderId, 'ORDER-1');
		assert.equal(saved.quantity, 19);
		assert.equal(saved.repriced, false);
		assert.ok(worker.alarms.has('auto-order-watch'));
		assert.ok(worker.local.autoTradeLocks[ACCOUNT]);
		assert.deepEqual(worker.local.inFlightOrders, {});
	});

	it('does not watch an order the broker reports as filled', async () => {
		const worker = await startWorker({ broker: { submitStatus: 'Filled' } });
		await worker.runCheck();

		assert.equal(worker.submits.length, 1);
		assert.equal(worker.local.autoOrderWatches?.[ACCOUNT], undefined);
	});

	it('marks the order as dispatched before the submit request leaves', async () => {
		let atSubmit;
		const worker = await startWorker();
		worker.broker.onSubmit = () => {
			atSubmit = structuredClone(worker.local.inFlightOrders);
		};
		await worker.runCheck();

		assert.equal(atSubmit[ACCOUNT].dispatched, true);
	});
});

describe('Auto-Invest gates', () => {
	// Each case changes one thing from the submitting scenario above.
	const blocked = [
		['auto-invest is off for the account', { local: { autoInvestAccounts: {} } }],
		['it is a weekend', { now: at('2026-12-26T16:00:00Z') }],
		['the market has not opened', { now: at('2026-12-23T14:29:00Z') }],
		['the market has closed', { now: at('2026-12-23T21:00:00Z') }],
		['trading is halted', { broker: { quote: { 'is-trading-halted': true } } }],
		['the spread is too wide', { broker: { quote: { bid: '90', ask: '110' } } }],
		['the quote is old', { broker: { quote: { updatedAt: at('2026-12-23T15:40:00Z') } } }],
		['the quote has no timestamp', { broker: { quote: { updatedAt: null } } }],
		['a margin balance is missing', { broker: { balances: { 'cryptocurrency-margin-requirement': null } } }],
		['not even one share fits above the cushion', { broker: { cash: '590' } }],
		['the dry run returns a warning', { broker: { onDryRun: () => dryRunResult({ warnings: [{ code: 'x' }] }) } }],
		['an earlier order is unconfirmed', { local: { uncertainOrders: { [ACCOUNT]: uncertainRecord() } } }],
		['the account is in its cooldown', { local: { autoTradeLocks: { [ACCOUNT]: at('2026-12-23T15:50:00Z') } } }],
		[
			'an Auto-Invest order is already working',
			{ broker: { orders: [order({ symbol: 'OTHER' })] } }
		]
	];

	for (const [reason, options] of blocked) {
		it(`does not submit when ${reason}`, async () => {
			const worker = await startWorker(options);
			await worker.runCheck();
			assert.equal(worker.submits.length, 0);
		});
	}

	it('submits at the first and last minute of the session', async () => {
		for (const time of ['2026-12-23T14:30:00Z', '2026-12-23T20:59:00Z']) {
			const worker = await startWorker({ now: at(time) });
			await worker.runCheck();
			assert.equal(worker.submits.length, 1, time);
		}
	});

	it('sends nothing to the broker without privacy consent', async () => {
		const worker = await startWorker({
			local: { privacyConsent: undefined, autoOrderWatches: { [ACCOUNT]: watch() } }
		});
		await worker.runCheck();
		await worker.runWatch();
		assert.deepEqual(worker.requests, []);
	});

	it('does not submit if a conflicting order appears during the dry run', async () => {
		const worker = await startWorker();
		worker.broker.onDryRun = () => {
			worker.broker.orders.push(order({ id: 'MANUAL', source: 'tw-cash-ext-manual' }));
		};
		await worker.runCheck();

		assert.equal(worker.submits.length, 0);
		assert.deepEqual(worker.local.inFlightOrders, {});
	});

	it('does not submit again until the cooldown ends', async () => {
		const worker = await startWorker({ broker: { submitStatus: 'Filled' } });
		await worker.runCheck();
		worker.broker.orders = [];
		worker.advance(14 * MINUTE);
		await worker.runCheck();
		assert.equal(worker.submits.length, 1);

		worker.advance(2 * MINUTE);
		await worker.runCheck();
		assert.equal(worker.submits.length, 2);
	});
});

describe('Auto-Invest order size', () => {
	async function run(options) {
		const worker = await startWorker(options);
		await worker.runCheck();
		return worker;
	}

	it('respects the maximum order value', async () => {
		assert.deepEqual(quantities(await run({ settings: { maxOrderNotional: 1000 } })), [9]);
	});

	it('respects the maximum share count', async () => {
		assert.deepEqual(quantities(await run({ settings: { maxOrderQuantity: 5 } })), [5]);
	});

	it('shrinks a buy so fees stay above the cushion', async () => {
		const worker = await run({ broker: { onDryRun: () => dryRunResult({ fees: '150' }) } });
		assert.deepEqual(quantities(worker), [18]);
	});

	it('does not buy when fees leave no room for a share', async () => {
		const worker = await run({ broker: { onDryRun: () => dryRunResult({ fees: '2000' }) } });
		assert.equal(worker.submits.length, 0);
	});

	it('does not buy when the resized order still breaks the cushion', async () => {
		let previews = 0;
		const worker = await run({
			broker: { onDryRun: () => dryRunResult({ fees: previews++ === 0 ? '150' : '900' }) }
		});
		assert.equal(worker.submits.length, 0);
		assert.ok(worker.notices.some((notice) => notice.title === 'Auto-trade not submitted'));
	});

	const holding = (quantity) => ({
		symbol: 'VBIL',
		quantity,
		'quantity-direction': 'Long',
		'close-price': '100'
	});

	it('sells enough to restore the cushion', async () => {
		const worker = await run({ broker: { cash: '-1000', positions: [holding('100')] } });
		assert.equal(worker.submits[0].legs[0].action, 'Sell to Close');
		assert.equal(worker.submits[0]['price-effect'], 'Credit');
		assert.deepEqual(quantities(worker), [16]);
	});

	it('never sells more shares than are held', async () => {
		const worker = await run({ broker: { cash: '-1000', positions: [holding('15.5')] } });
		assert.equal(worker.submits.length, 1);
		assert.ok(quantities(worker)[0] <= 15.5);
	});

	it('asks for a manual review when holdings cannot cover the shortfall', async () => {
		const worker = await run({ broker: { cash: '-1000', positions: [holding('5')] } });
		assert.equal(worker.submits.length, 0);
		assert.ok(worker.notices.some((notice) => notice.title === 'Auto-trade needs review'));
	});
});

describe('unconfirmed orders', () => {
	it('records an unconfirmed submit and blocks the next one', async () => {
		const worker = await startWorker({ broker: { onSubmit: () => ({ data: {} }) } });
		await worker.runCheck();

		const record = worker.local.uncertainOrders[ACCOUNT];
		assert.equal(record.symbol, 'VBIL');
		assert.equal(record.quantity, 19);
		assert.equal(record.limitPrice, 100);

		worker.advance(16 * MINUTE);
		await worker.runCheck();
		assert.equal(worker.submits.length, 1);
	});

	const noAnswer = [
		['the request fails in transit', () => failed(0, 'Network error')],
		['the broker returns a server error', () => failed(503)],
		['the tastytrade tab goes away', () => {
			throw new Error('Receiving end does not exist');
		}]
	];

	for (const [what, onSubmit] of noAnswer) {
		it(`records the order as unconfirmed when ${what}`, async () => {
			const worker = await startWorker({ broker: { onSubmit } });
			await worker.runCheck();

			assert.equal(worker.local.uncertainOrders[ACCOUNT].quantity, 19);
			assert.deepEqual(worker.local.inFlightOrders, {});
			assert.ok(worker.notices.some((notice) => notice.title === 'Auto-trade status unknown'));

			worker.advance(16 * MINUTE);
			await worker.runCheck();
			assert.equal(worker.submits.length, 1);
		});
	}

	it('does not block the account when the broker rejects the order', async () => {
		const worker = await startWorker({ broker: { onSubmit: () => failed(422, 'Insufficient buying power') } });
		await worker.runCheck();

		assert.equal(worker.local.uncertainOrders?.[ACCOUNT], undefined);
		assert.deepEqual(worker.local.inFlightOrders, {});
		assert.ok(worker.notices.some((notice) => notice.title === 'Auto-trade failed'));
	});

	it('clears the record only when a matching order shows up', async () => {
		const unmatched = [order({ quantity: 3, status: 'Live' })];
		const worker = await startWorker({
			local: { uncertainOrders: { [ACCOUNT]: uncertainRecord() } },
			broker: { orders: unmatched }
		});
		await worker.runCheck();
		assert.ok(worker.local.uncertainOrders[ACCOUNT]);

		worker.broker.orders = [order({ quantity: 19 })];
		await worker.runCheck();
		assert.deepEqual(worker.local.uncertainOrders, {});
		assert.equal(worker.submits.length, 0);
	});

	it('resolves only the account the user picked', async () => {
		const worker = await startWorker({
			local: { uncertainOrders: { [ACCOUNT]: uncertainRecord(), OTHER: uncertainRecord({ accountNumber: 'OTHER' }) } }
		});
		const response = await worker.send({ type: 'RESOLVE_UNCERTAIN_ORDER', accountNumber: ACCOUNT });

		assert.equal(response.ok, true);
		assert.deepEqual(Object.keys(worker.local.uncertainOrders), ['OTHER']);
	});
});

describe('unfilled order replacement', () => {
	const oneCent = { bid: '100.00', ask: '100.01' };

	function watching({ watched = {}, broker = {}, ...options } = {}) {
		return startWorker({
			...options,
			local: { autoOrderWatches: { [ACCOUNT]: watch(watched) } },
			broker: { quote: oneCent, orders: [order({ quantity: watched.quantity ?? 10 })], ...broker }
		});
	}

	it('replaces only the unfilled remainder', async () => {
		const worker = await watching({
			broker: { onCancel: (cancelled) => (cancelled.legs[0].fills = [{ quantity: 4 }]) }
		});
		await worker.runWatch();

		assert.deepEqual(quantities(worker), [6]);
		assert.equal(worker.submits[0].price, '100.01');
	});

	it('does not replace an order that filled while being cancelled', async () => {
		const worker = await watching({ broker: { onCancel: (cancelled) => (cancelled.status = 'Filled') } });
		await worker.runWatch();

		assert.equal(worker.cancels.length, 1);
		assert.equal(worker.submits.length, 0);
		assert.equal(worker.local.autoOrderWatches[ACCOUNT], undefined);
	});

	it('replaces an order only once', async () => {
		const worker = await watching();
		await worker.runWatch();
		assert.equal(worker.local.autoOrderWatches[ACCOUNT].repriced, true);

		worker.advance(120 * MINUTE);
		await worker.runWatch();
		assert.equal(worker.cancels.length, 1);
		assert.equal(worker.submits.length, 1);
	});

	it('moves one cent after an hour when the spread is wider', async () => {
		const worker = await watching({ watched: { age: 61 * MINUTE }, broker: { quote: {} } });
		await worker.runWatch();

		assert.equal(worker.submits[0].price, '100.01');
	});

	const unusable = [
		['the market is closed', { now: at('2026-12-26T16:00:00Z') }],
		['trading is halted', { broker: { quote: { ...oneCent, 'is-trading-halted': true } } }],
		['the quote is old', { broker: { quote: { ...oneCent, updatedAt: at('2026-12-23T15:40:00Z') } } }],
		['the quote has no timestamp', { broker: { quote: { ...oneCent, updatedAt: null } } }],
		['the spread is too wide', { broker: { quote: { bid: '90', ask: '110' } } }]
	];

	for (const [reason, options] of unusable) {
		it(`leaves the order working when ${reason}`, async () => {
			const worker = await watching({ watched: { age: 61 * MINUTE }, ...options });
			await worker.runWatch();

			assert.equal(worker.cancels.length, 0);
			assert.equal(worker.submits.length, 0);
		});
	}

	it('shrinks the replacement so fees stay above the cushion', async () => {
		const worker = await watching({
			watched: { quantity: 25 },
			broker: { onDryRun: () => dryRunResult({ fees: '150' }) }
		});
		await worker.runWatch();

		assert.deepEqual(quantities(worker), [18]);
	});

	it('leaves the order working while another order is unconfirmed', async () => {
		const worker = await startWorker({
			local: {
				autoOrderWatches: { [ACCOUNT]: watch() },
				uncertainOrders: { [ACCOUNT]: uncertainRecord() }
			},
			broker: { quote: oneCent, orders: [order()] }
		});
		await worker.runWatch();

		assert.equal(worker.cancels.length, 0);
		assert.equal(worker.submits.length, 0);
	});

	it('records an unconfirmed replacement', async () => {
		const worker = await watching({ broker: { onSubmit: () => ({ data: {} }) } });
		await worker.runWatch();

		assert.equal(worker.local.uncertainOrders[ACCOUNT].quantity, 10);
		assert.equal(worker.submits.length, 1);
	});

	it('waits while a conflicting order is working', async () => {
		const worker = await watching();
		const manual = order({ id: 'MANUAL', source: 'tw-cash-ext-manual' });
		let lookups = 0;
		let submittedDuringConflict = false;
		worker.broker.onCancel = () => worker.broker.orders.push(manual);
		worker.broker.onRequest = (request) => {
			if (!request.path.endsWith('/orders/live') || !worker.broker.orders.includes(manual)) return;
			lookups += 1;
			if (lookups > 4) manual.status = 'Filled';
		};
		worker.broker.onSubmit = () => {
			submittedDuringConflict = manual.status === 'Live';
		};
		await worker.runWatch();

		assert.equal(submittedDuringConflict, false);
		assert.equal(worker.submits.length, 1);
	});
});
