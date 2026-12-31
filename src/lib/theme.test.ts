// dawn-defaults-openmovies-2026-12-31 (canon conv-742): light and dark, dark first, a saved choice wins,
// text >= 4.5:1 in both, no pure white. Fails if a theme, the head script or a mapping is lost.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { handle } from '../hooks.server';
import { THEME } from './theme';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const block = (selector: string) => {
	const css = read('tokens.css');
	const body = css.slice(css.indexOf(`${selector} {`)).match(/\{([\s\S]*?)\}/)![1];
	return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
};
const dark = block(':root, .on-art');
const light = block(":root[data-theme='light']");
const luminance = (hex: string) => {
	const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
};

/** The served shell, through the real SvelteKit hook. */
const shell = async () => {
	let html = '';
	await handle({
		event: {},
		resolve: async (_e: unknown, o: { transformPageChunk: (i: { html: string; done: boolean }) => string }) => {
			html = o.transformPageChunk({ html: read('app.html'), done: true });
			return new Response(html);
		}
	} as never);
	return html;
};
/** Runs the shell's head script against a stub page. */
const open = async (saved: string | null) => {
	const script = (await shell()).match(/<script>([\s\S]*?)<\/script>/)![1];
	const html = { theme: '', style: { colorScheme: '' }, setAttribute(_: string, v: string) { this.theme = v; } };
	const meta = { content: '', setAttribute(_: string, v: string) { this.content = v; } };
	new Function('document', 'localStorage', 'window', script)(
		{ documentElement: html, querySelector: () => meta },
		{ getItem: (k: string) => (k === THEME.storageKey ? saved : null) },
		{ matchMedia: () => ({ matches: true }) }
	);
	return { theme: html.theme, scheme: html.style.colorScheme, bar: meta.content };
};

describe.each([['dark', dark], ['light', { ...dark, ...light }]])('%s theme', (_name, t) => {
	const pairs = [
		...['--text', '--muted', '--accent-soft', '--good', '--bad'].flatMap((fg) => ['--bg', '--surface', '--surface-2'].map((bg) => [fg, bg])),
		['--on-accent', '--accent'], ['--on-good', '--good'], ['--on-bad', '--bad'], ['--accent-soft', '--accent-tint']
	];
	it.each(pairs)('%s on %s is at least 4.5:1', (fg, bg) => {
		expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
	});
});

describe('light theme values', () => {
	it('sets every colour the dark theme has, except the scrim over artwork', () => {
		expect(Object.keys(light)).toEqual(Object.keys(dark).filter((k) => k !== '--scrim'));
	});
	it('never uses pure white', () => {
		expect(read('tokens.css')).not.toMatch(/#fff(fff)?\b/i);
	});
});

describe('the shell sets the theme before the first paint', () => {
	it('opens dark the first time', async () => {
		expect(await open(null)).toEqual({ theme: 'dark', scheme: 'dark', bar: dark['--bg'] });
	});
	it('a saved light choice wins', async () => {
		expect(await open('light')).toEqual({ theme: 'light', scheme: 'light', bar: light['--bg'] });
	});
	it('carries the token values and no leftover placeholder', async () => {
		const html = await shell();
		expect(html).toContain(`--bg: ${light['--bg']}`);
		expect(html).not.toContain('%openmovies.theme%');
	});
});

describe('the app follows the theme', () => {
	it('Astryx tokens hold no colour of their own', () => {
		expect(read('astryx-scope.css').replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
	});
	it('the Astryx scope is not pinned to one mode', () => {
		expect(read('routes/+layout.svelte')).not.toMatch(/<Theme mode="/);
	});
});
