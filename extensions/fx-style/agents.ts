import { stripVTControlCharacters } from "node:util";

export type AgentDetails = {
	status?: string;
	displayName?: string;
	description?: string;
	subagentType?: string;
	modelName?: string;
	agentId?: string;
	activity?: string;
	durationMs?: number;
	toolUses?: number;
	backgroundHint?: boolean;
	error?: string;
};

export type AgentState = Pick<AgentDetails, "status" | "durationMs" | "error">;
const clean = (value: unknown) => typeof value === "string" ? stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f]+/g, " ").trim() : "";

export function agentTitle(args: Record<string, unknown>, details?: AgentDetails): string {
	const name = clean(args.name || details?.displayName || args.subagent_type || "Agent");
	const description = clean(details?.description || args.description);
	return `${name.charAt(0).toUpperCase()}${name.slice(1)}${description ? ` · ${description}` : ""}`;
}

export function agentView(args: Record<string, unknown>, details: AgentDetails | undefined, partial: boolean, settled?: AgentState): { title: string; continuation?: string; done: boolean; running?: boolean } | undefined {
	const title = agentTitle(args, details);
	const state = details?.status === "background" ? settled?.status ?? "background" : details?.status ?? (partial ? "starting" : "");
	const duration = settled?.durationMs ?? details?.durationMs;
	const seconds = typeof duration === "number" && Number.isFinite(duration) && duration >= 0 ? `${Math.floor(duration / 1000)}s` : "";
	const parts = (items: (string | undefined)[]) => items.filter(Boolean).join(" · ");
	const model = clean(details?.modelName);
	if (state === "completed" || state === "steered") {
		return { title: parts([title, seconds, state === "steered" ? "wrapped up (turn limit)" : undefined]) + " ✓", done: true };
	}
	if (state === "error" || state === "aborted" || state === "stopped") {
		const error = clean(settled?.error || details?.error);
		return { title: parts([title, state === "error" ? "failed" : state, seconds]), continuation: error || undefined, done: false };
	}
	if (!["running", "starting", "queued", "background"].includes(state)) return undefined;
	const activity = clean(details?.activity);
	const background = details?.status === "background";
	const status = background ? `${state === "running" ? "running" : state === "queued" ? "queued" : "launched"} in background${details?.agentId ? ` (${clean(details.agentId)})` : ""}` : state === "running" ? "working" : state;
	return {
		title,
		continuation: parts([status, model, !background && state === "running" ? activity : undefined, !background && details?.backgroundHint ? "Ctrl+B to background" : undefined]),
		done: false,
		running: true,
	};
}
