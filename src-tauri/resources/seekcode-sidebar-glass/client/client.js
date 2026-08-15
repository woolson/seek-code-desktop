// seekcode-sidebar-glass client: a frosted-glass (毛玻璃) treatment for the
// DSH left session sidebar.
//
// Layer model (DSH 0.1.x AppFrame, same anchors dsh-better-sidebar relies on):
//   body                                         paints bg-base (flat)
//   #root                                        transparent
//   #root > div[data-slot="root"] > div          .frame — paints bg-base again
//     ├ div:nth-child(1)  .sidebarCol            paints --dsw-specific-sidebar-fill
//     │   └ [data-slot="sidebar"] > .hHd-Xa_root paints --dsw-specific-sidebar-fill (dup)
//     ├ div:nth-child(2)  .centerCol             no background
//     └ div:nth-child(3)  .detailsCol
//
// What this plugin does:
//   1. body becomes a *very subtle* diagonal gradient with a soft brand-blue
//      glow at the bottom-left — the frosted layer needs a backdrop with some
//      variation, otherwise blur over a flat color is invisible;
//   2. the frame layer is made transparent (it would otherwise cover the
//      body gradient; the center column reads the gradient directly, which is
//      within a few percent lightness of the old flat base);
//   3. the sidebar column gets a frosted `backdrop-filter: blur() saturate()`
//      layer plus a translucent fill via the theme variable, keeping the
//      native 1px divider (border-right). The blur lives on a `::before`
//      pseudo-element of the column — NOT on the column itself: a
//      backdrop-filter (like filter/transform) makes an element the
//      containing block for its `position:fixed` descendants, and the
//      settings dialog and plugin-market overlay are rendered *inside* the
//      sidebar DOM tree, so a filter on the column would trap both
//      full-screen overlays in the narrow sidebar strip;
//   4. the inner SidebarRoot fill is de-duplicated (two stacked translucent
//      fills would compose to near-opaque);
//   5. browsers without backdrop-filter fall back to the original solid fill.
//
// Hand-authored CJS bundle (no build step), same shape as seekcode-market.

window.__ModuleLoader__.load({ id: "seekcode-sidebar-glass", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;

const CSS = `
/* 1) backdrop: subtle gradient + bottom-left glow (light) */
body {
	background:
		radial-gradient(120% 90% at 0% 100%, rgb(147 172 220 / 0.22), transparent 62%),
		linear-gradient(150deg, #ffffff 0%, #f8fafc 46%, #eef2f9 100%) !important;
}

/* 1) backdrop: subtle gradient + bottom-left glow (dark) */
body[data-ds-dark-theme] {
	background:
		radial-gradient(120% 90% at 0% 100%, rgb(44 60 98 / 0.42), transparent 62%),
		linear-gradient(150deg, #151517 0%, #171a22 48%, #1b2030 100%) !important;
}

/* 2) the frame re-paints bg-base and would hide the body gradient */
#root > div[data-slot='root'] > div {
	background: transparent !important;
}

/* 3) sidebar fill → translucent (consumed by the sidebar column) */
body {
	--dsw-specific-sidebar-fill: rgb(249 250 251 / 0.55) !important;
}
body[data-ds-dark-theme] {
	--dsw-specific-sidebar-fill: rgb(27 27 28 / 0.62) !important;
}

/* 4) the inner SidebarRoot repeats the column fill — drop it, or the two
      translucent layers compose to near-opaque. The hashed class is the
      current build's; on a future DSH version it simply stops matching and
      the column fill above carries the look alone. */
#root div[data-slot='sidebar'] > div,
.hHd-Xa_root {
	background: transparent !important;
}

/* 3) the frosted layer: AppFrame column 1 is the sidebar column. The blur is
      applied to a ::before pseudo-element (position: relative anchors it to
      the column), never to the column itself: an element carrying
      backdrop-filter/filter/transform becomes the containing block for its
      position:fixed descendants. The settings dialog and the plugin-market
      overlay are rendered inside the sidebar DOM tree (no portal), so a
      filter on the column would trap both full-screen overlays in the
      sidebar strip. The pseudo-element (z-index: -1) blurs the backdrop
      behind the column — the body gradient — with the column's translucent
      fill painted over it, while fixed descendants keep resolving to the
      viewport and the sidebar's own content stays sharp above the blur. */
#root > div[data-slot='root'] > div > div:nth-child(1) {
	position: relative;
}
#root > div[data-slot='root'] > div > div:nth-child(1)::before {
	content: "";
	position: absolute;
	inset: 0;
	/* Paint the blur layer BELOW the sidebar's own content: with z-index
	   auto (or 0) a positioned pseudo paints above in-flow content, and
	   its backdrop-filter would then blur the sidebar's own buttons and
	   rows into invisible smudges. z-index: -1 keeps the blur behind the
	   content (backdrop = the body gradient + the column's translucent
	   fill) while still painting above the canvas background. */
	z-index: -1;
	pointer-events: none;
	-webkit-backdrop-filter: blur(28px) saturate(1.6);
	backdrop-filter: blur(28px) saturate(1.6);
}

/* 5) no backdrop-filter support → restore the original solid fill */
@supports not ((backdrop-filter: blur(2px)) or (-webkit-backdrop-filter: blur(2px))) {
	body {
		background: var(--dsw-alias-bg-base) !important;
		--dsw-specific-sidebar-fill: rgb(249 250 251) !important;
	}
	body[data-ds-dark-theme] {
		background: var(--dsw-alias-bg-base) !important;
		--dsw-specific-sidebar-fill: rgb(27 27 28) !important;
	}
}
`

function injectStyles() {
	if (document.querySelector('style[data-plugin-css="seekcode-sidebar-glass"]') !== null) return
	const tag = document.createElement('style')
	tag.dataset.plugin = 'seekcode-sidebar-glass'
	tag.dataset.pluginCss = 'seekcode-sidebar-glass'
	tag.textContent = CSS
	document.head.appendChild(tag)
}

exports.name = 'seekcode-sidebar-glass'
exports.inject = []
exports.apply = function apply() {
	injectStyles()
}

return module.exports; } });
