import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** deploy.yml is the only route to production: its order and its gates are the safety net. */
const yml = readFileSync('.github/workflows/deploy.yml', 'utf8');
const steps = yml.slice(yml.indexOf('    steps:')).split(/\n(?= {6}- )/).slice(1).map((s) => s + '\n');
const index = (needle: string) => {
	const found = steps.flatMap((s, i) => (s.includes(needle) ? [i] : []));
	expect(found, needle).toHaveLength(1);
	return found[0];
};
const condition = (i: number) => /^ {8}if: (.*)$/m.exec(steps[i])?.[1] ?? '';

const WORKER = 'run: node .github/deploy/deploy-worker.mjs\n';
const PAGES = 'pages deploy "$OUT"';
const LIVE = 'for i in 1 2 3 4 5 6; do node .github/deploy/live-check.mjs';
const ROLLBACK = '/rollback"';
const TARGET = 'PREV_ID=$id';

describe('deploy.yml', () => {
	it('tests, then builds, then deploys, then checks live, then can roll back', () => {
		const order = ['npm test', 'npm run build', WORKER, TARGET, PAGES, LIVE, ROLLBACK].map(index);
		expect(order).toEqual([...order].sort((a, b) => a - b));
	});

	it('production is main with PROD_DEPLOY on, and every step that touches it asks for that', () => {
		expect(yml).toContain("PROD: ${{ github.ref == 'refs/heads/main' && vars.PROD_DEPLOY == 'on' }}");
		for (const s of [WORKER, TARGET, PAGES, LIVE, ROLLBACK]) expect(condition(index(s)), s).toContain("env.PROD == 'true'");
	});

	it('only the rollback runs after a failure, and no step may fail quietly', () => {
		expect(condition(index(ROLLBACK))).toContain('failure()');
		expect(steps.filter((_, i) => /failure\(\)|always\(\)/.test(condition(i)))).toHaveLength(1);
		expect(yml).not.toContain('continue-on-error');
	});
});
