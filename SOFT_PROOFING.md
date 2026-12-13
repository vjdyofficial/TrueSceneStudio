# Soft Proofing (preview only)

TrueScene Studio can preview how the current image would look when converted to a
standard RGB output profile, on the assumption that the monitor is a plain sRGB
display. The feature is a **viewing aid**: it never changes exported pixels.

## How it works

The soft-proof pass is a separate WebGL2 fragment pass after the normal FX pass
(`truescene-worker.js`: `PROOF`, `prog.proof`). When it is enabled:

1. The FX result is treated as sRGB and decoded to linear light.
2. Linear sRGB is converted to XYZ (D65) with the sRGB matrix.
3. XYZ is converted into the output profile's linear RGB with the inverse
   matrix for that profile. ProPhoto RGB is defined against D50, so its matrix
   is Bradford-adapted D50 -> D65 first, which keeps white neutral.
4. Values are clipped to 0..1 (relative colorimetric, gamut clipping). No
   black-point compensation and no perceptual/absolute intent.
5. Values are encoded and decoded with the output profile's transfer function.
6. The result is converted back to XYZ and to sRGB for display.

The pass only runs while soft proofing is enabled. When disabled, the FX pass
draws straight to the canvas and no extra texture or pass is allocated.

### Profiles

| Key | Profile | Primaries | White | Transfer |
| --- | --- | --- | --- | --- |
| `srgb` | sRGB | sRGB | D65 | sRGB piecewise curve |
| `adobe` | Adobe RGB (1998) | Adobe RGB | D65 | gamma 563/256 (~2.1992) |
| `p3` | Display P3 | P3 | D65 | sRGB piecewise curve |
| `rec2020` | Rec.2020 | BT.2020 | D65 | BT.709 OETF (10-bit style) |
| `rec709` | Rec.709 | sRGB | D65 | BT.709 OETF |
| `prophoto` | ProPhoto RGB | ProPhoto | D50 (Bradford-adapted) | gamma 1.8 with 1/512 toe |

Rec.709 and Rec.2020 are deliberately different: Rec.709 uses the sRGB
primaries with the BT.709 transfer curve, while Rec.2020 uses the much wider
BT.2020 primaries.

## Exports are not proofed

Snapshots, scopes, analysis, export previews and JPEG/PNG/ICC exports always
read the **unproofed** FX result. When soft proofing is on, the worker renders
FX into an RGBA8 texture (`proofRT`) and proofs only the final canvas copy:

- `captureBitmap()` reads/downsamples `proofRT` instead of the displayed canvas.
- `exportImage` encodes `proofRT` instead of `cv.convertToBlob()`.
- The `.cube` export path is untouched (it uses the color pass only).

So toggling soft proofing cannot leak into saved files.

## Limitations

This is **not** a full color-management system:

- No ICC profile parsing or LUT-based (A2B/B2A) profiles. Profiles are
  hard-coded matrix + transfer-curve approximations.
- No black-point compensation, no perceptual/absolute colorimetric intent,
  no rendering-intent fallback.
- No arbitrary ICC profile, external LUT, or Windows monitor-ICC integration.
- No CMYK/print proofing is offered. CMYK is not faked as RGB.
- The monitor is assumed to be sRGB; the display's real profile is not used.
- All available output gamuts contain the sRGB gamut, so an image whose colors
  are all in gamut proofs essentially unchanged. The pass matters when a color
  would fall outside the chosen output gamut (and then it clips it).

## Validation status

- `node --check` passes for the worker and app scripts.
- The profile matrices and transfer curves were independently verified in
  Node: sRGB round-trip error is ~1e-15 for every profile, transfer-curve
  inverses agree to ~1e-16 in the linear domain, and a synthetic XYZ color
  outside Adobe RGB was correctly reported as clipped while staying inside
  Rec.2020/ProPhoto.
- A real WebGL2 smoke test was run in the bundled Electron (45.x) with the
  actual worker and no visible window: the worker initialized, the `PROOF`
  and `DOWN` shaders compiled, proof-on snapshots (full size and progressive
  downsample), a Rec.2020 switch, disabling the proof, the direct PNG export
  path and the normal scheduled render loop all completed without GL errors.
  Snapshot orientation was verified with a synthetic top-red/bottom-blue
  gradient. This was a worker-level test with a synthetic image, not a full
  interactive UI/photo session.
- One compile error found by that test (`out` is a reserved GLSL keyword) was
  fixed; the shaders now compile cleanly.
