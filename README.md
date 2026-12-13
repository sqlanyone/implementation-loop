# Implementation Loop

Practise software engineering interviews with your coding agent.
Write Python or TypeScript by hand. Ask for help at any time.

## Start

1. Clone this repository.
2. Open the folder in a local coding agent (such as Codex, Claude Code, or Cursor), not a general chat window.
3. Ask the agent to start a session.

> I have 30 minutes. Give me a Python program to debug. Let me try it before you give me a hint.

If your agent does not read repository instructions, ask it to read [AGENTS.md](AGENTS.md).

You can share a job description or interview instructions.
Remove private information first.
The agent prepares an exercise and opens a local coding pad.
Use the chat for questions, hints, and feedback.

## Use the pad

- **Brief** shows the task. On wide screens, it starts pinned beside the editor. Select **Unpin** or **Pin to editor** to toggle it.
- **Code** lets you edit files without code completion. The pad saves your changes automatically.
- **Run** starts the file shown next to the output. In the editor, press Command+Enter or Ctrl+Enter.
- **Draw** opens a shared Excalidraw drawing. Ask the agent to show a part of the design.
- **Timer** starts when you select the clock. Select it again to pause.

To leave the editor with the keyboard, press Escape, then Tab.
The pad keeps the last output when you edit a file. Run the code again to check your changes.
If another editor changes the open file before you select **Run**, the pad checks the saved text.
If the text is different, review the changes and select **Run** again.
An exit code of zero means that the program finished without reporting an error. Check the test output for the results.

The agent can also make an interactive HTML explanation. Ask it to show how a value changes, for example.

## Continue your practice

Open a new chat in the same folder. Ask the agent to continue your last session or suggest a new exercise.

The agent keeps your work in `_local/`. Git ignores this folder.

| Location | Contents |
| --- | --- |
| `profile.md` | Your goals and preferences |
| `progress.md` | Observations and links to earlier work |
| `context/` | Material that you choose to keep |
| `sessions/` | Exercises, code, drawings, and feedback |

Your agent can send information to its provider. Check the agent's privacy settings before you share sensitive information.
A new clone does not include your local files. Keep a separate backup if you need one.

## Local setup

Your agent can do these steps for you.
Use Node.js 24 or later, pnpm 11, and uv.
Run these commands from the repository root after you clone the repository or change dependencies.

```sh
uv sync --locked
pnpm install --frozen-lockfile
pnpm build
```

For an existing session, replace `<session-name>` with the folder name under `_local/sessions/`.

```sh
pnpm pad <session-name>
```

Open the address in the terminal. Press Ctrl+C in the terminal to stop the server.

The pad opens the files in the session's `work/` folder.
It runs `main.py` or `main.ts` from that folder.
To select a different file, add its relative path after the session name.
Node removes TypeScript types. It does not check them.

**Run only code that you trust.** The pad starts each program with a limited set of environment variables.
Programs can still read local files and use the network with your permissions.
For untrusted code, use a separate, disposable environment without private files or network access.
The pad stops a run after 5 seconds. It keeps up to 128 KiB of output.

## Report a problem

The pad sends browser error categories to the local server. The server prints them in the terminal.
The pad sends no report to GitHub.

If a problem occurs, ask your agent to help you continue.
For a repeatable problem, check the [open issues](https://github.com/sqlanyone/implementation-loop/issues).
If no issue describes the problem, please open one.
Use sample data. Include the steps, the expected result, and the actual result.
Remove private information before you post.

## Check a change

Run `pnpm build` and `pnpm test` after setup.
The tests use temporary files and a local server.

For optional browser tests, use Google Chrome and Playwright.
Run `node tests/browser.mjs`. If Playwright is in another folder, add the path to its `playwright/index.mjs` file after the command.
The tests simulate a lost reply, a failed refresh, and a drawing that cannot load.
The browser can report these errors during the tests.

### Protect commits and pushes

You only need these tools to contribute changes.
Install [Gitleaks](https://github.com/gitleaks/gitleaks) 8.30.1 or later.
Enable the hooks in each clone. Run the checks from the repository root.

```sh
git config --local core.hooksPath scripts/hooks
bash tests/hooks.sh
bash scripts/check-secrets.sh history
```

Use your [GitHub noreply address](https://docs.github.com/en/account-and-profile/reference/email-addresses-reference) for commits.
The privacy check looks for private folders, email addresses, and local paths.
Gitleaks checks staged changes and commit messages. Before a push, it also checks the history of each outgoing branch.
If the scan fails or finds a possible secret, Git stops the operation.
Inspect each change yourself. A scan can miss private information.

## Acknowledgments

- [Agent Loop 101](https://github.com/sqlanyone/agent-loop-101) inspired the use of local files to continue practice across sessions.
- [Jane Street’s Socratic Tutor](https://github.com/janestreet/agent_skills/tree/master/socratic-tutor) influenced the coaching approach through Agent Loop 101.
- [Thariq Shihipar’s HTML Effectiveness](https://github.com/ThariqS/html-effectiveness) inspired the interactive HTML explanations.
- [CodeMirror](https://codemirror.net/) provides the editor. [Lezer](https://lezer.codemirror.net/) supports syntax highlighting.
- [Excalidraw](https://github.com/excalidraw/excalidraw) provides the drawing area.
- [React](https://react.dev/) provides the user interface components. [Vite](https://vite.dev/) builds the pad.

## License

Implementation Loop uses the [MIT license](LICENSE).
Other software and fonts keep their own licenses. See [Third-party notices](THIRD_PARTY_NOTICES.md).
