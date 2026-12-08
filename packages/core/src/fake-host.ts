import type { VariableRef } from '@vertekum/ext-export-figma';
import { type Binding, parseBinding } from './binding';
import { withDeprecation } from './deprecation';
import type { ShadowLayer } from './effect-form';
import {
  type HostAdapter,
  type HostSnapshot,
  type SnapshotCollection,
  type SnapshotStyle,
  type Stamp,
  type StyleBinding,
  stable,
} from './types';

/**
 * An in-memory host: the adapter contract made runnable. Tests drive the whole pipeline
 * through it (and any real adapter must pass the same contract suite); the alias resolution
 * mirrors what hosts do — a binding records the target by name, resolution is the host's.
 */
export class FakeHost implements HostAdapter {
  collections = new Map<string, SnapshotCollection>();
  styles = new Map<string, SnapshotStyle>();
  /** The document-level binding, stored as a host stores it: serialized. */
  binding: string | undefined;
  /** Which style each layer uses — a host's style consumers. */
  private layers = new Map<string, string>();
  /** Frames' explicit mode choices — kept by a rename, dropped with their collection. */
  frameModes = new Map<string, { collection: string; mode: string }>();
  private capacity: number | undefined;

  constructor(options: { modeCapacity?: number } = {}) {
    this.capacity = options.modeCapacity;
  }

  async snapshot(): Promise<HostSnapshot> {
    return JSON.parse(
      JSON.stringify({
        collections: [...this.collections.values()],
        styles: [...this.styles.values()],
      }),
    );
  }

  modeCapacity(): number | undefined {
    return this.capacity;
  }

  async ensureCollection(name: string): Promise<void> {
    if (!this.collections.has(name)) {
      this.collections.set(name, { name, modes: [], variables: [] });
    }
  }

  async renameCollection(from: string, to: string): Promise<void> {
    const held = this.collections.get(from);
    if (!held) {
      if (this.collections.has(to)) return;
      throw new Error(`no collection '${from}'`);
    }
    if (this.collections.has(to)) {
      throw new Error(`collection '${to}' already exists`);
    }
    // The same object, renamed: a host keeps the collection's identity.
    this.collections.delete(from);
    held.name = to;
    this.collections.set(to, held);
    // A host aliases and binds by identity, so what pointed at it follows the new name.
    for (const collection of this.collections.values()) {
      for (const variable of collection.variables) {
        for (const [mode, target] of Object.entries(variable.alias ?? {})) {
          if (target.collection === from) {
            (variable.alias as Record<string, VariableRef>)[mode] = {
              ...target,
              collection: to,
            };
          }
        }
      }
    }
    for (const style of this.styles.values()) {
      for (const binding of style.bindings ?? []) {
        if (binding.collection === from) binding.collection = to;
      }
    }
    for (const [frame, choice] of this.frameModes) {
      if (choice.collection === from) {
        this.frameModes.set(frame, { ...choice, collection: to });
      }
    }
  }

  async ensureMode(collection: string, mode: string): Promise<void> {
    const held = this.collections.get(collection);
    if (!held) throw new Error(`no collection '${collection}'`);
    if (!held.modes.includes(mode)) {
      if (this.capacity !== undefined && held.modes.length >= this.capacity) {
        throw new Error(`mode limit reached (${this.capacity})`);
      }
      held.modes.push(mode);
    }
  }

  async upsertVariable(
    collection: string,
    variable: {
      name: string;
      type: SnapshotCollection['variables'][0]['type'];
      valuesByMode: Record<string, unknown>;
      deprecated?: string;
      hiddenFromPublishing?: true;
      stamp: Stamp;
    },
  ): Promise<void> {
    const held = this.collections.get(collection);
    if (!held) throw new Error(`no collection '${collection}'`);
    const existing = held.variables.find((v) => v.name === variable.name);
    const description = withDeprecation(
      existing?.description,
      variable.deprecated,
    );
    if (existing) {
      existing.type = variable.type;
      existing.valuesByMode = {
        ...existing.valuesByMode,
        ...variable.valuesByMode,
      };
      existing.alias = undefined;
      existing.stamp = variable.stamp;
      existing.description = description;
      existing.hiddenFromPublishing = variable.hiddenFromPublishing === true;
    } else {
      held.variables.push({
        name: variable.name,
        type: variable.type,
        valuesByMode: { ...variable.valuesByMode },
        stamp: variable.stamp,
        hiddenFromPublishing: variable.hiddenFromPublishing === true,
        ...(description !== '' ? { description } : {}),
      });
    }
  }

