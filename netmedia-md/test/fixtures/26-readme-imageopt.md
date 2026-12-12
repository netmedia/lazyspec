# imageopt

Local image-optimization toolchain for macOS. Runs the **same per-format
encoders** that the `netmedia26web` VPS pipeline uses
(`core/media/optimizer-encoders.php`), so images are pre-optimized on the
laptop **before** uploading to hosts (e.g. shared cPanel) that lack
server-side optimization libraries.

## Why

Production VPS hosts in this stack run an optional post-encode optimizer.
Shared hosts do not. Rather than ship un-optimized JPEG/PNG/WebP/AVIF/SVG
files and live with the size penalty, this toolchain lets you do the
exact same work on macOS first.

## What it does

Per format (matched 1:1 to the server pipeline):

| Format | Tool | Settings |
|---|---|---|
| `.jpg` / `.jpeg` | `jpegtran` | `-copy none -optimize -progressive` (lossless, strip metadata) |
| `.png` | `pngquant` + `oxipng` | `--quality=70-90`, then `-o 4 --strip safe` |
| `.webp` | `cwebp` | `-q 82 -m 5 -metadata none` |
| `.avif` | `avifenc` | `-q 72 --speed 6 --ignore-exif/xmp/icc` |
| `.svg` | `svgo` | `--multipass` |
| all rasters | `exiftool` | strip EXIF / IPTC / XMP, **preserve** ICC + Orientation |
| optional resize | `sips` (built-in) | longest-edge cap, no upscale |

Smaller-only commit: if the optimized output is larger than the source,
the original is kept.

## Files

```
~/macos/imageopt/
├── install.sh      # one-shot brew installer for the toolchain
├── update.sh       # brew update + upgrade for the same packages
├── uninstall.sh    # remove symlinks (and optionally brew packages)
├── verify.sh       # smoke-check that every binary is present and runnable
├── imageopt.sh     # mechanical optimizer — smaller-only, format-faithful
├── imagestyle.sh   # editorial color/tone aligner — writes _styled/ sibling
├── README.md       # this file
└── .paths          # written by install.sh — resolves keg-only jpegtran
```

Symlinks (created by `install.sh`):
- `~/.local/bin/imageopt`   → `imageopt.sh`
- `~/.local/bin/imagestyle` → `imagestyle.sh` (run `ln -sf` manually if missing)

## Install

```bash
bash ~/macos/imageopt/install.sh
```

This installs (or upgrades) via Homebrew:
`jpeg-turbo`, `pngquant`, `oxipng`, `webp`, `libavif`, `svgo`, `exiftool`,
`imagemagick`.

`jpeg-turbo` is keg-only — its `jpegtran` binary path is written to
`.paths` so the optimizer can find it without polluting global `$PATH`.

## Use

```bash
imageopt                          # prompts for path
imageopt ~/some/folder            # interactive
imageopt ~/some/img.jpg --quick   # use defaults, skip prompts
imageopt ~/some/folder --preset=cms     # for CMS upload (no siblings)
imageopt ~/some/folder --preset=static  # for /assets/img/ (full pipeline)
imageopt --help                   # usage + format table
```

### Masters / editability — `--use-masters`

`imageopt` is in-place by default. Once you run it, the original is gone —
re-running at a different quality re-encodes the already-degraded file
(quality cascade). For repeatable, reversible workflows, opt into masters:

```bash
imageopt ~/photos/ --preset=static --use-masters --quality=ssim:0.97
imageopt ~/photos/ --preset=static --use-masters --quality=ssim:0.96   # re-derives from masters, no cascade
imageopt ~/photos/ --restore-masters                                   # fully revert
```

Behavior:

| Run | Action |
|---|---|
| **1st** with `--use-masters` | For each file, copies it to `<path>/_masters/<filename>`, then optimizes the working copy. |
| **subsequent** with `--use-masters` | If `_masters/<filename>` exists, **restores the working file from the master first**, then optimizes. So the encoder always sees the canonical source — quality cannot drift across runs. |
| `--restore-masters` | Copies every `_masters/<f>` back over `<f>`. No optimization. Reverts the folder. |

Notes:
- Only canonical sources (`.jpg`, `.png`) get mastered. Generated `.webp`
  / `.avif` siblings are derivatives and intentionally **not** stored as
  masters — they can be regenerated from the master anytime.
- The `_masters/` directory is excluded from `imageopt` traversal so it
  won't be re-optimized as a target.
