import { CustomEditor, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text, truncateToWidth } from "@earendil-works/pi-tui";
import { fxEditorRows, isFxTheme } from "./presentation.ts";
import { installTranscript } from "./transcript.ts";
import { installTools } from "./tools.ts";
import type { AgentState } from "./agents.ts";

function usage(ctx: ExtensionContext) {
	let input = 0, output = 0;
	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type !== "message" || entry.message.role !== "assistant") continue;
		input += entry.message.usage.input;
		output += entry.message.usage.output;
	}
	return { input, output };
}

export default function (pi: ExtensionAPI) {
	let dispose: (() => void) | undefined;
	let start: { time: number; input: number; output: number; commands: number } | undefined;
	pi.registerEntryRenderer<string>("fx-style.recap", (entry, _options, theme) => new Text(theme.fg("muted", `  ${entry.data}`), 0, 0));
	pi.on("agent_start", (_event, ctx) => {
		if (ctx.hasUI && isFxTheme(ctx.ui.theme)) start = { time: performance.now(), ...usage(ctx), commands: 0 };
	});
	pi.on("tool_execution_end", event => { if (start && event.toolName === "bash") start.commands++; });
	pi.on("agent_settled", (_event, ctx) => {
		const run = start;
		start = undefined;
		if (!run) return;
		const now = usage(ctx);
		const duration = Math.floor((performance.now() - run.time) / 1000);
		const commands = run.commands ? `Ran ${run.commands} command${run.commands === 1 ? "" : "s"} · ` : "";
		pi.appendEntry("fx-style.recap", `${commands}${duration}s (↑${Math.max(0, now.input - run.input)} ↓${Math.max(0, now.output - run.output)})`);
	});
	pi.on("session_start", (_event, ctx) => {
		if (!ctx.hasUI || ctx.mode !== "tui") return;
		dispose?.();
		const enabled = () => isFxTheme(ctx.ui.theme);
		if (!enabled()) return;
		const transcript = installTranscript(enabled, () => ctx.ui.theme);
		const settled = new Map<string, AgentState>();
		const tools = installTools(enabled, () => ctx.ui.theme, id => settled.get(id));
		let detach: (() => void) | undefined;
		let redraw: (() => void) | undefined;
		const updateAgent = (payload: unknown) => {
			const data = payload as AgentState & { id?: string };
			if (typeof data?.id !== "string" || !data.id) return;
			settled.set(data.id, { status: data.status, durationMs: data.durationMs, error: data.error });
			redraw?.();
		};
		const unsubscribe = ["subagents:completed", "subagents:failed", "subagents:started"].map(event => pi.events.on(event, updateAgent));
		ctx.ui.setWidget("fx-style.layout-probe", tui => {
			redraw = () => tui.requestRender();
			// Pi's document contains header, resources and chat containers in both renderers.
			const chat = (tui as any).children?.[0]?.children?.[2];
			if (chat?.children && typeof chat.render === "function") detach = tools.attach(chat);
			return new Text("", 0, 0);
		});
		ctx.ui.setWidget("fx-style.layout-probe", undefined);

		ctx.ui.setHeader((_tui, theme) => new Text(`${theme.bold("pi")} ${theme.fg("muted", "· Run /help for commands")}\n`, 0, 0));
		ctx.ui.setFooter((_tui, theme, data) => ({
			invalidate() {},
			render(width) {
				const model = ctx.model?.id ?? "no model";
				const percent = ctx.getContextUsage()?.percent;
				const status = `${model} · ${pi.getThinkingLevel()}${percent != null ? ` · ${Math.round(percent)}% context` : ""}`;
				return [truncateToWidth(theme.fg("muted", status), width, "…"), ...Array.from(data.getExtensionStatuses().values()).filter(Boolean).map(value => truncateToWidth(value, width, "…"))];
			},
		}));

		// Decorate the shared editor instead of replacing factories owned by other extensions.
		const prototype = CustomEditor.prototype;
		const descriptor = Object.getOwnPropertyDescriptor(prototype, "render");
		const original = prototype.render;
		let active = true;
		const render = function (this: CustomEditor, width: number): string[] {
			const lines = original.call(this, width);
			if (!active || !enabled()) return lines;
			return fxEditorRows(lines, width, (this as unknown as { renderedVisibleLineCount: number }).renderedVisibleLineCount, this.getPaddingX(), text => ctx.ui.theme.fg("userMessageText", text));
		};
		prototype.render = render;
		dispose = () => {
			active = false;
			for (const unsub of unsubscribe) unsub();
			detach?.();
			tools.dispose();
			transcript();
			if (prototype.render !== render) return;
			if (descriptor) Object.defineProperty(prototype, "render", descriptor);
			else Reflect.deleteProperty(prototype, "render");
		};
	});
	pi.on("session_shutdown", () => { start = undefined; dispose?.(); dispose = undefined; });
}
