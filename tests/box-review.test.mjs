import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { dist, importDist } from './helpers.mjs';

const { boxDte, brokerAlignedDte, buildBoxOrder } = await importDist('helpers/box-api.js');
const { boxPreviewRows, boxSummaryRows, formatExpirationDate, formatLegSymbol } = await importDist(
	'helpers/box-review.js'
);

const strike = (value) => {
	const code = String(value * 1000).padStart(8, '0');
	return { strike: value, call: `SPX   270617C${code}`, put: `SPX   270617P${code}` };
};

const expiration = (date, dte, root = 'SPX') => ({
	root,
	date,
	dte,
	expirationType: 'Regular',
	settlementType: root === 'SPX' ? 'AM' : 'PM',
	strikes: [strike(7000), strike(8000)]
});

const june = expiration('2027-06-17', 169);
const legs = { lower: june.strikes[0], upper: june.strikes[1] };

const summary = (overrides = {}) =>
	boxSummaryRows({
		expiration: june,
		legs,
		quantity: 1,
		direction: 'lend',
		pricing: { mid: 977.2, natural: 980.2 },
		price: 977.2,
		spot: 7400,
		treasuryCurve: { date: '12/28/2026', points: [{ days: 169, yield: 0.045 }] },
		...overrides
	});

const dryRun = ({ fees = '6.88', bp = '2935.09', effect = 'Debit' } = {}) => ({
	data: {
		'fee-calculation': { 'total-fees': fees },
		'buying-power-effect': { 'change-in-buying-power': bp, 'change-in-buying-power-effect': effect }
	}
});

const preview = ({ direction = 'lend', quantity = 1, price = 977.2, result = dryRun() } = {}) =>
	boxPreviewRows({
		order: buildBoxOrder(direction, legs, quantity, price, 'Day', { source: 'test', automated: false }),
		price,
		width: 1000,
		quantity,
		dte: 169,
		direction,
		result
	});

const row = (rows, label) => rows.find((entry) => entry.label === label);

describe('SPX box review summary', () => {
	it('shows the expiration date, broker DTE, and Treasury yield', () => {
		const rows = summary();
		assert.equal(row(rows, 'Expiration').value, 'Jun 17, 2027');
		assert.equal(row(rows, 'Days to Expiry').value, '169 (SPX AM)');
		assert.equal(row(rows, 'Mid').value, '977.20 · 5.04% lend yield');
		assert.equal(row(rows, 'Natural').value, '980.20 · 4.36% lend yield');
		assert.equal(row(rows, 'Treasury Yield').value, '4.50%');
		assert.equal(row(rows, 'Cash Paid Now').value, '$97,720.00');
		assert.equal(row(rows, 'Tip'), undefined);
	});

	it('marks missing quotes and Treasury data unavailable', () => {
		const rows = summary({ treasuryCurve: null, pricing: { mid: null, natural: null }, price: 0 });
		assert.equal(row(rows, 'Treasury Yield').value, 'Unavailable');
		assert.equal(row(rows, 'Mid').value, 'Unavailable');
		assert.equal(row(rows, 'Cash Paid Now'), undefined);
	});

	it('labels borrow cash and adds strike tips', () => {
		const rows = summary({ direction: 'borrow', spot: null, legs: { lower: strike(7100), upper: strike(8000) } });
		assert.ok(row(rows, 'Cash Received Now'));
		assert.equal(rows.filter((entry) => entry.label === 'Tip').length, 2);
	});

	it('formats expiration dates without shifting the day', () => {
		assert.equal(formatExpirationDate('2027-01-01'), 'Jan 1, 2027');
		assert.equal(formatExpirationDate('unknown'), 'unknown');
	});
});

