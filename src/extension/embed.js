(function () {
	// Injects the extension as a native-looking module in the tastytrade left sidebar.
	const MODULE_LABEL = 'Cash';
	const MODULE_TITLE = 'Cash Manager (unofficial extension, not affiliated with tastytrade)';
	const MODULE_ELEMENT_ID = 'IPM:cash:link';
	const MODULE_URL = chrome.runtime.getURL('popup.html?mode=embedded');
	const MSG_MODULE_SHOWN = 'IPM_MODULE_SHOWN';

	const NAV_SELECTOR = 'nav.side-nav';
	const NAV_LINK_SELECTOR = 'a.side-nav-link';
	const TEMPLATE_LINK_SELECTOR = 'a.side-nav-link[data-element-id="TradingPlatformNav:journal:link"]';
	const CENTER_PANE_SELECTOR = '#paneforge\\:center-pane';

	const ACTIVE_CLASS = 'active';
	const OPEN_CLASS = 'ipm-module-open';
	const FRAME_CLASS = 'ipm-module-frame';
	const EXT_LINK_CLASS = 'ipm-ext-link';

	const SVG_NS = 'http://www.w3.org/2000/svg';
	const ICON_PATHS = [
		'M19.25 5A2.756 2.756 0 0 1 22 7.75v8.5A2.756 2.756 0 0 1 19.25 19H4.75A2.756 2.756 0 0 1 2 16.25v-8.5A2.756 2.756 0 0 1 4.75 5zM4.75 6.5c-.686 0-1.25.564-1.25 1.25v8.5c0 .686.564 1.25 1.25 1.25h14.5c.686 0 1.25-.564 1.25-1.25v-8.5c0-.686-.564-1.25-1.25-1.25z',
		'M12 8.75a3.25 3.25 0 1 1 0 6.5 3.25 3.25 0 0 1 0-6.5zm0 1.5a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5z'
	];

	let isOpen = false;

	const getModuleLink = () => document.querySelector(`[data-element-id="${MODULE_ELEMENT_ID}"]`);
	const getCenterPane = () => document.querySelector(CENTER_PANE_SELECTOR);

	function createIcon(templateSvg) {
		const svg = templateSvg.cloneNode(false);
		svg.setAttribute('data-tw-icon-name', MODULE_LABEL);
		for (const d of ICON_PATHS) {
			const path = document.createElementNS(SVG_NS, 'path');
			path.setAttribute('fill-rule', 'evenodd');
			path.setAttribute('clip-rule', 'evenodd');
			path.setAttribute('d', d);
			svg.appendChild(path);
		}
		return svg;
	}

	function ensureNavItem() {
		const nav = document.querySelector(NAV_SELECTOR);
		if (!nav || getModuleLink()) return;

		const links = nav.querySelectorAll(NAV_LINK_SELECTOR);
		const template = nav.querySelector(TEMPLATE_LINK_SELECTOR) || links[links.length - 1];
		if (!template) return;

		let templateWrapper = template;
		while (templateWrapper.parentElement && templateWrapper.parentElement !== nav) {
			templateWrapper = templateWrapper.parentElement;
		}

		const wrapper = templateWrapper.cloneNode(true);
		const link = wrapper.matches(NAV_LINK_SELECTOR) ? wrapper : wrapper.querySelector(NAV_LINK_SELECTOR);
		if (!link) return;

		link.removeAttribute('href');
		link.setAttribute('role', 'button');
		link.setAttribute('tabindex', '0');
		link.setAttribute('data-element-id', MODULE_ELEMENT_ID);
		link.setAttribute('title', MODULE_TITLE);
		link.setAttribute('aria-label', MODULE_TITLE);
		link.classList.add(EXT_LINK_CLASS);
		link.classList.toggle(ACTIVE_CLASS, isOpen);

		const templateSvg = link.querySelector('svg');
		templateSvg?.replaceWith(createIcon(templateSvg));

		const label = link.querySelector('span');
		if (label) label.textContent = MODULE_LABEL;

		link.addEventListener('click', (event) => {
			event.preventDefault();
			openModule();
		});
		link.addEventListener('keydown', (event) => {
			if (event.key === 'Enter' || event.key === ' ') {
				event.preventDefault();
				openModule();
			}
		});

		templateWrapper.insertAdjacentElement('afterend', wrapper);
	}

	function ensureFrame(pane) {
		let frame = pane.querySelector(`:scope > .${FRAME_CLASS}`);
		if (!frame) {
			frame = document.createElement('iframe');
			frame.className = FRAME_CLASS;
			frame.src = MODULE_URL;
			frame.title = MODULE_TITLE;
			pane.appendChild(frame);
		}
		return frame;
	}

	function setNativeLinksActive(active) {
		const nav = document.querySelector(NAV_SELECTOR);
		if (!nav) return;

		const nativeLinks = [...nav.querySelectorAll(NAV_LINK_SELECTOR)].filter((l) => l !== getModuleLink());
		if (!active) {
			nativeLinks.forEach((l) => l.classList.remove(ACTIVE_CLASS));
			return;
		}

		// Re-mark the link matching the current route, since tastytrade won't re-apply it for an unchanged route.
		const hash = location.hash;
		const match = nativeLinks
			.filter((l) => {
				const href = l.getAttribute('href');
				return href && hash.startsWith(href);
			})
			.sort((a, b) => b.getAttribute('href').length - a.getAttribute('href').length)[0];
		match?.classList.add(ACTIVE_CLASS);
	}

	function openModule() {
		const pane = getCenterPane();
		if (!pane) return;

		const wasOpen = isOpen;
		const hadFrame = Boolean(pane.querySelector(`:scope > .${FRAME_CLASS}`));
		isOpen = true;
		const frame = ensureFrame(pane);
		pane.classList.add(OPEN_CLASS);
		setNativeLinksActive(false);
		getModuleLink()?.classList.add(ACTIVE_CLASS);

		// Ask the already-loaded module to refresh its data when reopened.
		if (hadFrame && !wasOpen) {
			frame.contentWindow?.postMessage({ type: MSG_MODULE_SHOWN }, '*');
		}
	}

	function closeModule() {
		if (!isOpen) return;

		isOpen = false;
		getCenterPane()?.classList.remove(OPEN_CLASS);
		getModuleLink()?.classList.remove(ACTIVE_CLASS);
		setNativeLinksActive(true);
	}

	// Close when any native nav link is clicked, including the previously active route.
	document.addEventListener(
		'click',
		(event) => {
			const link = event.target instanceof Element ? event.target.closest(NAV_LINK_SELECTOR) : null;
			if (link && link !== getModuleLink()) closeModule();
		},
		true
	);
	window.addEventListener('hashchange', closeModule);

	// tastytrade re-renders the sidebar and panes; keep our nav item and open state in place.
	let isSyncScheduled = false;
	const observer = new MutationObserver(() => {
		if (isSyncScheduled) return;
		isSyncScheduled = true;
		requestAnimationFrame(() => {
			isSyncScheduled = false;
			ensureNavItem();
			if (isOpen) {
				const pane = getCenterPane();
				if (pane && !pane.classList.contains(OPEN_CLASS)) openModule();
			}
		});
	});
	observer.observe(document.body, { childList: true, subtree: true });

	ensureNavItem();
})();
