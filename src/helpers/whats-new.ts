import { WHATS_NEW_SEEN_VERSION_STORAGE_KEY } from './constants.js';

interface WhatsNewSection {
	intro: string[];
	groups: { heading: string; items: string[] }[];
}

function stripInlineMarkdown(text: string): string {
	return text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim();
}

export function parseChangelogSection(markdown: string, version: string): WhatsNewSection | null {
	const text = markdown.replace(/\r\n/g, '\n');
	const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const heading = new RegExp(`^## \\[${escaped}\\][^\\n]*\\n`, 'm');
	const match = heading.exec(text);
	if (!match) return null;

	const rest = text.slice(match.index + match[0].length);
	const nextHeading = rest.search(/^## /m);
	const body = (nextHeading === -1 ? rest : rest.slice(0, nextHeading)).trim();
	if (!body) return null;

	const section: WhatsNewSection = { intro: [], groups: [] };
	let currentGroup: { heading: string; items: string[] } | null = null;

	for (const rawLine of body.split('\n')) {
		const line = rawLine.trim();
		if (!line) continue;
		const groupMatch = /^###\s+(.+)$/.exec(line);
		if (groupMatch) {
			currentGroup = { heading: stripInlineMarkdown(groupMatch[1]), items: [] };
			section.groups.push(currentGroup);
			continue;
		}
		const itemMatch = /^[-*]\s+(.+)$/.exec(line);
		if (itemMatch) {
			const item = stripInlineMarkdown(itemMatch[1]);
			if (currentGroup) currentGroup.items.push(item);
			else section.intro.push(item);
			continue;
		}
		section.intro.push(stripInlineMarkdown(line));
	}

	if (section.intro.length === 0 && section.groups.every((group) => group.items.length === 0)) {
		return null;
	}
	return section;
}

function renderWhatsNewBody(container: HTMLElement, version: string, section: WhatsNewSection | null): void {
	container.replaceChildren();
	if (!section) {
		const fallback = document.createElement('p');
		fallback.textContent = `Cash Manager was updated to ${version}.`;
		container.appendChild(fallback);
		return;
	}

	for (const paragraph of section.intro) {
		const p = document.createElement('p');
		p.textContent = paragraph;
		container.appendChild(p);
	}

	for (const group of section.groups) {
		if (group.items.length === 0) continue;
		const heading = document.createElement('h2');
		heading.className = 'whats-new-heading';
		heading.textContent = group.heading;
		container.appendChild(heading);
		const list = document.createElement('ul');
		list.className = 'consent-list';
		for (const item of group.items) {
			const li = document.createElement('li');
			li.textContent = item;
			list.appendChild(li);
		}
		container.appendChild(list);
	}
}

async function getSeenVersion(): Promise<string | null> {
	const result = await chrome.storage.local.get(WHATS_NEW_SEEN_VERSION_STORAGE_KEY);
	const value = result[WHATS_NEW_SEEN_VERSION_STORAGE_KEY];
	return typeof value === 'string' && value ? value : null;
}

async function markSeen(version: string): Promise<void> {
	await chrome.storage.local.set({ [WHATS_NEW_SEEN_VERSION_STORAGE_KEY]: version });
}

async function loadChangelog(): Promise<string> {
	const response = await fetch(chrome.runtime.getURL('CHANGELOG.md'));
	if (!response.ok) throw new Error('Failed to load changelog');
	return response.text();
}

export async function maybeShowWhatsNew(): Promise<void> {
	const version = chrome.runtime.getManifest().version;
	if ((await getSeenVersion()) === version) return;
	if (document.querySelector('dialog[open]')) return;

	const dialog = document.getElementById('whats-new-dialog') as HTMLDialogElement | null;
	const titleEl = document.getElementById('whats-new-dialog-title');
	const bodyEl = document.getElementById('whats-new-dialog-body');
	if (!dialog || !titleEl || !bodyEl) return;

	let markdown: string;
	try {
		markdown = await loadChangelog();
	} catch {
		return;
	}
	const section = parseChangelogSection(markdown, version);

	titleEl.textContent = `What's new in ${version}`;
	renderWhatsNewBody(bodyEl, version, section);
	dialog.returnValue = '';

	await new Promise<void>((resolve) => {
		dialog.addEventListener(
			'close',
			() => {
				dialog.returnValue = '';
				resolve();
			},
			{ once: true }
		);
		dialog.showModal();
	});

	await markSeen(version);
}
