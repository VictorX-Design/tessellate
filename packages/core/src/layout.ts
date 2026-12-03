import type {
  FigmaCollection,
  FigmaModel,
  FigmaVariable,
  VariableRef,
} from '@vertekum/ext-export-figma';
import type { PlanPolicy } from './types';

/**
 * How a model collection lands in a host with a known mode capacity — ONE rule shared by diff
 * and plan, so what the plan writes is exactly what the next diff looks for. A collection
 * within capacity lands whole; over it, the `split-collections` fallback lands one
 * single-mode sibling per mode (`color-mode/dark`). Mode names are the model's either way.
 */
export interface Part {
  /** The host collection name. */
  name: string;
  /** The model modes this part holds. */
  modes: string[];
}

export function fit(
  collection: FigmaCollection,
  capacity: number | undefined,
  policy: PlanPolicy,
): { parts: Part[]; note?: string } {
  if (capacity === undefined || collection.modes.length <= capacity) {
    return { parts: [{ name: collection.name, modes: collection.modes }] };
  }
  if (policy.modeFallback === 'fail') {
    throw new Error(
      `collection '${collection.name}' needs ${collection.modes.length} modes; the seat allows ${capacity}`,
    );
  }
  // A merged collection's modes belong to compositions — say which, from `modeSources`.
  const compositions = [
    ...new Set(
      Object.values(collection.modeSources ?? {}).map((s) => s.composition),
    ),
  ];
  const from =
    compositions.length > 0
      ? ` (modes of compositions ${compositions.join(', ')})`
      : '';
  return {
    parts: collection.modes.map((mode) => ({
      name: `${collection.name}/${mode}`,
      modes: [mode],
    })),
    note: `collection '${collection.name}' exceeds the seat's ${capacity} mode(s) — split into ${collection.modes
      .map((m) => `'${collection.name}/${m}'`)
      .join(', ')}${from}`,
  };
}

/** Where an alias target lands in the host: a collection split for the seat holds it in a part. */
export type AliasPlacer = (target: VariableRef, mode: string) => VariableRef;

/**
 * The host address of a model alias target: unchanged, or — when the target's collection is
 * split for the seat — the part holding the aliasing mode, else the first part.
 */
export function aliasPlacer(
  model: FigmaModel,
  capacity: number | undefined,
  policy: PlanPolicy,
): AliasPlacer {
  return (target, mode) => {
    const held = model.collections.find((c) => c.name === target.collection);
    if (!held) return target;
    const { parts } = fit(held, capacity, policy);
    if (parts.length <= 1) return target;
    const part = parts.find((p) => p.modes.includes(mode)) ?? parts[0];
    return part ? { collection: part.name, name: target.name } : target;
  };
}

/** A variable as one part holds it: that part's modes only; an alias wins its mode. */
export function partOf(
  variable: FigmaVariable,
  part: Part,
  place: AliasPlacer = (target) => target,
): {
  valuesByMode: Record<string, unknown>;
  alias: Record<string, VariableRef>;
} {
  const valuesByMode: Record<string, unknown> = {};
  const alias: Record<string, VariableRef> = {};
  for (const mode of part.modes) {
    const target = variable.alias?.[mode];
    if (target !== undefined) {
      alias[mode] = place(target, mode);
      continue;
    }
    if (variable.valuesByMode[mode] !== undefined) {
      valuesByMode[mode] = variable.valuesByMode[mode];
    }
  }
  return { valuesByMode, alias };
}
