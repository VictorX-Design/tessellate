import type { FigmaType, VariableRef } from '@vertekum/ext-export-figma';
import type { Binding } from './binding';
import type { ShadowLayer } from './effect-form';
import type { CollectionRename } from './rename';
import type { Retirement } from './retire';

/**
 * The host-agnostic vocabulary. Core never imports a host API — each plugin package implements
 * `HostAdapter`, and everything else (diff, plan, apply) is pure and unit-testable.
 */

/** The identity stamp written to every entity tessellate touches (host plugin-data). */
export interface Stamp {
  /** The vertekum token path (slash form) this entity was created from. */
  path: string;
  /** The model CONTRACT version (`draft.NN` / `YYYY.MM`) that applied it — not a content revision. */
  modelVersion: string;
  /** Stable JSON of the values as APPLIED — what makes drift detectable, not name-guessed. */
  applied: string;
}

export interface SnapshotVariable {
  name: string;
  type: FigmaType;
  valuesByMode: Record<string, unknown>;
  /** Per mode, the variable this mode aliases — with its collection. */
  alias?: Record<string, VariableRef>;
  /** Kept out of a published library. */
  hiddenFromPublishing?: boolean;
  /** The host description — its first line carries a deprecation (see `deprecation.ts`). */
  description?: string;
  /** Present when tessellate wrote it before; absent on foreign variables. */
  stamp?: Stamp;
}

export interface SnapshotCollection {
  name: string;
  modes: string[];
  variables: SnapshotVariable[];
}

/** A style member bound to a host variable, addressed by collection — never by name alone. */
export interface StyleBinding {
  property: string;
  collection: string;
  variable: string;
}

export interface SnapshotStyle {
  kind: 'text' | 'effect';
  name: string;
  properties: Array<{ property: string; value: unknown; variable?: string }>;
  /** The members a host holds bound, where it can say. */
  bindings?: StyleBinding[];
  description?: string;
  stamp?: Stamp;
}

export interface HostSnapshot {
  collections: SnapshotCollection[];
  styles: SnapshotStyle[];
}

/** What a host package implements. Write ops are idempotent by (collection, name). */
export interface HostAdapter {
  snapshot(): Promise<HostSnapshot>;
  /** Modes-per-collection the seat allows; undefined = unknown (assume enough). */
  modeCapacity(): number | undefined;
  ensureCollection(name: string): Promise<void>;
  /**
   * Renames a collection in place — its identity (modes, variables, aliases to them, frames'
   * mode choices) stays. A no-op when `from` is gone and `to` exists (already renamed).
   */
  renameCollection(from: string, to: string): Promise<void>;
  ensureMode(collection: string, mode: string): Promise<void>;
  upsertVariable(
    collection: string,
    variable: {
      name: string;
      type: FigmaType;
      valuesByMode: Record<string, unknown>;
      /** The model's deprecation; undefined lifts any the host carries. */
      deprecated?: string;
      /** Kept out of a published library; absent = published (a hidden variable is shown again). */
      hiddenFromPublishing?: true;
      stamp: Stamp;
    },
  ): Promise<void>;
  /** Aliases one mode to `target`, found by collection AND name — never by name alone. */
  bindAlias(
    collection: string,
    name: string,
    mode: string,
    target: VariableRef,
  ): Promise<void>;
  /**
   * Writes the plain values, then binds exactly `bindings` — a bindable member not listed is
   * unbound, so a re-apply leaves the model's bindings and no others.
   */
  upsertTextStyle(style: {
    name: string;
    properties: Array<{ property: string; value: unknown; variable?: string }>;
    bindings: StyleBinding[];
    deprecated?: string;
    stamp: Stamp;
  }): Promise<void>;
  /**
   * Writes an effect style's shadow layers, in order, replacing whatever layers it held — a
   * re-apply leaves the model's layers and no others.
   */
  upsertEffectStyle(style: {
    name: string;
    layers: ShadowLayer[];
    deprecated?: string;
    stamp: Stamp;
  }): Promise<void>;
  /** Moves every layer in this document using style `from` onto `to`; returns how many moved. */
  migrateStyleUsages(from: string, to: string): Promise<number>;
  removeTextStyle(name: string): Promise<void>;
  removeVariable(collection: string, name: string): Promise<void>;
  /** Removes a collection; refuses one that still holds variables. */
  removeCollection(name: string): Promise<void>;
  /** How many layers in this document use each named style. */
  styleUses(names: string[]): Promise<Record<string, number>>;
  /** The artifact this document tracks — document-level storage, shared by collaborators. */
  readBinding(): Promise<Binding | undefined>;
  writeBinding(binding: Binding): Promise<void>;
}

export type VariableState = 'add' | 'update' | 'unchanged' | 'drift' | 'remove';

export interface VariableDiff {
  name: string;
  type: FigmaType;
  state: VariableState;
  /** Human-readable specifics ("mode 'dark' changes", "host edited since last apply"). */
  details: string[];
}

export interface CollectionDiff {
  name: string;
  exists: boolean;
  /** Modes the host is missing. */
  missingModes: string[];
  variables: VariableDiff[];
}

export interface StyleDiff {
  name: string;
  kind: 'text' | 'effect';
  state: VariableState;
  /** `remove`: the model's style that takes this one's usages, when exactly one does. */
  replacement?: string;
}

export interface ModelDiff {
  collections: CollectionDiff[];
  styles: StyleDiff[];
  counts: Record<VariableState, number>;
  /** Everything tessellate made that the model no longer holds (see `retire.ts`). */
  retired: Retirement;
  /** Host collections the model now names differently, renamed in place (see `rename.ts`). */
  renames: CollectionRename[];
}

