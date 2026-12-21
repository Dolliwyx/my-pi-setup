import { stripVTControlCharacters } from "node:util";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { AssistantMessageComponent, ToolExecutionComponent, UserMessageComponent, type Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, type Container } from "@earendil-works/pi-tui";
import { agentTitle, agentView, type AgentDetails, type AgentState } from "./agents.ts";
import { codemodeRows, type CodeModeDetails } from "./codemode.ts";

const kinds = {
	bash: ["Ran", "Ran a command", "Ran commands"],
	read: ["Read", "read a file", "read files"],
	edit: ["Edited", "edited a file", "edited files"],
	write: ["Wrote", "wrote a file", "wrote files"],
	grep: ["Searched", "searched", "searched"],
	ffgrep: ["Searched", "searched", "searched"],
	find: ["Found", "found a file", "found files"],
	fffind: ["Found", "found a file", "found files"],
	ls: ["Listed", "listed a directory", "listed directories"],
	TaskCreate: ["Created task", "created a task", "created tasks"],
	TaskUpdate: ["Updated task", "updated a task", "updated tasks"],
	TaskList: ["Listed tasks", "listed tasks", "listed tasks"],
	TaskGet: ["Viewed task", "viewed a task", "viewed tasks"],
	TaskOutput: ["Checked task output", "checked task output", "checked task output"],
	TaskStop: ["Stopped task", "stopped a task", "stopped tasks"],
	TaskExecute: ["Dispatched tasks", "dispatched tasks", "dispatched tasks"],
	Agent: ["Used subagent", "used a subagent", "used subagents"],
	get_subagent_result: ["Checked subagent", "checked a subagent", "checked subagents"],
	steer_subagent: ["Messaged subagent", "messaged a subagent", "messaged subagents"],
	codemode: ["Ran Code Mode", "ran Code Mode", "ran Code Mode"],
	web_enable: ["Enabled web tools", "enabled web tools", "enabled web tools"],
	web_search: ["Searched web", "searched the web", "searched the web"],
	source_check: ["Checked sources", "checked sources", "checked sources"],
	fetch_content: ["Fetched", "fetched web content", "fetched web content"],
	get_search_content: ["Retrieved web content", "retrieved web content", "retrieved web content"],
	Skill: ["Loaded skill", "loaded a skill", "loaded skills"],
} as const;
type Kind = keyof typeof kinds;
type Tool = { toolName: Kind; args: Record<string, unknown>; expanded: boolean; isPartial: boolean; result?: { isError?: boolean; durationMs?: number; content?: { type: string; text?: string }[]; details?: AgentDetails & CodeModeDetails & { phase?: string; queryCount?: number; successfulQueries?: number; urlCount?: number; successful?: number } } };
const info = (component: ToolExecutionComponent) => component as unknown as Tool;

function resultText(tool: Tool): string {
	return tool.result?.content?.filter(item => item.type === "text").map(item => item.text ?? "").join("\n") ?? "";
}

function webWarning(tool: Tool): string | undefined {
	if (tool.isPartial) return undefined;
	const details = tool.result?.details;
	const [total, successful, unit] = tool.toolName === "web_search" ? [details?.queryCount, details?.successfulQueries, "queries"] : tool.toolName === "fetch_content" ? [details?.urlCount, details?.successful, "URLs"] : [];
	if (typeof total === "number" && typeof successful === "number" && successful < total) return `${successful}/${total} ${unit} succeeded`;
}

function toolIssue(tool: Tool): "error" | "warning" | undefined {
	if (tool.result?.isError) return "error";
	if (webWarning(tool)) return "warning";
	if (tool.toolName.startsWith("Task")) {
		const text = resultText(tool);
		if (/not found|failed|timed out|error:|unavailable/i.test(text)) return "error";
		if (/warning:|not confirmed|blocked|skipped:|no tasks to execute/i.test(text)) return "warning";
	}
	if (["get_subagent_result", "steer_subagent"].includes(tool.toolName) && /agent not found|cannot steer|status: (error|aborted|stopped)|error:/i.test(resultText(tool))) return "warning";
	return undefined;
}

function compact(component: unknown): component is ToolExecutionComponent {
	if (!(component instanceof ToolExecutionComponent)) return false;
	const tool = info(component);
	if (!Object.hasOwn(kinds, tool.toolName) || tool.expanded || tool.result?.content?.some(item => item.type === "image")) return false;
	if (tool.toolName === "web_search" && tool.isPartial && ["curator-fallback", "curating", "waiting-for-approval", "generating-summary"].includes(tool.result?.details?.phase ?? "")) return false;
	return tool.toolName !== "Agent" || !!toolIssue(tool) || !!agentView(tool.args ?? {}, tool.result?.details, tool.isPartial);
}

