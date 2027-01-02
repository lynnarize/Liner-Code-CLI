# Liner Code Cli

**A coding agent for the terminal, written in [Blood](https://github.com/anomalyco/blood), that runs 100 subagents at once in about 20 MB of RAM.**

It is a rewrite of the [Pi](https://github.com/earendil-works/pi) CLI as one small native program. It doesn't need Node.js.

![The welcome screen: Liner Code in large red letters, powered by BLOOD](liner/docs/welcome.png)

![The chat while it fixes a failing test: each step, the changed line, a heartbeat while the model thinks, and the to-do list](liner/docs/work.png)

![The chat with 100 agents at work: a map with a cell for each, and a list of what each one is doing](liner/docs/chat.png)

## Why it is light

All agents share one process and one thread. An agent that is waiting for the model costs its conversation and a socket, not a process of its own.

| Agents | Largest conversation | Peak RAM | CPU, share of one core |
|---|---|---|---|
| 50 | 56 KB | 16 MB | 4% |
| 100 | 56 KB | 23 MB | 5% |
| 100 | 414 KB | 73 MB | 9% |

Measured with version 0.10.0 on Linux over HTTPS with a fake model, so that every run is the same. The commands that agents run use their own memory and CPU, which isn't counted. At most 4 run at once unless you change it. [How it is measured](liner/README.md#benchmark).

![Inside the Liner kernel: you talk to the main agent, which starts up to 100 others. One loop in one process sends their requests, starts commands, sleeps until something arrives, reads the replies and hands back results. 1 agent takes 9 MB, 50 take 16 MB and 100 take 23 MB.](liner/docs/kernel.png)

## What it does

- **Subagents:** the main agent starts, waits for and stops other agents, and a list shows what each one is doing.
- **A team for large jobs:** the main agent splits a large job by itself, gives each agent a part with its own files and a title that says its job, and brings the work together. Small jobs it does alone. [How it works](liner/README.md#a-team).
- **Tools:** read, write and edit files, search them, and run commands.
- **Work on its own:** `liner-code work "Fix every failing test" --check "npm test" --budget 2` works in the background, for example on a server, until the check passes. [How it works](liner/README.md#work-on-its-own).
- **The web:** agents search it and read pages, without a key. [How it works](liner/README.md#the-web).
- **More tools:** servers that speak MCP, added with `/mcp`. [How it works](liner/README.md#more-tools-with-mcp).
- **Fusion:** a strong model leads and a fast, cheap one does the work, also from two services. Type `/fusion`. [How it works](liner/README.md#fusion).
- **Permission:** it asks before it runs a command or changes a file outside your project. One answer can cover many agents, but never a forced push.
- **Undo:** `/undo` takes back the files that agents wrote and edited after your last message, and `/redo` brings them back. It can't take back what commands did.
- **Plan mode:** Shift+Tab or `/plan`. Agents look and propose a plan, and change nothing until you say yes.
- **To-do list:** for longer work, the chat shows the steps and which one is being done.
- **Conversations:** saved as they happen. Go back to one with `/resume`, or go on from an earlier message in a copy with `/fork`. `/tree` shows the copies. Long ones are shortened by themselves.
- **Crashes:** if Liner or the terminal dies, no agent's work is lost. Liner starts again by itself, and after a closed window `liner-code -c` goes on with every agent. [How it works](liner/README.md#when-the-terminal-or-liner-dies).
- **Images:** paste a screenshot, drop an image file on the terminal, or name one with `@`. It works with models that can see, and Liner tells you when yours can't.
- **Your setup:** `AGENTS.md`, which `/init` writes for you, skills, saved prompts, and your own AI service.
- **AI services:** Anthropic, OpenAI, Gemini, Grok, DeepSeek, Fireworks, Groq, OpenRouter, OpenCode Go, Kimi, GLM, MiniMax, Qwen, Mistral, Together, Cerebras and Ollama, or any other that speaks OpenAI's or Claude's format.
- **Company networks:** it goes through the proxy that `HTTPS_PROXY` names.
- **Disk use:** the chat shows live what it has read and written.
- **A second terminal:** `liner-code agents` lists the agents at work, and `liner-code agents stop 3` stops one.
- **Other apps:** `liner-code acp` plugs into the Liner Code app, or any app that speaks the [Agent Client Protocol](https://agentclientprotocol.com).

## Get started

On a Mac with Apple Silicon (macOS 15 or newer) or on x86-64 Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/lynnarize/Liner-Code-CLI/main/install.sh | sh
```

It checks the download and puts `liner-code` into `~/.local/bin`, without root. `liner-code update` gets the newest version later, as does the same line. To remove it, delete that file, and `~/.liner-code-cli` with your settings, keys and conversations.

On x86-64 Windows 10 or 11, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/lynnarize/Liner-Code-CLI/main/install.ps1 | iex
```

It puts `liner-code.exe` into `%LOCALAPPDATA%\Programs\liner-code` and adds that folder to your PATH, without an administrator. Settings, keys and conversations are in `.liner-code-cli` in your user folder. With [Git for Windows](https://git-scm.com/download/win) installed, agents run their commands in its Bash, as on the other systems. Without it they use `cmd.exe`. [What Windows doesn't have yet](liner/README.md#windows).

Then start it in the project you want to work on:

```sh
cd /path/to/your/project
liner-code
```

Type `/login` to save an API key, then say what to do. For example: "Start 10 agents that each review one folder of this project, then sum up what they found."

To build it yourself, see [Build and test](liner/README.md#build-and-test). The [full guide](liner/README.md) also has the commands, settings, permission rules, app setup and design.

## Status

This is an early version, and Blood itself is an early pre-alpha language.

- Tested on Linux, with 100 agents on the real Fireworks API.
- The macOS build (Apple Silicon) passes its tests on GitHub, with a fake model. It has not been tried with a real one yet.
- The Windows build is experimental, as Blood's own support for Windows is. It is tested on GitHub with a fake model, and has not been tried with a real one yet.
- Only Fireworks has been tried with a real key. The other AI services follow their documentation.
- A command that you allow runs with your permissions. `--sandbox on` [keeps commands in the project folder](liner/README.md#the-sandbox), on Mac and Linux.
- Pi's themes and TypeScript extensions are [not in it](liner/README.md#not-in-it).

## License

[MIT](LICENSE). Liner Code Cli is based on [Pi](https://github.com/earendil-works/pi), copyright Earendil Inc.
