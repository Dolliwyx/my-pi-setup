import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	AssistantMessageComponent,
	CustomEditor,
	Theme,
	UserMessageComponent,
	getMarkdownTheme,
	initTheme,
} from "@earendil-works/pi-coding-agent";
import { Container, Markdown, TuiAltScreen, TuiMainScreen, visibleWidth } from "@earendil-works/pi-tui";
import assistantStyle, { centerContainer, createStyleEnabledReader, installAssistantTextRendering, installConversationLayout } from "../index.ts";

const fence = "`".repeat(3);
let styleEnabled = true;
let dispose: () => void;

const message = (content: any[]) => ({
	role: "assistant", content, stopReason: "stop", timestamp: Date.now(),
});
const text = (value: string) => ({ type: "text", text: value });
const plain = (component: any, width = 60): string[] =>
	component.render(width).map((line: string) => stripVTControlCharacters(line).trimEnd());
const dotCount = (lines: string[]) => lines.filter((line) => line.startsWith(" • ")).length;
const code = (body: string, language = "js") => `${fence}${language}\n${body}\n${fence}`;

beforeEach(() => {
	initTheme("dark");
	styleEnabled = true;
	dispose = installAssistantTextRendering(() => styleEnabled);
});

afterEach(() => {
	dispose();
});

test("one gutter per text block, not per paragraph; wrapped lines align", () => {
	const component = new AssistantMessageComponent(message([
		text("First block wraps across several narrow lines.\n\nAnother paragraph."),
		text("Second block."),
	]) as any);
	const lines = plain(component, 24);
	assert.equal(dotCount(lines), 2);
	assert(lines.some((line) => line.startsWith("   ") && line.trim() && !line.startsWith(" • ")));
	assert(lines.includes(" • Second block."));
});

