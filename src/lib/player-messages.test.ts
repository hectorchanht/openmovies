import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'vite';
import type { ResumeEntry } from './types';

/**
 * Embed message -> resume point: the only way Continue Watching learns anything.
 * The suite has no DOM, and a server render never sets `bind:this`, so the real
 * Player.svelte is built with two swaps: `frame` is a given iframe, and onMount
 * hands its function to the test. The message handling itself is untouched.
 */
const FRAME = 'let frame: HTMLIFrameElement | undefined = $state();';
const lib = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const stubs: Record<string, string> = {
	svelte: 'export const onMount = (fn) => globalThis.__player.mount = fn;',
	'@dawn-studio/astryx-svelte': 'export const Selector = () => {};',
	'$lib/store.svelte': 'export const store = globalThis.__player.store;',
	'$lib/api': 'export const fetchProviderHealth = async () => null, apiBase = () => "", apiConfigured = () => false;',
	entry: `export { default as Player } from ${JSON.stringify(lib('./components/Player.svelte'))}; export { render } from 'svelte/server';`
};

interface Harness { mount?: () => () => void; store: { personal: { resume: object }; recordResume: ReturnType<typeof vi.fn> } }
const g = globalThis as unknown as { __player: Harness };
let code = '';
let onMessage: (ev: { origin: string; data: unknown }) => void;
let leave: () => void;
let copies = 0;

beforeAll(async () => {
	const out = await build({
		configFile: false,
		envFile: false,
		logLevel: 'silent',
		plugins: [
			{
				name: 'player-harness',
				enforce: 'pre',
				resolveId: (id) => (id in stubs ? `\0stub:${Object.keys(stubs).indexOf(id)}` : id.startsWith('$lib/') ? lib(`./${id.slice(5)}.ts`) : null),
				load: (id) => (id.startsWith('\0stub:') ? Object.values(stubs)[Number(id.slice(6))] : null),
				transform(src, id) {
					if (!id.endsWith('/Player.svelte')) return null;
					if (!src.includes(FRAME)) throw new Error('Player.svelte no longer declares `frame` this way: update this test');
					return src.replace(FRAME, "let frame: { src: string } | undefined = { src: 'https://bingeapi.st/embed/x' };");
				}
			},
			svelte({ configFile: false, compilerOptions: { runes: true } })
		],
		ssr: { noExternal: true },
		build: { ssr: true, write: false, minify: false, rollupOptions: { input: 'entry' } }
	});
	code = (out as { output: { code: string }[] }).output[0].code;
}, 60_000);

async function open(title: object, at: { season?: number; episode?: number } = {}) {
	g.__player = { store: { personal: { resume: {} }, recordResume: vi.fn() } };
	const { Player, render } = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(`${code}\n// copy ${copies++}`).toString('base64')}`);
	void render(Player, { props: { title: { genres: [], rating: 0, name: 'T', art: '', ...title }, ...at } }).body;
	leave = g.__player.mount!();
}
const binge = (event: string, info: unknown, origin = 'https://bingeapi.st') => onMessage({ origin, data: { source: 'bingeapi_player', event, info } });
const saved = () => g.__player.store.recordResume.mock.calls.map(([e]) => e as ResumeEntry);

beforeEach(() => {
	vi.useFakeTimers({ now: 1_000_000 });
	vi.stubGlobal('window', {
		addEventListener: (_: string, fn: typeof onMessage) => void (onMessage = fn),
		removeEventListener: vi.fn()
	});
	vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
	vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
});
afterEach(() => {
	leave();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('Player: messages from the embed', () => {
	it('BingeAPI time + duration become the resume point of that episode', async () => {
		await open({ id: 1399, type: 'tv' }, { season: 2, episode: 5 });
		binge('time', 600); // no duration known yet: progress cannot be computed
		expect(saved()).toEqual([]);
		binge('duration', 3000.7);
		binge('time', 601.9);
		expect(saved()).toEqual([
			{ titleId: 1399, type: 'tv', season: 2, episode: 5, positionSec: 601, durationSec: 3000, updatedAt: 1_000_000 }
		]);
	});

	it('a film is saved without a season or an episode', async () => {
		await open({ id: 27205, type: 'movie' });
		onMessage({ origin: 'https://bingeapi.st', data: { type: 'PLAYER_EVENT', data: { currentTime: 60, duration: 8880 } } });
		expect(saved()).toHaveLength(1);
		expect(saved()[0]).toMatchObject({ titleId: 27205, type: 'movie', positionSec: 60, season: undefined, episode: undefined });
	});

	it('another origin can never write the list', async () => {
		await open({ id: 27205, type: 'movie' });
		for (const origin of ['https://evil.test', 'https://bingeapi.st.evil.test', 'http://bingeapi.st', 'null']) {
			binge('duration', 3000, origin);
			binge('time', 2990, origin);
		}
		expect(saved()).toEqual([]);
	});

	it('saves at most once every 4 seconds', async () => {
		await open({ id: 27205, type: 'movie' });
		binge('duration', 3000);
		for (let t = 100; t < 110; t++) {
			binge('time', t);
			vi.advanceTimersByTime(1000);
		}
		expect(saved().map((e) => e.positionSec)).toEqual([100, 104, 108]);
	});

	it('leaving the page stops listening', async () => {
		await open({ id: 27205, type: 'movie' });
		leave();
		expect(window.removeEventListener).toHaveBeenCalledWith('message', onMessage);
	});
});
