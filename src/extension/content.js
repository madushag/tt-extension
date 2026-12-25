(function () {
	// Runs in the tastytrade tab so API calls carry the page origin and the HttpOnly session cookie.
	const TW_API_BASE_URL = 'https://api.tastytrade.com';
	const MSG_TW_API_GET = 'TW_API_GET';
	const MSG_TW_API_POST = 'TW_API_POST';

	chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
		const isGet = request?.type === MSG_TW_API_GET;
		const isPost = request?.type === MSG_TW_API_POST;
		if (!isGet && !isPost) return false;

		const path = request.path;
		if (typeof path !== 'string' || !path.startsWith('/')) {
			sendResponse({ ok: false, status: 0, error: 'Invalid API path' });
			return false;
		}

		const init = {
			method: isPost ? 'POST' : 'GET',
			credentials: 'include',
			headers: {
				Accept: 'application/json',
				'Content-Type': 'application/json',
				'x-tastyworks-csrf': '1'
			}
		};

		if (isPost && request.body !== undefined) {
			init.body = JSON.stringify(request.body);
		}

		fetch(`${TW_API_BASE_URL}${path}`, init)
			.then(async (response) => {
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
