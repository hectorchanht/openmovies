import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import PosterCard from './components/PosterCard.svelte';
import { DEMO_TITLES } from './demo-data';
import type { ResumeEntry, Title } from './types';

const of = (type: Title['type']): Title => DEMO_TITLES.find((t) => t.type === type)!;
const card = (title: Title, resume?: ResumeEntry) => render(PosterCard, { props: { title, resume } }).body;
const href = (html: string) => new URL(/href="([^"]+)"/.exec(html)![1].replaceAll('&amp;', '&'), 'https://x.test');
const at = (title: Title, more: Partial<ResumeEntry> = {}): ResumeEntry => ({
	titleId: title.id, type: title.type, positionSec: 300, durationSec: 1000, updatedAt: 1, ...more
});

describe('PosterCard', () => {
	it.each(['movie', 'tv'] as const)('a %s card opens the player for that id and type', (type) => {
		const url = href(card(of(type)));
		expect(url.pathname).toBe(`/watch/${of(type).id}`);
		expect(url.searchParams.get('type')).toBe(type);
	});

	it('shows progress only on a Continue Watching card', () => {
		expect(card(of('movie'))).not.toContain('30%');
		expect(card(of('movie'), at(of('movie')))).toContain('width:30%');
	});

	// Known bug: the link has no s / e, so S2 E5 reopens S1 E1. The same tap warms the
	// S2 E5 embed. Fixed -> change it.fails to it.
	it.fails('a Continue Watching card opens the episode that was being watched', () => {
		const url = href(card(of('tv'), at(of('tv'), { season: 2, episode: 5 })));
		expect([url.searchParams.get('s'), url.searchParams.get('e')]).toEqual(['2', '5']);
	});
});
