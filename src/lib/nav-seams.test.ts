// conv-763 — the top bar leaves with the scroll and comes back on any scroll up. Fails if the
// bar is pinned again, loses the shared binding, or the shared package changes its behaviour.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createNavMachine } from '@dawn-studio/scroll-reveal-nav';

const nav = readFileSync(fileURLToPath(new URL('./components/Nav.svelte', import.meta.url)), 'utf8');
const topbarRules = [...nav.matchAll(/\.topbar\s*\{([^}]*)\}/g)].map((m) => m[1]).join(';');

describe('top bar seams (conv-763)', () => {
	it('is bound to the shared scroll nav, with its stylesheet', () => {
		expect(nav).toMatch(/<header class="topbar scroll-reveal-nav" \{@attach \(bar\) => scrollRevealNav\(bar\)\.destroy\}>/);
		expect(nav).toContain("import '@dawn-studio/scroll-reveal-nav/nav.css'");
	});

	it('never pins itself', () => {
		expect(topbarRules).not.toBe('');
		expect(topbarRules).not.toMatch(/position\s*:/);
	});

	it('rides out on the way down, returns whole on the way up, docks at the top', () => {
		const m = createNavMachine({ height: 69 });
		expect(m.scrollTo(600).mode).toBe('docked');
		expect(m.scrollTo(560)).toEqual({ mode: 'floating', translateY: 0 });
		expect(m.scrollTo(590)).toEqual({ mode: 'floating', translateY: -30 });
		expect(m.scrollTo(700).mode).toBe('docked');
		m.scrollTo(600);
		expect(m.scrollTo(0).mode).toBe('docked');
	});
});
