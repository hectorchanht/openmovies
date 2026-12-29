// Drift guard (sweep 2026-12-29): what the README and config claim must match the code.
// `it.fails` = known drift, still open. When you fix one, that test turns red:
// change `it.fails` to `it` in the same commit, and it guards the fix from then on.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

const source = (readdirSync(join(ROOT, 'src'), { recursive: true }) as string[])
	.filter((f) => /\.(ts|svelte)$/.test(f) && !f.endsWith('.test.ts'))
	.map((f) => read(join('src', f)))
	.join('\n');

describe('README claims', () => {
	const readme = read('README.en.md');

	it('every path in the README exists', () => {
		const paths = [...readme.matchAll(/`((?:src|worker|scripts|\.github)\/[\w./-]*)`/g)].map((m) => m[1]);
		expect(paths.length).toBeGreaterThan(5);
		expect(paths.filter((p) => !existsSync(join(ROOT, p)))).toEqual([]);
	});

	it('every npm script in the README exists', () => {
		const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
		const used = [...readme.matchAll(/npm run ([\w:]+)/g)].map((m) => m[1]);
		expect(used.length).toBeGreaterThan(0);
		expect(used.filter((s) => !scripts[s])).toEqual([]);
	});

	// PUBLIC_OPENSUBTITLES_API_KEY: Player.svelte calls searchSubtitles() without a key.
	it.fails('every PUBLIC_* variable in the README is read by the app', () => {
		const vars = [...new Set(readme.match(/PUBLIC_[A-Z_]+/g))];
		expect(vars.filter((v) => !new RegExp(`env\\??\\.${v}\\b`).test(source))).toEqual([]);
	});
});

describe('deploy config', () => {
	// The 2026-11-18 incident again: scripts/deploy-web.py sets both variables and
	// aborts without them, but the push-to-deploy workflow that replaced it does not.
	it.fails('the CI build gets the API origin and the TMDB key', () => {
		const workflow = read('.github/workflows/deploy.yml');
		expect(['PUBLIC_API_BASE', 'PUBLIC_TMDB_API_KEY'].filter((v) => !workflow.includes(v))).toEqual([]);
	});
});

describe('platform-stores.json', () => {
	it.fails('declares every versioned localStorage key', () => {
		const declared = read('platform-stores.json');
		const keys = [...source.matchAll(/KEY = '([\w:-]+)'/g)].map((m) => m[1]);
		expect(keys.length).toBeGreaterThan(3);
		expect(keys.filter((k) => !declared.includes(`"${k}"`))).toEqual([]);
	});
});
