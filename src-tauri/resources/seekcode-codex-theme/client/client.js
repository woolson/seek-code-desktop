// Hand-authored DSH client bundle. It only reuses UI primitives already owned
// by the bundled DSH client, so it remains available on the first offline boot.
window.__ModuleLoader__.load({ id: "seekcode-codex-theme", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;

const React = require("react");
const h = React.createElement;
const {
	Button,
	IconChevronDownOutline14,
	Menu
} = require("@deepseek-ai/dsh-client-ui-primitives");
const STORAGE_KEY = "seekcode-codex-theme:v1";
const STYLE_ID = "seekcode-codex-theme-style";
const DEFAULT_PLUGIN_DESCRIPTIONS = Object.freeze({
	"dsh-better-sidebar": Object.freeze({
		zh: "侧边栏完整工作台：内置文件浏览编辑、终端、Git 与子代理。",
		en: "A complete sidebar workspace with file editing, terminal, Git, and subagents."
	}),
	"dsh-global-rules": Object.freeze({
		zh: "在设置中编辑全局 AGENTS.md 规则，保存后实时生效。",
		en: "Edit global AGENTS.md rules in Settings and apply changes live."
	}),
	dshmarket: Object.freeze({
		zh: "DSH 插件市场：浏览、搜索并安装社区插件。",
		en: "The DSH plugin market for browsing, searching, and installing community plugins."
	}),
	"seekcode-codex-theme": Object.freeze({
		zh: "SeekCode 内置的 Codex 风格主题，提供透明侧边栏、字体与会话统计等实时外观设置。",
		en: "SeekCode's built-in Codex-inspired theme with live sidebar, typography, and conversation-stat appearance settings."
	})
});

const DEFAULTS = Object.freeze({
	fontFamily: "system",
	fontSize: 14,
	lightColor: "#eef1f3",
	lightOpacity: 0.28,
	darkColor: "#121418",
	darkOpacity: 0.30,
	dividerWidth: 0.5,
	lightDividerOpacity: 0.16,
	darkDividerOpacity: 0.32,
	showStats: true,
	statsCounts: true,
	statsTiming: true,
	statsSpeed: true,
	statsCache: true,
	statsTokens: true
});

const FONT_STACKS = Object.freeze({
	system: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
	pingfang: "'PingFang SC', -apple-system, BlinkMacSystemFont, sans-serif",
	sf: "'SF Pro Text', 'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif",
	mono: "ui-monospace, 'SFMono-Regular', Menlo, Monaco, Consolas, monospace"
});

const FONT_SIZE_PRESETS = Object.freeze([
	{ value: 13, label: "小", description: "13px" },
	{ value: 14, label: "中", description: "14px" },
	{ value: 16, label: "大", description: "16px" }
]);

function number(value, fallback, min, max) {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function color(value, fallback) {
	return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;
}

function boolean(value, fallback) {
	return typeof value === "boolean" ? value : fallback;
}

function fontSizePreset(value) {
	const parsed = number(value, DEFAULTS.fontSize, 11, 18);
	return FONT_SIZE_PRESETS.reduce((nearest, preset) =>
		Math.abs(preset.value - parsed) < Math.abs(nearest.value - parsed) ? preset : nearest
	).value;
}

function normalize(value) {
	const source = value && typeof value === "object" ? value : {};
	return {
		fontFamily: Object.prototype.hasOwnProperty.call(FONT_STACKS, source.fontFamily) ? source.fontFamily : DEFAULTS.fontFamily,
		fontSize: fontSizePreset(source.fontSize),
		lightColor: color(source.lightColor, DEFAULTS.lightColor),
		lightOpacity: number(source.lightOpacity, DEFAULTS.lightOpacity, 0, 0.85),
		darkColor: color(source.darkColor, DEFAULTS.darkColor),
		darkOpacity: number(source.darkOpacity, DEFAULTS.darkOpacity, 0, 0.85),
		dividerWidth: number(source.dividerWidth, DEFAULTS.dividerWidth, 0, 2),
		lightDividerOpacity: number(source.lightDividerOpacity, DEFAULTS.lightDividerOpacity, 0, 0.6),
		darkDividerOpacity: number(source.darkDividerOpacity, DEFAULTS.darkDividerOpacity, 0, 0.8),
		showStats: boolean(source.showStats, DEFAULTS.showStats),
		statsCounts: boolean(source.statsCounts, DEFAULTS.statsCounts),
		statsTiming: boolean(source.statsTiming, DEFAULTS.statsTiming),
		statsSpeed: boolean(source.statsSpeed, DEFAULTS.statsSpeed),
		statsCache: boolean(source.statsCache, DEFAULTS.statsCache),
		statsTokens: boolean(source.statsTokens, DEFAULTS.statsTokens)
	};
}

function readSettings() {
	try { return normalize(JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}")); }
	catch (_) { return normalize({}); }
}

function rgba(hex, opacity) {
	const raw = hex.slice(1);
	const red = parseInt(raw.slice(0, 2), 16);
	const green = parseInt(raw.slice(2, 4), 16);
	const blue = parseInt(raw.slice(4, 6), 16);
	return `rgba(${red},${green},${blue},${opacity})`;
}

function setFontToken(root, name, baseSize, baseLineHeight, weight, family, style = "normal") {
	const delta = Number(root.style.getPropertyValue("--seekcode-codex-font-delta")) || 0;
	const size = Math.max(9, baseSize + delta);
	const lineHeight = Math.max(size + 2, baseLineHeight + delta);
	const prefix = `--dsw-font-${name}`;
	const stylePrefix = style === "normal" ? "" : `${style} `;
	root.style.setProperty(prefix, `${stylePrefix}${weight === 400 ? "" : `${weight} `}${size}px/${lineHeight}px ${family}`);
	root.style.setProperty(`${prefix}-font-family`, family);
	root.style.setProperty(`${prefix}-font-size`, `${size}px`);
	root.style.setProperty(`${prefix}-line-height`, `${lineHeight}px`);
	root.style.setProperty(`${prefix}-font-weight`, String(weight));
	root.style.setProperty(`${prefix}-font-style`, style);
}

function applyTypography(root, settings) {
	const family = "var(--seekcode-codex-font-family)";
	root.style.setProperty("--seekcode-codex-font-delta", String(settings.fontSize - DEFAULTS.fontSize));
	root.style.setProperty("--dsw-font-family", FONT_STACKS[settings.fontFamily]);
	[
		["xxxs-11", 11, 14, 400], ["xxxs-strong-11", 11, 14, 500],
		["xxs-12", 12, 18, 400], ["xxs-strong-12", 12, 18, 500],
		["xs-13", 13, 20, 400], ["xs-strong-13", 13, 20, 500],
		["s-14", 14, 22, 400], ["s-strong-14", 14, 22, 500],
		["base-16", 16, 24, 400], ["base-strong-16", 16, 24, 500],
		["m-18", 16, 28, 500], ["l-20", 20, 28, 500], ["xl-24", 24, 32, 600]
	].forEach((token) => setFontToken(root, token[0], token[1], token[2], token[3], family));

	// Markdown has a parallel token scale. Keep code faces monospace while
	// making their sizes follow the same user-selected delta.
	[
		["markdown-h1", 24, 34, 700, family], ["markdown-h2", 22, 32, 700, family],
		["markdown-h3", 20, 30, 700, family], ["markdown-h4", 16, 28, 600, family],
		["markdown-base", 16, 28, 400, family], ["markdown-base-strong", 16, 28, 600, family],
		["markdown-base-italic", 16, 28, 400, family, "italic"], ["markdown-base-strong-italic", 16, 28, 600, family, "italic"],
		["markdown-small", 14, 24, 400, family], ["markdown-small-strong", 14, 24, 600, family],
		["markdown-small-italic", 14, 24, 400, family, "italic"], ["markdown-small-strong-italic", 14, 24, 600, family, "italic"],
		["markdown-table", 15, 25, 400, family], ["markdown-table-head", 15, 25, 500, family],
		["markdown-code", 14, 22, 400, "var(--ds-font-family-code)"],
		["markdown-code-block", 13, 22, 400, "var(--ds-font-family-code)"],
		["markdown-code-block-small", 12, 18, 400, "var(--ds-font-family-code)"]
	].forEach((token) => setFontToken(root, token[0], token[1], token[2], token[3], token[4], token[5]));
}

function applySettings(settings) {
	const root = document.documentElement;
	root.style.setProperty("--seekcode-codex-font-family", FONT_STACKS[settings.fontFamily]);
	root.style.setProperty("--seekcode-codex-font-size", `${settings.fontSize}px`);
	applyTypography(root, settings);
	// DSH declares typography tokens on body, so root-only overrides are
	// shadowed inside the conversation renderer. Mirror the complete token
	// scale onto body to make the selected preset effective everywhere.
	if (document.body) {
		document.body.style.setProperty("--seekcode-codex-font-family", FONT_STACKS[settings.fontFamily]);
		document.body.style.setProperty("--seekcode-codex-font-size", `${settings.fontSize}px`);
		applyTypography(document.body, settings);
	}
	root.style.setProperty("--seekcode-codex-sidebar-light", rgba(settings.lightColor, settings.lightOpacity));
	root.style.setProperty("--seekcode-codex-sidebar-dark", rgba(settings.darkColor, settings.darkOpacity));
	root.style.setProperty("--seekcode-codex-divider-width", `${settings.dividerWidth}px`);
	root.style.setProperty("--seekcode-codex-divider-light", `rgba(0,0,0,${settings.lightDividerOpacity})`);
	root.style.setProperty("--seekcode-codex-divider-dark", `rgba(0,0,0,${settings.darkDividerOpacity})`);
	applyStatsVisibility(settings);
}

const listeners = new Set();
function saveSettings(next) {
	const settings = normalize(next);
	localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
	applySettings(settings);
	listeners.forEach((listener) => listener(settings));
}

const CSS = `
:root {
	--seekcode-codex-font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
	--seekcode-codex-font-size: 14px;
	--seekcode-codex-sidebar-light: rgba(238,241,243,.28);
	--seekcode-codex-sidebar-dark: rgba(18,20,24,.3);
	--seekcode-codex-divider-width: .5px;
	--seekcode-codex-divider-light: rgba(0,0,0,.16);
	--seekcode-codex-divider-dark: rgba(0,0,0,.32);
}

/* The original DSH webpage shell is fully transparent. */
html, body, #root,
.pI_x6G_frame,
.hHd-Xa_root {
	background: transparent !important;
	background-color: transparent !important;
	background-image: none !important;
}

:root, body, body[data-ds-dark-theme] {
	--dsw-specific-sidebar-fill: transparent !important;
}

/* Only the sidebar reveals the native glass; content columns remain solid. */
.pI_x6G_sidebarCol {
	background: var(--seekcode-codex-sidebar-light) !important;
	background-image: none !important;
	border-right: var(--seekcode-codex-divider-width) solid var(--seekcode-codex-divider-light) !important;
}
body[data-ds-dark-theme] .pI_x6G_sidebarCol {
	background: var(--seekcode-codex-sidebar-dark) !important;
	border-right-color: var(--seekcode-codex-divider-dark) !important;
}
.pI_x6G_centerCol,
.pI_x6G_detailsCol {
	background: var(--dsw-alias-bg-base) !important;
}

/*
 * DSH's shared HoverCard hard-codes #2C2C2E, so session/workspace previews
 * stay dark even when the page is light. The exact primitive class covers
 * the pinned DSH build; the :has() fallback survives future CSS-module hash
 * changes by identifying the portaled card from its workspace hover body.
 */
body:not([data-ds-dark-theme]) > :is(._card_1b2ny_13, div:has(> [class$='_hoverContent'])) {
	--dsw-hovercard-bg: #fff !important;
	--seekcode-hovercard-title: var(--dsw-alias-label-primary);
	--seekcode-hovercard-secondary: var(--dsw-alias-label-secondary);
	--seekcode-hovercard-tertiary: var(--dsw-alias-label-tertiary);
	background: #fff !important;
	color: var(--dsw-alias-label-primary) !important;
}
body[data-ds-dark-theme] > :is(._card_1b2ny_13, div:has(> [class$='_hoverContent'])) {
	--dsw-hovercard-bg: #000 !important;
	--seekcode-hovercard-title: #fff;
	--seekcode-hovercard-secondary: #cfd3d6;
	--seekcode-hovercard-tertiary: #adb2b8;
	background: #000 !important;
	color: #fff !important;
}
body > :is(._card_1b2ny_13, div:has(> [class$='_hoverContent'])) [class$='_hoverTitle'] {
	color: var(--seekcode-hovercard-title) !important;
}
body > :is(._card_1b2ny_13, div:has(> [class$='_hoverContent'])) :is([class$='_hoverPath'], [class$='_hoverTime']) {
	color: var(--seekcode-hovercard-secondary) !important;
}
body > :is(._card_1b2ny_13, div:has(> [class$='_hoverContent'])) [class$='_hoverStatus'] {
	color: var(--seekcode-hovercard-tertiary) !important;
}
body:not([data-ds-dark-theme]) > ._card_1b2ny_13 > [class*='_copied_'] {
	color: var(--dsw-alias-label-primary) !important;
}

body { font-family: var(--seekcode-codex-font-family) !important; font-size: var(--seekcode-codex-font-size) !important; }
button, input, textarea, select { font-family: inherit !important; font-size: inherit !important; }

/*
 * DSH's composer card and user bubble hard-code 16px/24px instead of
 * referencing the --dsw-font-* token scale, so the textarea (font-size:
 * inherit) never reacts to the font-size preset. Drive them through the
 * same delta as every other token. [data-composer-card] is a stable
 * contract attribute; the bubble has none, so it keeps the hashed class
 * like the rest of this stylesheet.
 */
[data-composer-card],
.gdEzaW_bubble {
	font-size: calc(16px + var(--seekcode-codex-font-delta)) !important;
	line-height: calc(24px + var(--seekcode-codex-font-delta)) !important;
}

.seekcodeCodexThemeSettings { color: var(--dsw-alias-label-primary); width: 100%; }
.seekcodeCodexThemeGroup { display: flex; flex-direction: column; width: 100%; }
.seekcodeCodexThemeRow { border-bottom: 1px solid var(--dsw-alias-border-l2); display: flex; align-items: center; gap: 8px; padding: 16px 0; }
.seekcodeCodexThemeRowText { display: flex; flex: 1; min-width: 0; padding-right: 48px; flex-direction: column; gap: 4px; }
.seekcodeCodexThemeLabel { color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 400; line-height: 22px; }
.seekcodeCodexThemeDescription { color: var(--dsw-alias-label-tertiary); font-size: 12px; font-weight: 400; line-height: 18px; }
.seekcodeCodexThemeControl { display: flex; flex: none; align-items: center; justify-content: flex-end; gap: 10px; min-width: 0; }
.seekcodeCodexThemeControl input[type='range'] { flex: 1; min-width: 110px; accent-color: var(--dsw-alias-brand-primary); }
.seekcodeCodexThemeControl input[type='color'] { width: 38px; height: 30px; padding: 2px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 7px; background: transparent; }
.seekcodeCodexThemeSelector { appearance: none; height: 36px; border: 0; border-radius: 18px; padding: 0 14px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-module-platform); cursor: pointer; font: inherit; font-size: 14px; line-height: 22px; display: inline-flex; align-items: center; gap: 12px; }
.seekcodeCodexThemeSelector:hover { background: var(--dsw-alias-interactive-bg-hover); }
.seekcodeCodexThemeSelectorChevron { flex: none; }
.seekcodeCodexThemeCubeGroup { border-bottom: 1px solid var(--dsw-alias-border-l2); display: flex; flex-direction: column; gap: 8px; padding: 16px 0; }
.seekcodeCodexThemePreset { display: flex; flex-wrap: wrap; align-items: stretch; gap: 8px; }
.seekcodeCodexThemePreset button { box-sizing: border-box; appearance: none; border: 1px solid var(--dsw-alias-border-l2); border-radius: 16px; padding: 20px 32px; color: var(--dsw-alias-label-primary); background: transparent; cursor: pointer; display: flex; flex: 180px; flex-direction: column; align-items: center; justify-content: center; gap: 4px; font: inherit; font-size: 14px; line-height: 22px; }
.seekcodeCodexThemePreset button:hover:not([aria-pressed='true']) { background: var(--dsw-alias-interactive-bg-hover); }
.seekcodeCodexThemePreset button[aria-pressed='true'] { background: var(--dsw-alias-bg-module-platform); border-color: var(--dsw-static-neutral-bluish-400); }
.seekcodeCodexThemePresetSize { color: var(--dsw-alias-label-tertiary); font-size: 11px; font-weight: 400; }
.seekcodeCodexThemePreview { margin-top: 14px; overflow: hidden; border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px; background: var(--dsw-alias-bg-base); }
.seekcodeCodexThemePreviewHeader { min-height: 32px; box-sizing: border-box; padding: 6px 10px; border-bottom: 1px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-tertiary); background: var(--dsw-alias-bg-layer-1); font: var(--dsw-font-xxs-12); display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.seekcodeCodexThemePreviewBody { padding: 12px; display: grid; gap: 10px; }
.seekcodeCodexThemePreviewAssistant { min-width: 0; }
.seekcodeCodexThemePreviewAuthor { margin-bottom: 3px; color: var(--dsw-alias-label-tertiary); font: var(--dsw-font-xxs-strong-12); display: flex; align-items: center; gap: 6px; }
.seekcodeCodexThemePreviewAuthor::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); }
.seekcodeCodexThemePreviewTitle { margin: 0 0 2px; color: var(--dsw-alias-label-primary); font: var(--dsw-font-markdown-h4); }
.seekcodeCodexThemePreviewText { margin: 0; color: var(--dsw-alias-label-secondary); font: var(--dsw-font-markdown-base); }
.seekcodeCodexThemePreviewStrong { color: var(--dsw-alias-label-primary); font: var(--dsw-font-markdown-base-strong); }
.seekcodeCodexThemePreviewCode { border-radius: 4px; padding: 1px 5px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-markdown-inline-code); font: var(--dsw-font-markdown-code); }
.seekcodeCodexThemePreviewUser { justify-self: end; max-width: 72%; border-radius: 10px 10px 3px 10px; padding: 7px 10px; color: var(--dsw-alias-label-primary); background: var(--dsw-specific-bubble); font: var(--dsw-font-s-14); }
.seekcodeCodexThemePreviewComposer { min-height: 34px; box-sizing: border-box; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; padding: 6px 10px; color: var(--dsw-alias-label-tertiary); background: var(--dsw-specific-input-major); box-shadow: var(--dsw-shadow-lv1); font: var(--dsw-font-s-14); display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.seekcodeCodexThemePreviewComposer::after { content: "↑"; width: 20px; height: 20px; border-radius: 50%; color: var(--dsw-alias-label-primary-foreground); background: var(--dsw-alias-brand-primary); font-size: 12px; line-height: 20px; text-align: center; }
.seekcodeCodexThemeValue { color: var(--dsw-alias-label-tertiary); font: 12px/18px ui-monospace, SFMono-Regular, Menlo, monospace; min-width: 54px; text-align: right; }
.seekcodeCodexThemeMore { border-bottom: 1px solid var(--dsw-alias-border-l2); margin: 0; }
.seekcodeCodexThemeMore > summary { list-style: none; cursor: pointer; color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 400; line-height: 22px; padding: 16px 0; display: flex; align-items: center; justify-content: space-between; }
.seekcodeCodexThemeMore summary::-webkit-details-marker { display: none; }
.seekcodeCodexThemeMore > summary::after { content: "›"; color: var(--dsw-alias-label-tertiary); font-size: 20px; font-weight: 400; transform: rotate(90deg); transition: transform .16s ease; }
.seekcodeCodexThemeMore[open] > summary::after { transform: rotate(270deg); }
.seekcodeCodexThemeMoreBody { padding: 0 0 4px 16px; }
.seekcodeCodexThemeSubheading { color: var(--dsw-alias-label-tertiary); margin: 14px 0 0; font-size: 12px; font-weight: 500; line-height: 18px; }
.seekcodeCodexThemeMoreBody .seekcodeCodexThemeRow:last-child { border-bottom: 0; }
.seekcodeCodexThemeResetRow { display: flex; justify-content: flex-end; padding-top: 16px; }
[data-seekcode-stats-line='true'][hidden], [data-seekcode-stats-line='true'] > [hidden] { display: none !important; }
button[data-seekcode-appearance-nav='true'] > svg:not(.seekcodeCodexThemeNavIcon) { display: none !important; }
.seekcodeCodexThemeNavIcon { width: 16px; height: 16px; flex: none; color: currentColor; }
[data-seekcode-market-description='true'] { max-width: 720px; white-space: normal; overflow-wrap: anywhere; font-family: inherit !important; }
@media (max-width: 620px) {
	.seekcodeCodexThemeRow { align-items: flex-start; flex-direction: column; }
	.seekcodeCodexThemeRowText { padding-right: 0; }
	.seekcodeCodexThemeControl { width: 100%; justify-content: flex-start; }
	.seekcodeCodexThemePreset button { flex-basis: 120px; padding: 16px 12px; }
}
`;

function ensureStyle() {
	let style = document.getElementById(STYLE_ID);
	if (!style) {
		style = document.createElement("style");
		style.id = STYLE_ID;
		style.dataset.plugin = "seekcode-codex-theme";
		(document.head || document.documentElement).appendChild(style);
	}
	if (style.textContent !== CSS) style.textContent = CSS;
}

function markAppearanceNav() {
	const labels = document.querySelectorAll("button > span");
	for (const label of labels) {
		if ((label.textContent || "").trim() !== "外观") continue;
		const button = label.parentElement;
		if (!button || button.dataset.seekcodeAppearanceNav === "true") continue;
		button.dataset.seekcodeAppearanceNav = "true";
		const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		icon.setAttribute("class", "seekcodeCodexThemeNavIcon");
		icon.setAttribute("viewBox", "0 0 24 24");
		icon.setAttribute("fill", "none");
		icon.setAttribute("stroke", "currentColor");
		icon.setAttribute("stroke-width", "1.8");
		icon.setAttribute("stroke-linecap", "round");
		icon.setAttribute("aria-hidden", "true");
		icon.innerHTML = '<circle cx="12" cy="12" r="3.5"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.28 5.28l1.42 1.42M17.3 17.3l1.42 1.42M18.72 5.28 17.3 6.7M6.7 17.3l-1.42 1.42"/>';
		button.insertBefore(icon, label);
	}
}

// dshmarket normally renders an installed dependency's raw spec. That is
// useful for user-installed packages, but App-owned links leak a long build
// path and are incorrectly labelled as development links. Replace only the
// four paths bundled by SeekCode; user-managed installs remain untouched.
function markMarketDescription() {
	for (const spec of document.querySelectorAll("div")) {
		const source = (spec.textContent || "").trim();
		if (!/^(?:link|file):/.test(source)) continue;
		const name = Object.keys(DEFAULT_PLUGIN_DESCRIPTIONS).find((candidate) =>
			source.includes(`/node_modules/${candidate}`) || source.endsWith(`/resources/${candidate}`)
		);
		if (!name) continue;
		const card = spec.parentElement && spec.parentElement.parentElement;
		if (!card || !(card.textContent || "").includes(name)) continue;
		const lang = (document.documentElement.lang || navigator.language || "en").toLowerCase();
		const description = DEFAULT_PLUGIN_DESCRIPTIONS[name];
		spec.textContent = lang.startsWith("zh") ? description.zh : description.en;
		spec.title = source;
		spec.dataset.seekcodeMarketDescription = "true";
		for (const label of card.querySelectorAll("span")) {
			const text = (label.textContent || "").trim();
			if (text === "本地开发链接") label.textContent = "SeekCode 默认插件";
			if (text === "linked (dev)") label.textContent = "Default in SeekCode";
		}
		for (const button of card.querySelectorAll("button")) {
			const text = (button.textContent || "").trim();
			if (text === "卸载" || text === "Uninstall") button.hidden = true;
		}
	}
}

const STAT_SETTING_KEYS = Object.freeze({
	counts: "statsCounts",
	timing: "statsTiming",
	speed: "statsSpeed",
	cache: "statsCache",
	tokens: "statsTokens"
});

function classifyStatsGroup(text) {
	const value = (text || "").replace(/\s+/g, " ").trim();
	if (/(轮.+步|turns?.+steps?)/i.test(value)) return "counts";
	if (/(\bLLM\b|工具调用|tool calls?)/i.test(value)) return "timing";
	if (/(首\s*token|first\s*token|tok\/s)/i.test(value)) return "speed";
	if (/(缓存命中|cache\s*hit)/i.test(value)) return "cache";
	if (/(输入.+输出|input.+output)/i.test(value)) return "tokens";
	return null;
}

function findStatsLines() {
	const lines = new Set(document.querySelectorAll(".FJxK0a_root"));
	// Compatibility fallback for future DSH builds that re-hash the CSS module:
	// StatsLine uniquely renders at least two recognized groups as direct spans.
	for (const span of document.querySelectorAll("div > span")) {
		const parent = span.parentElement;
		if (!parent || lines.has(parent) || classifyStatsGroup(span.textContent) === null) continue;
		const recognized = Array.from(parent.children).filter((child) => classifyStatsGroup(child.textContent) !== null);
		if (recognized.length >= 2) lines.add(parent);
	}
	return lines;
}

function applyStatsVisibility(settings) {
	for (const line of findStatsLines()) {
		line.dataset.seekcodeStatsLine = "true";
		let visibleSeen = false;
		let pendingSeparator = null;
		for (const child of Array.from(line.children)) {
			if ((child.textContent || "").trim() === "|") {
				pendingSeparator = child;
				child.hidden = true;
				continue;
			}
			const group = classifyStatsGroup(child.textContent);
			if (group === null) continue;
			child.dataset.seekcodeStatsGroup = group;
			const visible = settings.showStats && settings[STAT_SETTING_KEYS[group]];
			child.hidden = !visible;
			if (visible) {
				if (pendingSeparator !== null) pendingSeparator.hidden = !visibleSeen;
				visibleSeen = true;
			}
			pendingSeparator = null;
		}
		line.hidden = !settings.showStats || !visibleSeen;
	}
}

function refreshDynamicDom() {
	markAppearanceNav();
	markMarketDescription();
	applyStatsVisibility(readSettings());
}

function RangeSetting(props) {
	return h(SettingsRow, { id: props.id, label: props.label, description: props.description },
			h("input", {
				id: props.id, type: "range", min: props.min, max: props.max, step: props.step,
				value: props.value, onChange: (event) => props.onChange(Number(event.target.value))
			}),
			h("span", { className: "seekcodeCodexThemeValue" }, props.format(props.value))
	);
}

function ColorSetting(props) {
	return h(SettingsRow, { id: props.id, label: props.label, description: props.description },
			h("input", { id: props.id, type: "color", value: props.value, onChange: (event) => props.onChange(event.target.value) }),
			h("span", { className: "seekcodeCodexThemeValue" }, props.value)
	);
}

function SettingsRow(props) {
	return h("div", { className: "seekcodeCodexThemeRow" },
		h("div", { className: "seekcodeCodexThemeRowText" },
			h(props.id ? "label" : "span", {
				className: "seekcodeCodexThemeLabel",
				...(props.id ? { htmlFor: props.id } : {})
			}, props.label),
		props.description ? h("div", { className: "seekcodeCodexThemeDescription" }, props.description) : null
		),
		h("div", { className: "seekcodeCodexThemeControl" }, props.children)
	);
}

function SelectSetting(props) {
	const [open, setOpen] = React.useState(false);
	const selected = props.options.find((option) => option.value === props.value) || props.options[0];
	return h(SettingsRow, { id: props.id, label: props.label, description: props.description },
		h(Menu, {
			open,
			onClose: () => setOpen(false),
			items: props.options.map((option) => ({ id: option.value, label: option.label })),
			selectedId: props.value,
			onSelect: (value) => {
				setOpen(false);
				props.onChange(value);
			},
			align: "end",
			portal: true,
			anchor: h("button", {
				id: props.id,
				type: "button",
				className: "seekcodeCodexThemeSelector",
				"aria-haspopup": "menu",
				"aria-expanded": open,
				onClick: () => setOpen((value) => !value)
			},
				selected.label,
				h(IconChevronDownOutline14, { className: "seekcodeCodexThemeSelectorChevron" })
			)
		})
	);
}

function FontSizePresetSetting(props) {
	return h("div", { className: "seekcodeCodexThemeCubeGroup" },
		h("span", { className: "seekcodeCodexThemeLabel", id: "scc-font-size-label" }, "界面字体大小"),
		h("div", { className: "seekcodeCodexThemePreset", role: "group", "aria-labelledby": "scc-font-size-label" },
				FONT_SIZE_PRESETS.map((preset) => h("button", {
					key: preset.value,
					type: "button",
					"aria-pressed": props.value === preset.value,
					onClick: () => props.onChange(preset.value)
				},
					h("span", null, preset.label),
					h("span", { className: "seekcodeCodexThemePresetSize" }, preset.description)
				))
		)
	);
}

function FontPreview(props) {
	const preset = FONT_SIZE_PRESETS.find((item) => item.value === props.value) || FONT_SIZE_PRESETS[1];
	return h("div", { className: "seekcodeCodexThemePreview", "aria-label": "字体效果预览" },
		h("div", { className: "seekcodeCodexThemePreviewHeader" },
			h("span", null, "效果预览"),
			h("span", { "aria-live": "polite" }, `当前：${preset.label} · ${preset.description} · ${props.seconds} 秒后隐藏`)
		),
		h("div", { className: "seekcodeCodexThemePreviewBody" },
			h("div", { className: "seekcodeCodexThemePreviewAssistant" },
				h("div", { className: "seekcodeCodexThemePreviewAuthor" }, "SeekCode"),
				h("h4", { className: "seekcodeCodexThemePreviewTitle" }, "字体效果预览"),
				h("p", { className: "seekcodeCodexThemePreviewText" },
					"这是一段对话正文，可以观察",
					h("span", { className: "seekcodeCodexThemePreviewStrong" }, " 粗体、行距 "),
					"和 ",
					h("code", { className: "seekcodeCodexThemePreviewCode" }, "inline code"),
					" 的实际效果。"
				)
		),
			h("div", { className: "seekcodeCodexThemePreviewUser" }, "请帮我调整界面字体。"),
			h("div", { className: "seekcodeCodexThemePreviewComposer" }, h("span", null, "给智能体发消息…"))
		)
	);
}

function StatsPicker(props) {
	const [open, setOpen] = React.useState(false);
	const options = [
		["statsCounts", "轮数与步骤"],
		["statsTiming", "LLM 与工具调用耗时"],
		["statsSpeed", "首 token 与生成速度"],
		["statsCache", "缓存命中率"],
		["statsTokens", "输入与输出 Token"]
	];
	const selected = options.filter((option) => props.settings[option[0]]).length;
	const summary = !props.settings.showStats ? "已关闭" : selected === options.length ? "全部 5 项" : `已选 ${selected}/5 项`;
	const selectedIds = [
		...(props.settings.showStats ? ["showStats"] : []),
		...options.filter((option) => props.settings[option[0]]).map((option) => option[0])
	];
	return h(SettingsRow, { id: "scc-stats", label: "会话统计", description: "控制输入框下方显示的运行数据" },
		h(Menu, {
			open,
			onClose: () => setOpen(false),
			items: [
				{ id: "showStats", label: "显示会话统计" },
				{ id: "stats-separator", type: "separator" },
				...options.map((item) => ({ id: item[0], label: item[1], disabled: !props.settings.showStats }))
			],
			selectedIds,
			onSelect: (key) => props.onChange(key, !props.settings[key]),
			align: "end",
			portal: true,
			anchor: h("button", {
				id: "scc-stats",
				type: "button",
				className: "seekcodeCodexThemeSelector",
				"aria-haspopup": "menu",
				"aria-expanded": open,
				onClick: () => setOpen((value) => !value)
			},
				summary,
				h(IconChevronDownOutline14, { className: "seekcodeCodexThemeSelectorChevron" })
			)
		})
	);
}

function ThemeSettings() {
	const [settings, setSettings] = React.useState(readSettings);
	const [previewSeconds, setPreviewSeconds] = React.useState(0);
	const [previewReset, setPreviewReset] = React.useState(0);
	const previousFontSize = React.useRef(settings.fontSize);
	React.useEffect(() => {
		const listener = (next) => setSettings(next);
		listeners.add(listener);
		return () => listeners.delete(listener);
	}, []);
	React.useEffect(() => {
		if (previousFontSize.current === settings.fontSize) return;
		previousFontSize.current = settings.fontSize;
		setPreviewSeconds(10);
		setPreviewReset((value) => value + 1);
	}, [settings.fontSize]);
	React.useEffect(() => {
		if (previewReset === 0) return undefined;
		const timer = window.setInterval(() => {
			setPreviewSeconds((value) => {
				if (value <= 1) {
					window.clearInterval(timer);
					return 0;
				}
				return value - 1;
			});
		}, 1000);
		return () => window.clearInterval(timer);
	}, [previewReset]);
	const update = (key, value) => saveSettings({ ...settings, [key]: value });
	const percent = (value) => `${Math.round(value * 100)}%`;

	return h("div", { className: "seekcodeCodexThemeSettings" },
		h("section", { className: "seekcodeCodexThemeGroup" },
			h(SelectSetting, { id: "scc-font-family", label: "界面字体", description: "应用于侧边栏、设置和对话界面", value: settings.fontFamily, onChange: (v) => update("fontFamily", v), options: [
			{ value: "system", label: "系统默认" },
			{ value: "pingfang", label: "苹方 / PingFang SC" },
			{ value: "sf", label: "SF Pro" },
			{ value: "mono", label: "等宽字体" }
			] }),
			h(FontSizePresetSetting, { value: settings.fontSize, onChange: (v) => update("fontSize", v) }),
			previewSeconds > 0 ? h(FontPreview, { value: settings.fontSize, seconds: previewSeconds }) : null,
			h(StatsPicker, { settings, onChange: update })
		),
		h("details", { className: "seekcodeCodexThemeMore" },
			h("summary", null, "更多设置"),
			h("div", { className: "seekcodeCodexThemeMoreBody" },
				h("section", { className: "seekcodeCodexThemeGroup" },
					h("h3", { className: "seekcodeCodexThemeSubheading" }, "侧边栏背景"),
					h(ColorSetting, { id: "scc-light-color", label: "浅色模式颜色", value: settings.lightColor, onChange: (v) => update("lightColor", v) }),
					h(RangeSetting, { id: "scc-light-opacity", label: "浅色模式不透明度", min: 0, max: .85, step: .01, value: settings.lightOpacity, onChange: (v) => update("lightOpacity", v), format: percent }),
					h(ColorSetting, { id: "scc-dark-color", label: "深色模式颜色", value: settings.darkColor, onChange: (v) => update("darkColor", v) }),
					h(RangeSetting, { id: "scc-dark-opacity", label: "深色模式不透明度", min: 0, max: .85, step: .01, value: settings.darkOpacity, onChange: (v) => update("darkOpacity", v), format: percent })
				),
				h("section", { className: "seekcodeCodexThemeGroup" },
					h("h3", { className: "seekcodeCodexThemeSubheading" }, "右侧分割线"),
					h(RangeSetting, { id: "scc-divider-width", label: "宽度", min: 0, max: 2, step: .25, value: settings.dividerWidth, onChange: (v) => update("dividerWidth", v), format: (v) => `${v}px` }),
					h(RangeSetting, { id: "scc-divider-light", label: "浅色模式可见度", min: 0, max: .6, step: .01, value: settings.lightDividerOpacity, onChange: (v) => update("lightDividerOpacity", v), format: percent }),
					h(RangeSetting, { id: "scc-divider-dark", label: "深色模式可见度", min: 0, max: .8, step: .01, value: settings.darkDividerOpacity, onChange: (v) => update("darkDividerOpacity", v), format: percent })
				)
			)
		),
		h("div", { className: "seekcodeCodexThemeResetRow" },
			h(Button, { variant: "outline", size: "sm", onClick: () => saveSettings(DEFAULTS) }, "恢复默认设置")
	)
	);
}

const name = "seekcode-codex-theme";
const inject = ["slots"];
function apply(ctx) {
	ensureStyle();
	applySettings(readSettings());
	refreshDynamicDom();
	let refreshScheduled = false;
	const navObserver = new MutationObserver(() => {
		if (refreshScheduled) return;
		refreshScheduled = true;
		requestAnimationFrame(() => {
			refreshScheduled = false;
			refreshDynamicDom();
		});
	});
	navObserver.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
	window.addEventListener("storage", (event) => {
		if (event.key === STORAGE_KEY) {
			const settings = readSettings();
			applySettings(settings);
			listeners.forEach((listener) => listener(settings));
		}
	});
	ctx.slots.inject("settings.section", () => ctx.slots.register({
		name: "settings.section",
		id: "seekcode-codex-theme",
		order: -100,
		label: () => "外观"
	}, ThemeSettings));
}

exports.name = name;
exports.inject = inject;
exports.apply = apply;
return module.exports;
} });
