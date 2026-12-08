import type { FigmaModel, FigmaStyle } from '@vertekum/ext-export-figma';
import { expect, test } from 'vitest';
import { apply } from '../src/apply';
import { diff } from '../src/diff';
import { effectForm, srgb } from '../src/effect-form';
import { FakeHost } from '../src/fake-host';
import { plan } from '../src/plan';

// The shape @vertekum/ext-export-figma emits for a two-layer DTCG shadow
// (elevation/shadow/overlay): one flat member per layer, colour still in the author's space.
const overlay = {
  kind: 'effect',
  name: 'elevation/shadow/overlay',
  properties: [
    {
      property: '0/color',
      value: { colorSpace: 'oklch', components: [0.27, 0, 0], alpha: 0.15 },
    },
    { property: '0/offsetX', value: '0px' },
    { property: '0/offsetY', value: '8px' },
    { property: '0/blur', value: '12px' },
    { property: '0/spread', value: '0px' },
    {
      property: '1/color',
      value: { colorSpace: 'oklch', components: [0.27, 0, 0], alpha: 0.31 },
    },
    { property: '1/offsetX', value: '0px' },
    { property: '1/offsetY', value: '0px' },
    { property: '1/blur', value: '1px' },
    { property: '1/spread', value: '0px' },
  ],
} as unknown as FigmaStyle;

test('oklch converts to sRGB as culori does, and clamps into gamut', () => {
  // Expected values from culori 4 (`converter('rgb')`), which the exporter uses for variables.
  const grey = srgb({
    colorSpace: 'oklch',
    components: [0.27, 0, 0],
    alpha: 0.25,
  });
  expect(grey?.r).toBeCloseTo(0.150332, 5);
  expect(grey?.g).toBeCloseTo(0.150332, 5);
  expect(grey?.b).toBeCloseTo(0.150332, 5);
  expect(grey?.a).toBe(0.25);

  const warm = srgb({
    colorSpace: 'oklch',
    components: [0.7, 0.15, 30],
    alpha: 0.5,
  });
  expect(warm?.r).toBeCloseTo(0.928598, 5);
  expect(warm?.g).toBeCloseTo(0.463193, 5);
  expect(warm?.b).toBeCloseTo(0.394251, 5);

  // culori gives r = -0.1529 here: out of sRGB gamut, so a host gets 0.
  const teal = srgb({
    colorSpace: 'oklch',
    components: [0.5, 0.1, 200],
    alpha: 1,
  });
  expect(teal?.r).toBe(0);
  expect(teal?.g).toBeCloseTo(0.453039, 5);
  expect(teal?.b).toBeCloseTo(0.476874, 5);

  expect(
    srgb({ colorSpace: 'srgb', components: [1, 0.5, 0], alpha: 1 }),
  ).toEqual({
    r: 1,
    g: 0.5,
    b: 0,
    a: 1,
  });
  expect(
    srgb({ colorSpace: 'display-p3', components: [1, 0, 0] }),
  ).toBeUndefined();
});

test('a shadow becomes its layers, in model order', () => {
  const form = effectForm(overlay);
  expect(form.notes).toEqual([]);
  expect(form.layers.map(({ color, ...rest }) => rest)).toEqual([
    { kind: 'drop', offsetX: 0, offsetY: 8, blur: 12, spread: 0 },
    { kind: 'drop', offsetX: 0, offsetY: 0, blur: 1, spread: 0 },
  ]);
  expect(form.layers.map((l) => l.color.a)).toEqual([0.15, 0.31]);
});

test('an inset layer is an inner shadow', () => {
  const inset = {
    ...overlay,
    properties: [
      ...overlay.properties.slice(0, 5),
      { property: '0/inset', value: true },
    ],
  } as unknown as FigmaStyle;
  expect(effectForm(inset).layers[0]?.kind).toBe('inner');
});

test('a style it cannot read is not half-applied: notes, no layers', () => {
  const rem = {
    ...overlay,
    properties: overlay.properties.map((p) =>
      p.property === '1/blur' ? { property: '1/blur', value: '0.5rem' } : p,
    ),
  } as unknown as FigmaStyle;
  const form = effectForm(rem);
  expect(form.layers).toEqual([]);
  expect(form.notes).toEqual([
    "style 'elevation/shadow/overlay' layer 1: blur is not a px length (0.5rem)",
  ]);
});

test('effect styles plan, apply, and re-diff as a no-op', async () => {
  const model = {
    version: 'draft.07',
    source: {},
    collections: [],
    styles: [overlay],
  } as unknown as FigmaModel;
  const host = new FakeHost();

  const first = diff(model, await host.snapshot());
  expect(first.styles).toEqual([
    { name: 'elevation/shadow/overlay', kind: 'effect', state: 'add' },
  ]);
  const p = plan(model, first, host.modeCapacity());
  expect(p.notes.some((n) => n.includes('not applied'))).toBe(false);
  expect(p.ops.map((op) => op.op)).toEqual(['upsertEffectStyle']);

  const report = await apply(p, host);
  expect(report.failed).toEqual([]);
  expect(host.styles.get('elevation/shadow/overlay')?.kind).toBe('effect');

  // Idempotence: the stamp is what diff compares, so the second import has nothing to do.
  const second = diff(model, await host.snapshot());
  expect(second.counts.add).toBe(0);
  expect(second.counts.update).toBe(0);
  expect(plan(model, second, host.modeCapacity()).ops).toEqual([]);
});
