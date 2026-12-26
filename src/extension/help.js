(function () {
	const contentEl = document.getElementById('help-content');
	if (!contentEl) return;

	const GITHUB_DOCS = 'https://github.com/madushag/tt-extension/blob/main/';

	function escapeHtml(value) {
		return value
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;');
	}

	function slugify(text) {
		return text
			.trim()
			.toLowerCase()
			.replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
			.replace(/ /g, '-');
	}

	function rewriteHref(href) {
		if (href.startsWith('#') || /^(https?:|mailto:)/i.test(href)) return href;
		if (/\.md(?:#|$)/i.test(href)) {
			const hashIndex = href.indexOf('#');
			const file = hashIndex === -1 ? href : href.slice(0, hashIndex);
			const hash = hashIndex === -1 ? '' : href.slice(hashIndex);
			return `${GITHUB_DOCS}${file}${hash}`;
		}
		return href;
	}

	function renderInline(text) {
		let html = escapeHtml(text);
		html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
		html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1">');
		html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label, href) => {
			const url = rewriteHref(href);
			const external = /^(https?:)/i.test(url);
			return `<a href="${url}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`;
		});
		html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
		return html;
	}

	function headingLevel(line) {
		const match = /^(#{1,4}) (.+)$/.exec(line);
		return match ? { level: match[1].length, text: match[2] } : null;
	}

	function listMatch(line) {
		const match = /^( {0,6})([-*]|\d+\.) (.+)$/.exec(line);
		if (!match) return null;
		return {
			indent: match[1].length,
			ordered: /^\d+\.$/.test(match[2]),
			text: match[3]
		};
	}

	function renderMarkdown(markdown) {
		const lines = markdown.replace(/\r\n/g, '\n').split('\n');
		const usedSlugs = new Map();
		const html = [];
		let paragraph = [];
		let quote = [];
		const listStack = [];

		const uniqueSlug = (text) => {
			const base = slugify(text) || 'section';
			const count = usedSlugs.get(base) || 0;
			usedSlugs.set(base, count + 1);
			return count === 0 ? base : `${base}-${count}`;
		};

		const flushParagraph = () => {
			if (paragraph.length === 0) return;
			html.push(`<p>${renderInline(paragraph.join(' '))}</p>`);
			paragraph = [];
		};

		const flushQuote = () => {
			if (quote.length === 0) return;
			html.push(`<blockquote><p>${renderInline(quote.join(' '))}</p></blockquote>`);
			quote = [];
		};

		const closeListsTo = (indent) => {
			while (listStack.length > 0 && listStack[listStack.length - 1].indent >= indent) {
				html.push(listStack.pop().ordered ? '</ol>' : '</ul>');
			}
		};

		const closeAllLists = () => closeListsTo(0);

		for (const rawLine of lines) {
			const line = rawLine.replace(/\t/g, '  ');
			const heading = headingLevel(line);
			const item = listMatch(line);
			const image = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(line.trim());

			if (heading) {
				flushParagraph();
				flushQuote();
				closeAllLists();
				const id = uniqueSlug(heading.text);
				html.push(`<h${heading.level} id="${id}">${renderInline(heading.text)}</h${heading.level}>`);
				continue;
			}

			if (line.trim() === '---') {
				flushParagraph();
				flushQuote();
				closeAllLists();
				html.push('<hr>');
				continue;
			}

			if (image) {
				flushParagraph();
				flushQuote();
				closeAllLists();
				html.push(`<figure><img src="${escapeHtml(image[2])}" alt="${escapeHtml(image[1])}"><figcaption>${escapeHtml(image[1])}</figcaption></figure>`);
				continue;
			}

			if (line.startsWith('> ')) {
				flushParagraph();
				closeAllLists();
				quote.push(line.slice(2));
				continue;
			}

			if (item) {
				flushParagraph();
				flushQuote();
				const current = listStack[listStack.length - 1];
				if (!current || item.indent > current.indent) {
					html.push(item.ordered ? '<ol>' : '<ul>');
					listStack.push({ indent: item.indent, ordered: item.ordered });
				} else {
					closeListsTo(item.indent + 1);
					const open = listStack[listStack.length - 1];
					if (!open || open.indent !== item.indent || open.ordered !== item.ordered) {
						if (open && open.indent === item.indent) {
							html.push(open.ordered ? '</ol>' : '</ul>');
							listStack.pop();
						}
						html.push(item.ordered ? '<ol>' : '<ul>');
						listStack.push({ indent: item.indent, ordered: item.ordered });
					}
				}
				html.push(`<li>${renderInline(item.text)}</li>`);
				continue;
			}

			if (line.trim() === '') {
				flushParagraph();
				flushQuote();
				closeAllLists();
				continue;
			}

			flushQuote();
			closeAllLists();
			paragraph.push(line.trim());
		}

		flushParagraph();
		flushQuote();
		closeAllLists();
		return html.join('\n');
	}

	function scrollToHash() {
		const id = decodeURIComponent(location.hash.replace(/^#/, ''));
		if (!id) return;
		document.getElementById(id)?.scrollIntoView();
	}

	async function loadGuide() {
		const candidates = ['USER_GUIDE.md', '../../USER_GUIDE.md'];
		let markdown = '';
		for (const path of candidates) {
			try {
				const response = await fetch(path);
				if (!response.ok) continue;
				markdown = await response.text();
				break;
			} catch {
				// Try the next location so the page can be previewed from source or dist.
			}
		}
		if (!markdown) {
			contentEl.innerHTML = '<p class="help-error">The user guide could not be loaded.</p>';
			return;
		}
		contentEl.innerHTML = renderMarkdown(markdown);
		for (const img of contentEl.querySelectorAll('img')) {
			img.addEventListener('error', () => {
				const src = img.getAttribute('src');
				if (src?.startsWith('screenshots/')) img.src = `../../${src}`;
			}, { once: true });
		}
		scrollToHash();
	}

	window.addEventListener('hashchange', scrollToHash);
	void loadGuide();
})();
