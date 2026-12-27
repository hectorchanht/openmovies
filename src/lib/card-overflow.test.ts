// card-overflow-openmovies-2026-12-27 (canon conv-684, No Stretch): the official address is one
// unbroken 25-letter word at 22px, wider than its card on a 320px phone. Fails if the address on
// /gateway loses its break points or the fallback that lets any longer address wrap.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { render } from 'svelte/server';
import Gateway from '../routes/gateway/+page.svelte';
import { OFFICIAL_HOMES } from './checker';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');

describe('/gateway address card at 320px', () => {
	const home = render(Gateway).body.match(/<p class="home[^"]*">([\s\S]*?)<\/p>/)?.[1] ?? '';

	it('offers a line break after every dot, and still reads as the exact address', () => {
		expect(home.match(/\.<wbr\s*\/?>/g)).toHaveLength(OFFICIAL_HOMES[0].split('.').length - 1);
		expect(home.replace(/<!--[\s\S]*?-->|<[^>]+>/g, '')).toBe(OFFICIAL_HOMES[0]);
	});

	it('wraps a label that is itself wider than the card', () => {
		const css = readFileSync(join(ROOT, 'src/routes/gateway/+page.svelte'), 'utf8');
		expect(css).toMatch(/\.home \{[^}]*overflow-wrap: anywhere/);
	});
});
