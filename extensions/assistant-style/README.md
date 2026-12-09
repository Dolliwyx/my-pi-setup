# Assistant style

Local Pi extension: a `•` gutter per assistant text block, no generated assistant code-fence rows, and right-aligned, content-sized user bubbles with two columns of horizontal padding and rounded half-cell caps. User and assistant prose share a centered conversation column capped at 100 terminal columns; bubbles use at most 75% of that column. Very narrow terminals retain native layout. Terminal image escape rows retain native positioning; images may be sized to the conversation width. Tools, headers, queued steering/follow-up messages, status, widgets, the composer, footer, and inline dialogs share the same column. Floating overlays resolve their size and position within that column. Fullscreen mouse coordinates are translated into the centered column. Thinking, tool output, user Markdown, and syntax highlighting remain unchanged.

Assistant Markdown tables use Codex-style borderless rows, bold headers, muted dividers, and alignment-aware wrapping. Long-token columns shrink before prose and compact values; tables that cannot fit readable column widths switch to key/value records. User and tool tables retain Pi's native renderer.

When a run finishes in the terminal, a line like `Worked for 53s · 13:23` appears in the chat. It measures the run from agent startup through tool calls and retries, and shows the local end time in 24-hour format. The footer is saved in chat history but not sent to the model.

Copy this directory to `~/.pi/agent/extensions/assistant-style/`; Pi discovers `index.ts` automatically. Run `/reload` after installing or editing it. The extension follows the saved `mode: "off"` in `pi-cc-extensions.json`; it works independently when that package is absent.

From this directory, run checks:

```sh
node tests/run.mjs
```

The checks use the active managed Pi runtime (or the package directory specified by `PI_TEST_PACKAGE`) without installing dependencies, plus an integration check when pi-cc-extensions is installed.

Package updates do not overwrite this directory. Pi rendering-internal changes can still require adjustments.
