import type { FigmaModel, VariableRef } from '@vertekum/ext-export-figma';
import { fit } from './layout';
import {
  DEFAULT_POLICY,
  type HostSnapshot,
  type PlanPolicy,
  type Stamp,
  stable,
} from './types';

/**
 * A collection of one composition's copies that the model now names without its composition:
 * `sub-theme/acme` → `sub-theme`. A model built from one composition drops the suffix a merged
 * model needs. Renaming the host's collection IN PLACE keeps its identity — its modes, its
 * variables, every alias to them, and every frame's mode choice, here and in files using the
 * published library. Creating the new collection and retiring the old would lose the frames'
 * choices. ONE rule shared by diff, plan and retire (like `fit`).
 */
export interface CollectionRename {
  from: string;
  to: string;
}

/**
 * Host `M/C` renames to `M` when: the model holds no `M/C`; it holds `M`, landing whole for this
 * seat, every mode of it sourced from composition `C`; the host holds no `M`; and tessellate made
 * `M/C` (a stamped variable in it).
 */
export function renames(
  model: FigmaModel,
  snapshot: HostSnapshot,
  capacity: number | undefined,
  policy: PlanPolicy = DEFAULT_POLICY,
): CollectionRename[] {
  const modelNames = new Set(model.collections.map((c) => c.name));
  const hostNames = new Set(snapshot.collections.map((c) => c.name));
  const out: CollectionRename[] = [];
  for (const collection of model.collections) {
    if (hostNames.has(collection.name)) continue;
    const sources = Object.values(collection.modeSources ?? {});
    const composition = sources[0]?.composition;
    if (composition === undefined) continue;
    if (sources.some((s) => s.composition !== composition)) continue;
    if (collection.modes.some((m) => !collection.modeSources?.[m])) continue;
    const from = `${collection.name}/${composition}`;
    if (modelNames.has(from)) continue;
    const host = snapshot.collections.find((c) => c.name === from);
    if (!host?.variables.some((v) => v.stamp !== undefined)) continue;
    const { parts } = fit(collection, capacity, policy);
    if (parts.length !== 1 || parts[0]?.name !== collection.name) continue;
    out.push({ from, to: collection.name });
  }
  return out;
}

/**
 * The host as it reads once the renames are done — collection names, alias targets and stamps
 * alike (a host aliases by identity, so an alias follows its renamed target). `restamp` lists
 * the variables (`collection\0name`, new names) whose stamp names a renamed collection: their
 * values stand, but the stamp is refreshed, or the next diff would read every one as edited.
 */
export function renamedSnapshot(
  snapshot: HostSnapshot,
  list: CollectionRename[],
): { snapshot: HostSnapshot; restamp: Set<string> } {
  const restamp = new Set<string>();
  if (list.length === 0) return { snapshot, restamp };
  const to = new Map(list.map((r) => [r.from, r.to]));
  const ref = (target: VariableRef): VariableRef =>
    to.has(target.collection)
      ? { ...target, collection: to.get(target.collection) as string }
      : target;
  const collections = snapshot.collections.map((collection) => {
    const name = to.get(collection.name) ?? collection.name;
    return {
      ...collection,
      name,
      variables: collection.variables.map((variable) => {
        const stamp = variable.stamp && restamped(variable.stamp, to);
        if (stamp !== variable.stamp)
          restamp.add(`${name}\u0000${variable.name}`);
        return {
          ...variable,
          ...(variable.alias
            ? {
                alias: Object.fromEntries(
                  Object.entries(variable.alias).map(([mode, target]) => [
                    mode,
                    ref(target),
                  ]),
                ),
              }
            : {}),
          ...(stamp ? { stamp } : {}),
        };
      }),
    };
  });
  const styles = snapshot.styles.map((style) =>
    style.bindings
      ? {
          ...style,
          bindings: style.bindings.map((b) => ({
            ...b,
            collection: to.get(b.collection) ?? b.collection,
          })),
        }
      : style,
  );
  return { snapshot: { collections, styles }, restamp };
}

/** A stamp as if written after the renames; the same object when it names none of them. */
function restamped(stamp: Stamp, to: Map<string, string>): Stamp {
  const [collection, ...rest] = stamp.path.split(':');
  const path =
    collection !== undefined && to.has(collection)
      ? [to.get(collection), ...rest].join(':')
      : stamp.path;
  let applied = stamp.applied;
  try {
    const parsed = JSON.parse(stamp.applied) as {
      alias?: Record<string, VariableRef | string>;
    };
    let changed = false;
    for (const [mode, target] of Object.entries(parsed.alias ?? {})) {
      if (typeof target === 'object' && to.has(target.collection)) {
        (parsed.alias as Record<string, VariableRef>)[mode] = {
          ...target,
          collection: to.get(target.collection) as string,
        };
        changed = true;
      }
    }
    if (changed) applied = stable(parsed);
  } catch {
    // An unreadable stamp stays as it is: drift reads it as it always did.
  }
  return path === stamp.path && applied === stamp.applied
    ? stamp
    : { ...stamp, path, applied };
}
