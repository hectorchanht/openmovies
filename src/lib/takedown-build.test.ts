import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { takedownRedirects } from './takedown';

/** The post-build step itself: if it silently writes nothing, a DMCA-reported URL is served again. */
const SCRIPT = fileURLToPath(new URL('../../scripts/takedown-redirects.mjs', import.meta.url));
let out: string;
const run = () => spawnSync(process.execPath, [SCRIPT, out], { encoding: 'utf8' });

beforeEach(() => { out = mkdtempSync(join(tmpdir(), 'om-build-')); });
afterEach(() => rmSync(out, { recursive: true, force: true }));

describe('scripts/takedown-redirects.mjs', () => {
	it('writes every takedown into <out>/_redirects', () => {
		writeFileSync(join(out, 'index.html'), '');
		expect(run().status).toBe(0);
		expect(takedownRedirects()).not.toBe('');
		expect(readFileSync(join(out, '_redirects'), 'utf8')).toBe(takedownRedirects());
	});

	it('keeps rules already there, even without a final newline', () => {
		writeFileSync(join(out, 'index.html'), '');
		writeFileSync(join(out, '_redirects'), '/old /new 301');
		expect(run().status).toBe(0);
		expect(readFileSync(join(out, '_redirects'), 'utf8')).toBe('/old /new 301\n' + takedownRedirects());
	});

	it('fails the build when there is no build to protect', () => {
		const r = run();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('no build at');
	});
});
