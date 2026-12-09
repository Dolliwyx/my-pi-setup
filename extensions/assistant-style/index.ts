import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { AssistantMessageComponent, UserMessageComponent, getAgentDir, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { Markdown, Text, compositeTuiLine, sliceByColumn, truncateToWidth, visibleWidth, type Component } from "@earendil-works/pi-tui";

import { renderAssistantTable } from "./table.ts";

const ASSISTANT_TEXT_COMPONENT = Symbol.for("pi.ccstyle.assistant-text-component");
const ASSISTANT_TEXT_RENDER_PATCH = Symbol.for("pi.ccstyle.assistant-text-render-patch");
const USER_TEXT_COMPONENT = Symbol.for("local.assistant-style.user-text-component");
const USER_MESSAGE_RENDER_PATCH = Symbol.for("local.assistant-style.user-message-render-patch");

function conversationWidth(width: number): number {
	return Math.min(100, width);
}

function conversationInset(width: number, column: number): string {
	return " ".repeat(Math.max(0, Math.floor((width - column) / 2)));
}

// Constrain the actual container, not individual tool rows, so grouped tools and their hit targets agree.
export function centerContainer(container: any, enabled: () => boolean): () => void {
	const render = container.render;
	const handleMouse = container.handleMouse;
	let cached: { width: number; source: string[]; lines: string[] } | undefined;
	let active = true;
	const centeredRender = function (this: any, width: number): string[] {
		if (!active) return render.call(this, width);
		const column = enabled() ? conversationWidth(width) : width;
		const source = render.call(this, column);
		if (column === width) return source;
		if (cached?.width === width && cached.source === source) return cached.lines;
		const inset = conversationInset(width, column);
		// Explicit default-color cells prevent terminals extending a diff's last background into the margin.
		const right = "\x1b[0m" + " ".repeat(width - column - inset.length);
		const lines = source.map((line: string) => {
			if (line.includes("\x1b_G") || line.includes("\x1b]1337;File=")) return line;
			// Pi strips prompt zone markers only at the start of a row.
			const zone = line.match(/^(?:\x1b\]133;[ABC](?:\x07|\x1b\\))+/)?.[0] ?? "";
			const body = line.slice(zone.length);
			return zone + inset + (visibleWidth(body) > column ? truncateToWidth(body, column, "") : body) + right;
		});
		cached = { width, source, lines };
		return lines;
	};
	const centeredMouse = function (this: any, event: any) {
		if (!active) return handleMouse.call(this, event);
		const column = enabled() ? conversationWidth(event.width) : event.width;
		const x = event.x - Math.floor((event.width - column) / 2);
		if (x < 0 || x >= column) return undefined;
		return handleMouse.call(this, { ...event, x, width: column });
	};
	container.render = centeredRender;
	container.handleMouse = centeredMouse;
	return () => {
		active = false;
		cached = undefined;
		if (container.render === centeredRender) container.render = render;
		if (container.handleMouse === centeredMouse) container.handleMouse = handleMouse;
	};
}

