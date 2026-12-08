import type { FigmaModel } from '@vertekum/ext-export-figma';
import { expect, test } from 'vitest';
import { apply } from '../src/apply';
import { diff } from '../src/diff';
import { FakeHost } from '../src/fake-host';
import { readModel } from '../src/model';
import { plan } from '../src/plan';
import { renames } from '../src/rename';

/**
 * A model built from one composition names its copies collections without the composition
 * (`sub-theme`, not `sub-theme/acme`). A file applied from the older naming renames them IN
 * PLACE: identity kept, so aliases and frames' mode choices stay; nothing retires.
 */
const rgb = (n: number) => ({ r: n, g: n, b: n, a: 1 });

function model(qualified: boolean, composition = 'acme'): FigmaModel {
  const name = (m: string) => (qualified ? `${m}/${composition}` : m);
  const sourced = (modes: string[]) =>
    Object.fromEntries(
      modes.map((mode) => [mode, { composition, context: mode }]),
    );
  const m = {
    version: 'draft.07',
    source: {
      target: 'figma-acme',
      compositions: [composition],
      generator: '@vertekum/ext-export-figma',
      notices: [],
    },
    collections: [
      {
        name: 'core',
        modes: ['default'],
        variables: [
          {
            name: 'brand',
            type: 'COLOR',
            valuesByMode: { default: rgb(0.2) },
            alias: {
              default: { collection: name('version'), name: 'core/brand' },
            },
          },
        ],
      },
      {
        name: 'theme',
        modes: ['default'],
        variables: [
          {
            name: 'surface',
            type: 'COLOR',
            valuesByMode: { default: rgb(0.8) },
            alias: {
              default: { collection: name('sub-theme'), name: 'surface' },
            },
          },
        ],
      },
      {
        name: name('sub-theme'),
        modes: ['standard', 'promo'],
        modeSources: sourced(['standard', 'promo']),
        variables: [
          {
            name: 'surface',
            type: 'COLOR',
            valuesByMode: { standard: rgb(0.8), promo: rgb(0.1) },
            hiddenFromPublishing: true,
          },
        ],
      },
      {
        name: name('version'),
        modes: ['v1', 'v2'],
        modeSources: sourced(['v1', 'v2']),
        variables: [
          {
            name: 'core/brand',
            type: 'COLOR',
            valuesByMode: { v1: rgb(0.2), v2: rgb(0.4) },
            hiddenFromPublishing: true,
          },
        ],
      },
    ],
    styles: [],
  };
  for (const collection of m.collections) {
    for (const variable of collection.variables) {
      Object.assign(variable, { scopes: [], codeSyntax: {} });
    }
  }
  return m as unknown as FigmaModel;
}

async function applied(m: FigmaModel, host = new FakeHost()) {
  const diffed = diff(m, await host.snapshot());
  const planned = plan(m, diffed, undefined);
  const report = await apply(planned, host);
  expect(report.failed).toEqual([]);
  return { host, diffed, planned, report };
}

test('the hand-written models are valid draft.07 models', async () => {
  for (const qualified of [true, false]) {
    const read = await readModel(JSON.stringify(model(qualified)));
    expect('issues' in read ? read.issues : []).toEqual([]);
  }
});

test('a file applied with the suffix renames in place: aliases and frame modes stay, nothing retires', async () => {
  const { host } = await applied(model(true));
  const before = host.collections.get('sub-theme/acme');
  host.setFrameMode('hero', 'sub-theme/acme', 'promo');
  host.setFrameMode('hero', 'version/acme', 'v2');
  host.setFrameMode('card', 'version/acme', 'v2');

  const { diffed, planned, report } = await applied(model(false), host);
  expect(diffed.renames).toEqual([
    { from: 'sub-theme/acme', to: 'sub-theme' },
    { from: 'version/acme', to: 'version' },
  ]);
  expect(planned.ops.slice(0, 2).map((op) => op.op)).toEqual([
    'renameCollection',
    'renameCollection',
  ]);
  expect(planned.ops.some((op) => op.op.startsWith('remove'))).toBe(false);
  expect(report.renamed).toEqual(diffed.renames);
  expect(report.removed).toEqual([]);

  expect([...host.collections.keys()].sort()).toEqual([
    'core',
    'sub-theme',
    'theme',
    'version',
  ]);
  // The same collection, renamed — not a new one.
  expect(host.collections.get('sub-theme')).toBe(before);
  expect(host.collections.get('theme')?.variables[0]?.alias?.default).toEqual({
    collection: 'sub-theme',
    name: 'surface',
  });
  expect(host.frameModes.get('hero')).toEqual({
    collection: 'version',
    mode: 'v2',
  });
  expect(host.frameModes.get('card')).toEqual({
    collection: 'version',
    mode: 'v2',
  });
});

test('after the rename, re-applying has nothing to do', async () => {
  const { host } = await applied(model(true));
  await applied(model(false), host);
  const again = diff(model(false), await host.snapshot());
  expect(again.renames).toEqual([]);
  expect(again.counts).toMatchObject({
    add: 0,
    update: 0,
    drift: 0,
    remove: 0,
  });
  expect(plan(model(false), again, undefined).ops).toEqual([]);
});

test('the rename diffs as stamp refreshes, never as host edits', async () => {
  const { host } = await applied(model(true));
  const diffed = diff(model(false), await host.snapshot());
  expect(diffed.counts.drift).toBe(0);
  expect(diffed.counts.add).toBe(0);
  const details = diffed.collections.flatMap((c) =>
    c.variables
      .filter((v) => v.state !== 'unchanged')
      .flatMap((v) => v.details),
  );
  expect(new Set(details)).toEqual(
    new Set(['collection renamed — stamp refresh only']),
  );
});

test('no rename when the host already holds the bare name', async () => {
  const { host } = await applied(model(true));
  await host.ensureCollection('sub-theme');
  expect(renames(model(false), await host.snapshot(), undefined)).toEqual([
    { from: 'version/acme', to: 'version' },
  ]);
});

test('no rename from another composition’s collection', async () => {
  const { host } = await applied(model(true, 'other'));
  expect(renames(model(false), await host.snapshot(), undefined)).toEqual([]);
});

test('no rename of a collection tessellate didn’t make', async () => {
  const host = new FakeHost();
  await host.ensureCollection('sub-theme/acme');
  await host.ensureMode('sub-theme/acme', 'standard');
  await host.upsertVariable('sub-theme/acme', {
    name: 'surface',
    type: 'COLOR',
    valuesByMode: { standard: rgb(0.5) },
    stamp: undefined as never,
  });
  const snapshot = await host.snapshot();
  for (const c of snapshot.collections) {
    for (const v of c.variables) delete v.stamp;
  }
  expect(renames(model(false), snapshot, undefined)).toEqual([]);
});

test('no rename when the seat splits the collection', async () => {
  const { host } = await applied(model(true));
  expect(renames(model(false), await host.snapshot(), 1)).toEqual([]);
});
