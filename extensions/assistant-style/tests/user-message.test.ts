import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { UserMessageComponent, getMarkdownTheme, initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { centerContainer, installUserMessageRendering } from "../index.ts";

const plain = (component: UserMessageComponent, width = 60) =>
	component.render(width).map((line) => stripVTControlCharacters(line).trimEnd());
const bubble = (text: string, rightEdge = 60) => {
	const width = visibleWidth(text) + 4;
	const left = " ".repeat(rightEdge - width);
	return [`${left}▗${"▄".repeat(width - 2)}▖`, `${left}  ${text}`, `${left}▝${"▀".repeat(width - 2)}▘`];
};

describe("right-aligned user bubbles", () => {
	let enabled = true;
	let dispose: () => void;

	beforeEach(() => {
		initTheme("dark");
		enabled = true;
		dispose = installUserMessageRendering(() => enabled);
	});
	afterEach(() => dispose());

	test("short messages occupy a content-sized highlighted bubble on the right", () => {
		const component = new UserMessageComponent("ok do that then");
		assert.deepEqual(plain(component), bubble("ok do that then"));
		const lines = component.render(60);
		assert.equal(lines.length, 3);
		const colors = [lines[0].match(/\x1b\[38([;:][\d;:]+)m/), lines[1].match(/\x1b\[48([;:][\d;:]+)m/), lines[2].match(/\x1b\[38([;:][\d;:]+)m/)];
		assert(colors.every(Boolean));
		assert.equal(colors[0]![1], colors[1]![1]);
		assert.equal(colors[2]![1], colors[1]![1]);
		for (const line of lines) assert.equal(visibleWidth(line), 60);
	});

	test("wrapped and paragraph lines align under the first line's text", () => {
		const component = new UserMessageComponent("First line has enough words to wrap several times.\n\nSecond paragraph.");
		const lines = plain(component, 24);
		assert(lines[1].trimStart().startsWith("First"));
		assert(lines.at(-2)?.trim());
		assert(lines.some((line) => line === ""));
		for (const line of lines.slice(1, -1).filter((line) => line.trim())) {
			assert(line.startsWith("       "));
		}
	});

	test("user Markdown, literal escapes, and source text are preserved", () => {
		const source = "3) keep numbering\n7) keep numbering\n\n\\*literal\\*";
		const component = new UserMessageComponent(source);
		const lines = plain(component);
		assert(lines.some((line) => line.includes("3) keep numbering")));
		assert(lines.some((line) => line.includes("7) keep numbering")));
		assert(lines.some((line) => line.includes("\\*literal\\*")));
		assert.equal((component as any).text, source);
	});

	test("terminal zone markers span the padded bubble", () => {
		const lines = new UserMessageComponent("single row").render(40);
		assert.equal(lines.length, 3);
		assert(lines[0].includes("\x1b]133;A\x07"));
		assert(lines.at(-1)!.includes("\x1b]133;B\x07"));
		assert(lines.at(-1)!.includes("\x1b]133;C\x07"));
	});

	test("centered prompt padding keeps zone markers at the absolute start of the row", () => {
		const component = new UserMessageComponent("hello");
		const container = { render: (width: number) => component.render(width), handleMouse() {} };
		const dispose = centerContainer(container, () => true);
		try {
			const lines = container.render(180);
			assert.equal(lines.length, 3);
			assert(lines[0].startsWith("\x1b]133;A\x07"));
			assert(lines[2].startsWith("\x1b]133;B\x07\x1b]133;C\x07"));
			assert.match(lines[0], /\x1b\[38[;:]/);
			assert.match(lines[1], /\x1b\[48[;:]/);
			assert.match(lines[2], /\x1b\[38[;:]/);
			for (const line of lines) assert.equal(visibleWidth(line), 180);
		} finally { dispose(); }
	});

	test("resize, wide text, and zero-width terminals stay within bounds", () => {
		const component = new UserMessageComponent("你好 👩‍💻 café é — enough text to wrap");
		for (const width of [0, 1, 2, 3, 4, 5, 8, 12, 24, 80, 180, 12]) {
			const lines = component.render(width);
			for (const line of lines) assert(visibleWidth(line) <= width, `width ${width}`);
			if (width >= 12) assert(plain(component, width).some(line => line.includes("你")), `width ${width}: content missing`);
		}
	});

	test("theme changes refresh the highlighted band", () => {
		const component = new UserMessageComponent("theme check");
		const dark = component.render(40);
		initTheme("light");
		component.invalidate();
		const light = component.render(40);
		assert.notDeepEqual(dark, light);
		assert.deepEqual(plain(component, 40), bubble("theme check", 40));
	});

	test("off mode and shutdown restore native padding; reload does not duplicate markers", () => {
		const component = new UserMessageComponent("mode check");
		assert.deepEqual(plain(component), bubble("mode check"));
		enabled = false;
		assert.deepEqual(plain(component), ["", " mode check", ""]);
		enabled = true;
		assert.deepEqual(plain(component), bubble("mode check"));
		const oldDispose = dispose;
		dispose = installUserMessageRendering(() => enabled);
		oldDispose();
		assert.deepEqual(plain(component), bubble("mode check"));
		dispose();
		assert.deepEqual(plain(component), ["", " mode check", ""]);
	});

	test("fullscreen wrappers keep their markers across disposal and reinstallation", () => {
		dispose();
		const prototype = UserMessageComponent.prototype as any;
		const native = prototype.render;
		const start = "\x1b_cc:p\x07";
		const end = "\x1b_cc:P\x07";
		const wrap = (render: any) => function (this: any, width: number) {
			const lines = render.call(this, width);
			if (lines.length) {
				lines[0] += start;
				lines[lines.length - 1] += end;
			}
			return lines;
		};
		try {
			for (const order of ["local-first", "fullscreen-first"]) {
				prototype.render = native;
				if (order === "fullscreen-first") prototype.render = wrap(native);
				dispose = installUserMessageRendering();
				const localLayer = prototype.render;
				if (order === "local-first") prototype.render = wrap(localLayer);
				const component = new UserMessageComponent("sticky prompt");
				let lines = component.render(40);
				assert.equal(lines.length, 3);
				assert(lines[0].includes(start) && lines.at(-1)!.includes(end));
				assert.equal(stripVTControlCharacters(lines[1]).trim(), "sticky prompt");
				dispose();
				if (order === "local-first") prototype.render = localLayer;
				dispose = installUserMessageRendering();
				lines = component.render(40);
				assert.equal(lines.length, 3);
				assert.equal(stripVTControlCharacters(lines[1]).trimEnd(), "sticky prompt".padStart(38));
				dispose();
			}
		} finally {
			dispose();
			prototype.render = native;
		}
	});

	test("bubble rows are reused across repeated and alternating render widths", () => {
		const component = new UserMessageComponent("A long question. ".repeat(20));
		component.render(100);
		const view = (component as any).children[0];
		const narrow = view.render(100);
		const wide = view.render(180);
		assert.strictEqual(view.render(100), narrow);
		assert.strictEqual(view.render(180), wide);
		component.invalidate();
		assert.notStrictEqual(view.render(100), narrow);
	});

	test("wide terminals center the conversation column and inset the bubble", () => {
		const component = new UserMessageComponent("hello");
		assert.deepEqual(plain(component, 180), bubble("hello", 140));
		for (const line of component.render(180)) assert.equal(visibleWidth(line), 140);
	});

	test("Markdown transformers receive the narrower user content width", () => {
		let contentWidth = 0;
		const transform = (value: string, context: any) => {
			assert.equal(context.messageType, "user");
			contentWidth = context.availableWidth;
			return value.replace("SOURCE", "TRANSFORMED");
		};
		const component = new UserMessageComponent("SOURCE", getMarkdownTheme(), 1, [transform]);
		assert.deepEqual(plain(component, 40), bubble("TRANSFORMED", 40));
		assert.equal(contentWidth, 26);
	});
});
