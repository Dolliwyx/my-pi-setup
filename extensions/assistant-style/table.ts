import { stripTerminalSequences, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

// Rows use one padding cell on either side and two cells between columns.
export function renderAssistantTable(
	rows: string[][], alignments: (string | null)[], width: number,
	bold: (text: string) => string, rule: (text: string) => string,
	wrap: (text: string, width: number) => string[] = wrapTextWithAnsi,
): string[] {
	const [header, ...body] = rows;
	if (!header?.length) return [];
	const columns = header.map((_, i) => {
		const values = body.map(row => stripTerminalSequences(row[i] ?? "")).filter(Boolean);
		const words = values.flatMap(value => value.split(/\s+/).filter(Boolean));
		const long = words.filter(word => visibleWidth(word) >= 20).length;
		const kind = long > 0 && (long * 2 >= words.length || words.length <= 2 * values.length) ? 0
			: words.length >= 4 * Math.max(1, values.length) || values.reduce((sum, value) => sum + visibleWidth(value), 0) >= 28 * Math.max(1, values.length) ? 1 : 2;
		const natural = Math.max(3, ...rows.map(row => visibleWidth(row[i] ?? "")));
		const longest = Math.max(3, Math.min(16, Math.max(0, ...words.map(visibleWidth))), ...stripTerminalSequences(header[i]).split(/\s+/).map(visibleWidth));
		return { kind, natural, floor: Math.min(natural, kind === 2 ? longest : 16) };
	});
	const available = width - 4 * columns.length + 2;
	const widths = columns.map(col => col.natural);
	let excess = widths.reduce((sum, w) => sum + w, 0) - available;
	// Prefer shrinking long tokens, then prose, before compact values.
	for (const kind of [0, 1, 2]) {
		const indices = columns.map((col, i) => col.kind === kind ? i : -1).filter(i => i >= 0);
		if (excess <= 0) break;
		// Cap the largest slack first, without iterating over every character of a long URL.
		const slack = indices.map(i => widths[i] - columns[i].floor);
		const remove = Math.min(excess, slack.reduce((sum, n) => sum + n, 0));
		let low = 0, high = Math.max(0, ...slack);
		while (low < high) {
			const mid = Math.floor((low + high) / 2);
			if (slack.reduce((sum, n) => sum + Math.max(0, n - mid), 0) > remove) low = mid + 1;
			else high = mid;
		}
		let remaining = remove;
		indices.forEach((i, j) => {
			const reduction = Math.max(0, slack[j] - low);
			widths[i] -= reduction;
			remaining -= reduction;
		});
		for (const i of indices) {
			if (remaining > 0 && widths[i] > columns[i].floor && widths[i] - columns[i].floor === low) {
				widths[i]--;
				remaining--;
			}
		}
		excess -= remove;
	}
	if (excess > 0) {
		// shortcut: use readable soft floors as the record threshold; refine with row-height metrics if needed.
		const records = body.length ? body : [header];
		return records.flatMap((row, index) => [
			...(index ? [rule("─".repeat(Math.max(1, width)))] : []),
			...header.flatMap((key, i) => wrap(body.length ? `${bold(key)}: ${row[i] ?? ""}` : bold(key), Math.max(1, width))),
		]);
	}
	const separator = (char: string) => rule(widths.map(w => char.repeat(w + 2)).join("  "));
	const renderRow = (row: string[], isHeader = false) => {
		const cells = widths.map((w, i) => wrap(row[i] ?? "", w));
		return Array.from({ length: Math.max(1, ...cells.map(cell => cell.length)) }, (_, line) =>
			cells.map((cell, i) => {
				const text = cell[line] ?? "";
				const padding = Math.max(0, widths[i] - visibleWidth(text));
				const left = alignments[i] === "right" ? padding : alignments[i] === "center" ? Math.floor(padding / 2) : 0;
				return ` ${" ".repeat(left)}${isHeader ? bold(text) : text}${" ".repeat(padding - left)} `;
			}).join("  "));
	};
	return [...renderRow(header, true), separator("━"), ...body.flatMap((row, i) => [
		...(i ? [separator("─")] : []), ...renderRow(row),
	])];
}
