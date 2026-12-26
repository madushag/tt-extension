import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { importDist } from './helpers.mjs';

const {
	effectiveAnnualRate,
	impliedAnnualRate,
	priceForAnnualRate,
	roundToTick,
	selectBoxStrikes
} = await importDist('helpers/box-api.js');

function expirationWithStrikes(strikes) {
	return {
		root: 'SPX',
		date: '2027-02-19',
		dte: 55,
		expirationType: 'Regular',
		settlementType: 'AM',
		strikes: strikes.map((strike) => ({
			strike,
			call: `SPX270219C${String(Math.round(strike * 1000)).padStart(8, '0')}`,
			put: `SPX270219P${String(Math.round(strike * 1000)).padStart(8, '0')}`
		}))
	};
}

describe('SPX box math', () => {
	it('rounds prices to the 0.05 tick', () => {
		assert.equal(Number(roundToTick(992.62).toFixed(2)), 992.6);
		assert.equal(Number(roundToTick(992.63).toFixed(2)), 992.65);
	});

	it('computes implied annual rate from debit and width', () => {
		const rate = impliedAnnualRate(992.6, 1000, 55);
		assert.ok(rate !== null);
		assert.equal(Number(rate.toFixed(6)), Number((((1000 / 992.6) - 1) * (365 / 55)).toFixed(6)));
		assert.equal(impliedAnnualRate(0, 1000, 55), null);
		assert.equal(impliedAnnualRate(992.6, 1000, 0), null);
	});

	it('factors fees into lend and borrow effective rates', () => {
		const lend = effectiveAnnualRate(992.6, 6.88, 1000, 1, 55, 'lend');
		const borrow = effectiveAnnualRate(992.6, 6.88, 1000, 1, 55, 'borrow');
		assert.ok(lend !== null && borrow !== null);
		assert.equal(
			Number(lend.toFixed(6)),
			Number((((100000 / (99260 + 6.88)) - 1) * (365 / 55)).toFixed(6))
		);
		assert.equal(
			Number(borrow.toFixed(6)),
			Number((((100000 / (99260 - 6.88)) - 1) * (365 / 55)).toFixed(6))
		);
		assert.ok(lend < impliedAnnualRate(992.6, 1000, 55));
		assert.ok(borrow > impliedAnnualRate(992.6, 1000, 55));
	});

	it('converts an annual rate back to a tick-rounded price', () => {
		const price = priceForAnnualRate(0.0495, 1000, 55);
		assert.equal(Number(price.toFixed(2)), Number(roundToTick(1000 / (1 + (0.0495 * 55) / 365)).toFixed(2)));
	});

	it('selects round strikes that bracket spot near the target face value', () => {
		const strikes = [];
		for (let strike = 6000; strike <= 9000; strike += 100) strikes.push(strike);
		const selection = selectBoxStrikes(expirationWithStrikes(strikes), 7406.81, 100000);
		assert.ok(selection);
		assert.equal(selection.lower.strike, 7000);
		assert.equal(selection.upper.strike, 8000);
		assert.equal(selection.width, 1000);
		assert.equal(selection.quantity, 1);
		assert.equal(selection.faceValue, 100000);
	});

	it('returns null when spot or target face is invalid', () => {
		const expiration = expirationWithStrikes([7000, 8000]);
		assert.equal(selectBoxStrikes(expiration, 0, 100000), null);
		assert.equal(selectBoxStrikes(expiration, 7400, 0), null);
	});
});