export function summary(names: Kind[]): string {
	const counts = new Map<Kind, number>();
	for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
	const text = (Object.keys(kinds) as Kind[]).filter(name => counts.has(name)).map(name => kinds[name][counts.get(name) === 1 ? 1 : 2]).join(", ");
	return text.charAt(0).toUpperCase() + text.slice(1);
}

function label(tool: Tool): string {
	const args = tool.args ?? {};
	const clean = (value: unknown) => typeof value === "string" ? stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f]+/g, " ").trim() : "";
	const id = clean(args.taskId ?? args.task_id ?? args.shell_id);
	const task = id ? ` #${id}` : "";
	const prefix = kinds[tool.toolName][0];
	if (tool.toolName === "TaskCreate") {
		const created = /^Task #(\S+) created successfully:/.exec(resultText(tool))?.[1];
		return `${prefix}${created ? ` #${clean(created)}` : ""}${args.subject ? ` · ${clean(args.subject)}` : ""}`;
	}
	if (tool.toolName === "TaskUpdate") return `${prefix}${task}${args.status ? ` · ${clean(args.status).replaceAll("_", " ")}` : args.subject ? ` · ${clean(args.subject)}` : ""}`;
	if (tool.toolName === "TaskList") {
		const result = resultText(tool);
		const count = result.split("\n").filter(line => /^#\S+ \[/.test(line)).length;
		return result ? `${prefix} · ${count}` : prefix;
	}
	if (tool.toolName === "TaskExecute") return `${prefix}${Array.isArray(args.task_ids) ? ` ${args.task_ids.map(value => `#${clean(value)}`).join(", ")}` : ""}`;
	if (tool.toolName.startsWith("Task")) return `${prefix}${task}`;
	if (tool.toolName === "get_subagent_result" || tool.toolName === "steer_subagent") {
		const status = /\bStatus: (\w+)/.exec(resultText(tool))?.[1];
		return `${prefix}${args.agent_id ? ` · ${clean(args.agent_id)}` : ""}${status ? ` · ${status}` : ""}`;
	}
	const join = (value: unknown) => Array.isArray(value) ? value.map(clean).filter(Boolean).join(", ") : clean(value);
	let detail: string;
	switch (tool.toolName) {
		case "web_search": detail = join(args.queries ?? args.query); break;
		case "source_check": detail = clean(args.claim); break;
		case "fetch_content": detail = join(args.urls ?? args.url); break;
		case "get_search_content": detail = [clean(args.responseId), join(args.findText ?? args.url ?? args.query), typeof args.queryIndex === "number" ? `query #${args.queryIndex}` : "", typeof args.urlIndex === "number" ? `URL #${args.urlIndex}` : "", typeof args.offset === "number" ? `@ ${args.offset}` : ""].filter(Boolean).join(" · "); break;
		case "Skill": detail = clean(args.name); break;
		default: detail = clean(args.command ?? args.path ?? args.file_path ?? args.pattern ?? args.query);
	}
	return `${prefix}${detail ? ` ${detail}` : ""}`;
}

function nestedLabel(name: string, rawArgs: string): string {
	const clean = (value: string) => stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f]+/g, " ").trim();
	if (Object.hasOwn(kinds, name)) {
		try {
			const args = JSON.parse(rawArgs);
			if (args && typeof args === "object" && !Array.isArray(args)) {
				if (name === "Agent") return `Used subagent · ${agentTitle(args)}`;
				return label({ toolName: name as Kind, args, expanded: false, isPartial: false });
			}
		} catch { /* The native detail may contain truncated JSON. */ }
	}
	return [clean(name), clean(rawArgs)].filter(Boolean).join(" ");
}

