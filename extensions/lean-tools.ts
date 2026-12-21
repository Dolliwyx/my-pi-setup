import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

// Only hide declarations. Keep each extension's handler, exposure and approval hooks.
const optional = new Set([
  "Agent", "get_subagent_result", "steer_subagent",
  "plannotator", "ask_user_question", "todo",
]);

export default function leanTools(pi: ExtensionAPI) {
  const shown = new Set<string>();
  pi.on("session_start", () => {
    if (!shown.size) return;
    shown.clear();
    pi.setActiveTools(pi.getActiveTools());
  });

  pi.registerTool({
    name: "load_pi_tools",
    label: "Load Pi tools",
    exposure: "model-only",
    description: "Show optional Pi tools by exact name.",
    promptGuidelines: [
      "Load todo for multi-step work and ask_user_question for structured choices when available. Prefer T3 delegation in T3.",
      "For tool_search start with limit 3; widen if needed.",
    ],
    parameters: Type.Object({ names: Type.Array(Type.String(), { minItems: 1, maxItems: 3 }) }),
    prepareLoadout({ declared, getExposure }) {
      const pending = declared.map(t => t.name).filter(name =>
        optional.has(name) && !shown.has(name) &&
        ["direct", "model-only"].includes(getExposure(name)));
      if (!pending.length) return { hiddenDeclarations: ["load_pi_tools"] };
      return {
        hiddenDeclarations: pending,
        descriptions: { load_pi_tools: `Show up to 3 tools on the next request. Choose exact names: ${pending.join(", ")}.` },
      };
    },
    async execute(_id, { names }) {
      const active = pi.getActiveTools();
      const tools = pi.getAllTools();
      for (const name of names) {
        const tool = tools.find(t => t.name === name);
        if (!optional.has(name) || !active.includes(name) || !tool ||
            (tool.exposure !== "direct" && tool.exposure !== "model-only")) {
          throw new Error(`Unavailable Pi tool: ${name}`);
        }
      }
      for (const name of names) shown.add(name);
      pi.setActiveTools(active);
      return { content: [{ type: "text", text: `Loaded: ${names.join(", ")}` }], details: { names } };
    },
  });
}
