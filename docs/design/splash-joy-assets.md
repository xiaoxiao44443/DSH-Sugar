# Joy splash artwork

The `joy` startup preset shows the user's silver-lavender character asleep while hugging a small blue shark. The approved new illustration follows the character sheet's petite body, slightly larger head, round cheeks and relaxed open-mouth sleeping expression, without fixing a numeric head-to-body ratio. Skin stays cool white; hair stays pale, contrasted with medium/deep violet ribbons and clothes. The body, skirt and folded legs share a gentle rocking motion around the seated contact point, with smaller relative breathing and embracing movements. Only the title and outer ornaments stay fixed; separate `zZ` letters accompany the breathing. The classic startup image remains available.

## Current startup assets

| Bundled asset | Dimensions | Frames and timing | Bytes |
| --- | --- | --- | --- |
| `app/src/main/assets/sugar-splash/joy-loop.webp` | 640 × 640 RGBA | 96 distinct character frames, nominal 32 fps, 3,000 ms, infinite loop | 17,857,078 |
| `app/src/main/assets/sugar-splash/joy-poster.webp` | 640 × 640 RGBA | Lossless exact decoded first frame of the loop | 520,736 |

The approved pose/style master is `splash-sleeping/cute-motion/sleeping-static.png` in the local artwork archive. Built-in `image_gen` produced the complete new illustration from the character sheet and the preceding startup composition, then extracted and completed six overlapping painted layers once each. Source art, exact prompts and layers remain in `splash-sleeping/cute-motion/`; the current coordinated-body motion and reviews are in its `whole-body-follow/` subdirectory. This motion revision reuses the same painted layers without redrawing the face or costume. The actual illustration prompt is [joy-sleep-handdrawn-prompt.txt](joy-sleep-handdrawn-prompt.txt); previous artwork remains in `splash-sleeping/character-motion-v2/palette-v2/`.

Offline composition uses six painted layers: rear hair, lower body, title/ornaments, head/chest, shark/far hand and front forearm. All five character layers share a 0.9-degree rocking transform around source coordinate (650,1225), near the seated contact point, with no common vertical translation. The chest's relative motion is reduced from 15 to 6 source pixels and from 0.875 to 0.4 degrees; the arm, shark and rear hair add small local follow-through. This keeps the waist, skirt and folded legs connected instead of moving only the upper body over a frozen lower half. The same painted face and costume details are reused throughout. There is no optical flow, image morph, software recoloring/alpha cleanup, animated body scaling or runtime CSS motion. Forearm registration uses one constant 0.9 scale around the already aligned hand, preventing an unnecessarily long visible elbow. Independent `zZ` paths are composited into the frames. The production specification is in [joy-loop-prompt.txt](joy-loop-prompt.txt), with geometry and timing in [joy-loop-timeline.txt](joy-loop-timeline.txt). Design-only reproduction scripts are [generate-joy-character-motion.cjs](generate-joy-character-motion.cjs) and [encode-joy-character-motion.py](encode-joy-character-motion.py).

The selected WebP uses q92 RGB encoding with exact alpha. Its 17.86 MB is 23,616 bytes larger than the preceding 96-frame version with a fixed lower body. Production resolution remains 640px; a decoded frame is still 1,638,400 RGBA bytes. The sum of all 96 uncompressed frames is 157,286,400 bytes, which is not a measurement of native decoder resident memory. More frames and larger moving regions increase the encoded payload; no claim is made that loading cost is unchanged.

The general [soft hand-drawn style reference](soft-handdrawn-style-prompt.txt) and the separate [clean style reference](clean-handdrawn-style-prompt.txt) are reusable prompt documents. The clean version was not applied to the bundled illustration; its selected hand-drawn texture is preserved.

## Validation

The `cute-motion/whole-body-follow` archive's `body-verification.json` and `metrics-640-q92.json` record these checks:

