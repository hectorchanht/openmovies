import { describe, expect, it } from 'vitest';
import { isRemovedTitle } from './removed';

describe('isRemovedTitle', () => {
	it('blocks the DMCA-complained title 1422041', () => {
		expect(isRemovedTitle(1422041)).toBe(true);
	});

	it('does not block other titles', () => {
		expect(isRemovedTitle(577922)).toBe(false);
		expect(isRemovedTitle(0)).toBe(false);
	});
});
