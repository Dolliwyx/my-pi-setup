import type { ExtensionAPI, Skill } from '@earendil-works/pi-coding-agent';
import { countTokens } from 'gpt-tokenizer/encoding/o200k_base';

// Edit these defaults and run /reload. The budget includes the <skills> wrapper.
const maxTokens = 1500;
const hints = new Map([
  ['hc', 'herdr-core terminals and remote machines'],
  ['lplan', 'Lucas plan; only on request'],
  ['impeccable', 'UI design, UX review and polish'],
  ['brain', 'Brain workspace and databases'],
  ['grilling', 'stress-test a plan by questioning the user'],
  ['openai-docs', 'Codex help and OpenAI APIs'],
  ['claude-api', 'Claude, Anthropic SDK and provider-unspecified LLM work'],
  ['ego-browser', 'browser automation and QA'],
  ['no-prose', 'agent instruction audit on request'],
  ['arena', 'compare independent solutions on request'],
  ['swarm', 'parallel agents on request'],
  ['visual-pr', 'only when explicitly named'],
]);

const header = 'Read the matching skill file before starting its task. Resolve relative paths from its directory. Use absolute paths in tool calls.';
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '&#10;').replaceAll('\r', '&#13;');

export function catalog(skills: Pick<Skill, 'name' | 'filePath' | 'disableModelInvocation'>[], budget: number) {
  const visible = skills.filter(s => !s.disableModelInvocation);
  const rows = visible.map(s => `${escape(s.name)}: ${escape(s.filePath)}`);
  const fits = (body: string) => countTokens(`<skills>\n${body}\n</skills>`) <= budget;
  const hinted = visible.map((s, i) => hints.has(s.name) ? `${rows[i]} — ${hints.get(s.name)}` : rows[i]);
  const full = [header, ...hinted].join('\n');
  if (rows.length && fits(full)) return { body: full, omitted: 0 };

  // Keep names and locations ahead of hints. Never truncate a path.
  let body = '';
  let omitted = 0;
  for (const row of rows) {
    const next = `${body || header}\n${row}`;
    if (fits(next)) body = next;
    else omitted++;
  }
  return { body, omitted };
}

export default function compactSkills(pi: ExtensionAPI) {
  let warned = false;
  pi.on('before_agent_start', ({ systemPromptOptions: options }, ctx) => {
    if (options.forceSystemPrompt !== undefined || 'skills' in options.sections ||
        !options.selectedTools.some(t => t === 'read' || t === 'bash')) return;
    const { body, omitted } = catalog(options.skills, maxTokens);
    // Override the built-in section in place, preserving its order and the skill registry.
    if (body) options.sections.skills = body;
    else if (omitted) options.skills = [];
    if (omitted && !warned) {
      ctx.ui.notify(`Skill budget: ${omitted} omitted. Use /skill:name to invoke directly.`, 'warning');
      warned = true;
    }
  });
}