  async bindAlias(
    collection: string,
    name: string,
    mode: string,
    target: VariableRef,
  ): Promise<void> {
    const held = this.collections.get(collection);
    const variable = held?.variables.find((v) => v.name === name);
    if (!variable) throw new Error(`no variable '${collection}/${name}'`);
    const exists = this.collections
      .get(target.collection)
      ?.variables.some((v) => v.name === target.name);
    if (!exists) {
      throw new Error(
        `alias target '${target.collection}/${target.name}' does not exist`,
      );
    }
    variable.alias = { ...variable.alias, [mode]: target };
  }

  async upsertTextStyle(style: {
    name: string;
    properties: SnapshotStyle['properties'];
    bindings: StyleBinding[];
    deprecated?: string;
    stamp: Stamp;
  }): Promise<void> {
    // Bindings are replaced, not merged — what a host's unbind-the-rest step leaves.
    for (const binding of style.bindings) {
      const exists = this.collections
        .get(binding.collection)
        ?.variables.some((v) => v.name === binding.variable);
      if (!exists) {
        throw new Error(
          `no variable '${binding.collection}/${binding.variable}' to bind`,
        );
      }
    }
    const description = withDeprecation(
      this.styles.get(style.name)?.description,
      style.deprecated,
    );
    this.styles.set(style.name, {
      kind: 'text',
      name: style.name,
      properties: style.properties,
      bindings: [...style.bindings],
      stamp: style.stamp,
      ...(description !== '' ? { description } : {}),
    });
  }

  async upsertEffectStyle(style: {
    name: string;
    layers: ShadowLayer[];
    deprecated?: string;
    stamp: Stamp;
  }): Promise<void> {
    // Layers are replaced, not merged — a host writes the whole effect list.
    const description = withDeprecation(
      this.styles.get(style.name)?.description,
      style.deprecated,
    );
    this.styles.set(style.name, {
      kind: 'effect',
      name: style.name,
      properties: style.layers.map((layer, index) => ({
        property: String(index),
        value: layer,
      })),
      stamp: style.stamp,
      ...(description !== '' ? { description } : {}),
    });
  }

  async migrateStyleUsages(from: string, to: string): Promise<number> {
    if (!this.styles.has(to)) throw new Error(`no style '${to}'`);
    let moved = 0;
    for (const [layer, style] of this.layers) {
      if (style !== from) continue;
      this.layers.set(layer, to);
      moved++;
    }
    return moved;
  }

  async removeTextStyle(name: string): Promise<void> {
    this.styles.delete(name);
    // A host detaches what still used it: the layer keeps its values, unlinked.
    for (const [layer, style] of this.layers) {
      if (style === name) this.layers.delete(layer);
    }
  }

  async removeVariable(collection: string, name: string): Promise<void> {
    const held = this.collections.get(collection);
    if (!held) throw new Error(`no collection '${collection}'`);
    held.variables = held.variables.filter((v) => v.name !== name);
  }

  async removeCollection(name: string): Promise<void> {
    const held = this.collections.get(name);
    if (!held) return;
    if (held.variables.length > 0) {
      throw new Error(`collection '${name}' still holds variables`);
    }
    this.collections.delete(name);
    for (const [frame, choice] of this.frameModes) {
      if (choice.collection === name) this.frameModes.delete(frame);
    }
  }

  async styleUses(names: string[]): Promise<Record<string, number>> {
    const uses: Record<string, number> = {};
    for (const name of names) {
      uses[name] = [...this.layers.values()].filter((s) => s === name).length;
    }
    return uses;
  }

  /** Test helper: a frame sets a collection's mode explicitly. */
  setFrameMode(frame: string, collection: string, mode: string): void {
    this.frameModes.set(frame, { collection, mode });
  }

  /** Test helper: a layer uses a style. */
  useStyle(style: string, layer: string): void {
    this.layers.set(layer, style);
  }

  /** Test helper: the style a layer uses, if any. */
  layerStyle(layer: string): string | undefined {
    return this.layers.get(layer);
  }

  async readBinding(): Promise<Binding | undefined> {
    return parseBinding(this.binding ?? '');
  }

  async writeBinding(binding: Binding): Promise<void> {
    this.binding = JSON.stringify(binding);
  }

  /** Test helper: a host-side edit tessellate did not make (drift). */
  edit(collection: string, name: string, mode: string, value: unknown): void {
    const variable = this.collections
      .get(collection)
      ?.variables.find((v) => v.name === name);
    if (!variable) throw new Error(`no variable '${collection}/${name}'`);
    variable.valuesByMode[mode] = value;
  }
}

export { stable };
