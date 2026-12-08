import type { FigmaStyle } from '@vertekum/ext-export-figma';

/**
 * An effect style as it lands in a host: one shadow layer per model layer, in model order,
 * with the colour in the host's space (sRGB, 0–1). ONE rule shared by plan and the adapters,
 * so what the plan writes is exactly what a host is asked to hold.
 *
 * The model gives an effect style flat, per layer: `0/color`, `0/offsetX`, `0/offsetY`,
 * `0/blur`, `0/spread` (and `0/inset` for an inner shadow), then `1/…`. Colours stay in the
 * author's space (the exporter converts variables, not style members), so they are converted
 * here. A style this cannot read is not half-applied: it gets notes and no layers.
 */

export interface ShadowLayer {
  /** `inner` when the model's layer is inset. */
  kind: 'drop' | 'inner';
  color: { r: number; g: number; b: number; a: number };
  offsetX: number;
  offsetY: number;
  blur: number;
  spread: number;
}

export interface EffectForm {
  layers: ShadowLayer[];
  /** Why the style can't be written, when it can't. Empty means every layer was read. */
  notes: string[];
}

export function effectForm(style: FigmaStyle): EffectForm {
  const notes: string[] = [];
  const byLayer = new Map<number, Map<string, unknown>>();
  for (const { property, value } of style.properties) {
    const match = /^(\d+)\/(.+)$/.exec(property);
    if (!match) {
      notes.push(
        `style '${style.name}': '${property}' is not a shadow layer member`,
      );
      continue;
    }
    const index = Number(match[1]);
    const member = match[2] as string;
    let layer = byLayer.get(index);
    if (!layer) {
      layer = new Map();
      byLayer.set(index, layer);
    }
    layer.set(member, value);
  }

  const layers: ShadowLayer[] = [];
  for (const index of [...byLayer.keys()].sort((a, b) => a - b)) {
    const members = byLayer.get(index) as Map<string, unknown>;
    const where = `style '${style.name}' layer ${index}`;
    const color = srgb(members.get('color'));
    if (!color) {
      notes.push(`${where}: the colour has no sRGB form here`);
      continue;
    }
    const lengths: Record<'offsetX' | 'offsetY' | 'blur' | 'spread', number> = {
      offsetX: 0,
      offsetY: 0,
      blur: 0,
      spread: 0,
    };
    let readable = true;
    for (const member of ['offsetX', 'offsetY', 'blur', 'spread'] as const) {
      const raw = members.get(member);
      if (raw === undefined) continue;
      const px = pixels(raw);
      if (px === undefined) {
        notes.push(`${where}: ${member} is not a px length (${String(raw)})`);
        readable = false;
        continue;
      }
      lengths[member] = px;
    }
    if (!readable) continue;
    layers.push({
      kind: members.get('inset') === true ? 'inner' : 'drop',
      color,
      ...lengths,
    });
  }
  return notes.length > 0 ? { layers: [], notes } : { layers, notes };
}

/** `"8px"` or `8` → 8; anything else (rem, a reference) → undefined. */
function pixels(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return undefined;
  const match = /^(-?\d*\.?\d+)px$/.exec(value.trim());
  return match ? Number(match[1]) : undefined;
}

/**
 * A DTCG colour object → sRGB 0–1, clamped into gamut (a host stores nothing outside it).
 * Covers the spaces the exporter emits for authored colours: srgb, oklch, oklab.
 */
export function srgb(
  value: unknown,
): { r: number; g: number; b: number; a: number } | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { colorSpace, components, alpha } = value as {
    colorSpace?: string;
    components?: unknown[];
    alpha?: number;
  };
  if (!Array.isArray(components) || components.length < 3) return undefined;
  const [c0, c1, c2] = components.map((c) =>
    typeof c === 'number' && Number.isFinite(c) ? c : 0,
  ) as [number, number, number];
  const a = typeof alpha === 'number' ? alpha : 1;

  let rgb: [number, number, number];
  if (colorSpace === 'srgb') {
    rgb = [c0, c1, c2];
  } else if (colorSpace === 'oklab') {
    rgb = oklabToSrgb(c0, c1, c2);
  } else if (colorSpace === 'oklch') {
    const hue = (c2 * Math.PI) / 180;
    rgb = oklabToSrgb(c0, c1 * Math.cos(hue), c1 * Math.sin(hue));
  } else {
    return undefined;
  }
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  return { r: clamp(rgb[0]), g: clamp(rgb[1]), b: clamp(rgb[2]), a: clamp(a) };
}

/** OKLab → gamma-encoded sRGB (Björn Ottosson's reference matrices). */
function oklabToSrgb(
  L: number,
  a: number,
  b: number,
): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  const linear: [number, number, number] = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return linear.map((x) => {
    const sign = x < 0 ? -1 : 1;
    const abs = Math.abs(x);
    return (
      sign * (abs <= 0.0031308 ? 12.92 * abs : 1.055 * abs ** (1 / 2.4) - 0.055)
    );
  }) as [number, number, number];
}
