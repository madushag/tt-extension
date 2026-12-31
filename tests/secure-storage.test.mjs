import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { importDist } from './helpers.mjs';
import { ACCOUNT, startWorker, watch } from './sw-harness.mjs';

// Just enough of IndexedDB to hold the encryption key.
const databases = new Map();
const later = (request, result) => {
	queueMicrotask(() => {
		request.result = result;
		request.onsuccess?.();
	});
	return request;
};
globalThis.indexedDB = {
	open(name) {
		const isNew = !databases.has(name);
		if (isNew) databases.set(name, new Map());
		const stores = databases.get(name);
		const db = {
			objectStoreNames: { contains: (store) => stores.has(store) },
			createObjectStore: (store) => stores.set(store, new Map()),
			transaction(store) {
				const records = stores.get(store);
				const tx = {
					objectStore: () => ({
						get: (key) => later({}, records.get(key)),
						put(value, key) {
							records.set(key, value);
							queueMicrotask(() => tx.oncomplete?.());
						},
						delete(key) {
							records.delete(key);
							queueMicrotask(() => tx.oncomplete?.());
						}
					})
				};
				return tx;
			},
			close() {}
		};
		const request = {};
		queueMicrotask(() => {
			request.result = db;
			if (isNew) request.onupgradeneeded?.();
			request.onsuccess?.();
		});
		return request;
	}
};

const storage = await importDist('helpers/secure-storage.js');
const constants = await importDist('helpers/constants.js');
const storedKey = () => databases.get('tw-cash-secure-storage')?.get('keys')?.get('local-aes-gcm');

const accountDataKeys = [
	constants.ACCOUNT_ORDER_STORAGE_KEY,
	constants.ACCOUNT_TICKER_STORAGE_KEY,
	constants.AUTO_INVEST_ACCOUNTS_STORAGE_KEY,
	constants.NOTIFIED_ACCOUNTS_STORAGE_KEY,
	constants.AUTO_TRADE_LOCKS_STORAGE_KEY,
	constants.UNCERTAIN_ORDERS_STORAGE_KEY,
	constants.IN_FLIGHT_ORDERS_STORAGE_KEY,
	constants.AUTO_ORDER_WATCHES_STORAGE_KEY
];

let local;

beforeEach(async () => {
	local = {};
	globalThis.chrome = {
		storage: {
			local: {
				async get(key) {
					return key in local ? { [key]: structuredClone(local[key]) } : {};
				},
				async set(values) {
					Object.assign(local, structuredClone(values));
				},
				async remove(key) {
					delete local[key];
				}
			}
		}
	};
	await storage.clearSecureStorage();
});

describe('encrypted local storage', () => {
	const secret = { '5WX00000': 'VBIL' };

	for (const key of accountDataKeys) {
		it(`encrypts ${key}`, async () => {
			await storage.localSet(key, secret);

			assert.deepEqual(Object.keys(local[key]).sort(), ['__enc', 'data', 'iv']);
			assert.doesNotMatch(JSON.stringify(local[key]), /5WX00000|VBIL/);
			assert.deepEqual(await storage.localGet(key, null), secret);
		});
	}

	it('uses a fresh IV for every write and a key that cannot be exported', async () => {
		const key = constants.UNCERTAIN_ORDERS_STORAGE_KEY;
		await storage.localSet(key, secret);
		const first = local[key];
		await storage.localSet(key, secret);

		assert.notEqual(local[key].iv, first.iv);
		assert.notEqual(local[key].data, first.data);
		assert.equal(storedKey().extractable, false);
	});

	it('encrypts older plain-text data the first time it is read', async () => {
		const key = constants.ACCOUNT_TICKER_STORAGE_KEY;
		local[key] = secret;

		assert.deepEqual(await storage.localGet(key, null), secret);
		assert.equal(local[key].__enc, 1);
	});

	it('refuses data that was tampered with', async () => {
		const key = constants.AUTO_INVEST_ACCOUNTS_STORAGE_KEY;
		await storage.localSet(key, secret);
		const bytes = Buffer.from(local[key].data, 'base64');
		bytes[0] ^= 1;
		local[key].data = bytes.toString('base64');

		await assert.rejects(storage.localGet(key, {}));
	});

	it('cannot read old data once the key is cleared', async () => {
		const key = constants.AUTO_INVEST_ACCOUNTS_STORAGE_KEY;
		await storage.localSet(key, secret);
		await storage.clearSecureStorage();

		assert.equal(storedKey(), undefined);
		await assert.rejects(storage.localGet(key, {}));
	});
});

describe('service worker data handling', () => {
	it('keeps account data encrypted through an Auto-Invest run', async () => {
		const worker = await startWorker();
		await worker.runCheck();

		assert.equal(worker.submits.length, 1);
		for (const key of accountDataKeys) {
			if (key in worker.local) assert.equal(worker.local[key].__enc, 1, `${key} is stored in plain text`);
		}
		assert.doesNotMatch(JSON.stringify(worker.local), new RegExp(ACCOUNT));
	});

	it('removes stored data, the key and the watch alarm on Clear data', async () => {
		const worker = await startWorker({
			local: { autoOrderWatches: { [ACCOUNT]: watch() }, twAccountTickers: { [ACCOUNT]: 'VBIL' } }
		});
		await storage.localSet(constants.ACCOUNT_ORDER_STORAGE_KEY, [ACCOUNT]);
		assert.ok(storedKey());
		assert.ok(worker.alarms.has('auto-order-watch'));

		const response = await worker.send({ type: 'CLEAR_LOCAL_DATA' });

		assert.equal(response.ok, true);
		assert.deepEqual(worker.local, {});
		assert.equal(storedKey(), undefined);
		assert.equal(worker.alarms.has('auto-order-watch'), false);
	});

	it('does not log account numbers or balances in notifications', async () => {
		const worker = await startWorker();
		await worker.runCheck();

		assert.ok(worker.notices.length > 0);
		assert.doesNotMatch(JSON.stringify(worker.notices), new RegExp(`${ACCOUNT}|2500|ORDER-1`));
	});
});
