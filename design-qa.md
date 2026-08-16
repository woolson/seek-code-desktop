# Design QA — SeekCode native sidebar glass

## Evidence

- Source visual truth: `/var/folders/f8/yrqfq1_d3h97j8j69m6fn9k00000gn/T/codex-clipboard-3aa99dd3-80a9-43da-85d6-f02ae9ac2136.png`
- Earlier implementation supplied by the user: `/var/folders/f8/yrqfq1_d3h97j8j69m6fn9k00000gn/T/codex-clipboard-804db794-1dc0-4a27-910f-76323fbeae3a.png`
- Revised implementation capture: `/Users/cai/Documents/SeekCode/build/seekcode-codex-glass-desktop.jpeg`
- Focused three-way comparison: `/Users/cai/Documents/SeekCode/build/design-qa-glass-comparison.png`
- State: macOS light appearance, sidebar expanded, Harness page fully rendered.
- Source dimensions: 762 × 512 px. The window is a Retina capture; the focused sidebar crop was normalized from 570 × 492 px to 285 × 246 px.
- Implementation dimensions: 1171 × 768 px at the Computer Use capture density. The focused crop is 256 × 246 px; the user's saved Harness sidebar width is 256 CSS px.

## Full-view comparison

The full implementation preserves the existing SeekCode layout and behavior. Scope was intentionally limited to the native sidebar material and its right separator; the Codex reference's navigation, copy, icons, and sidebar width are not product requirements for SeekCode.

## Focused comparison

The comparison image is ordered: previous implementation, Codex target, revised implementation. The revision now uses the same AppKit semantic material class as the target (`NSVisualEffectMaterial::Sidebar`, active, `BehindWindow`). The native material spans the complete content view and remains width- and height-autoresizable, while opaque web content masks it outside the sidebar. This removes the uncovered native seam when the Harness sidebar width differs from 256 pt or is resized.

The apparent cyan-versus-neutral material color in the captures comes from different content behind the window: the target sits over a cyan desktop area, while the implementation capture is composited over a neutral Finder/desktop surface. That environmental color pickup is expected behavior for `BehindWindow` material, not a fixed application color mismatch.

## Required fidelity surfaces

- Fonts and typography: unchanged and intentionally out of scope; existing SeekCode typography remains intact.
- Spacing and layout rhythm: existing layout is preserved. The native material now follows any sidebar width instead of ending at a fixed 256 pt.
- Colors and visual tokens: native Sidebar material retained. The right separator is an explicit 1 px low-opacity black: 24% in light appearance and 52% in dark appearance.
- Image quality and asset fidelity: no raster, logo, icon, or illustration assets were changed or approximated.
- Copy and content: unchanged; reference copy is not reproduced.

## Comparison history

### Iteration 1

- P1: native effect stopped at a hard-coded 256 pt while the Harness default sidebar is 280 px and can be resized.
- Fix: size the native effect to the full content bounds and enable width and height autoresizing; keep center/details web columns opaque.
- Post-fix evidence: `build/seekcode-codex-glass-desktop.jpeg` shows continuous material through the entire visible sidebar with no uncovered dark strip.
- P2: the separator inherited a theme token and did not reliably match the darker target boundary.
- Fix: set a dedicated 1 px black separator at 24% light / 52% dark opacity and reapply it after theme/React updates.
- Post-fix evidence: the focused comparison shows one consistent dark separator at the material/content boundary.

## Findings

No actionable P0, P1, or P2 differences remain within the requested glass-and-separator scope.

## Follow-up polish

- P3: exact perceived tint will vary with the wallpaper or window behind SeekCode, by design. A fixed cyan web tint would reduce native material fidelity and is intentionally not added.

final result: passed
