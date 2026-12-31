(function () {
	// Runs in the tastytrade tab so API calls carry the page origin and the HttpOnly session cookie.
	const TW_API_ORIGIN = 'https://api.tastytrade.com';
	const TW_SITE_ORIGIN = 'https://my.tastytrade.com';
	const MSG_TW_API_GET = 'TW_API_GET';
	const MSG_TW_API_POST = 'TW_API_POST';
	const MSG_TW_API_DELETE = 'TW_API_DELETE';
	const MSG_DIAG_LOG = 'DIAG_LOG';
	const ACCOUNT_RE = '[A-Za-z0-9-]+';
	const ORDER_ID_RE = '[A-Za-z0-9._-]+';

	const GET_RULES = [
		{ re: /^\/customers\/me\/accounts$/, query: [] },
		{ re: /^\/preferences$/, query: ['namespaces[]'] },
		{ re: new RegExp(`^/accounts/${ACCOUNT_RE}/balances$`), query: ['currency'] },
		{ re: new RegExp(`^/accounts/${ACCOUNT_RE}/positions$`), query: ['include-closed-positions', 'symbol', 'underlying-symbol'] },
		{ re: new RegExp(`^/accounts/${ACCOUNT_RE}/orders/live$`), query: ['status', 'status[]', 'page-offset', 'per-page'] },
		{ re: new RegExp(`^/accounts/${ACCOUNT_RE}/orders$`), query: ['start-date', 'status', 'status[]', 'page-offset', 'per-page'] },
		{
			re: new RegExp(`^/accounts/${ACCOUNT_RE}/transactions$`),
			query: ['type', 'sub-type', 'per-page', 'page-offset', 'start-date', 'end-date']
		},
		{ re: /^\/market-data\/by-type$/, query: ['equity', 'equity-option', 'index'] },
		{ re: /^\/market-metrics$/, query: ['symbols'] },
		{ re: /^\/option-chains\/SPX\/nested$/, query: [] }
	];

	const POST_RULES = [
		new RegExp(`^/accounts/${ACCOUNT_RE}/orders/dry-run$`),
		new RegExp(`^/accounts/${ACCOUNT_RE}/orders$`)
	];

	const DELETE_RULES = [new RegExp(`^/accounts/${ACCOUNT_RE}/orders/${ORDER_ID_RE}$`)];

	function isTrustedSender(sender) {
		if (!sender || sender.id !== chrome.runtime.id) return false;
		if (typeof sender.url === 'string' && sender.url) {
			try {
				const url = new URL(sender.url);
				if (url.protocol !== 'chrome-extension:') return false;
			} catch {
				return false;
			}
		}
		if (sender.tab && typeof sender.tab.url === 'string' && sender.tab.url) {
			try {
				if (new URL(sender.tab.url).origin !== TW_SITE_ORIGIN) return false;
			} catch {
				return false;
			}
		}
		if (typeof sender.frameId === 'number' && sender.frameId !== 0 && sender.tab) {
			// Embedded extension iframe is still an extension URL; reject other frames.
			if (!sender.url || !String(sender.url).startsWith('chrome-extension://')) return false;
		}
		return true;
	}

	function normalizePath(path) {
		if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return null;
		if (path.includes('\\') || path.includes('..') || path.includes('%2e') || path.includes('%2E')) return null;
		let url;
		try {
			url = new URL(path, TW_API_ORIGIN);
		} catch {
			return null;
		}
		if (url.origin !== TW_API_ORIGIN) return null;
		if (url.username || url.password || url.hash) return null;
		return url;
	}

	function queryAllowed(url, allowed) {
		for (const key of url.searchParams.keys()) {
			if (!allowed.includes(key)) return false;
		}
		return true;
	}

	function pathAccount(pathname) {
		const match = pathname.match(/^\/accounts\/([A-Za-z0-9-]+)\//);
		return match ? match[1] : null;
	}

	function isFiniteNumber(value) {
		return typeof value === 'number' && Number.isFinite(value);
	}

	function validateOrderBody(body, accountNumber) {
		if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Order body is missing';
		const allowed = new Set([
			'order-type',
			'time-in-force',
			'price',
			'price-effect',
			'legs',
			'source',
			'automated-source'
		]);
		for (const key of Object.keys(body)) {
			if (!allowed.has(key)) return 'Unexpected order field';
		}
		if (typeof body['order-type'] !== 'string' || typeof body['time-in-force'] !== 'string') return 'Order type is invalid';
		if (body['price-effect'] !== 'Debit' && body['price-effect'] !== 'Credit') return 'Price effect is invalid';
		if (!Array.isArray(body.legs) || body.legs.length === 0) return 'Order legs are missing';
		for (const leg of body.legs) {
			if (!leg || typeof leg !== 'object') return 'Order leg is malformed';
			if (leg['instrument-type'] !== 'Equity' && leg['instrument-type'] !== 'Equity Option') return 'Unsupported instrument';
			if (typeof leg.symbol !== 'string' || !leg.symbol) return 'Order symbol is invalid';
			if (typeof leg.action !== 'string' || !leg.action) return 'Order action is invalid';
			if (!isFiniteNumber(leg.quantity) || leg.quantity <= 0) return 'Order quantity is invalid';
		}
		if (body['order-type'] === 'Limit') {
			const price = typeof body.price === 'number' ? body.price : Number.parseFloat(body.price);
			if (!Number.isFinite(price) || price <= 0) return 'Limit price is invalid';
		}
		if (body.source !== undefined && typeof body.source !== 'string') return 'Order source is invalid';
		if (accountNumber && body['account-number'] && body['account-number'] !== accountNumber) {
			return 'Order account does not match the path';
		}
		return null;
	}

	function authorize(method, url, body) {
		if (method === 'GET') {
			const rule = GET_RULES.find((entry) => entry.re.test(url.pathname));
			if (!rule || !queryAllowed(url, rule.query)) return 'GET path is not allowed';
			return null;
		}
		if (method === 'POST') {
			if (!POST_RULES.some((re) => re.test(url.pathname)) || url.search) return 'POST path is not allowed';
			return validateOrderBody(body, pathAccount(url.pathname));
		}
		if (method === 'DELETE') {
			if (!DELETE_RULES.some((re) => re.test(url.pathname)) || url.search) return 'DELETE path is not allowed';
			if (body !== undefined) return 'DELETE must not include a body';
			return null;
		}
		return 'Method is not allowed';
	}

	chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
		if (request?.type === MSG_DIAG_LOG) {
			if (isTrustedSender(sender)) console.log(request.prefix, request.message, request.details);
			return false;
		}
		const isGet = request?.type === MSG_TW_API_GET;
		const isPost = request?.type === MSG_TW_API_POST;
		const isDelete = request?.type === MSG_TW_API_DELETE;
		if (!isGet && !isPost && !isDelete) return false;

		if (!isTrustedSender(sender)) {
			sendResponse({ ok: false, status: 0, error: 'Unauthorized sender' });
			return false;
		}

		const url = normalizePath(request.path);
		if (!url) {
			sendResponse({ ok: false, status: 0, error: 'Invalid API path' });
			return false;
		}

		const method = isPost ? 'POST' : isDelete ? 'DELETE' : 'GET';
		const authError = authorize(method, url, request.body);
		if (authError) {
			sendResponse({ ok: false, status: 0, error: authError });
			return false;
		}

		const init = {
			method,
			credentials: 'include',
			redirect: 'error',
			headers: {
				Accept: 'application/json',
				'Content-Type': 'application/json',
				'x-tastyworks-csrf': '1'
			}
		};

		if (isPost && request.body !== undefined) {
			init.body = JSON.stringify(request.body);
		}

		fetch(url.toString(), init)
			.then(async (response) => {
				if (response.redirected) {
					sendResponse({ ok: false, status: 0, error: 'Unexpected redirect' });
					return;
				}
				let body = null;
				try {
					body = await response.json();
				} catch {
					body = null;
				}
				sendResponse({ ok: response.ok, status: response.status, body });
			})
			.catch((error) => {
				sendResponse({ ok: false, status: 0, error: error?.message || 'Network error' });
			});

		return true;
	});
})();