- All 96 character frames are distinct even without `zZ`. Durations repeat `31, 32, 31, 31` ms 24 times, total 3,000 ms, loop zero. Encoding consumes the renderer's timeline directly so Python and JavaScript rounding cannot diverge.
- Every decoded frame preserves exact alpha after mechanical packaging. RGB is intentionally lossy q92. The lossless poster exactly matches visible RGB and alpha of decoded frame 0.
- The body-only final-to-first difference is 0.312 times the largest ordinary step. The outer canvas border stays fully transparent. Head, sleeve and arm overlap, hair roots, waist/skirt continuity, the seated contact point and the breathing extrema were checked.
- The title and outer ornaments remain fixed while the lower dress and legs follow the body's common pivot. Tiny partial-alpha paint values can cause a one-level RGB rounding difference where another layer moves underneath; this is not pixel-identical static artwork.
- Actual 300px and 600px white/dark loops were reviewed. Cold white skin, pale hair, stronger violet textiles and transparent gaps remain clear without an opaque background panel or exposed hair-root cuts.

Current `cute-motion/whole-body-follow/browser-playback-final.json` recorded 112 distinct paints over 3,443.598 ms, with a median changed-paint interval of 31.243 ms across the 300px and 600px light/dark preview. Earlier measurements in the parent archive apply only to the fixed-lower-body version. Phone installation and startup appearance checks are recorded in [Android notes](../android-notes.md); screenshot timing is not a DSH startup benchmark.

Native startup shows the packaged poster immediately and decodes the animation asynchronously. Chromium plays the bundled WebP. Inactive or reduced-motion playback uses a static poster; there is no additional whole-image floating or glint layer.

## Launcher icon

The selected launcher source is `theme-art/joy-hug-icon-closeup-v5.png`. It retains the approved V4 close-up, character and palette, with larger deep-purple, white-outlined `DSH Sugar~~!!` lettering rising across the lower area at about 25–30 degrees. The complete title fits inside the circular mask and avoids the faces.

Packaging proportionally resizes the opaque source to the 512 × 512 `res/drawable-nodpi/sugar_hug_icon.png`; it does not recolor or remove the background. Round and rounded-square masks were reviewed at 48 and 64 pixels. The final edit prompt is preserved in [joy-icon-closeup-prompt.txt](joy-icon-closeup-prompt.txt). Launcher aliases and signing identity are unchanged.

## Appearance set

The “轻盈时光” set uses separate compositions for its other illustrations:

| Bundled asset | Dimensions | Use |
| --- | --- | --- |
| `res/drawable-nodpi/mobile_mascot_joy_badge.webp` | 384 × 384 | Phone-control icon; approved chibi badge v2 |
| `res/drawable-nodpi/mobile_mascot_joy_phone.webp` | 384 × 512 | Phone-control card illustration; panel v3, looking down and right at the phone |
| `res/drawable-nodpi/mobile_mascot_joy_peek.webp` | 512 × 256 | Head tilted gently clockwise, hands on the lower contact line, three attention strokes on the left |
| `assets/sugar-appearance/joy-cover.webp` | 1024 × 379 | Theme banner with the character at the right |

The mobile illustrations preserve alpha and use lossless WebP. Their selected sources are `joy-phone-badge-v2.png`, `joy-phone-panel-v3.png` and `joy-peek-v2-generated.png`; the wide banner uses `joy-cover.png`. The peek pose was redrawn coherently rather than rotating the earlier image. Both light and dark composites were reviewed after production sizing.

“经典陪伴” reuses the original blue-haired mascot. Its `assets/sugar-appearance/classic-cover.webp` is the existing transparent phone illustration, displayed on the right of a pale blue banner. Covers are presentation assets. The five selectable slots remain launcher icon, startup screen, phone-control icon, card illustration and top decoration.

The separate desktop-pet catalog now defaults to the new hand-drawn `sugar_joy` package when no choice has been saved. Existing selections remain valid; `sugar` retains its original animations under the name “经典小砂糖”. Appearance sets do not change desktop-pet selection. See the [desktop-pet guide](../desktop-pets.md).
