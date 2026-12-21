# fx-style

Standalone presentation for Pi inspired by the Vercel [fx coding agent](https://fx.sh). Supports `fx-dark` (monochrome) and `fx-color` (soft blue prompts, teal tool summaries, gold inline code and colored thinking levels), without `pi-cc-extensions` or `assistant-style`.

- Gray interface, left-aligned prompt rails, native assistant Markdown, labeled code dividers, rail composer, minimal model/context footer and turn recap.
- Assistant Markdown tables use Codex-style borderless rows, bold headers, muted dividers, alignment-aware wrapping and key/value records at narrow widths. User and tool tables stay native.
- When Pi identifies the final answer, completed calls fold into one row, such as `▸ 3 tool calls`. This happens as the answer starts on providers that mark final text, or at message end otherwise. Click the row in fullscreen mode to toggle that group, or press Ctrl+O to toggle all tool output. Calls you explicitly expanded stay open. Progress messages, visible reasoning and unfinished calls remain visible.
- During a run, adjacent simple tool calls, including web research, skill, task and subagent calls, collapse into fx-style summaries and branches. Subagent rows display their actual running state, activity and completion time; background completion events update still-visible rows. Ctrl+O or a call click expands native output. Failed and warning calls show a compact diagnosis with exit code, timing and a key error line when available. Expanded output and specialized interactive tool renderers (including questions, Plannotator, web search approval, workflow cards and agent management) retain their native contents and controls inside fx-style dot and branch rails. Image results use a matching text header without altering the image data or placement.
- Code Mode shows a compact tree of its real nested calls, timings and failures. Ctrl+O restores the native script and full result; image results retain native image placement.
- Code highlighting keeps the exact original `claude-code` palette. No changes to tool execution or model prompts.

## Switch stacks

```sh
python3 ~/.pi/agent/extensions/fx-style/switch.py fx
python3 ~/.pi/agent/extensions/fx-style/switch.py fx-color
python3 ~/.pi/agent/extensions/fx-style/switch.py cc
```

Run one command, then restart Pi. `fx` enables only fx-style, selects `fx-dark` and regular mode, and disables the CC presentation extensions. `fx-color` uses the same stack with the colored theme. `cc` re-enables both CC presentation extensions, selects `claude-code` and fullscreen mode, and disables fx-style. Other package and extension settings are preserved. Neither package is uninstalled.

The editor decoration preserves the native editor's cells and completion menus. Borders containing active status or overflow indicators remain visible. Regular terminal scrollback already printed cannot be retroactively restyled.
