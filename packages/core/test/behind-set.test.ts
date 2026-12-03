import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FigmaModel } from '@vertekum/ext-export-figma';
import { expect, test } from 'vitest';
import { apply } from '../src/apply';
import { diff, hostDrift } from '../src/diff';
import { FakeHost } from '../src/fake-host';
import { readModel } from '../src/model';
import { plan } from '../src/plan';
import { styleForm } from '../src/style-form';
import { appliedForm } from '../src/types';

/**
 * A model whose modifiers keep their overrides behind the set (`draft.07`): the set's variable
 * stays, aliased per composition into hidden copies in `<modifier>/<composition>` — so the same
 * name lives in two collections, and every reference says which one it means.
 */
async function fixture(): Promise<FigmaModel> {
  const read = await readModel(
    readFileSync(
      join(import.meta.dirname, 'fixtures/behind-set.model.json'),
      'utf8',
    ),
  );
  if ('issues' in read) throw new Error(JSON.stringify(read.issues));
  return read.model;
}

async function applied(model: FigmaModel): Promise<FakeHost> {
  const host = new FakeHost();
  const report = await apply(
    plan(model, diff(model, await host.snapshot()), undefined),
    host,
  );
  expect(report.failed).toEqual([]);
  return host;
}

const variable = (host: FakeHost, collection: string, name: string) =>
  host.collections.get(collection)?.variables.find((v) => v.name === name);

test('an alias reaches the collection it names, though the name lives in two', async () => {
  const m = await fixture();
  const host = await applied(m);
  // theme/heading/family (brand-a) → version/brand-a → (v1) sub-theme/brand-a → core.
  expect(variable(host, 'theme', 'heading/family')?.alias?.['brand-a']).toEqual(
    { collection: 'version/brand-a', name: 'heading/family' },
  );
  expect(variable(host, 'version/brand-a', 'heading/family')?.alias).toEqual({
    v1: { collection: 'sub-theme/brand-a', name: 'heading/family' },
  });
  expect(
    variable(host, 'sub-theme/brand-a', 'heading/family')?.alias?.standard,
  ).toEqual({ collection: 'core', name: 'font/sans' });
});

test('copies are written hidden from publishing; set variables are not', async () => {
  const host = await applied(await fixture());
  expect(
    variable(host, 'sub-theme/brand-b', 'accent')?.hiddenFromPublishing,
  ).toBe(true);
  expect(variable(host, 'theme', 'accent')?.hiddenFromPublishing).toBe(false);
});

test('re-dropping the same model has nothing to apply', async () => {
  const m = await fixture();
  const host = await applied(m);
  const again = diff(m, await host.snapshot());
  expect(again.counts).toMatchObject({ add: 0, update: 0, drift: 0 });
  expect(plan(m, again, undefined).ops).toEqual([]);
});

test('a style member binds in the collection it names, not another holding the name', async () => {
  const m = await fixture();
  const title = m.styles.find((s) => s.name === 'title');
  if (!title) throw new Error('no title style');
  const form = styleForm(title, m, undefined);
  expect(form.bindings.find((b) => b.property === 'font-family')).toEqual({
    property: 'font-family',
    collection: 'theme',
    variable: 'heading/family',
  });
  expect(form.notes.filter((n) => n.includes('font-family'))).toEqual([]);
});

test('a hand change to hiddenFromPublishing is drift, and the diff names it', async () => {
  const m = await fixture();
  const host = await applied(m);
  const copy = variable(host, 'sub-theme/brand-b', 'accent');
  if (!copy) throw new Error('no copy');
  copy.hiddenFromPublishing = false;
  expect(hostDrift(await host.snapshot()).variables).toContain(
    'sub-theme/brand-b/accent',
  );
  const d = diff(m, await host.snapshot());
  const entry = d.collections
    .find((c) => c.name === 'sub-theme/brand-b')
    ?.variables.find((v) => v.name === 'accent');
  expect(entry?.state).toBe('drift');
  expect(entry?.details).toContain('hidden from publishing');
});

test('a stamp from before draft.07 compares aliases by name, so nothing looks edited', async () => {
  const m = await fixture();
  const host = await applied(m);
  // Rewrite every aliased variable's stamp the way draft.06 wrote it: alias targets by name.
  for (const collection of host.collections.values()) {
    for (const held of collection.variables) {
      if (!held.stamp || !held.alias) continue;
      const names = Object.fromEntries(
        Object.entries(held.alias).map(([mode, ref]) => [mode, ref.name]),
      );
      held.stamp = {
        ...held.stamp,
        modelVersion: 'draft.06',
        applied: appliedForm(
          held.valuesByMode,
          names,
          new Set([
            ...Object.keys(held.valuesByMode),
            ...Object.keys(held.alias),
          ]),
          held.hiddenFromPublishing,
        ),
      };
    }
  }
  expect(hostDrift(await host.snapshot()).count).toBe(0);
  expect(diff(m, await host.snapshot()).counts.drift).toBe(0);
});

test('an alias target binds its own aliases first — never read while it still has a gap', async () => {
  const m = await fixture();
  const ops = plan(m, diff(m, await new FakeHost().snapshot()), undefined).ops;
  const at = (collection: string, name: string) =>
    ops.findIndex(
      (op) =>
        op.op === 'bindAlias' &&
        op.collection === collection &&
        op.name === name,
    );
  const sub = at('sub-theme/brand-a', 'heading/family');
  const version = at('version/brand-a', 'heading/family');
  const theme = at('theme', 'heading/family');
  expect(sub).toBeGreaterThanOrEqual(0);
  expect(sub).toBeLessThan(version);
  expect(version).toBeLessThan(theme);
  // Every bind still happens exactly once.
  expect(ops.filter((op) => op.op === 'bindAlias').length).toBe(
    m.collections
      .flatMap((c) => c.variables)
      .reduce((n, v) => n + Object.keys(v.alias ?? {}).length, 0),
  );
});
