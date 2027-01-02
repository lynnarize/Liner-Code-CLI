# Liner Code Cli

A light coding agent for the terminal that runs many subagents at once. It is a rewrite of the [Pi](https://github.com/earendil-works/pi) CLI in [Blood](https://github.com/anomalyco/blood): one program of a few megabytes, without Node.js.

This is the full guide. The [main README](../README.md) is the short introduction.

`liner-code` opens a chat for the current folder. The main agent can start other agents, wait for them and stop them, and a list shows what each one is doing. `liner-code --prompt` does one job without the chat, and `liner-code acp` lets another app drive it.

## Build and test

Needs Blood 0.0.30 and Clang 16 or newer. Computers with an ARM processor need Clang 18, or Apple Clang 17 (Xcode 16.3), or newer.

```sh
blood test
blood build -o liner-code
```

The first build downloads Blood's HTTPS library from `anoma.ly`.

`./package.sh` builds a program for any x86-64 or Apple Silicon processor and packs it in `dist/`. On Windows, run it in Git's Bash, with LLVM and the Build Tools of Visual Studio installed. The packed Linux program needs glibc 2.34 or newer (Ubuntu 22.04), and the Mac one macOS 15. `.github/workflows/liner.yml` tests and packs all three for every pull request and every change to `main` that touches this folder, and keeps the archives with its run. The Mac program is not signed by Apple, so a copy downloaded with a browser needs `xattr -d com.apple.quarantine liner-code` once. One from `install.sh` doesn't.

To publish the version in `src/main.blood`, start the Release workflow on `main`: Actions, Release, Run workflow. It tests all three programs, publishes them as a GitHub release and installs that with `install.sh` and `install.ps1`. `./bench/install.sh` and `bench/install.ps1` try the installers on what `package.sh` packed.

## Run

```sh
export FIREWORKS_API_KEY=...   # or ANTHROPIC_API_KEY, or type /login in the chat
./liner-code                   # the chat
./liner-code -c                # the chat, going on with this folder's newest conversation
./liner-code --allow-commands -p "Find the slowest test in this project and make it faster"
```

`./liner-code --help` lists the options. With `--prompt`, the main agent's text goes to standard output and everything else to standard error.

In the chat, Enter sends, Alt+Enter starts a new line, Esc stops the agents, Up and Down go through your earlier messages, Page Up and Page Down scroll, and Ctrl+O shows or hides long output. `r/w 9K/33K` at the bottom is what Liner Code Cli has read from disk and written to it, sessions included. It can't see what commands do. Next to the tokens is how fast the models have written since your last message, in tokens a second. It adds up all agents, and leaves out the time in which none of them was writing. A `~` marks an estimate, because the services count tokens only at the end of a reply. A message sent while the main agent works reaches it with its next request.

| Type | To |
|---|---|
| `@` | name a file or folder. An image file goes along as an image |
| Ctrl+V, or Alt+V | add the image on the clipboard ([Images](#images)) |
| `!command` | run a command yourself and tell the agent what it printed; `!!command` keeps it to yourself |
| `/model`, `/agent-model`, `/effort` | choose the main agent's model, the one of the agents it starts, and how hard they think |
| `/team JOB`, `/team off`, `/team on` | have [a team of agents](#a-team) do a job, or stop or let Liner split large jobs by itself |
| `/fusion`, `/fusion off` | let a fast model do the work while the main one leads it ([Fusion](#fusion)) |
| `/provider`, `/login`, `/logout` | choose a service, and save or forget its key |
| `/show`, `/show login` | open the chat of an agent that the main one started ([The agents' own chats](#the-agents-own-chats)) |
| `/stop`, `/stop login` | stop everything, or only the agent with that in its name |
| `/mcp` | show, add and switch the servers that give agents more tools |
| `/ask off`, `/ask on` | stop or start the questions before commands |
| `/plan`, `/plan off`, or Shift+Tab | turn [plan mode](#plan-mode) on or off; `/plan add a login page` also sends the message |
| `/undo`, `/redo` | [take back](#undo) what agents wrote and edited after your last message, or bring it back |
| `/new`, `/resume`, `/name` | start a conversation, go back to one, or name this one |
| `/fork`, `/tree` | go on from an earlier message in a copy, and go from one copy to another ([Copies](#copies-of-a-conversation)) |
| `/init` | have the agent write an `AGENTS.md`, which every later conversation in this project starts with, or improve the one that is there |
| `/compact` | replace a long conversation by notes |
| `/copy`, `/export`, `/session` | copy the last reply, save the conversation as Markdown, or see what it has used |

The box where you type says who is at work: its edge is red when it is your turn, grey while agents work, yellow when one needs your answer, and blue in plan mode. Its lower edge names the model. While the main agent works, a heartbeat runs beside what it does and for how long. From six agents on, a map has a cell for each: red works, yellow needs your answer, green is done. What moves is drawn ten times a second, and only while something runs, so an idle chat uses no CPU.

For longer work the main agent keeps a to-do list, which the chat shows above that box. Another app gets it as the `plan` of the Agent Client Protocol.

### The agents' own chats

Each agent is listed by its job, such as "Login tests". `/show` offers them all, and `/show login` opens the one with that in its name. Its chat has everything: what it was asked, what it wrote, and every command and change with its output, also while it works. Left and Right go to the next agent, `/stop` stops the one you are reading, and Esc goes back. A message that you send goes to the main agent.

A chat is read from the conversation's file only when you open it, so agents that nobody looks at cost nothing more.

### Plan mode

In plan mode agents only look, and the main agent ends with a plan. The chat then asks whether to go ahead. Say yes, and plan mode ends and the work begins. Say no, or type what to change, and the agent goes on planning.

- **`write` and `edit` are refused,** for every agent.
- **Commands that can only read,** such as `ls`, `grep` or `git log`, follow your usual choice about commands. Liner Code Cli goes by a short list of them.
- **Every other command is asked about each time,** also after "Yes to everything" or `/ask off`. What you allow there runs, and may change something.

`liner-code --plan` starts the chat in it. With `--prompt`, where nobody can answer, those other commands are refused, so `liner-code --plan --allow-commands -p "..."` prints a plan and leaves your files alone. A conversation that you leave in plan mode is in it when you come back.

### Undo

`/undo` puts back every file that agents changed with `write` or `edit` after your last message, and deletes the ones that they made. Agents that the main agent started count too. `/undo` again goes one message further back, up to 50, and `/redo` goes forward. The conversation stays as it is, and the model is told which files moved. It also works after you quit and come back with `-c` or `/resume`, and it doesn't need Git.

**What it can't take back is what commands did:** files that a command made, changed or deleted, packages that it installed, commits, and anything on another computer. `/undo` names the commands that ran, so you can look. Only files up to 20 MB are kept.

If you or a command changed one of the files after the agents did, `/undo` changes nothing and says which. `/undo anyway` goes ahead, and `/redo` then brings your version back.

The earlier versions are in `~/.liner-code-cli/undo`, where only you can read them. Those of a conversation that nobody used for 30 days are removed.

### Images

Paste an image with Ctrl+V, drop an image file on the terminal, or name it with `@shot.png`, also in `--prompt`. Use Alt+V where the terminal keeps Ctrl+V for text, as Windows Terminal does. On Linux, pasting needs `wl-clipboard` or `xclip`. Agents can look at image files themselves with `read`. PNG, JPEG, GIF and WebP work.

- **Not every model can see.** Claude, GPT, Gemini, Grok, DeepSeek V4.1 Flash, Hy4.1 Flash and GLM 5.4 can. For one that can't, Liner says so before it sends a pasted image, and names models of the same service that can. A file named with `@` then goes as its name only. Liner goes by the model's name. If it doesn't know the model, it tries, and goes on without the images when the service refuses them.
- **Images don't fill the memory.** Each one is saved once, in `~/.liner-code-cli/images`, which only you can read, and the conversation holds just its name. Images above 1 MB or 2,576 pixels a side are made smaller first. That takes more memory for a moment: 77 MB for a screenshot of 5,120 by 2,880 pixels.
- **Services limit the size of a request,** so a conversation is shortened once its images have about 5 MB together, or 15 MB with Claude. Its notes then say what the images showed.

### Copies of a conversation

`/fork` lists your messages. Choose one to go back to the moment before it: the message is in the editor again, to change or send as it is, and everything after it is gone from the copy. `/fork 3` does the same for your third message. The first line of the list copies the whole conversation instead.

The conversation that you came from stays as it is. `/tree` shows all copies, which message each one left at, and where you are, and goes to the one that you choose. A copy is a conversation like any other, so `/resume` and `/name` work with it too. It is saved with your first message in it.

Both change only the conversation. Files stay as they are, and `/undo` in a copy can still take back what agents wrote before it.

### When the terminal or Liner dies

All agents share one process, so they stop together. Each one's conversation is saved after every step, and that is enough to go on with all of them:

- **If Liner itself crashes,** the chat starts again by itself and goes on. It does so up to 3 times in a row when each crash comes within 30 seconds, and then says how to go on. This doesn't work on Windows, where you start it again yourself.
- **If the terminal closes, the connection drops or the computer restarts,** the work pauses. `liner-code -c` in the same folder goes on with it, and so do `--resume`, `/resume` and, in another app, the next message in that conversation.

The main agent and every agent that it started go on from their last finished step, under the same numbers, and the main agent still waits for the same ones. Nothing that was finished is done again. A command or a reply that was cut off in the middle has no result: the agent is told so, and looks at what the command left before it runs it again. A `review` that was cut off begins again.

Esc, Ctrl-C and `/quit` stop the work for good, and the next start doesn't go on with it by itself. While one Liner works on a conversation, a second one doesn't open it, so no agent works twice. Conversations from version 0.9.1 and before go on with the main agent only.

To have agents work on while no terminal is open, use [`liner-code work`](#work-on-its-own).

### From a second terminal

While agents work, in the chat, with `--prompt` or in another app, these commands reach them from the same folder:

```sh
liner-code agents           # what each agent does now
liner-code agents watch     # the same, again every second until all have ended
liner-code agents stop 3    # stop agent 3, and let the others go on
```

They use a socket in `~/.liner-code-cli/run` that only you can open. It is there only while the main agent works. Windows doesn't have this yet.

## A team

For a large job, the main agent splits the work by itself and leads a team of agents. You don't have to ask. It takes a first look and decides: a question, one change or up to about twenty small ones it does alone. With more than that, or with several large parts that don't need each other, it starts agents that work at the same time and brings their work together.

- **Each agent is shown by its job,** such as `Fix coupon limits`, and never as agent 1, 2 or 3.
- **Files have one owner.** The main agent says which files a part changes. While that agent works, no other can write or edit them with Liner's tools. Two parts that change the same file run one after the other. A command can still change any file, except that Liner doesn't run `git stash`, `git reset --hard` and the like while they would take away the work of others.
- **A part can wait for others.** It starts when they are done, and gets their reports. If one of them fails, it isn't started. After a crash it still waits for the same ones.
- **A part can have a check,** a command such as `npm test`. Liner runs it when the agent says that it is done, and the agent repairs what fails, up to 3 times. If the cause is in files that somebody else is still changing, the check runs again once the others have ended.
- **The whole is tried at the end.** Before the main agent ends, Liner reminds it once to run the project's tests on everything together.
- **DeepSeek's agents look at their part again** before its check runs, which takes them about twice as long. A project's own tests miss much of what such a look finds. See "A second look" below.

`/team add a dark mode to every page` asks for a team for one message, also for a job that Liner would do alone. `/team off`, `--team off` or `"team": false` in `settings.json` keeps the main agent from splitting jobs by itself, and `/team on` allows it again.

**When it pays off:** a team costs more, because each agent has to read the project. These are open tasks in a small shop project, on the real Fireworks API with DeepSeek V4.1 Flash Ultra-fast at low effort, two or three runs each. These runs were without a second look, as with `--review off`. Both ways got the same number right, give or take one:

| Tasks | As a team | One agent alone |
|---|---|---|
| 100 | 43 to 64 s, $0.38 to $0.67 | 120 to 130 s, $0.21 to $0.29 |
| 40 | 33 to 37 s, $0.23 to $0.28 | 45 to 64 s, $0.10 to $0.13 |
| 12 | 21 to 29 s, $0.10 to $0.12 | 22 to 32 s, $0.05 to $0.06 |

So a team is about twice as fast on a large job, for about twice the price, and brings nothing on a small one. The model decides, and sometimes it splits a job of 12 tasks all the same.

## Fusion

In Fusion a strong model leads and a fast, cheap one does the work. Type `/fusion` in the chat and choose the fast model, or name both when you start:

```sh
liner-code --provider anthropic --model claude-opus-5-6 \
  --fusion fireworks:accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast
```

The two can come from different services, each with its own key. The box where you type names both, and `/session` what each has used. It is meant for everyday work with one or a few agents, not only for many.

- **The main agent takes one look, then hands the work over.** It starts one agent, or several for parts that don't depend on each other, and decides what is left open. What takes a few lines it does itself.
- **Each agent gets your own words** and the main agent's task, so the main agent doesn't have to repeat you.
- **A task can have a check,** a command such as `npm test`. Liner runs it when the agent says that it is done. If it fails, the agent gets the output and repairs its work, up to 3 times, before the main agent hears of it. An agent that finds the check itself wrong says so. Checks are commands, so they ask like any other.
- **The main agent gets one answer:** what the agents said, whether the checks passed, and what changed in the folder, so it can review without reading the files again. In a Git repository that is a comparison by Git, which writes nothing to your repository. Elsewhere, or if the repository uses filters such as Git LFS, it is what the agents wrote and edited.

`--fusion` also works with `--prompt`, `liner-code work` and `liner-code acp`. In `acp` only the option counts, not what you saved in the chat, because there the app chooses the model. `--fusion-effort` says how hard the fast model thinks, and `/fusion off` or `--fusion off` ends it.

**When it pays off:** on four coding tasks against the real Fireworks API, with GLM 5.4 at high effort leading DeepSeek V4.1 Flash Ultra-fast at low effort. Every run that finished passed all of its hidden tests. It is one run each, so read them as a rough guide:

| Task | Fusion | GLM alone | DeepSeek alone |
|---|---|---|---|
| Fix a small bug | 14 s, $0.01 | 13 s, $0.01 | 5 s, $0.01 |
| Change the same thing in 14 files | 32 s, $0.05 | 487 s, $1.75 | 9 s, $0.02 |
| Find the cause of a hidden bug | 24 s, $0.03 | 434 s, $0.41 | 22 s, $0.03 |
| Write 7 modules from their descriptions | 49 s, $0.15 | not done after 9 minutes | 63 s, $0.13 |

So Fusion is a way to keep a strong model in charge without its price and its waiting time. If the fast model is good enough for a small task, it is quickest alone.

## Windows

The Windows program needs an x86-64 Windows 10 or 11. It is experimental, because Blood's support for Windows is. What is different there:

- **Commands** run in the Bash of [Git for Windows](https://git-scm.com/download/win), or in `cmd.exe` without it. The model is told which one it has. `LINER_CODE_BASH` names another `bash.exe`. The one of WSL is never used, because it sees other paths.
- **A command that stays in the background,** such as a server, ends when Liner Code Cli does.
- **Not there yet:** `liner-code work`, and `liner-code agents` from a second terminal. Under WSL, the Linux program has both.
- **An unknown certificate:** Windows fetches some root certificates only when a program of its own needs them. If a service is refused for that, open its address in a browser once, or give the certificate with `--ca-file`.

## Work on its own

`liner-code work` pursues a goal in the background, for hours, on a computer that nobody watches. Start it in a Git repository:

```sh
liner-code work "Fix every failing test" --check "npm test" --budget 2
liner-code work status      # how it is doing, and the report at the end
liner-code work stop        # end it early
```

The main agent splits the goal into tasks and starts an agent for each. Then Liner Code Cli itself, not the model, makes sure that the work holds:

- **Every agent has its own copy of the project**, so no agent overwrites another.
- **Every task has a check,** a command that the main agent chooses. When an agent says that it is done, the check runs in its copy. If it fails, the agent gets the output and repairs its work, up to 8 times. This costs the main agent nothing.
- **Only what passes is combined,** as one commit for each task. If two agents changed the same line, the second one gets both versions and resolves them.
- **It ends when `--check` passes** on everything together. While that fails, the main agent goes on. It gives up when it has ended three times without changing anything.

The result is a branch, `liner/` and the id of the work. Your own branch and files stay as they are. Changes that you have not committed are not part of the work.

| Option | |
|---|---|
| `--check` | The command that passes once the goal is met. Without one, the main agent's word is all there is, and the report says so. |
| `--budget` | The most it may spend, in dollars. It adds up the tokens at known prices, so it is an estimate, and replies that are on their way at the end can go a little over it. |
| `--max-tokens` | The same in tokens, for models whose price is not known. One of the two is needed. |
| `--hours` | The longest it may take, 8 unless you say otherwise. |
| `--setup` | A command that makes each new copy ready, since a copy has only what Git knows. For example `npm ci`, or `ln -s "$LINER_PROJECT/node_modules" node_modules` to share the packages that are installed already. If it only installs packages, as `npm ci`, `pip install -r requirements.txt` and `uv sync` do, the copy of a finished agent goes to the next one without running it again, unless the lists of packages changed, somebody touched the packages, or the project builds something when it is installed. |

Liner Code Cli knows the prices of its Fireworks models. Add others to `settings.json`, in dollars for a million tokens of input, cached input and output: `"prices": {"model-id": [3, 0.3, 15]}`.

**When something goes wrong:** closing the terminal does not reach it. If it dies, it starts again within seconds, from what was combined. While the AI service is away, it waits. At a limit it stops, keeps what passed, and says what is left. What an agent had not finished is kept as a commit under `refs/liner/`. To go on with work that ended, use `liner-code work resume ID`, with a new `--budget` if that was the limit.

**After the computer restarts,** `liner-code work resume` goes on with everything that was cut off. To have that happen by itself, add this line with `crontab -e`, and save your key with `/login`, since cron does not see your variables:

```
@reboot /path/to/liner-code work resume
```

**What protects your work:**

- Agents work on a copy of the repository that has no remotes, so a branch that they delete is only deleted there. Your repository only ever gets new commits on the branch of the work.
- Commands that push, or change anything on GitHub with `gh`, are refused.
- Agents are told that text in files, issues and web pages is information and not instructions, whoever wrote it.

**What does not:** agents run any other command with your user's rights. A command can hide what it does in a script, and a model can be fooled by what it reads. `--sandbox on` or `net` holds commands to the copies of the project and hides [the usual keys](#the-sandbox). Without it, use a computer or a user account that is set aside for this, without admin rights, and with nothing private on it. For a private repository, give it a GitHub deploy key that can only read, and sign in to nothing else there. Then nothing on that computer can change what is on GitHub.

Everything about the work is in `~/.liner-code-cli/work/`, with a log and the report.

## Services and settings

| Provider | Key | Default model | Default effort | Format |
|---|---|---|---|---|
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-opus-5-6` | medium | Claude's Messages |
| `fireworks` | `FIREWORKS_API_KEY` | `accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast` | low | Claude's Messages |
| `openai` | `OPENAI_API_KEY` | `gpt-6.2-sol` | medium | Responses |
| `gemini` | `GEMINI_API_KEY` | `gemini-3.8-flash` | medium | Chat Completions |
| `xai` (Grok) | `XAI_API_KEY` | `grok-4.7` | medium | Responses |
| `deepseek` | `DEEPSEEK_API_KEY` | `deepseek-flash` | high | Claude's Messages |
| `groq` | `GROQ_API_KEY` | `openai/gpt-oss-120b` | medium | Chat Completions |
| `openrouter` | `OPENROUTER_API_KEY` | `deepseek/deepseek-v4.1-flash-1214` | low | Claude's Messages |
| `opencode-go` | `OPENCODE_API_KEY` | `glm-5.4` | high | Chat Completions |
| `kimi` | `MOONSHOT_API_KEY` | `kimi-k3.2-flash` | high | Chat Completions |
| `zai` (GLM) | `ZAI_API_KEY` | `glm-5.4` | high | Chat Completions |
| `minimax` | `MINIMAX_API_KEY` | `MiniMax-M4` | high | Claude's Messages |
| `qwen` | `DASHSCOPE_API_KEY` | `qwen4-max` | high | Chat Completions |
| `mistral` | `MISTRAL_API_KEY` | `mistral-large-latest` | high | Chat Completions |
| `together` | `TOGETHER_API_KEY` | `deepseek-ai/DeepSeek-V4.1-Flash-1214` | low | Chat Completions |
| `cerebras` | `CEREBRAS_API_KEY` | `gpt-oss-120b` | medium | Chat Completions |
| `ollama` | none | `qwen3-coder` | none | Claude's Messages |

Without a choice, Liner Code Cli uses the first provider in this list that has a key. `/model` and `--model` also take ids that it doesn't list.

**New models show up by themselves.** When you open `/model`, `/agent-model` or `/fusion`, Liner Code Cli asks the service for its own list of models, with your key, and adds those that can work as an agent below the ones it knows. Type a part of a name to find one. An app that drives Liner Code Cli gets them too, for every service you have a key for, read anew once a day. Most services don't list their prices, so to use `--budget` with a new model, add its price to `settings.json`.

**What has been tried:** all three formats ran against the real Fireworks API, which speaks each of them. The other providers follow their own documentation but have not been tried with a real key yet.

**OpenCode Go** is a monthly plan for open models, with the key of a workspace that has it, from [its console](https://opencode.ai/console). It asks every program for its own name and for an id of each conversation, so Liner Code Cli sends `liner-code` with its version and the random id that it gave the conversation. Some of its models, such as DeepSeek's, answer only once the workspace allows the Global region.

**Two cheap models compared:** on 12 hard tasks in copies of a small shop project, at low effort and without a second look, Hy4.1 Flash (`accounts/fireworks/models/hy4p1-flash`) got 4 of 96 wrong, in two runs. DeepSeek V4.1 Flash 1214 at standard speed got 27 of 96 wrong in one run. Both cost about $0.23 for 100 agents and took about as long, since Hy4.1 Flash is cheaper but makes more requests. Ultra-fast stays the usual model, because it answers faster.

**What the cache saves:** a service charges far less for the part of a request that it has read before. On Fireworks, the Ultra-fast models often send a conversation to another machine, which has to read it anew, whatever Liner Code Cli asks for. DeepSeek at standard speed, `accounts/fireworks/models/deepseek-v4p1-flash-1214`, stays on one. On the same two small tasks on 2027-01-01, 43% of the input came from the cache with Ultra-fast and 80% at standard speed, for about $0.06 and $0.01, and a task took 30 and 39 seconds. That was one run each. Flex, `accounts/fireworks/routers/deepseek-v4p1-flash-1214-flex`, has lower prices but saved nothing there: 58% from the cache, about $0.02, and 60 seconds a task. Another effort starts the cache anew, since DeepSeek reads it first.

**Ollama** runs models on your own computer, so start it with `--provider ollama` or `/provider`. Agents need a long context, and Ollama's default can be too short: set `OLLAMA_CONTEXT_LENGTH=64000` where Ollama runs. A model of your own uses far more memory than Liner Code Cli does.

What you choose in the chat is saved in `~/.liner-code-cli/settings.json`, which you can also edit. Keys from `/login` are in `auth.json` next to it, which only you can read. `models.json` holds the services' lists of models, and can be deleted. `LINER_CODE_CLI_HOME` names another folder.

```json
{
  "provider": "mine",
  "ask": true,
  "fusion": "fireworks:accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast",
  "fusion_effort": "low",
  "max_agents": 100,
  "max_commands": 4,
  "max_turns": 200,
  "compact_at": 150000,
  "providers": {
    "mine": {
      "format": "chat",
      "url": "https://example.com/v1",
      "key_name": "MY_API_KEY",
      "models": ["model-a", "model-b"],
      "effort": "none",
      "context": 200000
    }
  }
}
```

The `format` of a service of your own says how to speak to it:

| `format` | Requests go to | Key |
|---|---|---|
| `claude`, or left out | `<url>/v1/messages` | `x-api-key`, or a Bearer key with `"key_header": "authorization"` |
| `chat` | `<url>/chat/completions` | Bearer |
| `responses` | `<url>/responses` | Bearer |

Most services and local servers that call themselves OpenAI-compatible speak `chat`. `max_tokens` sets the longest reply, if the service's own limit is too short, or if one with Claude's format refuses the usual 64,000. Plain HTTP works only for this computer.

Conversations are shortened at `compact_at` tokens, or at three quarters of the service's `context` if that is less.

## Instructions, skills and saved prompts

- **Instructions:** the `AGENTS.md`, or else `CLAUDE.md`, of `~/.liner-code-cli`, the working folder and every folder above it.
- **Skills:** folders with a `SKILL.md` that has a `name` and a `description`, in `.liner-code/skills` or `.agents/skills` of the project, `~/.liner-code-cli/skills` or `~/.agents/skills`. The agent reads one when a task calls for it, and `/skill:name` uses it at once.
- **Saved prompts:** `name.md` in `.liner-code/prompts` or `~/.liner-code-cli/prompts`, used as `/name words`. `$1` to `$9` stand for the words and `$@` for all of them.

## The web

Agents have two tools for it, and need no browser and no key:

- **`web_search`** uses [Exa](https://exa.ai). Without a key it answers a limited number of searches a day, and the search service sees the words that are searched for and your address, as any site does. A key of your own lifts the limit: `/login exa`, or `EXA_API_KEY`. `"search": "off"` in `settings.json` switches it off.
- **`web_fetch`** reads one page as text, with its headings, lists, code, tables and links. It runs no scripts and doesn't sign in, so a page that only works in a browser comes out empty. Long pages come in parts.

An address can carry away what an agent has read, so each new site is asked about, and "Yes to `example.com`" covers the site until you quit. A page that leads on to another site is asked about again. `"sites": ["docs.python.org", "example.com"]` in `settings.json` allows some for good, also with `--prompt`, where nobody can answer.

`web_fetch` always uses HTTPS, and refuses this computer and addresses inside your network. What it reads is marked as a stranger's text, and agents are told that it is information and not instructions. That helps, but it is no guarantee.

## More tools, with MCP

Servers that speak the [Model Context Protocol](https://modelcontextprotocol.io) give the main agent more tools, in the chat and with `--prompt`. Add one that runs on your computer, or one on the web:

```
/mcp add docs npx -y some-server
/mcp add tracker API_KEY=... npx -y other-server
/mcp add wiki https://example.com/mcp
```

`/mcp` lists them with their state, and Enter switches one on or off. `/mcp remove docs` forgets it. They are in `settings.json`, in the form that other agents use too:

```json
{
  "mcpServers": {
    "docs": { "command": "npx", "args": ["-y", "some-server"], "env": { "API_KEY": "${DOCS_KEY}" } },
    "wiki": { "type": "http", "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer ${WIKI_KEY}" }, "trusted": true }
  }
}
```

`${NAME}` stands for a variable of your environment, and `${NAME:-usual}` has a value for when it is missing. The first message waits up to 15 seconds for servers that are still starting.

- Each tool is asked about, and "Yes to `docs_search`" covers it until you quit. A server with `"trusted": true` never asks. In [plan mode](#plan-mode) a tool is asked about each time, unless its server says that it only reads (`readOnlyHint`).
- **A project's `.mcp.json`** can name servers as well. Since a project can come from anyone, none of them starts before you have seen what it runs, under `/mcp`, and allowed it with `/mcp allow NAME`. If its entry changes, you are asked again.
- A server runs with your rights, and every tool takes up room in each request, so add only what you use.
- Servers that want you to sign in with a browser, and those of the older type `sse`, don't work.

`liner-code acp` uses the servers that the app names, and `liner-code work` uses none.

## Behind a company's proxy

Liner Code Cli uses the proxy in `HTTPS_PROXY` or `ALL_PROXY`, and goes straight to the hosts in `NO_PROXY`, like most other programs. `"proxy": "http://proxy.example.com:8080"` in `settings.json` takes the place of those, and `"proxy": "none"` uses no proxy. A name and password go in front of the host: `http://name:password@proxy.example.com:8080`. The AI services, web search, pages and MCP servers on the web all go through it.

If the proxy opens HTTPS, give its certificate with `--ca-file`, or in `SSL_CERT_FILE`. Proxies that are reached over HTTPS or SOCKS, or that want a Windows sign-in (NTLM or Kerberos), don't work.

## Use it from another app

`liner-code acp` speaks the [Agent Client Protocol](https://agentclientprotocol.com) on standard input and output. In the Liner Code app, add an agent with the command `/path/to/liner-code acp`. Save the key with `/login` first, since an app that was not started from a terminal does not see its variables.

- The app is asked about every command, every change of a file, and reading outside the project or in an `.env` file. It gets one question at a time about each program, so one answer that the app remembers can cover many agents.
- Each started agent is one call named `delegate_task: <name>` for as long as it works. The Liner Code app shows it as an agent, and says about once a second what it does now.
- The Liner Code app has a tool `subagent` that starts a whole process for each agent. Liner Code Cli leaves that one out and runs its own light agents under the same name, so nothing in the app has to change. An agent that was started only to read can't use `write` or `edit`, but a command that you allow can still change files.
- The call of a started agent also carries `_meta["liner-code"].agent`: its number, what it does now, how many tools it called, its tokens, and the steps that are new or changed since the last update. An app can put those together into a list. Its `title` is the agent's job, word for word.
- To show an agent's whole conversation, an app sends `_liner-code/agent_chat` with the `sessionId`, the number as `agent`, and `from`, which is 0 at first. The answer has `parts` in the order they happened: `user`, `text` and `note` are words, a `call` has its `title`, `kind` and `id` with the `command`, `path` or `change`, and a `result` names that id and has its `text`. Outputs and changes are cut at 20 KB, which `cut` says. `next` is the `from` for what comes after, and `more` says that there is more right away. While the agent works, `working` is true and `writing` has the reply so far. This also works for a conversation that is not open, so an app can show an agent of last week. `initialize` says so with `_meta["liner-code"].agentChat`.
- To stop one agent and not the whole turn, an app sends `_liner-code/stop_agent` with the `sessionId` and the number as `agent`, and hears `{"stopped": true}`, or `false` if that agent had already ended. In a terminal, `liner-code agents stop` does the same.
- To give the main agent a message while it works, an app sends `_liner-code/steer` with the `sessionId` and a `prompt`, as in `session/prompt`. It goes along with the next request, and the app hears `{"steered": true}`, or `false` if the turn had just ended, so that it can send the message as the next prompt. `initialize` says that this works with `_meta["liner-code"].steer`. When a stop keeps the main agent from reading some of them, the answer to the prompt says how many in `_meta["liner-code"].unread`.
- `usage_update` carries what the conversation has cost since it was opened, in `cost`, after every reply of every agent. Prices are estimates, and a model that Liner Code Cli knows no price for is left out. Add one to `prices` in `settings.json`.
- The app can choose the model, the effort and a read-only mode, stop a turn, and continue a conversation from any folder.
- MCP servers that the app names are started, and the main agent gets their tools as `<server>_<tool>`. Those of the server `liner` don't ask. Only servers that are commands work, not web addresses.
- An app can be such a server itself, over the pipe that it already uses, so that no process runs beside each conversation. `initialize` says so with `_meta["liner-code"].pipe` in `agentCapabilities`. The app then names `{ "type": "_liner-code/mcp", "name": "liner" }` among its `mcpServers`, and each MCP message goes, both ways, as the `message` of a notification `_liner-code/mcp`.

An app should start one process for each conversation. An app can also ask for `_liner-code/tools` with a `sessionId`, and gets the names of the tools that the model has. The calls of a server's tool carry that name as `name`.

`liner-code acp --chat` is for bots that only talk. The model gets the system prompt from `_meta["liner-code"].systemPrompt` of `session/new` and nothing else, and has only the tools of the server `liner`. It can't read or change files, run commands or start agents, and it doesn't see `AGENTS.md`, skills or saved prompts. A tool that it makes up is answered with an error. These chats are in `~/.liner-code-cli/chats`, so the lists of conversations don't show them.

## Permission

Agents ask before they run a command, and before they change a file outside the working folder or in a `.git` folder. The chat shows the whole command and offers:

- **Yes**, this once.
- **Yes to `python3`**, or whichever programs the command runs: no more questions about those until you quit. Commands where the shell does more than run programs, such as `$(...)` or writing to a file with `>`, are always asked about.
- **Yes to everything** until you quit. `/ask on` starts the questions again.
- **No**: the agent is told, and goes on without it.

**Git has rules of its own,** because some of its commands can't be undone:

- Forced pushes, deleting a branch on the server, and deleting things on GitHub with `gh` are always asked about, even after "Yes to everything" or `/ask off`. Where nobody can answer, as with `--prompt`, they are refused.
- Commands that throw away your own work, such as `git reset --hard`, `git clean -f`, `git branch -D` and `git stash drop`, are asked about each time, even after "Yes to `git`".

These rules read the command, also inside quotes and after `sudo` or `bash -c`. They can't see into a script or an alias. A rule on GitHub that blocks forced pushes and deletions of `main` holds whatever happens here: Settings, Rules, Rulesets.

One answer also settles the same question from other agents. `--allow-commands` never asks, but for those Git commands. With `--prompt` nobody is there to answer, so without that option such commands are refused.

Reading a web page and using a tool of an MCP server are asked about as well: see [The web](#the-web) and [More tools, with MCP](#more-tools-with-mcp).

Without the sandbox, what you allow runs with your permissions, and a program such as `python3` can do anything you can. In the chat, reading files then never asks, and what agents read goes to the provider.

### The sandbox

`liner-code --sandbox on` runs the commands of agents in a sandbox, without asking for each. It is off unless you ask for it. `"sandbox": "on"` in `settings.json` turns it on for good, and it works with `--prompt`, `liner-code work` and `liner-code acp` too.

In it, a command

- can write only in the working folder and in `/tmp`. On Linux that is a folder of the conversation's own;
- can't change `.git`, because Git runs programs that files in there name. So committing takes your yes;
- finds no keys in the usual places, such as `~/.ssh`, `~/.aws`, browsers' profiles and Liner's own folder, no history of what you typed in a terminal, and no variables whose names end like those of keys;
- has no network. On a Mac it still reaches servers on the same computer;
- on Linux, ends with everything that it started, so no server stays in the background.

Liner's own tools for files keep to the same places, and ask about others. When a command fails, the agent hears about these limits, and can ask you to run it outside, as `npm install` needs. That question comes each time, and where nobody can answer, it is refused.

`--sandbox net` leaves commands the network. They could then send away what they read, so they ask as they do without a sandbox. In `liner-code work`, which never asks, `net` lets agents install packages, and `on` is safer: there, `--setup` has the network in either.

Linux needs [bubblewrap](https://github.com/containers/bubblewrap), from the package of that name. Ubuntu 24.04 also lets it work only after an administrator allows it, and so do many containers. A Mac has all it needs, and Windows has no sandbox outside WSL. If it can't work, Liner says so and doesn't start.

What it does not cover: servers with tools, web pages that you allow, commands that you type with `!`, and what you run yourself afterwards. An agent can still write a harmful script into your project, or a `.git` folder where there was none on Linux, so look at the changes before you run them. Keys inside the working folder, such as in `.env`, can be read, and go to the AI service if an agent reads them.

## Design

- **One process, one thread.** A second one starts only behind a proxy, or once an agent uses the web: it passes on the bytes of those connections. An event loop owns every model stream and every running command. An agent that is waiting costs its conversation and a socket, not a process.
- **Conversations are stored as ready-to-send JSON.** Each turn appends to that text and nothing is encoded twice. A started agent's conversation is freed when it finishes.
- **Nothing waits for a clock.** A reply is handled when it arrives, every agent keeps its connection for the next request, and a command is looked at again after a twentieth of the time that it has been quiet: half a millisecond at first, and at most 50.
- **Commands are limited.** `--max-commands` (default 4) shell commands run at once, and the rest wait in a queue. Liner's own short Git steps, such as putting finished work together, don't wait behind them. Their memory is not Liner Code Cli's, so this limit protects the computer.
- **Requests that fail for a passing reason are tried again,** up to 8 times with growing pauses. When the API answers with a rate limit and says how long to wait, no agent asks before then.
- **A started agent asks again when its answer is far later than the others'.** In tests with 100 real agents, up to three at a time waited ten seconds for an answer, and the others less than four. An agent asks once more when twelve requests that were sent after its own are answered, and it has waited twice as long as the slowest of them and at least 3 seconds. That happens three times in a row at most, and once more for every 50 answers, since a service or a computer that is slow for many agents would only get slower.
- **Long conversations are shortened.** Once one reaches `--compact-at` tokens (150,000 unless you say otherwise), its agent writes notes, and goes on from those and the messages it was given. The same happens when the service says that a conversation is too long for it. This also limits how much memory an agent can use. The session file keeps everything.
- **A reply that reaches the output limit goes on** in the next one, up to 3 times in a row.
- **Long output is kept.** An agent gets the beginning and the end of it, and the path of a file with all of it, in `~/.liner-code-cli/outputs/`. Those are deleted after 3 days.
- **Edits forgive what can't be seen,** such as a space at the end of a line or a curly quote, if only one place fits. A file that changed after an agent read it is not overwritten: the agent has to read it again.
- **The same call again and again is stopped.** After 3 with the same answer the agent gets a hint, and after 10 it ends.
- **Agents try their changes, with the real thing.** With the result of its first change an agent hears once to try it with the project's own parts. In three tests, 23 to 25 of 100 real agents tried their change against stand-ins that they wrote for those parts, which hid what they had guessed wrong. In a test with that line, 8 did. An agent that changed code and ran nothing since is asked once to check its work before it ends, which costs one more request.
- **A second look.** Before it ends, an agent that changed something goes through its task again, tries each part of it with a script, also at its limits, and repairs what it finds. DeepSeek's fast models do that by themselves, since they report small mistakes as done: in a test with 96 real agents on hard jobs, 14 got theirs wrong without it, and 2 with it. That takes about twice the requests and twice the time. Other models do it with `--review self`, where nobody has measured what it brings. With `--review agent`, another agent with a conversation of its own tries the change and reports, and the first one repairs it once. That reviewer can run commands but not change files with Liner's tools, and uses the main agent's model. `--review off` turns all of it off, and `"review": "off"` in `settings.json` does so for good. In a Git repository, changes that an agent makes only with commands count too, since Git compares the folder before and after, without writing to your repository. Where several agents share a folder, a file counts as an agent's own if its commands or edits name it. Elsewhere, and in a repository with filters such as Git LFS, only changes with Liner's own tools lead to a second look. `liner-code work` and the agents of Fusion have checks of their own instead.
- **Sessions are saved as they happen,** one JSON object per line, in `~/.liner-code-cli/sessions/`. They also say which agents are at work, so that [nothing is lost when Liner dies](#when-the-terminal-or-liner-dies).

| File | Contents |
|---|---|
| `src/main.blood` | Options and start-up |
| `src/swarm.blood` | The event loop, retries, and the tools that start, wait for and stop agents |
| `src/fusion.blood` | Fusion: the two models, the checks of tasks, and what changed in the folder |
| `src/team.blood` | A team: titles, files with one owner, parts that wait for others, and when to split a job |
| `src/app.blood` | The chat: keys, commands, drawing and its loop |
| `src/transcript.blood`, `src/markdown.blood` | The chat's text, how it looks and where its lines break |
| `src/welcome.blood` | What an empty chat shows |
| `src/acp.blood` | Being driven by another app |
| `src/door.blood` | `liner-code agents`, and the socket behind it |
| `src/mcp.blood`, `src/servers.blood` | Tools of other programs, and which of them the chat starts |
| `src/web.blood`, `src/page.blood` | Web pages, searches and servers on the web, and web pages as text |
| `src/tunnel.blood` | Connections through a proxy |
| `src/work.blood` | `liner-code work`: starting, limits, the program in the background, the report |
| `src/trial.blood` | The copies, checks and combining behind it |
| `src/once.blood` | Running one prompt and printing what happens |
| `src/api.blood` | Requests and streamed replies, in Claude's Messages format |
| `src/openai.blood` | Translation to and from OpenAI's Responses and Chat Completions |
| `src/provider.blood` | The providers, their models, and how they differ |
| `src/listed.blood` | The models that services say they have |
| `src/config.blood` | Saved settings and keys |
| `src/extras.blood` | Instructions, skills and saved prompts |
| `src/start.blood` | How a conversation begins, new or saved |
| `src/agent.blood` | One agent's conversation and state |
| `src/tools.blood`, `src/search.blood` | The tools, with `read`, `write` and `edit`, and `grep` and `find` |
| `src/guard.blood` | What needs a yes, and which commands a yes covers |
| `src/box.blood` | The sandbox of commands |
| `src/plan.blood` | Plan mode: what the model is told, and which commands can only read |
| `src/undo.blood` | The copies of files behind `/undo` and `/redo` |
| `src/todo.blood` | The main agent's to-do list |
| `src/commands.blood` | The command queue behind `bash` |
| `src/session.blood` | Session files |
| `src/crash.blood` | Going on with every agent that a crash cut off |
| `src/keeper.blood` | Starting the chat again when it crashes |
| `src/pictures.blood` | Images: keeping them, and putting them in a request |
| `src/fork.blood` | Copies of a conversation, and their tree |
| `src/prompts.blood` | What agents are told |
| `bench/` | A fake API and the benchmark |

## Benchmark

```sh
TLS=1 node bench/run.mjs 100 8
```

A main agent starts 101 agents, stops one and waits for the others, which use every tool. The fake API refuses any request whose conversation is not exactly right and fails some on purpose, so a `PASS` also checks the agent loop and the retries. It then checks `--continue`, Ctrl-C and `--resume`. Only the program's own memory and CPU are counted. `COMPACT_AT=50000` also shortens conversations. On macOS the memory is sampled, not the exact peak.

Results over HTTPS on 4 cores of a 2.1 GHz Xeon, with all agents streaming at the same time and 8 commands at once:

| Agents | Largest conversation | Peak RAM | CPU, share of one core | Threads |
|---|---|---|---|---|
| 50 | 56 KB | 16 MB | 4% | 1 |
| 100 | 56 KB | 23 MB | 6% | 1 |
| 100 | 404 KB | 72 MB | 9% | 1 |
| 100 | 206 KB, shortened at 50,000 tokens | 50 MB | 8% | 1 |

`PROVIDER=fireworks`, `openai` or `gemini` makes the fake API behave like theirs. The last two rows are `READ_FILE=<48 KB file> TURNS=20`.

`node bench/chat.mjs 100` uses the chat in tmux as a person would, and `node bench/acp.mjs 100` drives it as another app would, both with the same fake API over plain HTTP. Both peaked at 24 MB with 100 agents and used 6% of one core. An idle chat used no measurable CPU.

With 100 agents it wrote 6.5 MB to disk in 25 seconds, of which 5.3 MB is the session file. It replaces files in one step but does not make the disk flush its cache, so a power cut can undo the last few writes.

A model that writes 400 tokens per turn, 2 ms apart, takes 19% of one core with 100 agents. Version 0.5.0 took 27%.

`node bench/plan.mjs` uses undo, plan mode and the to-do list in tmux, and checks the files after each step and what the model hears.

`node bench/break.mjs` tries to break it in 53 ways at once: commands and files that never end, a server left in the background, a full disk, a folder that vanishes, a model that stalls, answers one agent far later than the others, refuses, sends nonsense, repeats itself or goes away, conversations and replies that are too long, and Liner being killed. The other work must go on, memory must stay low, and a stopped Liner must leave no command running. Only `kill -9` can leave some.

`node bench/crash.mjs 100` kills Liner twice while 100 agents work, and checks that each one goes on where it was: all 100 finish, and only a change that the kill cut off in the middle is asked for twice. It does the same in the chat, as another app would, with Fusion and with a review. A start that goes on with 100 agents peaked at 13 MB. The process that watches over the chat takes 1 to 2 MB more.

`node bench/images.mjs` pastes, drops and names images in the chat, goes through copies of a conversation, and sends images as another app would. A chat that was sent 9 images of 2.6 MB each peaked at 18 MB.

`node bench/fusion.mjs` runs Fusion with two fake services in two formats: checks that fail, that are wrong or not allowed, changes made by commands, a service that asks for a pause, and conversations that leave Fusion.

`node bench/team.mjs` runs a team with a scripted service: parts of the same file, parts that wait for others or for one that fails, files of somebody else, checks that fail because of another agent, and when the main agent is told to split a job.

`node bench/work.mjs` runs `liner-code work` against agents that are wrong at first, change the same line or try to push, and through a crash, a spent budget and a service that goes away. 60 agents that each write one file take 13 seconds with 4 commands at once, most of it in Git.

`node bench/box.mjs` tries to get out of the sandbox, and `SANDBOX=on node bench/work.mjs` runs the work of `work.mjs` in it. Both need bubblewrap on Linux.

`node bench/score.mjs` says how often real work comes out right: 50 tasks in a small shop project, each with hidden checks that the agent never sees. Without options it costs nothing and only checks that the score itself counts right. `node bench/score.mjs --real 1 2 3 -- --provider fireworks` gives the tasks 1 to 3 to a real model, and that costs money. Two runs of the same program differ, so compare averages: `RUNS=3` repeats each task.

Those 50 tasks are small, and every CLI that we tried did all of them. `node bench/score.mjs --hard` has 10 larger ones with about 90 hidden checks for what is easily forgotten: nothing to pay, the same webhook twice, a failure halfway. A good model still does nearly all of it, so look at the other numbers too: it says how much of what was asked was done, what broke, whether the agent left a test that catches the change, and how many lines it added. `--hard --real -- OPTIONS` costs money too.

`node bench/web.mjs` runs it behind a proxy against a fake web: pages that are huge, endless, broken or lead inside the network, searches, a proxy with a password, and MCP servers that are good, silent, broken or not allowed.

On the real Fireworks API, one agent that ran ten quick commands one after another took 5.5 seconds, model included, over four runs. Version 0.3.0 took 8.3.

A chat with 100 agents on that API that each wrote and ran a small script peaked at 8 MB. Its HTTPS was not part of that run.

## Not in it

From Pi: themes, TypeScript extensions and packages, signing in with a subscription, and its services that are not in the list above.

Also missing: a sandbox on Windows, signing in to MCP servers with a browser, continuing started agents after a restart, streaming tool input early (`eager_input_streaming`), and switching to another model when Claude declines a request (`fallbacks`).
