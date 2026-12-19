import { stripVTControlCharacters } from "node:util";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

export const isFxTheme = (theme?: Pick<Theme, "name">) => theme?.name === "fx-dark" || theme?.name === "fx-color";

export function fxCodeRows(lines: string[], language: string, width: number, trailingSpace: boolean, border: (text: string) => string): string[] {
	const end = lines.length - (trailingSpace ? 2 : 1);
	if (end < 1) return lines;
	const label = language ? `─ ${language} ` : "─";
	const size = Math.min(width, lines.slice(1, end).reduce((max, line) => Math.max(max, visibleWidth(line)), visibleWidth(label) + 1));
	const head = truncateToWidth(label, size, "");
	const result = [...lines];
	result[0] = border(head + "─".repeat(Math.max(0, size - visibleWidth(head))));
	result[end] = border("─".repeat(size));
	return result;
}

// Keep the native editor's row and column coordinates, including its autocomplete menu.
export function fxEditorRows(lines: string[], width: number, inputRows: number, padding: number, rail: (text: string) => string): string[] {
	if (width < 5 || padding < 2 || !Number.isInteger(inputRows) || inputRows < 1 || inputRows + 2 > lines.length) return lines;
	return lines.map((line, index) => {
		if (index === 0 || index === inputRows + 1) {
			return /^─+$/.test(stripVTControlCharacters(line)) ? "" : line;
		}
		return index <= inputRows && line.startsWith("  ") ? rail("┃") + " " + line.slice(2) : line;
	});
}