describe('SPX box review preview', () => {
	it('labels legs by strike and type', () => {
		assert.deepEqual(
			preview().slice(0, 4).map(({ label, value }) => [label, value]),
			[
				['Buy to Open', '1 × 7000 Call'],
				['Sell to Open', '1 × 8000 Call'],
				['Buy to Open', '1 × 8000 Put'],
				['Sell to Open', '1 × 7000 Put']
			]
		);
		assert.equal(formatLegSymbol('NOT-AN-OPTION'), 'NOT-AN-OPTION');
	});

	it('shows the limit rate and lend interest after fees', () => {
		const rows = preview();
		assert.equal(row(rows, 'Limit').value, '977.20 · 5.04% lend yield');
		assert.equal(row(rows, 'Time in Force').value, 'Day');
		assert.equal(row(rows, 'Est. Fees').value, '$6.88');
		assert.equal(row(rows, 'Interest Earned incl. Fees').value, '$2,273.12');
		assert.equal(row(rows, 'Lend Yield incl. Fees').value, '5.02%');
	});

	it('adds fees to borrow interest and scales by quantity', () => {
		const rows = preview({ direction: 'borrow' });
		assert.equal(row(rows, 'Limit').value, '977.20 · 5.04% borrow rate');
		assert.equal(row(rows, 'Interest Paid incl. Fees').value, '$2,286.88');
		assert.equal(row(rows, 'Borrow Rate incl. Fees').value, '5.05%');
		assert.equal(row(preview({ quantity: 2 }), 'Interest Earned incl. Fees').value, '$4,553.12');
	});

	it('treats zero fees as known and missing fees as unavailable', () => {
		assert.equal(row(preview({ result: dryRun({ fees: '0' }) }), 'Est. Fees').value, '$0.00');
		for (const fees of [null, '', 'n/a']) {
			const rows = preview({ result: dryRun({ fees }) });
			assert.equal(row(rows, 'Est. Fees').value, 'Unavailable');
			assert.equal(row(rows, 'Interest Earned incl. Fees').value, 'Unavailable');
			assert.equal(row(rows, 'Lend Yield incl. Fees').value, 'Unavailable');
		}
	});

	it('tags cash flows as debit or credit', () => {
		const tag = (rows, label) => [row(rows, label).suffix, row(rows, label).suffixClass];
		const cr = ['cr', 'order-credit-tag'];
		const db = ['db', 'order-debit-tag'];

		const lendSummary = summary();
		assert.deepEqual(tag(lendSummary, 'Cash Paid Now'), db);
		assert.deepEqual(tag(lendSummary, 'Face Value at Expiry'), cr);
		const lend = preview();
		assert.deepEqual(tag(lend, 'Limit'), db);
		assert.deepEqual(tag(lend, 'Est. Fees'), db);
		assert.deepEqual(tag(lend, 'Interest Earned incl. Fees'), cr);

		const borrowSummary = summary({ direction: 'borrow' });
		assert.deepEqual(tag(borrowSummary, 'Cash Received Now'), cr);
		assert.deepEqual(tag(borrowSummary, 'Face Value at Expiry'), db);
		const borrow = preview({ direction: 'borrow' });
		assert.deepEqual(tag(borrow, 'Limit'), cr);
		assert.deepEqual(tag(borrow, 'Est. Fees'), db);
		assert.deepEqual(tag(borrow, 'Interest Paid incl. Fees'), db);

		const loss = preview({ price: 999.95 });
		assert.equal(row(loss, 'Interest Earned incl. Fees').value, '$1.88');
		assert.deepEqual(tag(loss, 'Interest Earned incl. Fees'), db);
		assert.equal(row(preview({ result: dryRun({ fees: null }) }), 'Est. Fees').suffix, undefined);
	});

	it('shows the buying-power direction', () => {
		const bp = (options) => row(preview({ result: dryRun(options) }), 'Estimated BP Effect');
		assert.deepEqual(bp({}), {
			label: 'Estimated BP Effect',
			value: 'Reduced by',
			suffix: '$2,935.09',
			suffixClass: 'order-bp-amount'
		});
		assert.equal(bp({ effect: 'Credit' }).value, 'Increased by');
		assert.equal(bp({ effect: 'Credit' }).suffixClass, 'order-credit-tag');
		assert.equal(bp({ effect: null }).value, 'Change of');
		assert.equal(bp({ effect: null }).suffixClass, 'order-neutral-amount');
		assert.equal(bp({ bp: '0' }).value, 'No change');
		assert.equal(bp({ bp: '0' }).suffix, undefined);
		assert.equal(bp({ bp: null }), undefined);
	});
});

describe('SPX box DTE', () => {
	const today = '2026-12-29';

	it('prefers the DTE tastytrade returns for a matching expiration', () => {
		const chain = [expiration('2027-06-17', 170, 'SPXW'), june];
		assert.equal(boxDte('2027-06-17', 'SPX', chain, today), 169);
		assert.equal(boxDte('2027-06-17', 'SPXW', chain, today), 170);
	});

	it('applies the most common broker offset for the same root', () => {
		const chain = [
			expiration('2027-03-19', 77),
			expiration('2027-06-17', 168),
			expiration('2027-07-16', 197),
			expiration('2027-06-17', 170, 'SPXW')
		];
		assert.equal(boxDte('2027-09-17', 'SPX', chain, today), 260);
	});

	it('falls back by root when the chain has no sample', () => {
		assert.equal(brokerAlignedDte('2027-06-17', 'SPX', [], today), 169);
		assert.equal(brokerAlignedDte('2027-06-17', 'SPXW', [june], today), 170);
		assert.equal(brokerAlignedDte('invalid', 'SPX', [june], today), null);
	});
});

describe('SPX box review wiring', () => {
	it('renders the review from the shared helpers', () => {
		const tab = readFileSync(resolve(dist, 'box-tab.js'), 'utf8');
		for (const name of ['boxSummaryRows', 'boxPreviewRows', 'boxDte']) {
			assert.match(tab, new RegExp(`${name}\\(`));
		}
	});
});