export type Op =
  | { op: 'renameCollection'; from: string; to: string }
  | { op: 'ensureCollection'; collection: string }
  | { op: 'ensureMode'; collection: string; mode: string }
  | {
      op: 'upsertVariable';
      collection: string;
      name: string;
      type: FigmaType;
      valuesByMode: Record<string, unknown>;
      deprecated?: string;
      hiddenFromPublishing?: true;
      stamp: Stamp;
    }
  | {
      op: 'bindAlias';
      collection: string;
      name: string;
      mode: string;
      target: VariableRef;
    }
  | {
      op: 'upsertTextStyle';
      name: string;
      properties: Array<{
        property: string;
        value: unknown;
        variable?: string;
      }>;
      bindings: StyleBinding[];
      deprecated?: string;
      stamp: Stamp;
    }
  | {
      op: 'upsertEffectStyle';
      name: string;
      layers: ShadowLayer[];
      deprecated?: string;
      stamp: Stamp;
    }
  | { op: 'migrateStyleUsages'; from: string; to: string }
  | { op: 'removeTextStyle'; name: string }
  | { op: 'removeVariable'; collection: string; name: string }
  | { op: 'removeCollection'; collection: string };

export interface Plan {
  ops: Op[];
  /** Anything the plan chose not to do, stated ("collection 'x' exceeds 1 mode — split applied"). */
  notes: string[];
}

export interface PlanPolicy {
  /**
   * `retired`: whatever tessellate made that the model no longer holds is removed — a token
   * removed from the source is removed on purpose. `never` keeps it (and says how much).
   */
  deletes: 'retired' | 'never';
  /** What to do when a collection's modes exceed the seat's capacity. */
  modeFallback: 'split-collections' | 'fail';
}

export const DEFAULT_POLICY: PlanPolicy = {
  deletes: 'retired',
  modeFallback: 'split-collections',
};

/**
 * Numeric normalization: hosts store floats at their own precision (Figma: 32-bit colour
 * components), so a written 0.2627 reads back 0.26269999…. Every comparison rounds numbers
 * to four decimals on BOTH sides — without this, apply → re-diff reports phantom drift.
 */
export function normalizeNumbers(value: unknown): unknown {
  if (typeof value === 'number') return Math.round(value * 10_000) / 10_000;
  if (Array.isArray(value)) return value.map(normalizeNumbers);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, held] of Object.entries(
      value as Record<string, unknown>,
    )) {
      out[key] = normalizeNumbers(held);
    }
    return out;
  }
  return value;
}

/**
 * The canonical comparison form of a variable: alias wins its mode, so an aliased mode's
 * concrete value is EXCLUDED, and numbers are normalized (see `normalizeNumbers`). `desired`
 * (model), `held` (host), and the stamp's `applied` all use this one form — which is what
 * makes "no-op re-diff" and drift detection honest.
 *
 * `modes` projects the form onto the modes tessellate wrote. A host may hold a value in EVERY
 * mode (Figma does) where the model had none — a variable a composition lacks, in that
 * composition's modes — and those host-filled values are neither the model's nor drift.
 */
export function appliedForm(
  valuesByMode: Record<string, unknown>,
  alias: Record<string, VariableRef | string> | undefined,
  modes?: ReadonlySet<string>,
  hidden?: boolean,
): string {
  const values: Record<string, unknown> = {};
  const aliases: Record<string, VariableRef | string> = {};
  for (const [mode, value] of Object.entries(valuesByMode)) {
    if (modes && !modes.has(mode)) continue;
    if (alias?.[mode] === undefined) values[mode] = normalizeNumbers(value);
  }
  for (const [mode, target] of Object.entries(alias ?? {})) {
    if (modes && !modes.has(mode)) continue;
    aliases[mode] = target;
  }
  // `hidden` only when set, so a published variable's form is what it always was.
  return stable({
    values,
    alias: aliases,
    ...(hidden ? { hidden: true } : {}),
  });
}

/**
 * Stamps written before `draft.07` name an alias target by name alone. Compared against them,
 * a host alias is reduced to its name — so updating tessellate doesn't make every aliased
 * variable look edited.
 */
export function namesOnly(
  alias: Record<string, VariableRef> | undefined,
): Record<string, string> | undefined {
  if (alias === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(alias).map(([mode, target]) => [mode, target.name]),
  );
}

/** A stamp from a contract whose aliases named no collection (`draft.01`–`draft.06`). */
export function legacyAliasStamp(stamp: Stamp): boolean {
  return /^draft\.0[1-6]$/.test(stamp.modelVersion);
}

/** The modes a variable's form covers — values and aliases alike. */
export function formModes(
  valuesByMode: Record<string, unknown>,
  alias: Record<string, unknown> | undefined,
): Set<string> {
  return new Set([...Object.keys(valuesByMode), ...Object.keys(alias ?? {})]);
}

/** The modes a stamp's `applied` form covers; `undefined` when the stamp is unreadable. */
export function stampModes(stamp: Stamp): Set<string> | undefined {
  try {
    const parsed = JSON.parse(stamp.applied) as {
      values?: Record<string, unknown>;
      alias?: Record<string, unknown>;
    };
    return formModes(parsed.values ?? {}, parsed.alias);
  } catch {
    return undefined;
  }
}

/** Stable JSON (sorted keys) — the stamp's `applied` and every value comparison use it. */
export function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value as object)
    .sort()
    .map(
      (k) =>
        `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`,
    )
    .join(',')}}`;
}
