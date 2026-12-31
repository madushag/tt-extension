// Offline harness for the service worker. Chrome and the broker are mocked in memory:
// no real browser, network request, or order is involved.
import { distUrl, importDist, makeStore } from './helpers.mjs';

const { AUTO_ORDER_REPLACE_DELAY_MS } = await importDist('helpers/constants.js');

export const ACCOUNT = 'TEST-ACCOUNT';
export const MINUTE = 60_000;
/** Wednesday 2026-12-23 11:00 in New York, during regular market hours. */
export const MARKET_OPEN = Date.parse('2026-12-23T16:00:00Z');

const RealDate = Date;
let now = MARKET_OPEN;
globalThis.Date = class MockDate extends RealDate {
	constructor(...args) {
		super(...(args.length ? args : [now]));
	}
	static now() {
		return now;
	}
};

// The replacement loop waits between broker checks. Shorten that wait, and drop it for
// good if a scenario never settles so a looping worker cannot keep the process alive.
const realSetTimeout = globalThis.setTimeout;
let pendingWaits = 0;
let abandoned = false;
globalThis.setTimeout = (fn, ms, ...args) => {
	if (ms !== AUTO_ORDER_REPLACE_DELAY_MS) return realSetTimeout(fn, ms, ...args);
	if (abandoned) return undefined;
	pendingWaits += 1;
	return realSetTimeout(() => {
		pendingWaits -= 1;
		fn(...args);
	}, 1);
};

let instance = 0;

export function order(overrides = {}) {
	const { symbol = 'VBIL', action = 'Buy to Open', quantity = 10, fills = [], ...rest } = overrides;
	return {
		id: 'WATCHED',
		status: 'Live',
		price: '100.00',
		source: 'tw-cash-ext-auto',
		legs: [{ symbol, action, quantity, fills }],
		...rest
	};
}

export function watch(overrides = {}) {
	const { age = 90_000, ...rest } = overrides;
	return {
		accountNumber: ACCOUNT,
		orderId: 'WATCHED',
		symbol: 'VBIL',
		action: 'Buy to Open',
		quantity: 10,
		startLimitPrice: 100,
		currentLimitPrice: 100,
		submittedAt: MARKET_OPEN - age,
		repriced: false,
		cancelRequested: false,
		...rest
	};
}

/** An `onSubmit` result standing for an error response instead of an order. */
export const failed = (status, error = 'Mock failure') => ({ failure: { ok: false, status, error } });

export function dryRunResult({ fees = '0', warnings = [] } = {}) {
	return {
		data: {
			'buying-power-effect': { 'change-in-buying-power': '2000' },
			'fee-calculation': { 'total-fees': fees },
			warnings
		}
	};
}

/**
 * Loads a fresh service worker against a mocked Chrome and broker.
 *
 * `quote.updatedAt` defaults to the current mock time; `null` omits the timestamp.
 * The hooks (`onRequest`, `onCancel`, `onDryRun`, `onSubmit`) let a scenario change
 * broker state at a precise point in the flow.
 */