function issueDetails(tool: Tool) {
	const text = stripVTControlCharacters(resultText(tool)).replace(/\r/g, "");
	const lines = text.split("\n").map(line => line.replace(/[\x00-\x1f\x7f]+/g, " ").trim()).filter(Boolean);
	const exit = tool.toolName === "bash" ? /^Command exited with code (-?\d+)\s*$/m.exec(text)?.[1] : undefined;
	const ms = tool.result?.durationMs;
	const elapsed = typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? `${(ms / 1000).toFixed(1)}s` : "";
	const candidates = lines.filter(line => !/^Command exited with code -?\d+$/.test(line) && !/^at\s/.test(line));
	const reason = candidates.find(line => /\b(?:[A-Za-z]*Error|error):/.test(line)) ?? webWarning(tool) ?? candidates.find(line => /not found|failed|warning:|blocked|skipped:|timed out|unavailable/i.test(line)) ?? candidates[0];
	const more = candidates.length > 1 || lines.length > candidates.length + (exit !== undefined ? 1 : 0);
	return { exit, elapsed, reason, more, fullOutputPath: tool.result?.details?.fullOutputPath };
}

function issueRows({ exit, elapsed, reason, more, fullOutputPath }: ReturnType<typeof issueDetails>, labelText: string, tone: "error" | "warning", width: number, theme: Theme): string[] {
	const title = truncateToWidth(labelText, Math.max(0, width - 4), "…");
	const status = tone === "error" ? "✗" : "!";
	const headline = exit !== undefined ? `Exit code ${exit}` : tone === "error" ? "Failed" : "Needs attention";
	const clip = (line: string) => truncateToWidth(line, width, "…");
	const rows = ["", clip(`${theme.fg("text", "●")} ${theme.fg("muted", title)} ${theme.fg(tone, status)}`), clip(theme.fg(tone, `└ ${headline}${elapsed ? ` · ${elapsed}` : ""}`))];
	if (reason) rows.push(clip(theme.fg(tone, `  ${reason}`)));
	if (fullOutputPath) rows.push(clip(theme.fg("muted", `  Full output: ${fullOutputPath}`)));
	if (more || (reason && visibleWidth(reason) + 2 > width)) rows.push(clip(theme.fg("muted", "  … Ctrl+O for full output")));
	return rows;
}

const hasImage = (tool: Tool) => tool.result?.content?.some(item => item.type === "image");
const imageEscape = /\x1b_G|\x1b\]1337;File=|\x1bP[0-9;]*q/;

// Images occupy fixed terminal cells. Only decorate the textual header, never the image or its reserved rows.
function imageRows(rows: readonly string[], width: number, theme: Theme): readonly string[] {
	const first = rows.findIndex(line => !imageEscape.test(line) && stripVTControlCharacters(line).trim());
	if (first < 0) return rows;
	const plain = stripVTControlCharacters(rows[first]);
	const prefix = theme.fg("text", "●") + (plain.startsWith(" ") ? "" : " ");
	if (visibleWidth(plain.trimEnd()) + visibleWidth(prefix) > width) return rows;
	return rows.map((row, index) => index === first ? truncateToWidth(prefix + row, width, "") : row);
}

type Fold = { calls: ToolExecutionComponent[]; open: boolean };

// Pi marks final-answer text as "stop" while streaming when the provider identifies it.
// Other providers reach "stop" at message end. The same check works on session replay.
function collectFolds(chat: Container, folds: WeakMap<ToolExecutionComponent, Fold>) {
	const hiddenLabels = new Set<AssistantMessageComponent>();
	let calls: ToolExecutionComponent[] = [];
	let steps: AssistantMessageComponent[] = [];
	for (const child of chat.children) {
		if (child instanceof ToolExecutionComponent) {
			folds.delete(child);
			const tool = info(child);
			if (tool.result && !tool.isPartial) calls.push(child);
			continue;
		}
		if (child instanceof AssistantMessageComponent) {
			const { lastMessage, hasToolCalls } = child as unknown as { lastMessage?: AssistantMessage; hasToolCalls: boolean };
			if (!lastMessage) continue;
			const { stopReason, content } = lastMessage;
			if (hasToolCalls && content.some(block => block.type === "thinking")) steps.push(child);
			const final = stopReason === "stop" && !hasToolCalls && content.some(block => block.type === "text" && block.text.trim());
			if (!final && stopReason !== "aborted" && stopReason !== "error" && stopReason !== "length") continue;
			if (final && calls.length) {
				const fold = { calls, open: calls.some(call => info(call).expanded) };
				for (const call of calls) folds.set(call, fold);
				if (!fold.open) for (const step of steps) hiddenLabels.add(step);
			}
		} else if (!(child instanceof UserMessageComponent)) continue;
		calls = [];
		steps = [];
	}
	return hiddenLabels;
}

