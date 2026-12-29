import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { warmEmbed } from './flight';

/** A warm-up frame autoplays offscreen: one left behind would play sound with nothing to stop it. */
const page = () => {
	const live: { src: string }[] = [];
	const doc = {
		createElement: () => {
			const f = { src: '', style: { cssText: '' }, setAttribute() {}, remove: () => void live.splice(live.indexOf(f), 1) };
			return f;
		},
		body: { appendChild: (f: { src: string }) => void live.push(f) }
	};
	return { live, warm: (url: string) => warmEmbed(url, doc as unknown as Parameters<typeof warmEmbed>[1]) };
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); });

describe('warmEmbed lifecycle', () => {
	it('a second tap replaces the first frame and gets its own full 20 s', () => {
		const { live, warm } = page();
		warm('a');
		vi.advanceTimersByTime(15_000);
		warm('b');
		expect(live.map((f) => f.src)).toEqual(['b']);
		vi.advanceTimersByTime(19_999);
		expect(live).toHaveLength(1);
		vi.advanceTimersByTime(1);
		expect(live).toHaveLength(0);
	});

	it('without a document it does nothing', () => {
		expect(() => warmEmbed('a', null)).not.toThrow();
	});
});
