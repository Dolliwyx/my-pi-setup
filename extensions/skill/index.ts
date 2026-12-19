import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import {
	stripFrontmatter,
	truncateHead,
	type ExtensionAPI,
	type Skill,
} from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

export default function (pi: ExtensionAPI) {
	let skills: Skill[] = [];
	let pendingPrompt: { raw: string; text: string; instructions?: string } | undefined;
	let requestedNames = new Set<string>();
	const loaded = new Map<string, string>();
	const clearRequest = () => { pendingPrompt = undefined; requestedNames.clear(); };

	const skillCommands = () => pi.getCommands().filter((command) => command.source === "skill");

	pi.on("session_start", (_event, ctx) => {
		skills = []; loaded.clear(); clearRequest();
		ctx.ui?.addAutocompleteProvider((current) => ({
			triggerCharacters: [...new Set([...(current.triggerCharacters ?? []), "$"])],
			async getSuggestions(lines, line, col, options) {
				const token = lines[line]?.slice(0, col).match(/(?:^|[^\p{L}\p{N}_$\\-])\$([a-z0-9-]*)$/u);
				if (!token) return current.getSuggestions(lines, line, col, options);
				const items = skillCommands().map((command) => ({
					value: `$${command.name.slice(6)}`,
					label: `$${command.name.slice(6)}`,
					description: command.description,
				})).filter((item) => item.value.startsWith(`$${token[1]}`));
				return items.length ? { items, prefix: `$${token[1]}` } : null;
			},
			applyCompletion(lines, line, col, item, prefix) {
				if (!prefix.startsWith("$") || !item.value.startsWith("$")) return current.applyCompletion(lines, line, col, item, prefix);
				const before = lines[line].slice(0, col - prefix.length);
				const after = lines[line].slice(col).replace(/^[a-z0-9-]*/, "");
				const inserted = item.value + (after && !/^\s/.test(after) ? "" : " ");
				const next = [...lines];
				next[line] = before + inserted + after.replace(/^ /, inserted.endsWith(" ") ? "" : " ");
				return { lines: next, cursorLine: line, cursorCol: before.length + inserted.length };
			},
			shouldTriggerFileCompletion: (lines, line, col) => current.shouldTriggerFileCompletion?.(lines, line, col) ?? true,
		}));
	});
	pi.on("session_compact", () => loaded.clear());
	pi.on("session_tree", () => { loaded.clear(); clearRequest(); });
	pi.on("agent_settled", clearRequest);
	pi.on("input", (event, ctx) => {
		// Pi's CLI merges attached file contents into input without separate provenance.
		const userInput = (event.source === "interactive" || event.source === "rpc") && !/<file\b/i.test(event.text);
		let text = event.text;
		let instructions: string | undefined;
		if (userInput) {
			let names = new Set(Array.from(text.matchAll(/(?<![\p{L}\p{N}_$\\-])\$([a-z0-9-]+)(?![\p{L}\p{N}_-])/gu), (match) => match[1]));
			const blocks: { name: string; path: string; body: string }[] = [];
			const nativeName = text.match(/^\/skill:([^ ]+)(?: |$)/)?.[1];
			if (nativeName) names.delete(nativeName);
			if (names.size) {
				const commands = skillCommands();
				if (nativeName && commands.some((command) => names.has(command.name.slice(6)))) {
					names = new Set([nativeName, ...names]);
				}
				for (const name of names) {
					const command = commands.find((command) => command.name === `skill:${name}`);
					if (!command) continue;
					const path = command.sourceInfo.path;
					try {
						const body = stripFrontmatter(readFileSync(path, "utf8")).trim();
						blocks.push({ name, path, body: `References are relative to ${dirname(path)}.\n\n${body}` });
					} catch (error) {
						ctx.ui?.notify(`Cannot load $${name}: ${error}`, "error");
					}
				}
			}
			if (blocks.length) {
				// shortcut: template expansion can discard arguments; combine skills in a plain prompt instead.
				const template = pi.getCommands().some((command) => command.source === "prompt" && text.split(/\s/, 1)[0] === `/${command.name}`);
				if (template) {
					ctx.ui?.notify("Inline skills with slash templates are not supported. Use a plain prompt instead.", "warning");
					if (!event.streamingBehavior) clearRequest();
					return { action: "handled" };
				}
				// Pi's renderer collapses only the first skill block in a user message.
				const label = blocks.map((block) => block.name).join(", ");
				const locations = blocks.map((block) => block.path).join(", ");
				// Prevent literal closing tags in skill instructions from ending the outer block early.
				const body = blocks.map((block) => blocks.length === 1 ? block.body : `Skill: ${block.name}\nSource: ${block.path}\n${block.body}`).join("\n\n---\n\n").replace(/^<\/skill>$/gm, "</skill> ");
				if (nativeName && blocks.some((block) => block.name === nativeName)) text = `$${nativeName}${text.slice(`/skill:${nativeName}`.length)}`;
				instructions = `<skill name="${label}" location="${locations}">\n${body}\n</skill>`;
				// shortcut: Pi does not run before_agent_start for queued inputs; retain inline expansion until it exposes paired queue injection.
				if (event.streamingBehavior) text = `${instructions}\n\n${text}`;
			}
		}
		// shortcut: queued input expands mentions but does not grant manual tool access.
		if (!event.streamingBehavior) pendingPrompt = userInput ? { raw: event.text, text, instructions } : undefined;
		if (text !== event.text) return { action: "transform", text };
	});
	pi.on("before_agent_start", (event) => {
		skills = event.systemPromptOptions.skills ?? [];
		// Match before expansion so template or skill content cannot opt in on the user's behalf.
		const request = event.messageType === "user" && event.prompt === pendingPrompt?.text ? pendingPrompt : undefined;
		requestedNames = new Set(request?.raw.match(/[\p{L}\p{N}_-]+/gu) ?? []);
		pendingPrompt = undefined;
		if (pi.getActiveTools().includes("Skill")) {
			const names = skills.filter((skill) => !skill.disableModelInvocation).map((skill) => skill.name);
			event.systemPromptOptions.sections.skills = names.length
				? `Available skills: ${names.join(", ")}. Call Skill() for descriptions.`
				: "";
		}
		if (request?.instructions) return { message: { customType: "skill-instructions", content: request.instructions, display: false } };
	});

	pi.registerTool({
		name: "Skill",
		label: "Skill",
		description: "Load a skill by exact catalog name and follow its instructions in the current agent. Omit name to list skills. Unchanged repeat loads are deduplicated until compaction or session/tree changes. Changed files reload automatically. Output is limited to 2000 lines or 50KB; read the source file for any remainder.",
		promptSnippet: "Load specialized instructions by skill name, or list available skills",
		promptGuidelines: ["Use Skill to load a matching skill by name; use read for its supporting references. If the user names a skill, you may call Skill with that exact name even if it isn't listed. Skill loads instructions, not permission to expand the task or proof of completion."],
		annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		executionMode: "sequential",
		parameters: Type.Object({
			name: Type.Optional(Type.String({ minLength: 1, description: "Exact skill name from the available catalog; omit to list skills." })),
		}),
		async execute(_id, { name }, signal) {
			signal?.throwIfAborted();
			let status = "listed";
			let path: string | undefined;
			let isError = false;
			let text: string;
			const discoverable = skills.filter((skill) => !skill.disableModelInvocation);
			const catalog = discoverable.map((skill) => `${skill.name}: ${skill.description}`).join("\n");
			if (name === undefined) {
				text = catalog || "No model-invocable skills available.";
			} else {
				const skill = skills.find((item) => item.name === name);
				if (!skill) {
					status = "unknown skill";
					isError = true;
					const matches = discoverable.filter((item) => item.name.includes(name) || name.includes(item.name));
					text = `Unknown skill: ${JSON.stringify(name)}. Use an exact skill name.\n${matches.length ? `Possible matches: ${matches.map((item) => item.name).join(", ")}` : catalog || "No skills available."}`;
				} else if (skill.disableModelInvocation && !requestedNames.has(name)) {
					status = "user request required";
					isError = true;
					text = `The user must name ${JSON.stringify(name)} in their prompt or invoke /skill:${name} directly.`;
				} else {
					path = skill.filePath;
					try {
						const source = readFileSync(path, "utf8");
						const hash = createHash("sha256").update(source).digest("hex");
						const header = `Skill: ${skill.name}\nSource: ${path}\nDirectory: ${skill.baseDir}`;
						if (loaded.get(path) === hash) {
							status = "already loaded";
							text = `${header}\nAlready loaded in this context; follow the previously returned instructions.`;
						} else {
							text = `${header}\nResolve supporting file paths relative to this directory. Follow these instructions within the current task and governing instruction hierarchy.\n\n${source}`;
							status = "loaded";
							if (!truncateHead(text).truncated) loaded.set(path, hash);
						}
					} catch (error) {
						loaded.delete(path);
						status = "load failed";
						isError = true;
						text = `Cannot load ${skill.name} from ${path}: ${error instanceof Error ? error.message : String(error)}`;
					}
				}
			}
			const output = truncateHead(text);
			if (output.truncated) status = "partial output";
			return {
				content: [{ type: "text", text: output.content + (output.truncated ? `\n\n[Output truncated; ${path ? `read the complete source at ${path} using read with offset/limit` : "consult the prompt catalog or request a skill by exact name"}. This call is not recorded as fully loaded.]` : "") }],
				details: { status, path, name },
				isError,
			};
		},
		renderCall(args, theme) {
			return new Text(theme.fg("toolTitle", theme.bold("Skill ")) + (args.name ?? "list"), 0, 0);
		},
		renderResult(result, { expanded }, theme) {
			const body = result.content.filter((item) => item.type === "text").map((item) => item.text).join("\n");
			if (expanded || !result.details) return new Text(body, 0, 0);
			return new Text(theme.fg(result.isError ? "error" : "muted", `${result.details.status}${result.details.path ? ` · ${result.details.path}` : ""}`), 0, 0);
		},
	});
}