export async function startWorker(options = {}) {
	now = options.now ?? MARKET_OPEN;
	let activity = 0;
	const touch = () => {
		activity += 1;
	};

	const local = {
		privacyConsent: { granted: true, policyVersion: 1, grantedAt: now },
		autoInvestAccounts: { [ACCOUNT]: true },
		...options.local
	};
	const sync = { twAutoInvestSettings: { frequencyPreset: 'daily', cashCushion: 500, ...options.settings } };

	const broker = {
		cash: '2500',
		balances: {},
		positions: [],
		quote: {},
		orders: [],
		submitStatus: 'Received',
		nextId: 1,
		...options.broker
	};
	const requests = [];
	const notices = [];
	const alarms = new Map();
	let alarmListener;
	let messageListener;

	const ok = (body) => ({ ok: true, status: 200, body: structuredClone(body) });

	function quoteItem() {
		const { updatedAt, ...quote } = broker.quote;
		const item = { symbol: 'VBIL', mark: '100', bid: '99.99', ask: '100.01', ...quote };
		if (updatedAt !== null) item['updated-at'] = new RealDate(updatedAt ?? now).toISOString();
		return item;
	}

	function respond(request) {
		const { type, path, body } = request;
		if (type === 'TW_API_GET') {
			if (path === '/customers/me/accounts') {
				return ok({ data: { items: [{ account: { 'account-number': ACCOUNT, nickname: 'TEST ONLY' } }] } });
			}
			if (path.endsWith('/balances')) {
				return ok({
					data: {
						'account-number': ACCOUNT,
						'cash-balance': broker.cash,
						'futures-overnight-margin-requirement': '0',
						'cryptocurrency-margin-requirement': '0',
						...broker.balances
					}
				});
			}
			if (path.endsWith('/orders/live') || path.includes('/orders?')) {
				return ok({ data: { items: broker.orders } });
			}
			if (path.endsWith('/positions')) return ok({ data: { items: broker.positions } });
			if (path.startsWith('/market-data/by-type')) return ok({ data: { items: [quoteItem()] } });
			if (path.startsWith('/market-metrics')) return ok({ data: { items: [] } });
		}
		if (type === 'TW_API_POST' && path.endsWith('/orders/dry-run')) {
			return ok(broker.onDryRun?.(body) ?? dryRunResult());
		}
		if (type === 'TW_API_POST' && path.endsWith('/orders')) {
			const override = broker.onSubmit?.(body);
			if (override) return override.failure ?? ok(override);
			const id = `ORDER-${broker.nextId++}`;
			const [leg] = body.legs;
			broker.orders.push(
				order({
					id,
					status: broker.submitStatus,
					price: body.price,
					source: body.source,
					symbol: leg.symbol,
					action: leg.action,
					quantity: leg.quantity
				})
			);
			return ok({ data: { order: { id, status: broker.submitStatus } } });
		}
		if (type === 'TW_API_DELETE') {
			const target = broker.orders.find((entry) => path.endsWith(`/orders/${entry.id}`));
			if (target) {
				target.status = 'Cancelled';
				broker.onCancel?.(target);
				return ok({ data: target });
			}
		}
		throw new Error(`Unexpected mock request: ${JSON.stringify(request)}`);
	}

	globalThis.chrome = {
		storage: {
			local: makeStore(local, touch),
			sync: makeStore(sync, touch),
			onChanged: { addListener() {} }
		},
		sidePanel: { async setPanelBehavior() {} },
		alarms: {
			async get(name) {
				touch();
				return alarms.get(name);
			},
			async create(name, info) {
				touch();
				alarms.set(name, info);
			},
			async clear(name) {
				touch();
				return alarms.delete(name);
			},
			onAlarm: { addListener: (fn) => (alarmListener = fn) }
		},
		runtime: {
			onInstalled: { addListener() {} },
			onStartup: { addListener() {} },
			onMessage: { addListener: (fn) => (messageListener = fn) },
			async sendMessage() {}
		},
		notifications: {
			create(_id, payload) {
				touch();
				notices.push(payload);
			}
		},
		tabs: {
			async getCurrent() {
				return undefined;
			},
			async query() {
				touch();
				return [{ id: 1, active: true, url: 'https://my.tastytrade.com/' }];
			},
			async sendMessage(_tabId, request) {
				touch();
				requests.push(structuredClone(request));
				broker.onRequest?.(request);
				return respond(request);
			}
		}
	};

	async function settle() {
		let quiet = 0;
		let seen = -1;
		for (let i = 0; i < 1000; i += 1) {
			await new Promise((resolve) => realSetTimeout(resolve, 2));
			if (pendingWaits === 0 && activity === seen) {
				quiet += 1;
				if (quiet >= 3) return;
			} else {
				quiet = 0;
				seen = activity;
			}
		}
		abandoned = true;
		throw new Error('Service worker did not settle');
	}

	instance += 1;
	await import(`${distUrl('service-worker.js')}?scenario=${instance}`);
	await settle();

	return {
		broker,
		local,
		requests,
		notices,
		alarms,
		get submits() {
			return requests.filter((r) => r.type === 'TW_API_POST' && r.path.endsWith('/orders')).map((r) => r.body);
		},
		get cancels() {
			return requests.filter((r) => r.type === 'TW_API_DELETE').map((r) => r.path);
		},
		advance(ms) {
			now += ms;
		},
		async runCheck() {
			alarmListener({ name: 'excess-cash-check' });
			await settle();
		},
		async runWatch() {
			alarmListener({ name: 'auto-order-watch' });
			await settle();
		},
		async send(message) {
			const response = await new Promise((resolve) => messageListener(message, {}, resolve));
			await settle();
			return response;
		}
	};
}
