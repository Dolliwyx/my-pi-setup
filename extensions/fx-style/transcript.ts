import { AssistantMessageComponent, UserMessageComponent, type Theme } from "@earendil-works/pi-coding-agent";
import { Markdown, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { fxCodeRows } from "./presentation.ts";
import { renderAssistantTable } from "./table.ts";

// Preserve Pi's own message components, zone markers, Markdown transforms and lifecycle.
export function installTranscript(enabled: () => boolean, theme: () => Theme): () => void {
	const user = UserMessageComponent.prototype;
	const assistant = AssistantMessageComponent.prototype;
	const originalUser = user.render;
	const originalAssistant = assistant.render;
	const users = new WeakSet<object>();
	const assistants = new WeakSet<object>();
	let active = true;
	const userRender = function (this: UserMessageComponent, width: number): readonly string[] {
		for (const source of this.children) {
			if (!(source instanceof Markdown) || users.has(source)) continue;
			users.add(source);
			const native = source.render;
			const invalidate = source.invalidate;
			// The public Markdown renderer is reused rather than interpreting user text ourselves.
			const model = source as any;
			let text = model.text;
			const rail = new Markdown(text, 0, 0, model.theme, { ...model.defaultTextStyle, bgColor: undefined, bold: true }, model.options);
			let cached: { source: readonly string[]; rows: string[] } | undefined;
			source.invalidate = function () { invalidate.call(this); rail.invalidate(); cached = undefined; };
			source.render = function (columns: number) {
				if (!active || !enabled() || columns < 12) return native.call(this, columns);
				if (text !== model.text) { text = model.text; rail.setText(text); }
				const lines = rail.render(columns - 2);
				if (lines.some(line => /\x1b_G|\x1b\]1337;File=/.test(line))) return native.call(this, columns);
				if (cached?.source === lines) return cached.rows;
				const rows = lines.map(line => {
					const row = `${theme().fg("userMessageText", "┃")} ${line}\x1b[0m`;
					return visibleWidth(row) <= columns ? row : truncateToWidth(row, columns, "");
				});
				cached = { source: lines, rows };
				return rows;
			};
		}
		return originalUser.call(this, width);
	};
	const assistantRender = function (this: AssistantMessageComponent, width: number): readonly string[] {
		for (const source of (this as any).contentContainer?.children ?? []) {
			if (!(source instanceof Markdown) || assistants.has(source)) continue;
			assistants.add(source);
			const model = source as any;
			const native = model.renderToken;
			const originalRender = source.render;
			const nativeTable = model.renderTable;
			model.renderTable = function (token: any, columns: number, nextType?: string, style?: any) {
				if (!active || !enabled()) return nativeTable.call(this, token, columns, nextType, style);
				const rows = [token.header, ...token.rows].map((row: any[]) => row.map(cell => this.renderInlineTokens(cell.tokens ?? [], style)));
				const lines = renderAssistantTable(rows, token.align, columns, this.theme.bold,
					text => theme().fg("borderMuted", text),
					(text, width) => this.wrapCellText(text, width, style?.stylePrefix));
				if (nextType && nextType !== "space") lines.push("");
				return lines;
			};
			const originalBullet = model.theme.listBullet;
			model.theme = { ...model.theme, listBullet: (marker: string) => originalBullet(active && enabled() ? marker.replace(/^-(?= )/, "•") : marker) };
			model.renderToken = function (token: any, columns: number, nextType?: string, style?: any) {
				if (active && enabled() && token.type === "heading") {
					const palette = theme();
					const applyText = (text: string) => {
						switch (token.depth) {
							case 1: return palette.fg("accent", palette.bold(palette.underline(text.toUpperCase())));
							case 2: return palette.fg("text", palette.bold(text));
							case 3: return palette.fg("muted", palette.bold(palette.italic(text)));
							default: return palette.fg("muted", palette.italic(text));
						}
					};
					const lines = [this.renderInlineTokens(token.tokens ?? [], { applyText, stylePrefix: this.getStylePrefix(applyText) })];
					if (nextType && nextType !== "space") lines.push("");
					return lines;
				}
				const lines = native.call(this, token, columns, nextType, style);
				if (!active || !enabled() || token.type !== "code") return lines;
				const trailingSpace = !!nextType && nextType !== "space";
				const end = lines.length - (trailingSpace ? 2 : 1);
				const indent = this.theme.codeBlockIndent ?? "  ";
				const code = lines.map((line: string, index: number) => index > 0 && index < end && line.startsWith(indent) ? line.slice(indent.length) : line);
				return fxCodeRows(code, token.lang || "", columns, trailingSpace, this.theme.codeBlockBorder);
			};
			let cached: { source: readonly string[]; rows: string[] } | undefined;
			source.render = function (columns: number) {
				if (!active || !enabled() || columns < 5) return originalRender.call(this, columns);
				const lines = originalRender.call(this, columns - 1);
				if (lines.some(line => /\x1b_G|\x1b\]1337;File=/.test(line))) return originalRender.call(this, columns);
				if (cached?.source === lines) return cached.rows;
				const rows = lines.map(line => " " + line);
				cached = { source: lines, rows };
				return rows;
			};
		}
		return originalAssistant.call(this, width);
	};
	user.render = userRender;
	assistant.render = assistantRender;
	return () => {
		active = false;
		if (user.render === userRender) user.render = originalUser;
		if (assistant.render === assistantRender) assistant.render = originalAssistant;
	};
}
