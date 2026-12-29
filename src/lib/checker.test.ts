import { describe, expect, it } from 'vitest';
import { checkDomain } from './checker';

/** The gateway page's "is this site really us?" answer. A wrong "official" sends people to a phishing site. */
describe('checkDomain: addresses that only look like ours', () => {
	it.each([
		'openmovies.dawnstudio.app.evil.example',
		'https://evil.example/openmovies.dawnstudio.app',
		'https://evil.example/?u=https://openmovies.dawnstudio.app',
		'evildawnstudio.app',
		'dawnstudio.app.evil.example',
		'https://openmovies.dawnstudio.app@evil.example/'
	])('%s is not ours', (url) => {
		expect(['lookalike', 'unknown']).toContain(checkDomain(url).kind);
	});

	it('a port, a path or capitals do not hide the real home', () => {
		for (const url of ['HTTPS://OpenMovies.DawnStudio.app/', 'openmovies.dawnstudio.app:443/watch/1', '  openmovies.dawnstudio.app?x=1 '])
			expect(checkDomain(url).kind).toBe('official');
	});

	it('an empty box asks for a domain', () => {
		expect(checkDomain('  ').message).toBe('Enter a domain to check it.');
	});
});
