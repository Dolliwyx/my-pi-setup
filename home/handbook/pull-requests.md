# Pull requests

Always use the `visual-pr` skill when drafting, opening or updating a pull request, including a draft PR. This is a standing request to invoke `$visual-pr` for every PR. Follow [the skill](../.agents/skills/visual-pr/SKILL.md) and its description template.

If the user asks only for a title or description, use the skill’s format and return the text. Skip the publishing steps. Commit, push, open a PR (including a draft PR) or update one only when the request authorizes that action.

## Title

Use the Conventional Commits format for every PR title. Describe the main change in the imperative.

- Use `type: description` or `type(scope): description`.
- Choose the type that fits the change, such as `fix`, `feat`, `docs` or `refactor`.
- For a breaking change, put `!` immediately before the colon.

Examples

- `fix(visits): show PhilHealth history on PCU cards`
- `feat: export visit summaries`
- `feat(api)!: require a facility ID for visit searches`

## Description

Read the full diff. Use the skill’s **Why the change**, **Special things to note** and **Change outline** sections. Choose the smallest visual that explains the change to a reviewer.

After publishing, verify the title and rendered description on the PR.
