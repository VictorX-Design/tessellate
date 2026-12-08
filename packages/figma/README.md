# @tessellate/figma

The Figma plugin: drop a `figma.model.json` (from Vertekum's `figma` exporter) onto it,
preview what would change, and apply — variables, collections, modes, aliases and text
styles. Re-applying the same model is a no-op; edits made in Figma since the last apply
show as **drift**.

## Installing the plugin (unpublished)

The plugin is not published to the Figma Community, so it runs as a **development
plugin** loaded from this repository. Development plugins need the **Figma desktop app**
— the browser version cannot import one.

1. **Build it** from the repository root:

   ```bash
   pnpm install
   pnpm --filter @tessellate/figma build   # → packages/figma/dist/code.js + dist/ui.html
   ```

2. **Import it** in the Figma desktop app, with any design file open:
   **Plugins → Development → Import plugin from manifest…** and choose
   `packages/figma/manifest.json`.

3. **Run it:** **Plugins → Development → Tessellate**.

The import is per machine and per Figma account: everyone who runs the plugin builds and
imports it themselves.

**Updating.** Pull and rebuild — Figma loads `dist/` fresh on the next run, so a new build
needs no re-import. A change to `manifest.json` itself (a new relaunch button, a changed
permission) does: remove the plugin under **Plugins → Development → Manage plugins in
development** and import it again.

The manifest declares no network access: the plugin reads only the file you drop.

## Using it

1. Run the plugin and drop a `figma.model.json` onto the panel (or choose the file).
2. Read the preview: per collection, which variables are **add** / **update** /
   **drift** / **unchanged**, which modes are missing, and the plan's notes. Nothing is
   written yet.
3. Click **Apply**. Failures are listed and stay on screen; the panel then re-diffs, so a
   clean apply shows everything **unchanged**.

Text styles take their font family and weight from the model: the weight picks the
family's own upright style (`Bold`, `SemiBold`, `Semi Bold` alike), falling to the nearest
weight the family has. The family must be available to Figma.

Where a token's member is a reference, the style **binds** it to the variable: font family,
size, weight, and a letter spacing or line height in px. A bound style follows the mode of the
frame that uses it, so one style renders each brand's family in that brand's mode. Each mode's
family must be installed for the style to render in that mode. Figma reads a bound line height
as pixels, so a line height binds when the model gives it in px (its variable then holds the
font size × the multiplier, per mode). A line height the model gives as a multiplier is applied
as a fixed percentage and never bound. The plan notes name every reference left unbound, and
why.

Effect styles take the model's shadow layers, in order: each layer is a drop shadow (an inner
shadow when the layer is inset) with its colour converted to sRGB (oklch and oklab included,
clamped into gamut) and its offsets, blur and spread in px. A re-apply writes the whole list,
so the style holds the model's layers and no others. A layer that isn't in px, or a colour with
no sRGB form here, leaves the style unwritten and is named in the plan's notes. Effect styles
are not removed when the model drops them; that stays a text-style feature for now.

## Removed and deprecated tokens

The token files are the source of truth, and the plugin follows them:

- A token **removed** from the source is removed from the file. Everything the plugin
  made carries its identity stamp, so it knows exactly what it made — a variable or
  style the model no longer holds shows as **remove** in the preview, and goes on
  Apply. Anything without a stamp is yours and is never touched. A collection goes with
  its last variable; modes are kept.
- A style the exporter now emits under another name — once per composition before
  (`acme/typography/body`), shared now (`typography/body`) — is the same token: the
  preview names the replacement, and Apply moves every layer in this file onto it before
  removing the old style.
- A **deprecated** token still exists. Its variable or style is kept and its description
  starts with `Deprecated: <reason>` — a description publishes with the library, so files
  using it see the warning in their pickers. Your own description text stays below that
  line. When the deprecation is lifted, the line goes.
- Switching the limited-modes seat is not a removal: the other layout's collections are
  kept, and the plan says so.

Removing a published style or variable leaves files that use the library with a detached
copy once the library is published, and a removed variable leaves layers bound to it with
their last value. After an apply, the report lists what was removed, moved and deprecated —
paste it into the library's release notes so those files know what changed.

## One file to drop

A model may hold **several compositions** — two brands, say — already merged by the
exporter: collections that resolve identically are shared, and only the ones that differ
carry a mode per composition (`color-mode` → `acme/light`, `acme/dark`, `globex/light`,
…). The structure is decided at build time, from the resolvers; the plugin never combines
files. It lists the model's compositions and, per merged collection, which modes belong to
which — read from the model's `modeSources`, never parsed from mode names.

### Variables kept behind the set

A model can keep a modifier's overrides **behind** the set's variable: the set's variable
(`theme/accent`) stays where design files bind it, and in each composition whose modifier
overrides it, its mode aliases a copy in that composition's own collection
(`sub-theme/acme`, with that composition's contexts as modes). The plugin writes the copies
**hidden from publishing**, so a published library shows the set's variable only, and the
frame's modes pick the copy's value. A copy the model stops hiding is shown again.

Since one name can then live in two collections, every reference in the model names its
collection, and an alias always reaches the collection it names. A model older than
`draft.07` is refused; re-export it. A file applied from an older model doesn't show its
aliases as edited.

A model built from **one** composition names that collection without the composition
(`sub-theme`). A file applied from a model that still named it `sub-theme/acme` has the
collection **renamed in place**: it keeps its modes, its variables, every alias to them and
every frame's mode choice, in this file and in files using its published library. The diff
marks it "renamed from `sub-theme/acme`", and the apply report lists the rename with the
library changes.

### What the file remembers

The first successful apply **binds** the design file to the artifact it came from. The
binding lives on the document itself, so every collaborator sees it and it travels with the
file:

- the artifact (`source.target`), its compositions, the model version, and when it was
  last applied;
- on open, before anything is dropped, the plugin shows all of that plus a **live drift
  count** — variables edited in Figma since the last apply, read from the identity stamps
  alone;
- dropping a model from a **different** artifact shows a banner naming both, and Apply stays
  disabled until you click **Rebind this file** — legitimate when a file is repurposed,
  never by accident.

Binding also puts an **Open Tessellate** button in the file's properties panel (with
nothing selected), labelled with the artifact and the last apply — one click back into the
status view.

### Seats with fewer modes

The model is seat-agnostic; a merged collection can hold more modes than a seat allows
(Starter has none beyond one, Professional 10, Organization 20). Tick **limited-modes seat**
and the plan splits every over-budget collection into single-mode siblings
(`color-mode/acme/light`), naming the compositions involved in the plan notes before
anything is written. Each split part is stamped with what it holds, so a split file reads
as clean on the next open. The setting is not remembered: tick it again for a split file.
A split part holds one mode, so text styles there keep plain values instead of binding.
