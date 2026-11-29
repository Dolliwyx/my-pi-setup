import assert from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { AssistantMessageComponent, UserMessageComponent, initTheme } from "@earendil-works/pi-coding-agent";
import { Container } from "@earendil-works/pi-tui";
import { config, getCompactThinkingConfig } from "pi-cc-extensions/extensions/config/config.ts";
import { installCompactThinking } from "pi-cc-extensions/extensions/feature/compact-thinking.ts";
import { installCompactMode } from "pi-cc-extensions/extensions/renderer/compact-mode.ts";
import { computeStickyPrompt, renderStickyPromptScreen, stickyBarHit } from "pi-cc-extensions/extensions/renderer/mouse/sticky-prompt.ts";
import { installAssistantTextRendering, installConversationLayout, installStickyHeaderLayout, installUserMessageRendering } from "../index.ts";

const fence = "`".repeat(3);
const message = (content: any[]) => ({
	role: "assistant", content, stopReason: "stop", timestamp: Date.now(),
});
const text = (value: string) => ({ type: "text", text: value });
const code = (body: string) => `${fence}js\n${body}\n${fence}`;
const plain = (component: any): string[] =>
	component.render(60).map((line: string) => stripVTControlCharacters(line).trimEnd());
const dotCount = (lines: string[]) => lines.filter((line) => line.startsWith(" • ")).length;

test("sticky header uses prompt text instead of the rounded cap at narrow and wide widths", () => {
	initTheme("dark");
	const disposeUser = installUserMessageRendering();
	const prototype = UserMessageComponent.prototype as any;
	const original = prototype.render;
	const start = "\x1b_cc:p\x07", end = "\x1b_cc:P\x07";
	prototype.render = function (this: any, width: number) {
		const lines = original.call(this, width);
		lines[0] += start;
		lines[lines.length - 1] += end;
		return lines;
	};
	const chat = new Container();
	chat.addChild(new UserMessageComponent("Can you simplify this?"));
	const document = new Container();
	for (const child of [new Container(), new Container(), chat]) document.addChild(child);
	const tui = { children: [document, ...Array.from({ length: 6 }, () => new Container())] };
	const disposeLayout = installConversationLayout(tui, () => true);
	try {
		for (const width of [80, 180]) {
			const lines = chat.render(width);
			assert(!lines[0].includes(start));
			assert(lines[1].includes(start));
			assert(lines[2].includes(end));
			const scrollView = { scrollTop: 3, isScrollbarVisible: false };
			const layout = { primaryScrollView: scrollView, root: { scrollView, scrollContentLines: [...lines, "reply"], clip: { x: 0, y: 0, width, height: 10 } } };
			assert.equal(computeStickyPrompt(tui, layout)?.text, "Can you simplify this?");
			const view = { currentLayout: layout, compositeScrollToEndIndicator(screen: string[], layout: any, width: number) { return renderStickyPromptScreen(this, screen, layout, width); } };
			const disposeHeader = installStickyHeaderLayout(view, () => true);
			try {
				const row = stripVTControlCharacters(view.compositeScrollToEndIndicator([" ".repeat(width)], layout, width)[0]);
				const left = Math.floor((width - Math.min(100, width)) / 2);
				assert(row.startsWith(" ".repeat(left + 1) + "Can you simplify this?"));
				assert.equal(row.indexOf("[click to jump]") + "[click to jump]".length, left + Math.min(100, width));
				assert(stickyBarHit(view, { row: 1, col: left + 1 } as any));
				if (left) assert(!stickyBarHit(view, { row: 1, col: 1 } as any));
			} finally { disposeHeader(); }
		}
	} finally {
		disposeLayout();
		prototype.render = original;
		disposeUser();
	}
});

test("compact-thinking and compact-round rendering both retain the text decoration", () => {
	initTheme("dark");
	const originalMode = config.mode;
	const dispose = installAssistantTextRendering(() => config.mode !== "off");
	const handlers = new Map<string, Array<(event: any, ctx: any) => void>>();
	const pi = {
		on(name: string, handler: (event: any, ctx: any) => void) {
			const list = handlers.get(name) ?? [];
			list.push(handler);
			handlers.set(name, list);
		},
		appendEntry() {},
	};
	const ctx = {
		mode: "tui", hasUI: true,
		sessionManager: { getBranch: () => [], getEntries: () => [] },
		ui: { theme: { fg: (_key: string, value: string) => value }, setWidget() {} },
	};
	const query = installCompactThinking(pi as any, getCompactThinkingConfig());
	for (const handler of handlers.get("session_start") ?? []) handler({}, ctx);
	const compact = installCompactMode({ query, isIdle: () => true });
	try {
		for (const mode of ["on", "compact"] as const) {
			config.mode = mode;
			for (const hidden of [false, true]) {
				const component = new AssistantMessageComponent(message([
					{ type: "thinking", thinking: "Thinking preview" },
					text(`Reply\n\n${code("answer()")}`),
				]) as any, hidden);
				const lines = plain(component);
				assert.equal(dotCount(lines), 1, `${mode}, hidden=${hidden}`);
				assert(!lines.some((line) => line.includes(fence)));
				assert(lines.some((line) => line.includes("answer()")));
			}
		}
	} finally {
		compact.shutdown();
		for (const handler of handlers.get("session_shutdown") ?? []) handler({}, ctx);
		dispose();
		config.mode = originalMode;
	}
});
