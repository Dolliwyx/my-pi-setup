import { stripVTControlCharacters } from "node:util";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";

type NestedCall = { name: string; args: string; status: "running" | "ok" | "error" | "cancelled"; durationMs?: number; cost?: number; error?: string };
export type CodeModeDetails = { calls?: NestedCall[]; fullOutputPath?: string };
type Result = { content?: { type: string; text?: string }[]; details?: CodeModeDetails; isError?: boolean };

const clean = (value: unknown) => typeof value === "string" ? stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f]+/g, " ").trim() : "";
const duration = (ms?: number) => typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? `${ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`}` : "";

export function codemodeRows(result: Result | undefined, partial: boolean, width: number, theme: Theme, label: (name: string, args: string) => string): string[] {
	const details = result?.details;
	const calls = details?.calls ?? [];
	const header = /^Script (completed|failed)\nWall time ([\d.]+) seconds\nOutput:\n$/.exec(result?.content?.[0]?.text ?? "");
	const failed = result?.isError || header?.[1] === "failed";
	const title = partial ? "Running Code Mode" : failed ? "Code Mode failed" : result ? "Ran Code Mode" : "Starting Code Mode";
	const icon = failed ? theme.fg("error", "✗") : partial || !result ? "…" : "✓";
	const failures = calls.filter(call => call.status === "error");
	const suffix = [header ? `${header[2]}s` : "", failures.length ? `${failures.length} failed call${failures.length === 1 ? "" : "s"}` : ""].filter(Boolean).map(text => ` · ${text}`).join("");
	const muted = (text: string) => theme.fg("muted", text);
	const clip = (line: string) => truncateToWidth(line, width, "…");
	const rows = ["", clip(`${theme.fg("text", "●")} ${muted(title)} ${icon}${muted(suffix)}`)];

	// Keep a bounded preview, prioritizing failures over successful calls; expansion retains all calls.
	const selected = new Set([...new Set([...failures.slice(-8), ...calls.slice(-8)])].slice(0, 8));
	const shown = calls.filter(call => selected.has(call));
	if (shown.length < calls.length) rows.push(clip(muted(`  … ${calls.length - shown.length} more calls (Ctrl+O)`)));
	for (const [index, call] of shown.entries()) {
		const last = index === shown.length - 1;
		const status = call.status === "ok" ? "✓" : call.status === "running" ? "…" : call.status === "cancelled" ? "⊘" : theme.fg("error", "✗");
		const elapsed = duration(call.durationMs);
		const detail = [label(call.name, call.args), elapsed, call.cost ? `$${call.cost.toPrecision(2)}` : ""].filter(Boolean).join(" · ");
		rows.push(clip(`${muted(`${last ? "└" : "├"} ${detail}`)} ${status}`));
		if (call.status === "error" && call.error) rows.push(clip(`${muted(last ? "  " : "│ ")}${theme.fg("error", clean(call.error))}`));
	}
	if (failed && !partial) {
		const text = result?.content?.filter(item => item.type === "text").map(item => item.text ?? "").join("\n") ?? "";
		const start = text.lastIndexOf("Script error:");
		const error = clean(start >= 0 ? text.slice(start) : header ? text.slice(header[0].length) : text);
		if (error) rows.push(clip(`  ${theme.fg("error", error)}`));
	}
	if (details?.fullOutputPath) rows.push(clip(muted(`  Full output: ${clean(details.fullOutputPath)}`)));
	return rows;
}