test("assistant headings render without hash prefixes; literal hashes are preserved", () => {
	const headings = Array.from({ length: 6 }, (_, i) => `${"#".repeat(i + 1)} Heading ${i + 1}`);
	const component = new AssistantMessageComponent(message([text([...headings, "`### literal`"].join("\n\n"))]) as any);
	const lines = plain(component).map((line) => line.replace(/^ • /, "").trim()).filter(Boolean);
	assert.deepEqual(lines, [...headings.map((heading) => heading.replace(/^#+ /, "")), "### literal"]);
});

test("claude-code uses the accent for bold assistant prose only", () => {
	const theme = new Theme(
		{ accent: "#b1b9f9", muted: "#999999", text: "#ffffff", thinkingXhigh: "#c46686" },
		{ selectedBg: "#264f78" }, "truecolor", { name: "claude-code" },
	);
	dispose = installAssistantTextRendering(() => styleEnabled, () => theme);
	const component = new AssistantMessageComponent(message([text("Plain **Accent** plain")]) as any);
	const bold = theme.style("Accent", { fg: "accent", bold: true });
	assert(component.render(60).some((line) => line.includes(`Plain ${bold} plain`)));
});

test("assistant tables adapt to width, preserve alignment and restore native rendering", () => {
	const markdown = "| File | Description | Status |\n| --- | --- | ---: |\n| `src/very-long-directory/application.ts` | Initialize the application with default settings | Ready |\n| `src/test.ts` | Run tests | OK |\n| `a.ts` | Load config | OK |";
	const component = new AssistantMessageComponent(message([text(markdown)]) as any);
	const wide = plain(component, 100);
	assert(wide.some(line => line.includes("━")));
	assert(wide.some(line => line.includes("─")));
	assert(!wide.some(line => /[│┌┐└┘]/.test(line)));
	const medium = plain(component, 64);
	assert(medium.some(line => line.includes("━")));
	assert(medium.some(line => line.includes("Ready")));
	assert(medium.some(line => line.includes("Initialize the application")));
	const dividers = medium.find(line => line.includes("━"))!.trim().split(/ +/).map(part => part.length);
	assert(dividers[0] < dividers[1], "token-heavy column shrinks ahead of narrative prose");
	assert.equal(dividers[2], 8, "compact status column remains intact");
	assert(component.render(64).some(line => /\x1b\[[\d;]*m[^\n]*src\//.test(line)));
	assert(plain(new UserMessageComponent(markdown), 100).some(line => line.includes("┌")));
	assert(plain(new Markdown(markdown, 0, 0, getMarkdownTheme()), 100).some(line => line.includes("┌")));
	const narrow = plain(component, 25);
	assert(narrow.some(line => line.includes("File:")));
	assert(narrow.some(line => line.includes("Status: Ready")));
	for (const width of [12, 25, 64, 100, 180]) {
		assert(component.render(width).every(line => visibleWidth(line) <= width));
	}
	styleEnabled = false;
	assert(plain(component, 100).some(line => line.includes("┌")));
});

test("very narrow tables keep wide characters when the gutter would hide them", () => {
	const component = new AssistantMessageComponent(message([text("| X |\n| --- |\n| 日 |")]) as any);
	assert(plain(component, 4).some(line => line.includes("日")));
});

test("table transformers refresh when streaming finishes with identical source", () => {
	const source = message([text("| Status |\n| --- |\n| VALUE |")]);
	const transformer = (markdown: string, context: any) => markdown.replace("VALUE", context.isStreaming ? "Pending" : "Done");
	const component = new AssistantMessageComponent(source as any, false, getMarkdownTheme(), "Thinking...", 1, [transformer]);
	component.updateContent(source as any, true);
	assert(plain(component, 60).some(line => line.includes("Pending")));
	component.updateContent(source as any, false);
	assert(plain(component, 60).some(line => line.includes("Done")));
	assert(!plain(component, 60).some(line => line.includes("Pending")));
});

test("assistant table alignment, Unicode and streaming updates", () => {
	const table = "| Left | Center | Right |\n| :--- | :---: | ---: |\n| 日本 | x | 1 |\n| abc | xx | 22 |";
	const component = new AssistantMessageComponent(message([text(table)]) as any);
	const lines = plain(component, 80);
	assert(lines.some(line => line.includes(" 日本     ") && line.endsWith("1")));
	assert(lines.some(line => line.includes("   x   ") && line.endsWith("1")));
	assert(lines.some(line => line.includes("   xx  ") && line.endsWith("22")));
	component.updateContent(message([text(table.replace("日本", "更新"))]) as any, true);
	assert(plain(component, 80).some(line => line.includes("更新")));
	assert(!plain(component, 80).some(line => line.includes("日本")));
});

test("code fences disappear while source and syntax highlighting remain", () => {
	const original = message([text(`Result:\n\n${code("const answer = 42;")}`)]);
	const saved = JSON.stringify(original);
	const component = new AssistantMessageComponent(original as any);
	const lines = plain(component);
	assert(!lines.some((line) => line.trim().startsWith(fence)));
	assert(lines.some((line) => line.trim() === "const answer = 42;"));
	assert(component.render(60).some((line: string) => /\x1b\[[\d;]*m/.test(line) && line.includes("answer")));
	assert.equal(JSON.stringify(original), saved);
});

test("a code-only response still receives its text-block gutter", () => {
	const lines = plain(new AssistantMessageComponent(message([text(code("answer()"))]) as any));
	assert.equal(dotCount(lines), 1);
	assert(lines.some((line) => line.startsWith(" • ") && line.includes("answer()")));
});

test("literal triple backticks inside longer fences are preserved", () => {
	const markdown = `${fence}\`md\n${fence}js\nexample()\n${fence}\n${fence}\``;
	const lines = plain(new AssistantMessageComponent(message([text(markdown)]) as any));
	assert(lines.some((line) => line.includes(`${fence}js`)));
	assert(lines.some((line) => line.trim() === fence));
	assert(lines.some((line) => line.includes("example()")));
});

test("adjacent code blocks, following prose, and empty code retain their contents", () => {
	for (const markdown of [
		`${code("first()") }\nAfter`,
		`${code("first()") }\n${code("second()")}`,
		`${code("")}\nAfter`,
		`~~~js\nfirst()\n~~~\nAfter`,
		`> ${fence}js\n> first()\n> ${fence}\n\nAfter`,
	]) {
		const lines = plain(new AssistantMessageComponent(message([text(markdown)]) as any));
		assert(!lines.some((line) => line.includes(fence)));
		if (markdown.includes("first()")) assert(lines.some((line) => line.includes("first()")));
		if (markdown.includes("second()")) assert(lines.some((line) => line.includes("second()")));
		if (markdown.includes("After")) assert(lines.some((line) => line.includes("After")));
	}
});

test("streaming updates reuse text blocks without duplicating dots or stale content", () => {
	const component = new AssistantMessageComponent(message([text("Starting")]) as any);
	assert.equal(dotCount(plain(component)), 1);
	for (const value of ["Updated text", `Updated text\n\n${fence}js\nanswer()`, code("finished()")]) {
		component.updateContent(message([text(value)]) as any, true);
		const lines = plain(component);
		assert.equal(dotCount(lines), 1);
		assert(!lines.some((line) => line.includes("Starting")));
		assert(!lines.some((line) => line.trim() === fence || line.trim() === `${fence}js`));
	}
});

test("wide characters and terminal widths from zero to eighty stay within bounds", () => {
	const component = new AssistantMessageComponent(message([
		text(`你好 👩‍💻 café é — words that wrap\n\n${code("const longName = '你好 world';")}`),
	]) as any);
	for (const width of [0, 1, 2, 3, 4, 5, 8, 12, 24, 80]) {
		for (const line of component.render(width)) {
			assert(visibleWidth(line) <= width, `line exceeds width ${width}: ${JSON.stringify(line)}`);
		}
	}
});

test("visible thinking, error messages, user prompts, and standalone tool Markdown stay native", () => {
	const component = new AssistantMessageComponent(message([
		{ type: "thinking", thinking: code("private_thought()", "py") },
		text("Visible reply"),
	]) as any, false);
	const lines = plain(component);
	assert.equal(dotCount(lines), 1);
	assert(lines.some((line) => line.trim() === `${fence}py`));
	assert(lines.some((line) => line.trim() === fence));
	const toolMarkdown = new Markdown(code("tool_result()"), 0, 0, getMarkdownTheme());
	assert(plain(toolMarkdown).some((line) => line === `${fence}js`));
	assert.equal(dotCount(plain(toolMarkdown)), 0);
	const user = new UserMessageComponent(code("user_example()"));
	assert(plain(user).some((line) => line.trim() === `${fence}js`));
	assert.equal(dotCount(plain(user)), 0);
	const error = new AssistantMessageComponent({ ...message([]), stopReason: "error", errorMessage: "example failure" } as any);
	assert.equal(dotCount(plain(error)), 0);
	assert(plain(error).some((line) => line.includes("example failure")));
});

test("off mode restores native rendering, then on mode restores one gutter", () => {
	const component = new AssistantMessageComponent(message([text(code("answer()"))]) as any);
	assert.equal(dotCount(plain(component)), 1);
	styleEnabled = false;
	const native = plain(component);
	assert.equal(dotCount(native), 0);
	assert(native.some((line) => line.trim() === `${fence}js`));
	styleEnabled = true;
	assert.equal(dotCount(plain(component)), 1);
	assert(!plain(component).some((line) => line.includes(fence)));
});

test("reload and stale disposal do not stack gutters; shutdown restores native output", () => {
	const component = new AssistantMessageComponent(message([text(code("answer()"))]) as any);
	assert.equal(dotCount(plain(component)), 1);
	const previous = dispose;
	dispose = installAssistantTextRendering(() => styleEnabled);
	previous();
	assert.equal(dotCount(plain(component)), 1);
	assert(!plain(component).some((line) => line.includes(fence)));
	dispose();
	assert.equal(dotCount(plain(component)), 0);
	assert(plain(component).some((line) => line.trim() === `${fence}js`));
});

test("conversation containers render at the same width and translate mouse coordinates", () => {
	let enabled = true;
	const container = {
		render: (width: number) => ["x".repeat(width)],
		handleMouse: (event: any) => event,
	};
	const dispose = centerContainer(container, () => enabled);
	try {
		assert.deepEqual(container.render(180), [" ".repeat(40) + "x".repeat(100) + "\x1b[0m" + " ".repeat(40)]);
		assert.deepEqual(container.render(80), ["x".repeat(80)]);
		assert.deepEqual(container.handleMouse({ x: 43, width: 180, y: 2 }), { x: 3, width: 100, y: 2 });
		assert.equal(container.handleMouse({ x: 10, width: 180 }), undefined);
		enabled = false;
		assert.deepEqual(container.render(180), ["x".repeat(180)]);
	} finally {
		dispose();
	}
	assert.deepEqual(container.render(180), ["x".repeat(180)]);
});

test("widgets that ignore their assigned width cannot overflow the column", () => {
	const container = { render: () => ["x".repeat(120)], handleMouse() {} };
	const dispose = centerContainer(container, () => true);
	try {
		assert.equal(stripVTControlCharacters(container.render(180)[0]), " ".repeat(40) + "x".repeat(100) + " ".repeat(40));
	} finally { dispose(); }
});

test("highlighted rows reset the background before explicitly painting the right margin", () => {
	const highlight = "\x1b[48;2;57;59;55m";
	const container = { render: (width: number) => [highlight + "x".repeat(width)], handleMouse() {} };
	const dispose = centerContainer(container, () => true);
	try {
		const [line] = container.render(181);
		assert.equal(line, " ".repeat(40) + highlight + "x".repeat(100) + "\x1b[0m" + " ".repeat(41));
		assert.equal(visibleWidth(line), 181);
	} finally { dispose(); }
});

test("mouse inspection uses the same width as transcript rendering and keeps tool caches valid", () => {
	let enabled = true;
	class Tool {
		render(width: number) { return [String(width)]; }
		childAtRow(row: number, width: number) { return [row, width]; }
	}
	const tool = new Tool();
	const container = (children: any[] = []) => ({ children, render(width: number) { return this.children.flatMap(child => child.render(width)); }, handleMouse() {} });
	const chat = container([tool]);
	const editorChild = new Tool();
	const editor = container([editorChild]);
	const tui = { children: [container([container(), container(), chat]), container(), container(), container(), editor, container(), container()] };
	const dispose = installConversationLayout(tui, () => enabled);
	try {
		assert.deepEqual(chat.render(202), [" ".repeat(51) + "100\x1b[0m" + " ".repeat(51)]);
		assert.deepEqual(tool.render(202), ["100"]);
		assert.deepEqual(tool.childAtRow(2, 202), [2, 100]);
		editor.render(202);
		assert.deepEqual(editorChild.render(202), ["100"]);
		const next = new Tool();
		chat.children.push(next);
		chat.render(202);
		assert.deepEqual(next.render(202), ["100"]);
		chat.children.shift();
		chat.render(202);
		assert.deepEqual(tool.render(202), ["202"]);
		enabled = false;
		assert.deepEqual(next.render(202), ["202"]);
	} finally { dispose(); }
	assert.deepEqual(chat.render(202), ["202"]);
});

test("session replacement preserves the column until the next instance takes ownership", () => {
	const container = (children: any[] = []) => ({ children, render: (width: number) => ["x".repeat(width)], handleMouse() {} });
	const chat = container();
	const pending = container();
	const editor = container([Object.create(CustomEditor.prototype)]);
	const footer = container();
	const header = container(), resources = container(), status = container(), above = container(), below = container();
	const targets = [header, resources, chat, pending, status, above, editor, below, footer];
	const tui = {
		children: [container([header, resources, chat]), pending, status, above, editor, below, footer],
		flashes: { render: (width: number) => ["f".repeat(width)] },
		compositeFlashes: (_screen: string[], width: number, _height: number) => ["f".repeat(width)],
	};
	const ctx = { mode: "tui", hasUI: true, ui: { setWidget(_key: string, factory?: Function) { factory?.(tui); } } };
	const previous = process.env.PI_CODING_AGENT_DIR;
	const dir = mkdtempSync(join(tmpdir(), "assistant-style-layout-"));
	try {
		process.env.PI_CODING_AGENT_DIR = dir;
		for (const reason of ["new", "fork", "resume", "reload", "quit"]) {
			const handlers = new Map<string, Function>();
			assistantStyle({ registerToolRenderer() {}, registerEntryRenderer() {}, on: (name: string, handler: Function) => handlers.set(name, handler) } as any);
			handlers.get("session_start")!({}, ctx);
			for (const target of targets) {
				assert.equal(target.render(180)[0], " ".repeat(40) + "x".repeat(100) + "\x1b[0m" + " ".repeat(40));
				assert.equal(target.render(80)[0], "x".repeat(80));
			}
			editor.children = [container()]; // A dialog temporarily replaces the editor.
			assert.equal(editor.render(180)[0], " ".repeat(40) + "x".repeat(100) + "\x1b[0m" + " ".repeat(40));
			// Simulate an extension wrapping the flash renderer after this one.
			const flashes = tui.compositeFlashes;
			tui.compositeFlashes = (...args) => flashes.apply(tui, args);
			handlers.get("session_shutdown")!({ reason }, ctx);
			const retained = reason === "new" || reason === "fork" || reason === "resume";
			assert.equal(stripVTControlCharacters(tui.compositeFlashes([""], 180, 1)[0]).trim(), "f".repeat(retained ? 100 : 180));
			for (const target of targets) assert.equal(target.render(180)[0], retained ? " ".repeat(40) + "x".repeat(100) + "\x1b[0m" + " ".repeat(40) : "x".repeat(180));
		}
	} finally {
		if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previous;
		rmSync(dir, { recursive: true });
	}
});

test("overlays stay inside the conversation bounds in both renderers", () => {
	for (const Renderer of [TuiMainScreen, TuiAltScreen]) {
		const tui = new Renderer({} as any) as any;
		const doc = new Container();
		for (let i = 0; i < 3; i++) doc.addChild(new Container());
		tui.addChild(doc);
		for (let i = 0; i < 6; i++) tui.addChild(new Container());
		let enabled = true;
		const resolve = tui.resolveOverlayLayout;
		const dispose = installConversationLayout(tui, () => enabled);
		try {
			for (const options of [{ width: "100%" }, { width: 120, minWidth: 150 }, { width: 30, anchor: "top-right" }, { width: 30, col: 0 }]) {
				const native = resolve.call(tui, options, 5, 100, 40);
				const layout = tui.resolveOverlayLayout(options, 5, 181, 40);
				assert.deepEqual(layout, { ...native, col: native.col + 40 });
				assert.deepEqual(tui.resolveOverlayLayout(options, 5, 80, 40), resolve.call(tui, options, 5, 80, 40));
			}
			const extreme = tui.resolveOverlayLayout({ width: 20, margin: { left: 110 } }, 5, 180, 40);
			assert(extreme.col >= 40 && extreme.col + extreme.width <= 140);
			enabled = false;
			assert.deepEqual(tui.resolveOverlayLayout({ width: "100%" }, 5, 180, 40), resolve.call(tui, { width: "100%" }, 5, 180, 40));
		} finally { dispose(); }
		assert.equal(tui.resolveOverlayLayout, resolve);
	}
});

test("overlay layout follows Pi's stable TUI reference when switching renderers", () => {
	let current: any = new TuiMainScreen({} as any);
	const doc = new Container();
	for (let i = 0; i < 3; i++) doc.addChild(new Container());
	current.addChild(doc);
	for (let i = 0; i < 6; i++) current.addChild(new Container());
	const ref = { get children() { return current.children; }, valueOf: () => current };
	const dispose = installConversationLayout(ref, () => true);
	try {
		const next: any = new TuiAltScreen({ columns: 180 } as any);
		assert.equal(next.resolveOverlayLayout({ width: "100%" }, 5, 180, 40).width, 180);
		current = next;
		assert.equal(current.resolveOverlayLayout({ width: "100%" }, 5, 180, 40).width, 100);
		// Pi remounts the same inline containers on a renderer change.
		const nativeSticky = next.compositeScrollToEndIndicator;
		next.handleViewportInput = (data: string) => data;
		next.currentLayout = { root: { children: [{}, { clip: { y: 20, height: 10 } }] } };
		doc.children[0].render(180);
		assert.notEqual(next.compositeScrollToEndIndicator, nativeSticky);
		next.flashes = { render: () => ["Copied!"] };
		const flash = stripVTControlCharacters(next.compositeFlashes([" ".repeat(180)], 180, 1)[0]);
		assert.equal(flash.indexOf("Copied!"), 133);
		const outside = "\x1b[<0;1;21M", inside = "\x1b[<0;41;21M", wheel = "\x1b[<64;1;21M";
		assert.deepEqual(next.handleViewportInput(outside), { consume: true });
		next.hasOverlay = () => true;
		assert.deepEqual(next.handleViewportInput(outside), { consume: true });
		assert.equal(next.handleViewportInput(inside), inside);
		assert.equal(next.handleViewportInput(wheel), wheel);
		assert.equal(next.handleViewportInput("\x1b[<0;1;1M"), "\x1b[<0;1;1M");
	} finally { dispose(); }
	assert.equal(current.resolveOverlayLayout({ width: "100%" }, 5, 180, 40).width, 180);
});

test("disposed assistant layers beneath another renderer do not destroy the active cache", () => {
	dispose();
	const prototype = AssistantMessageComponent.prototype as any;
	const native = prototype.render;
	try {
		const oldDispose = installAssistantTextRendering();
		const oldLayer = prototype.render;
		prototype.render = function (this: any, width: number) { return oldLayer.call(this, width); };
		dispose = installAssistantTextRendering();
		oldDispose();
		const component = new AssistantMessageComponent(message([text("Still cached")]) as any);
		component.render(100);
		const children = (component as any).contentContainer.children;
		const view = children.find((child: any) => child[Symbol.for("pi.ccstyle.assistant-text-component")]);
		assert(view);
		component.render(100);
		assert(children.includes(view));
	} finally {
		dispose();
		prototype.render = native;
	}
});

test("assistant rows are reused when the transcript and inspection alternate widths", () => {
	const component = new AssistantMessageComponent(message([text("A long reply. ".repeat(50))]) as any);
	component.render(100);
	const view = (component as any).contentContainer.children.find((child: any) => child[Symbol.for("pi.ccstyle.assistant-text-component")]);
	const narrow = view.render(100);
	const wide = view.render(180);
	assert.strictEqual(view.render(100), narrow);
	assert.strictEqual(view.render(180), wide);
	component.invalidate();
	assert.notStrictEqual(view.render(100), narrow);
});

test("wide terminals center assistant replies in the same 100-column conversation", () => {
	const component = new AssistantMessageComponent(message([text("Hello")]) as any);
	assert(plain(component, 180).includes(" ".repeat(41) + "• Hello"));
	assert(plain(component, 60).includes(" • Hello"));
});

test("assistant Markdown transformers retain the actual content width", () => {
	const widths: number[] = [];
	const transformer = (markdown: string, context: any) => {
		widths.push(context.availableWidth);
		assert.equal(context.messageType, "assistant");
		return markdown.replace("SOURCE", "TRANSFORMED");
	};
	const component = new AssistantMessageComponent(
		message([text("SOURCE")]) as any, false, getMarkdownTheme(), "Thinking...", 1, [transformer],
	);
	assert(plain(component, 40).includes(" • TRANSFORMED"));
	assert.equal(widths.at(-1), 37);
});

test("saved ccstyle mode is followed without importing the package", async () => {
	const directory = mkdtempSync(join(tmpdir(), "assistant-style-"));
	const settings = join(directory, "pi-cc-extensions.json");
	try {
		const enabled = createStyleEnabledReader(settings);
		assert.equal(enabled(), true);
		await Promise.resolve();
		writeFileSync(settings, JSON.stringify({ mode: "off" }));
		assert.equal(enabled(), false);
		await Promise.resolve();
		writeFileSync(settings, JSON.stringify({ mode: "compact" }));
		assert.equal(enabled(), true);
		await Promise.resolve();
		writeFileSync(settings, "invalid JSON");
		assert.equal(enabled(), true);
	} finally {
		rmSync(directory, { recursive: true });
	}
});

test("timing footer is appended once when the full TUI run settles", (t) => {
	const handlers = new Map<string, (event: any, ctx: any) => void>();
	const appendEntry = t.mock.fn();
	const registerEntryRenderer = t.mock.fn();
	assistantStyle({
		registerToolRenderer() {},
		registerEntryRenderer,
		appendEntry,
		on: (name: string, handler: any) => handlers.set(name, handler),
	} as any);
	let now = 0;
	t.mock.method(performance, "now", () => now);
	t.mock.method(Date, "now", () => new Date(2026, 0, 1, 13, 23).getTime());
	const ctx = { mode: "tui", hasUI: true };
	handlers.get("before_agent_start")!({}, ctx);
	handlers.get("agent_end")?.({}, ctx);
	now = 53_900;
	assert.equal(appendEntry.mock.callCount(), 0);
	handlers.get("agent_settled")!({}, ctx);
	handlers.get("agent_settled")!({}, ctx);
	handlers.get("before_agent_start")!({}, { mode: "rpc", hasUI: true });
	handlers.get("agent_settled")!({}, ctx);
	for (const seconds of [60, 992, 1013, 3661]) {
		handlers.get("before_agent_start")!({}, ctx);
		now += seconds * 1000;
		handlers.get("agent_settled")!({}, ctx);
	}
	assert.deepEqual(appendEntry.mock.calls.map((call) => call.arguments), [
		["assistant-style.turn-timing", "Worked for 53s · 13:23"],
		["assistant-style.turn-timing", "Worked for 1m 0s · 13:23"],
		["assistant-style.turn-timing", "Worked for 16m 32s · 13:23"],
		["assistant-style.turn-timing", "Worked for 16m 53s · 13:23"],
		["assistant-style.turn-timing", "Worked for 1h 1m 1s · 13:23"],
	]);
	const [type, render] = registerEntryRenderer.mock.calls[0].arguments as [string, Function];
	assert.equal(type, "assistant-style.turn-timing");
	const theme = new Theme({ dim: "#999999", muted: "#999999", text: "#ffffff", thinkingXhigh: "#c46686" },
		{ selectedBg: "#264f78" }, "truecolor");
	const component = render({ data: "Worked for 53s · 13:23" }, {}, theme);
	assert(plain(component).includes(" Worked for 53s · 13:23"));
	assert(component.render(60).some((line: string) => line.includes("\x1b[3m")));
});

test("factory activates only in the TUI and cleans up across repeated session starts", () => {
	const mock = () => {
		const handlers = new Map<string, (event: any, ctx: any) => void>();
		assistantStyle({ registerToolRenderer() {}, registerEntryRenderer() {}, on: (name: string, handler: any) => handlers.set(name, handler) } as any);
		return handlers;
	};
	const tui = mock();
	const headless = mock();
	const ctx = { mode: "tui", hasUI: true, ui: {} };
	const component = new AssistantMessageComponent(message([text(code("answer()"))]) as any);
	tui.get("session_start")!({}, ctx);
	assert.equal(dotCount(plain(component)), 1);
	headless.get("session_start")!({}, { mode: "rpc", hasUI: true });
	headless.get("session_shutdown")!({}, {});
	assert.equal(dotCount(plain(component)), 1);
	tui.get("session_start")!({}, ctx);
	assert.equal(dotCount(plain(component)), 1);
	tui.get("session_shutdown")!({}, {});
	assert.equal(dotCount(plain(component)), 0);
	assert(plain(component).some((line) => line.trim() === `${fence}js`));
});