- Add `_masters/` to `.gitignore` if you want the canonical files kept
  off-tree (or include them — they're real source files).

**Tradeoff**: ~2x disk per managed folder. Worth it for any photo set
you'll re-process more than once.

### Color safety — `--colorspace=srgb`

iPhone shoots Display P3 (wide-gamut). Most browsers honor embedded ICC
profiles; some do not. To bake colors into a known-good sRGB rendering:

```bash
imageopt ~/photos/ --preset=static --colorspace=srgb
```

Each image is converted to the sRGB color space (only when not already
sRGB), profile baked in, before optimization. Eliminates the "looks
washed in some browsers" class of bugs at the cost of slight saturation
on wide-gamut sources.

### Quality modes

By default, `imageopt` uses **fixed encoder defaults** matched to the server
pipeline (lossless `jpegtran` for JPEG, `cwebp -q 82`, `avifenc -q 72`).

For minimum file size at a guaranteed visual quality, opt into **SSIM-target
mode**:

```bash
imageopt ~/photos/ --quality=ssim:0.96
imageopt ~/photos/ --preset=static --quality=ssim:0.97
```

How it works: for each file/format, binary-searches the lowest quality `Q`
such that `1 - distortion(source, encoded@Q) ≥ N`. Applies to:
- JPEG (re-encodes with `cjpeg`/mozjpeg, `Q ∈ [60..92]`)
- WebP (`cwebp`, `Q ∈ [55..90]`)
- AVIF (`avifenc`, `Q ∈ [50..85]`)

| Target | Typical perceived loss | Typical size vs source |
|---|---|---|
| `0.99` | imperceptible even on large displays | ~75% of source |
| `0.97` | imperceptible at normal viewing | ~50% of source |
| `0.96` | very minor, defensible default | ~30% of source |
| `0.95` | minor — fine for thumbnails | floor (Q=60) |
| `<0.95` | clamps to Q=60 floor | floor |

The Q=60 floor is a deliberate safety stop — below that, JPEG/WebP show
visible blocking. Tune by editing `imageopt.sh` if you really need it.

**Tradeoff**: SSIM mode runs 2-5x slower (multiple encodes per file +
per-encode SSIM measurement). Use it for prep, not for hot loops.

**mozjpeg**: `install.sh` installs `mozjpeg`. `imageopt.sh` automatically
prefers its `jpegtran`/`cjpeg` over `jpeg-turbo`'s — about 5-15% smaller
JPEG output at identical quality, drop-in replacement.

### Presets — pick by destination

| Preset | When to use | Resize | Strip | jpegtran | webp | avif |
|---|---|---|---|---|---|---|
| `--preset=cms` | Files about to be **uploaded into the CMS** (`/api/upload`, staff library, agentic media commands). Server re-encodes into a normalized master and generates its own responsive webp/avif variants — so local siblings would be wasted. | ≤ 3840 | yes | yes | **no** | **no** |
| `--preset=static` | Files going to `/assets/img/`, theme assets, component artwork, or anywhere served **as-is**. Nothing on the server re-encodes, so the local siblings *are* the win. | ≤ 2400 | yes | yes | **yes** | **yes** |
| (interactive) | Custom mix or one-off | ask | ask | ask | ask | ask |

### Interactive prompts (defaults shown)

| Prompt | Default |
|---|---|
| Max longest edge in px (0 = no resize) | `2400` |
| Lossy PNG quantization (`pngquant 70-90`)? | `y` |
| Generate `.webp` siblings? | `y` |
| Generate `.avif` siblings? | `n` |

`.webp` / `.avif` siblings are written **next to** the source raster —
the source file is also optimized in-place.

## Verify

```bash
bash ~/macos/imageopt/verify.sh           # verbose
bash ~/macos/imageopt/verify.sh --quiet   # one line per tool
```

Exit code is non-zero if anything is missing.

## Update

```bash
bash ~/macos/imageopt/update.sh
```

Runs `brew update`, upgrades the seven formulae, and refreshes `.paths`
in case `jpeg-turbo`'s prefix moved between versions.

## Uninstall

```bash
bash ~/macos/imageopt/uninstall.sh
```

By default removes only the `imageopt` symlink. Asks before uninstalling
the brew packages (other tools may depend on them) and before deleting
the script directory.

## Color / tone alignment — `imagestyle`

`imageopt` is mechanical: it only ever produces a smaller file in the same
format. It does **not** change how an image looks. For mixed-shoot,
mixed-camera folders that need a more cohesive look, use the sibling tool
`imagestyle.sh`.

Always writes to a `_styled/` subdirectory. Originals are never touched.

```bash
imagestyle ~/photos/                                 # auto medium
imagestyle ~/photos/ --strength=light                # gentler
imagestyle ~/photos/ --strength=strong               # more aggressive
imagestyle ~/photos/ --style=ref:~/photos/hero.jpg   # match toward reference
imagestyle ~/photos/img.jpg --quality=92             # single file
imagestyle --help
```

| Mode | What it does |
|---|---|
| `--style=auto` (default) | `magick -auto-orient -auto-gamma -auto-level -modulate 100,SAT,100 -unsharp 0x0.5` |
| `--style=ref:<path>` | per-channel multiply each input's mean RGB toward the reference's mean (clamped to `[0.5, 2.0]`), then `-auto-level + unsharp` |

Strengths (auto only): `light` / `medium` (default) / `strong` —
controls saturation cut and adds `-normalize` + `-contrast-stretch` at
strong.

**Recommended workflow for mixed shoots:**

1. `imagestyle ~/raw-photos/ --strength=medium`
2. Review `~/raw-photos/_styled/` — pick the strength or try `--style=ref:` against your favourite shot
3. `mv ~/raw-photos/_styled/* ~/site-photos/`
4. `imageopt ~/site-photos/ --preset=cms` (or `--preset=static`)

Note: tone-matching is approximate. For final brand-grade consistency,
edit a hero shot in Photos.app or Lightroom and apply the same preset to
the rest.

## Server alignment

If the server pipeline changes settings, mirror them in `imageopt.sh`:

- per-format encoder calls live in the `opt_jpeg`, `opt_png`, `opt_svg`,
  `gen_webp`, `gen_avif` shell functions in `imageopt.sh`
- the canonical reference is `core/media/optimizer-encoders.php` in the
  `netmedia26web` repo