// pi-cc hit-tests rows by rendering the transcript's individual children at the
// terminal width. Keep those calls at the same width as the centered transcript;
// alternating widths otherwise re-wrap every historical diff on mouse movement.
function constrainTranscriptChildren(container: any, enabled: () => boolean): () => void {
	const render = container.render;
	const mounted = new Map<any, () => void>();
	let active = true;
	const constrain = (width: number) => active && enabled() ? conversationWidth(width) : width;
	const wrap = (child: any, name: string, widthIndex: number): (() => void) => {
		const original = child[name];
		const descriptor = Object.getOwnPropertyDescriptor(child, name);
		const userRender = name === "render" && child instanceof UserMessageComponent;
		let stickySource: string[] | undefined;
		let stickyLines: string[] | undefined;
		if (typeof original !== "function" || (descriptor && !descriptor.writable) || (!descriptor && !Object.isExtensible(child))) return () => {};
		const installed = function (this: any, ...args: any[]) {
			if (typeof args[widthIndex] === "number") args[widthIndex] = constrain(args[widthIndex]);
			// Follow prototype changes made by other extensions after this child was mounted.
			const method = descriptor ? original : Object.getPrototypeOf(this)[name];
			const result = method.apply(this, args);
			// pi-cc treats the first nonblank row after its start marker as the prompt.
			// Mark the actual text row rather than the decorative rounded cap.
			const start = "\x1b_cc:p\x07";
			if (userRender && active && enabled() && Array.isArray(result) && result.length >= 3 && result[0].includes(start) && /▗▄+▖/.test(result[0])) {
				if (stickySource === result) return stickyLines;
				stickySource = result;
				stickyLines = [...result];
				stickyLines[0] = stickyLines[0].replaceAll(start, "");
				stickyLines[1] = stickyLines[1].replaceAll(start, "") + start;
				return stickyLines;
			}
			return result;
		};
		child[name] = installed;
		return () => {
			if (child[name] !== installed) return;
			if (descriptor) Object.defineProperty(child, name, descriptor);
			else delete child[name];
		};
	};
	const sync = () => {
		const current = new Set(container.children);
		for (const [child, restore] of mounted) {
			if (current.has(child)) continue;
			restore();
			mounted.delete(child);
		}
		for (const child of current) {
			if (mounted.has(child) || !child) continue;
			const restoreRender = wrap(child, "render", 0);
			const restoreHitTest = wrap(child, "childAtRow", 1);
			mounted.set(child, () => { restoreRender(); restoreHitTest(); });
		}
	};
	const installed = function (this: any, width: number) {
		if (active) sync();
		return render.call(this, width);
	};
	container.render = installed;
	return () => {
		active = false;
		for (const restore of mounted.values()) restore();
		mounted.clear();
		if (container.render === installed) container.render = render;
	};
}

// Resize pi-cc's sticky prompt after its normal composition, including its mouse hitbox.
export function installStickyHeaderLayout(tui: any, enabled: () => boolean): () => void {
	const view = tui.valueOf?.() ?? tui;
	const name = "compositeScrollToEndIndicator";
	const original = view[name];
	if (typeof original !== "function") return () => {};
	const descriptor = Object.getOwnPropertyDescriptor(view, name);
	const stateKey = Symbol.for("pi.ccstyle.sticky-prompt-state");
	let active = true;
	const installed = function (this: any, screen: string[], layout: any, width: number) {
		const method = descriptor ? original : Object.getPrototypeOf(this)[name];
		const result = method.call(this, screen, layout, width);
		const state = (globalThis as any)[stateKey];
		if (!active || !enabled() || !state?.visible || state.layout !== layout || state.width <= 100 || state.row < 0 || state.row >= result.length) return result;
		const base = screen[state.row] ?? "";
		if (base.includes("\x1b_G") || base.includes("\x1b]1337;File=")) return result;
		const column = conversationWidth(state.width);
		const contentWidth = layout.primaryScrollView?.getContentWidth?.(width) ?? state.width;
		const x = state.x + Math.max(0, Math.min(state.width - column, Math.floor((contentWidth - column) / 2)));
		const hint = " [click to jump]";
		const body = stripVTControlCharacters(truncateToWidth(state.text, column - visibleWidth(hint) - 1, "…"));
		const plain = ` ${body}${" ".repeat(Math.max(0, column - 1 - visibleWidth(body) - visibleWidth(hint)))}${hint}`;
		let bar = plain;
		try {
			if (state.theme?.bg && state.theme?.fg) bar = state.theme.bg("userMessageBg", state.theme.fg(state.hovered ? "text" : "dim", plain));
		} catch { /* Match pi-cc's unstyled fallback. */ }
		const next = [...result];
		next[state.row] = compositeTuiLine(base.replace(/\x1b_cc:[pP]\x07/g, ""), bar, x, column, width);
		state.x = x;
		state.width = column;
		return next;
	};
	view[name] = installed;
	return () => {
		active = false;
		if (view[name] !== installed) return;
		if (descriptor) Object.defineProperty(view, name, descriptor);
		else delete view[name];
	};
}