// Group only adjacent simple calls. Issues retain a visible compact diagnosis and expand to native output.
export function installTools(enabled: () => boolean, theme: () => Theme, agentState: (id: string) => AgentState | undefined = () => undefined) {
	const proto = ToolExecutionComponent.prototype;
	const originalRender = proto.render;
	const originalMouse = proto.handleMouse;
	const groups = new WeakMap<ToolExecutionComponent, { group: ToolExecutionComponent[]; index: number }>();
	const folds = new WeakMap<ToolExecutionComponent, Fold>();
	const framed = new WeakMap<ToolExecutionComponent, { x: number; y: number; height: number }>();
	type Completed = { label?: string; issue?: ReturnType<typeof toolIssue> | false; diagnosis?: ReturnType<typeof issueDetails> };
	const completed = new WeakMap<Tool, Completed>();
	const cacheFor = (tool: Tool) => {
		if (tool.isPartial || !tool.result) return;
		let cache = completed.get(tool);
		if (!cache) completed.set(tool, cache = {});
		return cache;
	};
	const issueFor = (tool: Tool, cache = cacheFor(tool)) => cache ? (cache.issue ??= toolIssue(tool) ?? false) : toolIssue(tool);
	const view = (tool: Tool) => {
		const details = tool.result?.details;
		return tool.toolName === "Agent" ? agentView(tool.args ?? {}, details, tool.isPartial, details?.agentId ? agentState(details.agentId) : undefined) : undefined;
	};
	const finished = (tool: Tool) => !tool.isPartial && Boolean(tool.result);
	// Native updates and invalidation converge here, including pending args applied by render().
	const display = proto as unknown as { updateDisplay(this: ToolExecutionComponent): void };
	const originalDisplay = display.updateDisplay;
	const updateDisplay = function (this: ToolExecutionComponent) {
		completed.delete(info(this));
		originalDisplay.call(this);
	};
	let active = true;
	const renderCall = function (this: ToolExecutionComponent, width: number): readonly string[] {
		if (width < 6) return originalRender.call(this, width);
		const current = info(this);
		if (!compact(this)) {
			if (hasImage(current)) return imageRows(originalRender.call(this, width), width, theme());
			const native = originalRender.call(this, width - 2);
			if (native.some(line => imageEscape.test(line))) return imageRows(originalRender.call(this, width), width, theme());
			// Default Pi boxes add padding on top of the tool spacer. Self-rendered cards may not.
			const visible = (line: string) => !!stripVTControlCharacters(line).trim();
			const first = native.findIndex(visible);
			if (first < 0) return [];
			const last = native.findLastIndex(visible);
			const gap = stripVTControlCharacters(native[first]).startsWith(" ") ? "" : " ";
			framed.set(this, { x: 1 + gap.length, y: first - 1, height: native.length });
			const rows = [""];
			const thm = theme();
			for (let i = first; i <= last; i++) {
				const rail = i === first ? thm.fg("text", "●") : thm.fg("muted", i === last ? "└" : "│");
				rows.push(rail + gap + native[i]);
			}
			return rows;
		}
		const native = originalRender.call(this, width);
		if (!native.length) return native;
		if (current.toolName === "codemode") return codemodeRows(current.result, current.isPartial, width, theme(), nestedLabel);
		const cache = cacheFor(current);
		const issue = issueFor(current, cache);
		const toolLabel = () => cache ? (cache.label ??= label(current)) : label(current);
		if (issue) {
			const diagnosis = cache ? (cache.diagnosis ??= issueDetails(current)) : issueDetails(current);
			const title = current.toolName === "Agent" ? agentTitle(current.args ?? {}, current.result?.details) : toolLabel();
			return issueRows(diagnosis, title, issue, width, theme());
		}
		const position = groups.get(this);
		const agent = view(current);
		const thm = theme();
		const clip = (line: string) => truncateToWidth(line, width, "…");
		const colored = thm.name === "fx-color";
		const dot = thm.fg(colored ? "toolTitle" : "text", "●");
		const muted = (text: string) => thm.fg("muted", text);
		const heading = (text: string) => thm.fg(colored ? "toolTitle" : "muted", text);
		const title = agent?.title ?? toolLabel();
		if (!position || position.group.length === 1) {
			const lines = ["", clip(`${dot} ${heading(title + (agent ? "" : finished(current) ? " ✓" : " …"))}`)];
			if (agent?.continuation) lines.push(clip(muted(`  ${agent.continuation}`)));
			return lines;
		}
		const { group, index } = position;
		const lines: string[] = [];
		const last = index === group.length - 1;
		if (index === 0) {
			const done = group.every(component => {
				const tool = info(component);
				return (component === this ? agent : view(tool))?.done ?? finished(tool);
			});
			const names = group.map(tool => info(tool).toolName);
			const suffix = done ? " ✓" : names.includes("Agent") ? "" : " …";
			lines.push("", clip(`${dot} ${heading(summary(names) + suffix)}`));
		}
		lines.push(clip(muted(`${last ? "└" : "├"} ${title}`)));
		if (agent?.continuation) lines.push(clip(muted(`${last ? " " : "│"} ${agent.continuation}`)));
		return lines;
	};
	const render = function (this: ToolExecutionComponent, width: number): readonly string[] {
		framed.delete(this);
		if (!active || !enabled()) return originalRender.call(this, width);
		const fold = folds.get(this);
		if (!fold) return renderCall.call(this, width);
		if (fold.calls[0] !== this) return fold.open ? renderCall.call(this, width) : [];
		const count = fold.calls.length;
		const title = `${fold.open ? "▾" : "▸"} ${count} tool call${count === 1 ? "" : "s"}`;
		const header = ["", truncateToWidth(theme().fg("muted", title), width, "…")];
		return fold.open ? header.concat(renderCall.call(this, width)) : header;
	};
	const mouse = function (this: ToolExecutionComponent, event: Parameters<typeof originalMouse>[0]) {
		if (!active || !enabled()) return originalMouse.call(this, event);
		const fold = folds.get(this);
		const click = event.type === "click" && event.button === "left";
		const handled = () => ({
			handled: true as const,
			target: { component: this, originX: event.screenX - event.x, originY: event.screenY - event.y, width: event.width, height: event.height },
		});
		if (fold?.calls[0] === this) {
			if (click && event.y === 1) {
				for (const call of fold.calls) call.setExpanded(!fold.open);
				return handled();
			}
			if (event.y < 2 || !fold.open) return undefined;
			event = { ...event, y: event.y - 2, height: event.height - 2 };
		}
		if (compact(this) && info(this).result && click && event.y >= 0 && event.y < event.height) {
			this.setExpanded(true);
			return handled();
		}
		const frame = framed.get(this);
		if (frame) return originalMouse.call(this, { ...event, x: event.x - frame.x, y: event.y + frame.y, height: frame.height, width: event.width - 2 });
		return originalMouse.call(this, event);
	};
	proto.render = render;
	proto.handleMouse = mouse;
	display.updateDisplay = updateDisplay;

	function attach(chat: Container): () => void {
		const original = chat.render;
		// Let Pi lay out the remaining message content and retain its thinking visibility overrides.
		const labels = new Map<AssistantMessageComponent, string>();
		function syncLabels(hidden = new Set<AssistantMessageComponent>()) {
			for (const [step, label] of labels) {
				if (hidden.has(step)) continue;
				step.setHiddenThinkingLabel(label);
				labels.delete(step);
			}
			for (const step of hidden) {
				const { hiddenThinkingLabel } = step as unknown as { hiddenThinkingLabel: string };
				if (!hiddenThinkingLabel) continue;
				labels.set(step, hiddenThinkingLabel);
				step.setHiddenThinkingLabel("");
			}
		}
		const installed = function (this: Container, width: number): readonly string[] {
			if (!active || !enabled()) {
				syncLabels();
				return original.call(this, width);
			}
			syncLabels(collectFolds(this, folds));
			let group: ToolExecutionComponent[] = [];
			for (const child of this.children) {
				if (child instanceof ToolExecutionComponent) {
					groups.delete(child);
					if (folds.get(child)?.open === false) { group = []; continue; }
				}
				if (compact(child) && info(child).toolName !== "codemode" && !issueFor(info(child))) {
					groups.set(child, { group, index: group.length });
					group.push(child);
				} else if (!(child instanceof AssistantMessageComponent && !(child as any).contentContainer?.children?.length)) {
					group = [];
				}
			}
			return original.call(this, width);
		};
		chat.render = installed;
		return () => {
			if (chat.render === installed) chat.render = original;
			syncLabels();
			for (const child of chat.children) {
				if (child instanceof ToolExecutionComponent) { folds.delete(child); groups.delete(child); }
			}
		};
	}
	return { attach, dispose() {
		active = false;
		if (proto.render === render) proto.render = originalRender;
		if (proto.handleMouse === mouse) proto.handleMouse = originalMouse;
		if (display.updateDisplay === updateDisplay) display.updateDisplay = originalDisplay;
	} };
}
