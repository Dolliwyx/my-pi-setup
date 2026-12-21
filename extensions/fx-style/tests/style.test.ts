import assert from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { AssistantMessageComponent, UserMessageComponent, ToolExecutionComponent, initTheme, Theme } from "@earendil-works/pi-coding-agent";
import { Container, Text, getCapabilities, setCapabilities, visibleWidth } from "@earendil-works/pi-tui";
import { installTranscript } from "../transcript.ts";
import { installTools } from "../tools.ts";
import { fxEditorRows } from "../presentation.ts";
import type { AgentDetails, AgentState } from "../agents.ts";

initTheme("dark");
// Only the colors used by these rendering fixtures are needed.
type Palette = ConstructorParameters<typeof Theme>;
const theme = new Theme(
	{ accent: "#8ab4f8", userMessageText: "#ffffff", text: "#ffffff", muted: "#999999", borderMuted: "#666666", thinkingXhigh: "#cccccc", error: "#ff5555", warning: "#f0b000" } as Palette[0],
	{ selectedBg: "#222222" } as Palette[1], "truecolor", { name: "fx-dark" },
);
const plain = (component: { render(width: number): readonly string[] }, width = 80) => component.render(width).map(line => stripVTControlCharacters(line).trimEnd());

test("standalone transcript renders rails and syntax-colored code without CC", () => {
	const dispose = installTranscript(() => true, () => theme);
	try {
		const user = new UserMessageComponent("hello");
		assert.deepEqual(plain(user), ["┃ hello"]);
		const message = new AssistantMessageComponent({ role: "assistant", content: [{ type: "text", text: "Hello\n\n```js\nconst name = \"pi\";\n```" }], stopReason: "stop" } as any);
		const lines = plain(message);
		assert(lines.includes("  Hello"));
		assert(lines.some(line => line.startsWith("  ─ js ")));
		assert(lines.includes('  const name = "pi";'));
		assert.match(message.render(80).find(line => line.includes("name"))!, /\x1b\[/);
		for (const width of [12, 30, 140]) assert(message.render(width).every(line => visibleWidth(line) <= width));
	} finally { dispose(); }
});

test("assistant headings use typography instead of hash markers", () => {
	const dispose = installTranscript(() => true, () => theme);
	try {
		const text = "# Main title\n\n## Section\n\n### Subsection\n\n#### Detail\n\n##### Note\n\n###### Footnote\n\n```\n### literal\n```";
		const message = new AssistantMessageComponent({ role: "assistant", content: [{ type: "text", text }], stopReason: "stop" } as any);
		const lines = message.render(80);
		for (const expected of [theme.fg("accent", theme.bold(theme.underline("MAIN TITLE"))), theme.fg("text", theme.bold("Section")), theme.fg("muted", theme.bold(theme.italic("Subsection"))), ...["Detail", "Note", "Footnote"].map(text => theme.fg("muted", theme.italic(text)))]) {
			assert(lines.some(line => line.includes(expected)), expected);
		}
		assert(plain(message).includes("  ### literal"));
		assert(!plain(message).some(line => /^\s*#+ (?!literal)/.test(line)));
		for (const width of [12, 30, 80]) assert(message.render(width).every(line => visibleWidth(line) <= width));
	} finally { dispose(); }
});

test("assistant tables use Codex dividers and narrow records, while user tables stay native", () => {
	const dispose = installTranscript(() => true, () => theme);
	try {
		const table = "| File | Description | Status |\n| --- | --- | ---: |\n| `src/very-long-directory/application.ts` | Initialize the application with default settings | Ready |\n| a.ts | Load config | OK |";
		const message = new AssistantMessageComponent({ role: "assistant", content: [{ type: "text", text: table }], stopReason: "stop" } as any);
		const wide = plain(message, 100);
		assert(wide.some(line => line.includes("━")));
		assert(wide.some(line => line.includes("─")));
		assert(!wide.some(line => /[│┌┐└┘]/.test(line)));
		assert(plain(message, 25).some(line => line.includes("Status: Ready")));
		assert(plain(new UserMessageComponent(table), 100).some(line => line.includes("┌")));
		for (const width of [12, 25, 64, 100]) assert(message.render(width).every(line => visibleWidth(line) <= width));
		dispose();
		assert(plain(message, 100).some(line => line.includes("┌")));
	} finally { dispose(); }
});

test("native tools group as fx branches, expand, and expose errors", () => {
	const dispose = installTools(() => true, () => theme);
	const chat = new Container();
	const restore = dispose.attach(chat);
	try {
		const tool = (name: string, args: object, id: string) => new ToolExecutionComponent(name, id, args, {}, undefined, { requestRender() {} } as any, process.cwd());
		const read = tool("read", { path: "file.txt" }, "r");
		const bash = tool("bash", { command: "echo hello" }, "b");
		read.updateResult({ content: [{ type: "text", text: "file content" }], isError: false } as any);
		bash.updateResult({ content: [{ type: "text", text: "hello" }], isError: false } as any);
		chat.addChild(read); chat.addChild(bash);
		assert.deepEqual(plain(chat), ["", "● Ran a command, read a file ✓", "├ Read file.txt", "└ Ran echo hello"]);
		read.setExpanded(true);
		assert(plain(chat).some(line => line.includes("file content")));
		read.setExpanded(false);
		bash.updateResult({ content: [{ type: "text", text: "command failed" }], isError: true } as any);
		assert(plain(chat).some(line => line.includes("command failed")));
		assert(plain(chat).includes("● Read file.txt ✓"));
	} finally { restore(); dispose.dispose(); }
});

test("a final answer folds all finished calls across progress updates, with mouse and Ctrl+O recovery", () => {
	let enabled = true;
	const tools = installTools(() => enabled, () => theme);
	const chat = new Container();
	const restore = tools.attach(chat);
	try {
		const call = (name: string, isError = false) => {
			const component = new ToolExecutionComponent(name, name, {}, {}, undefined, { requestRender() {} } as any, process.cwd());
			component.updateResult({ content: [{ type: "text", text: `${name} output` }], isError } as any);
			chat.addChild(component);
			return component;
		};
		const message = (text: string, stopReason: string) => ({ role: "assistant", content: [{ type: "text", text }], stopReason } as any);
		const read = call("read");
		chat.addChild(new AssistantMessageComponent(message("Checking", "toolUse")));
		const code = call("codemode");
		const bash = call("bash", true);
		const other = call("custom_tool");
		const answer = new AssistantMessageComponent();
		chat.addChild(answer);
		answer.updateContent(message("Working", "pending"), true);
		assert(plain(chat).includes("● Read ✓"));
		assert(plain(chat).includes("  bash output"));
		answer.updateContent(message("Done", "stop"), true);
		const folded = ["", "▸ 4 tool calls", "", " Checking", "", " Done"];
		assert.deepEqual(plain(chat), folded);
		answer.updateContent(message("Done", "stop"), false);
		assert.deepEqual(plain(chat), folded);
		const click = () => chat.handleMouse({ type: "click", button: "left", x: 3, y: 1, screenX: 3, screenY: 1, width: 80, height: plain(chat).length, shift: false, alt: false, ctrl: false });
		assert(click()?.handled);
		for (const name of ["read", "codemode", "bash", "custom_tool"]) assert(plain(chat).some(line => line.includes(`${name} output`)));
		assert(click()?.handled);
		assert.deepEqual(plain(chat), folded);
		for (const tool of [read, code, bash, other]) tool.setExpanded(true);
		assert(plain(chat).some(line => line.includes("custom_tool output")));
		for (const tool of [read, code, bash, other]) tool.setExpanded(false);
		assert.deepEqual(plain(chat), folded);
		for (const width of [6, 12, 24]) assert(chat.render(width).every(line => visibleWidth(line) <= width));
		enabled = false;
		assert(plain(chat).some(line => line.includes("custom_tool output")));
	} finally { restore(); tools.dispose(); }
});

test("folds remove hidden thinking placeholders, not progress text or visible reasoning", () => {
	const tools = installTools(() => true, () => theme);
	const chat = new Container();
	const restore = tools.attach(chat);
	try {
		const step = new AssistantMessageComponent({ role: "assistant", stopReason: "toolUse", content: [
			{ type: "thinking", thinking: "Reasoning" }, { type: "text", text: "Checking" }, { type: "toolCall", name: "read" },
		] } as any, true, undefined, "Working…");
		const call = new ToolExecutionComponent("read", "r", {}, {}, undefined, { requestRender() {} } as any, process.cwd());
		call.updateResult({ content: [] } as any);
		chat.addChild(step);
		chat.addChild(call);
		assert(plain(chat).includes(" Working…"));
		chat.addChild(new AssistantMessageComponent({ role: "assistant", stopReason: "stop", content: [{ type: "text", text: "Done" }] } as any));
		assert.deepEqual(plain(chat), ["", " Checking", "", "▸ 1 tool call", "", " Done"]);
		step.setHideThinkingBlock(false);
		assert(plain(chat).includes(" Reasoning"));
		step.setHideThinkingBlock(true);
		call.setExpanded(true);
		assert(plain(chat).includes(" Working…"));
		call.setExpanded(false);
		assert(!plain(chat).includes(" Working…"));
		restore();
		assert(plain(chat).includes(" Working…"));
		assert(plain(chat).includes("● Read ✓"));
	} finally { restore(); tools.dispose(); }
});

test("replayed answers fold independently without swallowing interrupted or in-flight calls", () => {
	const tools = installTools(() => true, () => theme);
	const chat = new Container();
	const restore = tools.attach(chat);
	try {
		const call = (path: string, partial = false) => {
			const tool = new ToolExecutionComponent("read", path, { path }, {}, undefined, { requestRender() {} } as any, process.cwd());
			tool.updateResult({ content: [] } as any, partial);
			chat.addChild(tool);
		};
		const reply = (stopReason: string) => chat.addChild(new AssistantMessageComponent({ role: "assistant", content: [{ type: "text", text: "Reply" }], stopReason } as any));
		call("interrupted"); reply("aborted");
		call("first"); reply("stop");
		call("unfinished"); chat.addChild(new UserMessageComponent("Next"));
		call("second"); call("running", true); reply("stop");
		call("new");
		const lines = plain(chat);
		assert.equal(lines.filter(line => line === "▸ 1 tool call").length, 2);
		assert(!lines.some(line => /first|second/.test(line)));
		for (const path of ["interrupted", "unfinished", "running", "new"]) assert(lines.some(line => line.includes(path)));
	} finally { restore(); tools.dispose(); }
});

test("native and compact calls share one gap and align labels without shifting mouse targets", () => {
	const tools = installTools(() => true, () => theme);
	const chat = new Container();
	const restore = tools.attach(chat);
	try {
		let hit: number[] | undefined;
		const card = new ToolExecutionComponent("custom", "c", {}, {}, {
			renderCall: () => new Text("Action", 0, 0),
			renderResult: () => ({ render: () => ["Choose", "", "Cancel"], invalidate() {},
				handleMouse(event) { hit = [event.x, event.y]; return { handled: true }; } }),
		}, { requestRender() {} } as any, process.cwd());
		card.updateResult({ content: [] } as any);
		chat.addChild(card);
		chat.addChild(new ToolExecutionComponent("read", "r", { path: "file" }, {}, undefined, { requestRender() {} } as any, process.cwd()));
		assert.deepEqual(plain(chat), ["", "● Action", "│ Choose", "│", "└ Cancel", "", "● Read file …"]);
		assert(chat.handleMouse({ type: "click", button: "left", x: 3, y: 4, screenX: 3, screenY: 4, width: 80, height: 7, shift: false, alt: false, ctrl: false })?.handled);
		assert.deepEqual(hit, [1, 2]);
	} finally { restore(); tools.dispose(); }
});

test("group redraws share live completion checks for partial and completed groups", () => {
	let lookups = 0;
	const settled = new Map<string, AgentState>();
	const tools = installTools(() => true, () => theme, id => {
		lookups++;
		return settled.get(id);
	});
	const chat = new Container();
	const restore = tools.attach(chat);
	try {
		const background = (agentId: string) => ({ content: [], details: { agentId, status: "background" } } as any);
		const agents = ["a", "b", "c"].map(id => {
			const agent = new ToolExecutionComponent("Agent", id, { name: id }, {}, undefined, { requestRender() {} } as any, process.cwd());
			agent.updateResult(background(id), id === "b");
			settled.set(id, { status: id === "b" ? "running" : "completed" });
			chat.addChild(agent);
			return agent;
		});
		const render = () => {
			lookups = 0;
			const lines = plain(chat);
			assert(lookups <= 5, `Three titles and one group completion check should not need ${lookups} state lookups`);
			return lines;
		};
		assert.deepEqual(render(), ["", "● Used subagents", "├ A ✓", "├ B", "│ running in background (b)", "└ C ✓"]);
		agents[1].updateResult(background("b"));
		settled.set("b", { status: "completed" });
		assert.deepEqual(render(), ["", "● Used subagents ✓", "├ A ✓", "├ B ✓", "└ C ✓"]);
	} finally { restore(); tools.dispose(); }
});

test("failed commands stay in the fx style, show the reason, and retain the stack on expansion", () => {
	const tools = installTools(() => true, () => theme);
	const chat = new Container();
	const restore = tools.attach(chat);
	try {
		const bash = new ToolExecutionComponent("bash", "failure", { command: "node tests/run.mjs" }, {}, undefined, { requestRender() {} } as any, process.cwd());
		bash.updateResult({ content: [{ type: "text", text: "Tests failed\nError: Unknown theme color: error\n  at Test.run (node:test)\n\nCommand exited with code 1" }], durationMs: 2400, isError: true } as any);
		chat.addChild(bash);
		assert.deepEqual(plain(chat), ["", "● Ran node tests/run.mjs ✗", "└ Exit code 1 · 2.4s", "  Error: Unknown theme color: error", "  … Ctrl+O for full output"]);
		const narrow = plain(chat, 12);
		assert(narrow[1].endsWith("✗"));
		assert(chat.render(12).every(line => visibleWidth(line) <= 12));
		bash.setExpanded(true);
		assert(plain(chat).some(line => line.includes("at Test.run")));
	} finally { restore(); tools.dispose(); }
});

test("failed commands reuse reason extraction until the result changes", () => {
	const tools = installTools(() => true, () => theme);
	try {
		const bash = new ToolExecutionComponent("bash", "failure-cache", { command: "run checks" }, {}, undefined, { requestRender() {} } as any, process.cwd());
		let reads = 0;
		const update = (reason: string, code: number, durationMs: number) => bash.updateResult({
			content: [{ type: "text", get text() { reads++; return `Error: ${reason}\nCommand exited with code ${code}`; } }],
			durationMs, isError: true,
		} as any);
		update("first failure", 1, 1000);
		assert.deepEqual(plain(bash), ["", "● Ran run checks ✗", "└ Exit code 1 · 1.0s", "  Error: first failure"]);
		const afterFirstRender = reads;
		assert(plain(bash, 18)[3].endsWith("…"));
		assert.equal(plain(bash)[3], "  Error: first failure");
		assert.equal(reads, afterFirstRender);
		update("second failure", 2, 2000);
		assert.deepEqual(plain(bash), ["", "● Ran run checks ✗", "└ Exit code 2 · 2.0s", "  Error: second failure"]);
	} finally { tools.dispose(); }
});

test("completed compact labels reuse stable args and refresh after args or result updates", () => {
	const tools = installTools(() => true, () => theme);
	try {
		let reads = 0;
		const bash = new ToolExecutionComponent("bash", "label-cache", { get command() { reads++; return "first command"; } }, {}, undefined, { requestRender() {} } as any, process.cwd());
		bash.updateResult({ content: [] } as any);
		assert.deepEqual(plain(bash), ["", "● Ran first command ✓"]);
		const afterFirstRender = reads;
		assert(plain(bash, 14)[1].endsWith("…"));
		assert.deepEqual(plain(bash), ["", "● Ran first command ✓"]);
		assert.equal(reads, afterFirstRender);
		bash.updateArgs({ command: "next command" });
		assert.deepEqual(plain(bash), ["", "● Ran next command ✓"]);

		const task = new ToolExecutionComponent("TaskCreate", "result-label", { subject: "Review" }, {}, undefined, { requestRender() {} } as any, process.cwd());
		for (const id of [7, 8]) {
			task.updateResult({ content: [{ type: "text", text: `Task #${id} created successfully: Review` }] } as any);
			assert.deepEqual(plain(task), ["", `● Created task #${id} · Review ✓`]);
		}
	} finally { tools.dispose(); }
});

test("task calls use compact labels and preserve warnings and expanded results", () => {
	const tools = installTools(() => true, () => theme);
	const chat = new Container();
	const restore = tools.attach(chat);
	try {
		const tool = (name: string, args: object, result: string) => {
			const component = new ToolExecutionComponent(name, name, args, {}, undefined, { requestRender() {} } as any, process.cwd());
			component.updateResult({ content: [{ type: "text", text: result }], isError: false } as any);
			chat.addChild(component);
			return component;
		};
		const create = tool("TaskCreate", { subject: "Verify build", description: "Run checks" }, "Task #7 created successfully: Verify build");
		tool("TaskUpdate", { taskId: "7", status: "in_progress" }, "Updated task #7 status");
		tool("TaskList", {}, "#7 [in_progress] Verify build");
		assert.deepEqual(plain(chat), ["", "● Created a task, updated a task, listed tasks ✓", "├ Created task #7 · Verify build", "├ Updated task #7 · in progress", "└ Listed tasks · 1"]);
		create.setExpanded(true);
		assert(plain(chat).some(line => line.includes("created successfully")));
		tool("TaskUpdate", { taskId: "9", status: "completed" }, "Task #9 not found");
		assert(plain(chat).some(line => line.includes("Task #9 not found")));
		tool("TaskUpdate", { taskId: "7", status: "completed" }, "Updated task #7 (warning: still blocked)");
		assert(plain(chat).some(line => line.includes("Needs attention")));
		assert(plain(chat).some(line => line.includes("warning: still blocked")));
	} finally { restore(); tools.dispose(); }
});

test("subagents have live tree continuations, accurate background outcomes, and expanded text", () => {
	const settled = new Map<string, AgentState>();
	const tools = installTools(() => true, () => theme, id => settled.get(id));
	const chat = new Container();
	const restore = tools.attach(chat);
	try {
		const agent = (id: string, subagent_type: string, description: string) => {
			const component = new ToolExecutionComponent("Agent", id, { subagent_type, description }, {}, undefined, { requestRender() {} } as any, process.cwd());
			chat.addChild(component);
			return component;
		};
		const update = (component: ToolExecutionComponent, details: AgentDetails, partial = false, text = "Agent result") => component.updateResult({ content: [{ type: "text", text }], details, isError: false } as any, partial);
		const explorer = agent("a", "explorer", "Inspect codebase");
		const reviewer = agent("b", "reviewer", "Check implementation");
		update(explorer, { status: "running", modelName: "gpt-6.2-sol", activity: "reading" }, true);
		update(reviewer, { status: "background", modelName: "gpt-6.2-astra", agentId: "agent-b" });
		assert.deepEqual(plain(chat), ["", "● Used subagents", "├ Explorer · Inspect codebase", "│ working · gpt-6.2-sol · reading", "└ Reviewer · Check implementation", "  launched in background (agent-b) · gpt-6.2-astra"]);
		update(explorer, { status: "completed", durationMs: 12000 }, false, "Found two files");
		settled.set("agent-b", { status: "running" });
		assert(plain(chat).some(line => line.includes("running in background")));
		settled.set("agent-b", { status: "completed", durationMs: 24000 });
		assert.deepEqual(plain(chat), ["", "● Used subagents ✓", "├ Explorer · Inspect codebase · 12s ✓", "└ Reviewer · Check implementation · 24s ✓"]);
		settled.set("agent-b", { status: "error", error: "provider unavailable" });
		assert(plain(chat).some(line => line.includes("provider unavailable")));
		assert(!plain(chat).includes("● Used subagents ✓"));
		explorer.setExpanded(true);
		assert(plain(chat).some(line => line.includes("Found two files")));
		for (const width of [12, 24, 80]) assert(chat.render(width).every(line => visibleWidth(line) <= width));
	} finally { restore(); tools.dispose(); }
});

test("Code Mode shows nested calls and errors without displaying the script until expanded", () => {
	const tools = installTools(() => true, () => theme);
	const chat = new Container();
	const restore = tools.attach(chat);
	try {
		const code = new ToolExecutionComponent("codemode", "code", { code: "return 2 + 2;" }, {}, undefined, { requestRender() {} } as any, process.cwd());
		chat.addChild(code);
		const calls = [
			{ name: "read", args: '{"path":"file.txt"}', status: "ok", durationMs: 20 },
			{ name: "ffgrep", args: '{"pattern":"hello"}', status: "running" },
		];
		code.updateResult({ content: [], details: { calls } } as any, true);
		assert.deepEqual(plain(chat), ["", "● Running Code Mode …", "├ Read file.txt · 20ms ✓", "└ Searched hello …"]);
		calls[1] = { ...calls[1], status: "ok", durationMs: 40 };
		const content = [{ type: "text", text: "Script completed\nWall time 0.2 seconds\nOutput:\n" }, { type: "text", text: "four" }];
		code.updateResult({ content, details: { calls } } as any);
		assert.deepEqual(plain(chat), ["", "● Ran Code Mode ✓ · 0.2s", "├ Read file.txt · 20ms ✓", "└ Searched hello · 40ms ✓"]);
		code.setExpanded(true);
		assert(plain(chat).some(line => line.includes("return 2 + 2")));
		assert(plain(chat).some(line => line.includes("four")));
		code.setExpanded(false);
		code.updateResult({ content: [{ type: "text", text: "Script failed\nWall time 0.1 seconds\nOutput:\n" }, { type: "text", text: "Script error: example error" }], details: { calls: [{ name: "read", args: '{"path":"missing.txt"}', status: "error", error: "not found" }] }, isError: true } as any);
		assert(plain(chat).includes("● Code Mode failed ✗ · 0.1s · 1 failed call"));
		assert(plain(chat).some(line => line.includes("not found")));
		assert(plain(chat).some(line => line.includes("Script error: example error")));
		for (const width of [12, 24, 80]) assert(chat.render(width).every(line => visibleWidth(line) <= width));
	} finally { restore(); tools.dispose(); }
});

test("web and skill calls use fx groups while interactive renderers and expanded results stay native", () => {
	const tools = installTools(() => true, () => theme);
	const chat = new Container();
	const restore = tools.attach(chat);
	try {
		const tool = (name: string, args: object) => {
			const component = new ToolExecutionComponent(name, name, args, {}, {
				renderCall: () => new Text(`native ${name}`, 0, 0),
				renderResult: () => new Text("native result", 0, 0),
			}, { requestRender() {} } as any, process.cwd());
			component.updateResult({ content: [{ type: "text", text: "result" }], isError: false } as any);
			chat.addChild(component);
			return component;
		};
		tool("web_enable", {});
		const search = tool("web_search", { queries: ["example domain", "IANA"] });
		tool("source_check", { claim: "Example domains are reserved" });
		const fetch = tool("fetch_content", { urls: ["https://example.com", "https://example.org"] });
		tool("get_search_content", { responseId: "abc", queryIndex: 0, offset: 0 });
		tool("Skill", { name: "example" });
		assert.deepEqual(plain(chat, 160), ["", "● Enabled web tools, searched the web, checked sources, fetched web content, retrieved web content, loaded a skill ✓", "├ Enabled web tools", "├ Searched web example domain, IANA", "├ Checked sources Example domains are reserved", "├ Fetched https://example.com, https://example.org", "├ Retrieved web content abc · query #0 · @ 0", "└ Loaded skill example"]);
		assert(chat.render(20).every(line => visibleWidth(line) <= 20));
		fetch.setExpanded(true);
		assert(plain(chat).some(line => line.includes("native fetch_content")));
		assert(plain(chat).some(line => line.includes("native result")));
		fetch.setExpanded(false);
		fetch.updateResult({ content: [{ type: "text", text: "Partial fetch" }], details: { urlCount: 2, successful: 1 } } as any);
		assert(plain(chat).some(line => line.includes("1/2 URLs succeeded")));
		fetch.updateResult({ content: [{ type: "text", text: "Error: fetch failed" }], isError: true } as any);
		assert(plain(chat).some(line => line.includes("Error: fetch failed")));
		search.updateResult({ content: [], details: { phase: "waiting-for-approval" } } as any, true);
		assert(plain(chat).some(line => line.includes("native web_search")));
		for (const name of ["ask_user_question", "plannotator", "SubagentWorkflow"]) {
			tool(name, {});
			assert(plain(chat).some(line => line.includes(`native ${name}`)));
		}
	} finally { restore(); tools.dispose(); }
});

test("native cards use fx rails without moving controls or suppressing the original renderer", () => {
	let enabled = true;
	const tools = installTools(() => enabled, () => theme);
	try {
		let hit: { x: number; width: number } | undefined;
		const card = new ToolExecutionComponent("ask_user_question", "ask", {}, {}, {
			renderShell: "self",
			renderCall: () => new Text("Ask Renderer check", 0, 0),
			renderResult: () => ({
				render: () => ["Approve", "Reject"],
				invalidate() {},
				handleMouse(event) { hit = { x: event.x, width: event.width }; return { handled: true }; },
			}),
		}, { requestRender() {} } as any, process.cwd());
		card.updateResult({ content: [{ type: "text", text: "result" }] } as any);
		assert.deepEqual(plain(card), ["", "● Ask Renderer check", "│ Approve", "└ Reject"]);
		assert(card.handleMouse({ type: "click", button: "left", x: 3, y: 2, screenX: 3, screenY: 2, width: 80, height: 4, shift: false, alt: false, ctrl: false })?.handled);
		assert.deepEqual(hit, { x: 1, width: 78 });
		for (const width of [12, 24, 80]) assert(card.render(width).every(line => visibleWidth(line) <= width));
		enabled = false;
		assert.deepEqual(plain(card), ["", "Ask Renderer check", "Approve", "Reject"]);
	} finally { tools.dispose(); }
});

test("image cards decorate only the header and preserve native image placement bytes", () => {
	const previous = getCapabilities();
	setCapabilities({ ...previous, images: "kitty" });
	let tools: ReturnType<typeof installTools> | undefined;
	try {
		const card = new ToolExecutionComponent("read", "image", { path: "pixel.png" }, {}, {
			renderCall: () => new Text("Read pixel.png", 0, 0),
		}, { requestRender() {} } as any, process.cwd());
		card.updateResult({ content: [{ type: "image", mimeType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ+8AAAAASUVORK5CYII=" }] } as any);
		const native = card.render(80);
		assert(native.some(line => line.includes("\x1b_G")));
		tools = installTools(() => true, () => theme);
		const framed = card.render(80);
		assert.equal(framed.length, native.length);
		const changed = framed.map((line, index) => line !== native[index] ? index : -1).filter(index => index >= 0);
		assert.equal(changed.length, 1);
		assert.match(stripVTControlCharacters(framed[changed[0]]), /^● Read pixel\.png/);
		assert(framed.every((line, index) => index === changed[0] || line === native[index]));
	} finally { tools?.dispose(); setCapabilities(previous); }
});

test("composer retains native cursor coordinates and autocomplete", () => {
	const lines = ["────────", "  a\x1b[7mb\x1b[0m", "────────", "  menu"];
	const rows = fxEditorRows(lines, 20, 1, 2, text => text);
	assert.deepEqual(rows, ["", "┃ a\x1b[7mb\x1b[0m", "", "  menu"]);
	assert.equal(visibleWidth(rows[1]), visibleWidth(lines[1]));
});