// Fullscreen flashes use physical screen coordinates rather than the overlay resolver.
function installFlashLayout(view: any, enabled: () => boolean): () => void {
	const original = view.compositeFlashes;
	if (typeof original !== "function") return () => {};
	const descriptor = Object.getOwnPropertyDescriptor(view, "compositeFlashes");
	let active = true;
	const installed = function (this: any, screen: string[], width: number, height: number) {
		if (!active || !enabled() || width <= 100) return original.call(this, screen, width, height);
		const column = conversationWidth(width);
		const right = Math.floor((width - column) / 2) + column;
		const lines = this.flashes.render(column).slice(-height);
		if (!lines.length) return screen;
		const result = [...screen];
		while (result.length < height) result.push("");
		for (const [row, line] of lines.entries()) {
			const text = truncateToWidth(line, column, "");
			const size = visibleWidth(text);
			if (size) result[row] = compositeTuiLine(result[row] ?? "", text, right - size, size, width);
		}
		return result;
	};
	view.compositeFlashes = installed;
	return () => {
		active = false;
		if (view.compositeFlashes !== installed) return;
		if (descriptor) Object.defineProperty(view, "compositeFlashes", descriptor);
		else delete view.compositeFlashes;
	};
}

// pi-cc intercepts dock presses before Pi dispatches them to centered containers.
function guardDockMargin(view: any, enabled: () => boolean) {
	let installed: any;
	let active = true;
	let descriptor: PropertyDescriptor | undefined;
	const sync = () => {
		if (!active || typeof view.handleViewportInput !== "function" || view.handleViewportInput === installed) return;
		const next = view.handleViewportInput;
		descriptor = Object.getOwnPropertyDescriptor(view, "handleViewportInput");
		installed = function (this: any, data: string) {
			const press = /^\x1b\[<(0|4|8|12|16|20|24|28);(\d+);(\d+)M$/.exec(data);
			const width = this.terminal?.columns ?? 0;
			const dock = this.currentLayout?.root?.children?.[1]?.clip;
			if (active && press && enabled() && width > 100 && dock) {
				const x = Number(press[2]) - 1, y = Number(press[3]) - 1;
				const left = Math.floor((width - 100) / 2);
				if (y >= dock.y && y < dock.y + dock.height && (x < left || x >= left + 100)) return { consume: true };
			}
			return next.call(this, data);
		};
		view.handleViewportInput = installed;
	};
	const dispose = () => {
		active = false;
		if (!installed || view.handleViewportInput !== installed) return;
		if (descriptor) Object.defineProperty(view, "handleViewportInput", descriptor);
		else delete view.handleViewportInput;
	};
	return { sync, dispose };
}

// Pi computes overlay rendering and hitboxes from the same layout resolver.
function installOverlayLayout(tui: any, enabled: () => boolean): () => void {
	const view = tui.valueOf?.() ?? tui;
	let owner = view;
	while (owner && !Object.hasOwn(owner, "resolveOverlayLayout")) owner = Object.getPrototypeOf(owner);
	const original = owner?.resolveOverlayLayout;
	if (typeof original !== "function") return () => {};
	// Both renderers share this method, while Pi's stable TUI reference follows mode changes.
	let active = true;
	const installed = function (this: any, options: any, height: number, width: number, termHeight: number) {
		if (!active || !enabled() || width <= 100 || this !== (tui.valueOf?.() ?? tui)) return original.call(this, options, height, width, termHeight);
		const column = conversationWidth(width);
		const layout = original.call(this, options, height, column, termHeight);
		return { ...layout, col: Math.max(0, Math.min(column - layout.width, layout.col)) + Math.floor((width - column) / 2) };
	};
	owner.resolveOverlayLayout = installed;
	return () => {
		active = false;
		if (owner.resolveOverlayLayout === installed) owner.resolveOverlayLayout = original;
	};
}

// Pi 1.7 mounts the document, pending messages, status, upper widgets, editor,
// lower widgets and footer in this order in both terminal renderers.
export function installConversationLayout(tui: any, enabled: () => boolean): () => void {
	const [document, ...inline] = tui.children ?? [];
	const [header, resources, chat] = document?.children ?? [];
	const containers = [header, resources, chat, ...inline];
	if (inline.length !== 6 || document?.children?.length !== 3 || !containers.every(container => typeof container?.render === "function" && typeof container?.handleMouse === "function")) {
		return () => {};
	}
	let view = tui.valueOf?.() ?? tui;
	const installDecorations = (renderer: any) => {
		const disposeSticky = installStickyHeaderLayout(renderer, enabled);
		const disposeFlash = installFlashLayout(renderer, enabled);
		return () => { disposeFlash(); disposeSticky(); };
	};
	let disposeDecorations = installDecorations(view);
	let dockGuard = guardDockMargin(view, enabled);
	const enabledForRender = () => {
		const current = tui.valueOf?.() ?? tui;
		if (current !== view) {
			disposeDecorations();
			dockGuard.dispose();
			view = current;
			disposeDecorations = installDecorations(view);
			dockGuard = guardDockMargin(view, enabled);
		}
		dockGuard.sync();
		return enabled();
	};
	const disposers = [...containers.map(container => constrainTranscriptChildren(container, enabled)), ...containers.map(container => centerContainer(container, enabledForRender)), () => { dockGuard.dispose(); disposeDecorations(); }, installOverlayLayout(tui, enabled)];
	return () => {
		for (const dispose of disposers.reverse()) dispose();
	};
}

// Markdown already caches its lines. Reuse the decorated rows too, including
// the two widths used by the transcript and pi-cc's full-width inspection.
class LayoutCache {
	private source?: string[];
	private readonly widths = new Map<number, string[]>();

	get(source: string[], width: number, layout: () => string[]): string[] {
		if (this.source !== source) {
			this.source = source;
			this.widths.clear();
		}
		const cached = this.widths.get(width);
		if (cached) return cached;
		const lines = layout();
		if (this.widths.size >= 2) this.widths.clear();
		this.widths.set(width, lines);
		return lines;
	}

	invalidate(): void {
		this.source = undefined;
		this.widths.clear();
	}
}

class AssistantText implements Component {
	readonly [ASSISTANT_TEXT_COMPONENT]: any;
	private readonly markdown: Markdown;
	private readonly layout = new LayoutCache();
	private text: string;
	private streaming: boolean;

	constructor(source: any, private readonly enabled: () => boolean, private readonly getTheme: () => Theme | undefined, private readonly isStreaming: () => boolean) {
		this[ASSISTANT_TEXT_COMPONENT] = source;
		this.streaming = isStreaming();
		this.text = source.text;
		const markdownTheme = { ...source.theme };
		this.markdown = new Markdown(
			this.text, 0, 0, markdownTheme, source.defaultTextStyle, source.options,
		);
		// Hide generated heading markers and fence rows without changing message text.
		const markdown = this.markdown as any;
		const renderToken = markdown.renderToken;
		markdown.renderTable = function (token: any, width: number, nextType?: string, style?: any) {
			const rows = [token.header, ...token.rows].map((row: any[]) => row.map(cell => this.renderInlineTokens(cell.tokens ?? [], style)));
			const lines = renderAssistantTable(rows, token.align, width, source.theme.bold,
				text => getTheme()?.fg("borderMuted", text) ?? source.theme.hr(text),
				(text, width) => this.wrapCellText(text, width, style?.stylePrefix));
			if (nextType && nextType !== "space") lines.push("");
			return lines;
		};
		markdown.renderToken = function (token: any, width: number, nextType?: string, style?: any) {
			const theme = getTheme();
			markdownTheme.bold = theme?.name === "claude-code" && token.type !== "heading"
				? (text: string) => theme.style(text, { fg: "accent", bold: true })
				: source.theme.bold;
			const displayToken = token.type === "heading" && token.depth > 2 ? { ...token, depth: 2 } : token;
			const lines = renderToken.call(this, displayToken, width, nextType, style);
			if (token.type === "code") {
				lines.shift();
				lines.splice(nextType && nextType !== "space" ? -2 : -1, 1);
			}
			return lines;
		};
	}

	render(width: number): string[] {
		const source = this[ASSISTANT_TEXT_COMPONENT];
		if (!this.enabled()) return source.render(width);
		if (this.text !== source.text || this.streaming !== this.isStreaming()) {
			this.text = source.text;
			this.streaming = this.isStreaming();
			this.markdown.setText(this.text);
		}
		const column = conversationWidth(width);
		const gutter = column < 5 ? 0 : 3;
		const lines = this.markdown.render(Math.max(1, column - gutter));
		return this.layout.get(lines, width, () => {
			const inset = conversationInset(width, column);
			const icon = this.getTheme()?.fg?.("accent", "•") ?? "•";
			let first = true;
			return lines.map((line) => {
				const marked = first && stripVTControlCharacters(line).trim().length > 0;
				if (marked) first = false;
				return truncateToWidth(`${inset}${gutter ? (marked ? ` ${icon} ` : "   ") : ""}${line}`, Math.max(0, width), "");
			});
		});
	}

	invalidate(): void {
		this[ASSISTANT_TEXT_COMPONENT].invalidate();
		this.markdown.invalidate();
		this.layout.invalidate();
	}
}

type AssistantTextPatch = { dispose(): void };

export function installAssistantTextRendering(isEnabled = () => true, getTheme: () => Theme | undefined = () => undefined): () => void {
	const host = globalThis as unknown as Record<symbol, AssistantTextPatch | undefined>;
	host[ASSISTANT_TEXT_RENDER_PATCH]?.dispose();
	const prototype = AssistantMessageComponent.prototype as any;
	const original = prototype.render;
	const views = new WeakMap<object, AssistantText>();
	let active = true;
	const enabled = () => active && isEnabled();
	const installed = function (this: any, width: number): string[] {
		// A disposed wrapper can remain underneath another extension's render wrapper.
		if (!active) return original.call(this, width);
		const children = this.contentContainer?.children ?? [];
		for (let i = 0; i < children.length; i++) {
			const source = children[i]?.[ASSISTANT_TEXT_COMPONENT] ?? children[i];
			if (!(source instanceof Markdown) || (source as any).defaultTextStyle?.italic) continue;
			if (!enabled()) {
				children[i] = source;
				continue;
			}
			let view = views.get(source);
			if (!view) {
				view = new AssistantText(source, enabled, getTheme, () => !!this.isStreaming);
				views.set(source, view);
			}
			children[i] = view;
		}
		return original.call(this, width);
	};
	const patch: AssistantTextPatch = {
		dispose() {
			active = false;
			if (prototype.render === installed) prototype.render = original;
			if (host[ASSISTANT_TEXT_RENDER_PATCH] === patch) delete host[ASSISTANT_TEXT_RENDER_PATCH];
		},
	};
	prototype.render = installed;
	host[ASSISTANT_TEXT_RENDER_PATCH] = patch;
	return () => patch.dispose();
}

class UserText implements Component {
	readonly [USER_TEXT_COMPONENT]: any;
	private readonly markdown: Markdown;
	private readonly layout = new LayoutCache();
	private text: string;

	constructor(source: any, private readonly enabled: () => boolean) {
		this[USER_TEXT_COMPONENT] = source;
		this.text = source.text;
		this.markdown = new Markdown(
			this.text, 2, 1, source.theme, source.defaultTextStyle, source.options,
		);
	}

	render(width: number): string[] {
		const source = this[USER_TEXT_COMPONENT];
		if (!this.enabled()) return source.render(width);
		if (this.text !== source.text) {
			this.text = source.text;
			this.markdown.setText(this.text);
		}
		if (width < 12) return source.render(width).map(line => truncateToWidth(line, Math.max(0, width), ""));
		const column = conversationWidth(width);
		const maxWidth = Math.max(6, Math.floor(column * 0.75));
		const lines = this.markdown.render(maxWidth);
		return this.layout.get(lines, width, () => {
			// Terminal images own their positioning; leave those messages native.
			if (lines.some(line => line.includes("\x1b_G") || line.includes("\x1b]1337;File="))) return source.render(width);
			const bubbleWidth = lines.reduce((size, line) => Math.min(maxWidth, Math.max(size, visibleWidth(stripVTControlCharacters(line).trimEnd()) + 2)), 6);
			const left = conversationInset(width, column) + " ".repeat(column - bubbleWidth);
			// Use the exact bubble background as the foreground of the half-cell caps.
			const bg = source.defaultTextStyle?.bgColor?.(" ")?.match(/^\x1b\[(48[;:][\d;:]+|4[0-7]|10[0-7])m/)?.[1];
			const fg = bg && (bg.startsWith("48") ? `38${bg.slice(2)}` : String(Number(bg) - 10));
			return lines.map((line, index) => {
				if (fg && lines.length >= 3 && (index === 0 || index === lines.length - 1)) {
					const cap = index === 0 ? `▗${"▄".repeat(bubbleWidth - 2)}▖` : `▝${"▀".repeat(bubbleWidth - 2)}▘`;
					return `${left}\x1b[0m\x1b[${fg}m${cap}\x1b[0m`;
				}
				return `${left}${sliceByColumn(line, 0, bubbleWidth, true)}\x1b[0m`;
			});
		});
	}

	invalidate(): void {
		this[USER_TEXT_COMPONENT].invalidate();
		this.markdown.invalidate();
		this.layout.invalidate();
	}
}

export function installUserMessageRendering(isEnabled = () => true): () => void {
	const host = globalThis as unknown as Record<symbol, AssistantTextPatch | undefined>;
	host[USER_MESSAGE_RENDER_PATCH]?.dispose();
	const prototype = UserMessageComponent.prototype as any;
	const original = prototype.render;
	const views = new WeakMap<object, UserText>();
	let active = true;
	const enabled = () => active && isEnabled();
	const installed = function (this: any, width: number): string[] {
		// A disposed layer may remain beneath another extension's fullscreen wrapper.
		if (!active) return original.call(this, width);
		for (let i = 0; i < this.children.length; i++) {
			const source = this.children[i]?.[USER_TEXT_COMPONENT] ?? this.children[i];
			if (!(source instanceof Markdown)) continue;
			if (!enabled()) {
				this.children[i] = source;
				continue;
			}
			let view = views.get(source);
			if (!view) {
				view = new UserText(source, enabled);
				views.set(source, view);
			}
			this.children[i] = view;
		}
		return original.call(this, width);
	};
	const patch: AssistantTextPatch = {
		dispose() {
			active = false;
			if (prototype.render === installed) prototype.render = original;
			if (host[USER_MESSAGE_RENDER_PATCH] === patch) delete host[USER_MESSAGE_RENDER_PATCH];
		},
	};
	prototype.render = installed;
	host[USER_MESSAGE_RENDER_PATCH] = patch;
	return () => patch.dispose();
}

export function createStyleEnabledReader(settingsPath = join(getAgentDir(), "pi-cc-extensions.json")) {
	let cached = false;
	let enabled = true;
	return () => {
		// Read once per synchronous render pass, not once per historical message.
		if (!cached) {
			cached = true;
			queueMicrotask(() => { cached = false; });
			try {
				enabled = JSON.parse(readFileSync(settingsPath, "utf8")).mode !== "off";
			} catch {
				enabled = true;
			}
		}
		return enabled;
	};
}

// The stable TUI reference survives session replacement; extension instances do not.
const layoutOwnerKey = Symbol.for("local.assistant-style.layout-owners");
const layoutOwners: WeakMap<object, () => void> = (globalThis as any)[layoutOwnerKey] ??= new WeakMap();

export default function (pi: ExtensionAPI): void {
	let dispose: ((preserveLayout?: boolean) => void) | undefined;
	const isEnabled = createStyleEnabledReader();

	const timingEntry = "assistant-style.turn-timing";
	let startedAt: number | undefined;
	pi.registerEntryRenderer<string>(timingEntry, (entry, _options, theme) => {
		if (!isEnabled() || typeof entry.data !== "string") return;
		return new Text(theme.style(entry.data, { fg: "dim", italic: true }), 1, 0);
	});
	pi.on("before_agent_start", (_event, ctx) => {
		startedAt = ctx.mode === "tui" && ctx.hasUI ? performance.now() : undefined;
	});
	pi.on("agent_settled", () => {
		const start = startedAt;
		startedAt = undefined;
		if (start === undefined || !isEnabled()) return;
		const seconds = Math.floor((performance.now() - start) / 1000);
		const time = new Date(Date.now()).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
		const duration = [seconds >= 3600 && `${Math.floor(seconds / 3600)}h`, seconds >= 60 && `${Math.floor(seconds / 60) % 60}m`, `${seconds % 60}s`].filter(Boolean).join(" ");
		pi.appendEntry(timingEntry, `Worked for ${duration} · ${time}`);
	});
	pi.registerToolRenderer((toolName, next) => {
		const original = next();
		const renderCall = original?.renderCall;
		if (toolName !== "read" || !renderCall) return original;
		return {
			...original,
			renderCall(args, theme, context) {
				const inputPath = args?.file_path ?? args?.path;
				const path = typeof inputPath === "string" ? inputPath.replace(/^@/, "") : undefined;
				if (!isEnabled() || typeof path !== "string" || basename(path) !== "SKILL.md") {
					return renderCall(args, theme, context);
				}
				const skill = basename(dirname(resolve(context.cwd, path))) || "SKILL.md";
				return new Text(`${theme.fg("toolTitle", theme.bold("Skill"))} ${theme.fg("dim", `· ${skill}`)}`, 0, 0);
			},
		};
	});
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui" || !ctx.hasUI) return;
		dispose?.();
		const disposeAssistant = installAssistantTextRendering(isEnabled, () => ctx.ui.theme);
		const disposeUser = installUserMessageRendering(isEnabled);
		let disposeLayout: (() => void) | undefined;
		// A widget factory receives the live TUI even when installed via /reload.
		const probe = "assistant-style.layout-probe";
		ctx.ui.setWidget?.(probe, (tui) => {
			layoutOwners.get(tui)?.();
			const restore = installConversationLayout(tui, isEnabled);
			layoutOwners.set(tui, restore);
			disposeLayout = () => {
				if (layoutOwners.get(tui) !== restore) return;
				layoutOwners.delete(tui);
				restore();
			};
			return new Text("", 0, 0);
		});
		ctx.ui.setWidget?.(probe, undefined);
		dispose = (preserveLayout) => {
			if (!preserveLayout) disposeLayout?.();
			disposeUser();
			disposeAssistant();
		};
	});
	pi.on("session_shutdown", (event) => {
		// Reload must still restore the native layout if the extension is removed.
		// shortcut: replacement assumes a successor, use /reload to remove the extension.
		dispose?.(event.reason === "new" || event.reason === "fork" || event.reason === "resume");
		dispose = undefined;
	});
}
