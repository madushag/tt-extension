(function () {
	// Runs in the tastytrade tab so API calls carry the page origin and the HttpOnly session cookie.
	const TW_API_BASE_URL = 'https://api.tastytrade.com';
	const MSG_TW_API_GET = 'TW_API_GET';

	chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
		if (request?.type !== MSG_TW_API_GET) return false;

		const path = request.path;
		if (typeof path !== 'string' || !path.startsWith('/')) {
			sendResponse({ ok: false, status: 0, error: 'Invalid API path' });
			return false;
		}

		fetch(`${TW_API_BASE_URL}${path}`, {
			method: 'GET',
			credentials: 'include',
			headers: {
				Accept: 'application/json',
				'Content-Type': 'application/json',
				'x-tastyworks-csrf': '1'
			}
		})
			.then(async (response) => {
				const body = response.ok ? await response.json() : null;
				sendResponse({ ok: response.ok, status: response.status, body });
			})
			.catch((error) => {
				sendResponse({ ok: false, status: 0, error: error?.message || 'Network error' });
			});

		return true;
	});
})();
