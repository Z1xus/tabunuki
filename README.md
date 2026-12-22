# <img src="extension/icons/icon.svg" alt="" width="36" height="36" align="absmiddle"> Tabunuki

Tabunuki controls your open tabs over MCP using [chrome.debugger](https://developer.chrome.com/docs/extensions/reference/api/debugger) (CDP) on Chromium and content scripts on Firefox.

<img src="site/demo.svg" alt="You type a commit message in the terminal while Tabunuki signs up on localhost in a browser behind it" width="600">

> Can I finish typing this command before you bring Chrome to the front again?

## Why use it over [<img src="https://playwright.dev/img/playwright-logo.svg" alt="" width="16" height="16" align="absmiddle"> Playwright MCP](https://github.com/microsoft/playwright-mcp)?

Because Playwright MCP sucks:

- It waits 500 ms after a click by default, plus another 500 ms if the click makes a request without navigating. Tabunuki moves on as soon as the page and its requests go quiet.
- You need Node.js 20+ to run Playwright MCP through npx. Tabunuki is a small native binary written in [<img src="https://cdn.simpleicons.org/zig" alt="" width="16" height="16" align="absmiddle"> Zig](https://ziglang.org/) with no runtime dependencies.
- The Playwright extension connects to a WebSocket server on localhost. Tabunuki uses [native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging), so there's no open port.
- By default the Playwright extension brings your browser to the front. Tabunuki opens tabs in the background without stealing focus.
- Playwright MCP has separate tools for clicking, typing and waiting. Tabunuki can do all three in one call.
- Opening a page gives your agent a link to a snapshot file, so it needs another call to read it. Tabunuki returns the page text right away.
- You have to approve each connection or copy the Playwright extension's token into your MCP config. Tabunuki needs neither.
- The Playwright extension only supports Chromium browsers. Tabunuki works in Firefox too.

## Install

Linux and macOS

```sh
mkdir -p ~/.local && curl -fsSL "https://github.com/Z1xus/tabunuki/releases/latest/download/tabunuki-$(uname -s)-$(uname -m).tar.gz" | tar xz -C ~/.local && ~/.local/bin/tabunuki install
```

Windows (PowerShell)

```powershell
New-Item -ItemType Directory -Force -Path $HOME\.local > $null
curl.exe -fsSLo $env:TEMP\tabunuki.tar.gz https://github.com/Z1xus/tabunuki/releases/latest/download/tabunuki-Windows-x86_64.tar.gz
tar xf $env:TEMP\tabunuki.tar.gz -C $HOME\.local
& $HOME\.local\bin\tabunuki install
```

On Chromium 140+, open chrome://extensions, turn on Developer mode, click Load unpacked and select the folder printed by the install command (~/.local/share/tabunuki).

On Firefox 153+, download [<img src="https://cdn.simpleicons.org/firefoxbrowser" alt="" width="16" height="16" align="absmiddle"> tabunuki-firefox.zip](https://github.com/Z1xus/tabunuki/releases/latest/download/tabunuki-firefox.zip), open about:debugging#/runtime/this-firefox, click Load Temporary Add-on and select the ZIP. Firefox removes the unsigned extension when you close it. Load it again after each restart.

On Firefox you can't use cdp or open file:// URLs, and sites can reject untrusted input events. For eval, click Allow in the extension settings.

TODO: when I gather enough courage I should probably submit it to the Chrome Web Store and Firefox Add-ons.

## Add your agent

| Agent                                                                                                                                                                                      | Command or config                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| [<img src="https://cdn.simpleicons.org/claude" alt="" width="16" height="16" align="absmiddle"> Claude Code](https://github.com/anthropics/claude-code)                                    | `claude mcp add -s user tabunuki -- ~/.local/bin/tabunuki`                                       |
| [<img src="https://github.com/openai.png?size=32" alt="" width="16" height="16" align="absmiddle"> Codex](https://github.com/openai/codex)                                                 | `codex mcp add tabunuki -- ~/.local/bin/tabunuki`                                                |
| [<img src="https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/vscode/vscode-original.svg" alt="" width="16" height="16" align="absmiddle"> VS Code](https://code.visualstudio.com/) | `code --add-mcp '{"name":"tabunuki","command":"sh","args":["-c","exec ~/.local/bin/tabunuki"]}'` |
| [<img src="https://opencode.ai/favicon.svg" alt="" width="16" height="16" align="absmiddle"> OpenCode](https://opencode.ai/)                                                               | `opencode mcp add --global tabunuki -- ~/.local/bin/tabunuki`                                    |
| Any other                                                                                                                                                                                  | `{"mcpServers":{"tabunuki":{"command":"sh","args":["-c","exec ~/.local/bin/tabunuki"]}}}`        |

[Windows and SSH commands](https://z1xus.github.io/tabunuki/#agents)

<details>
<summary>I'm lazy and want my agent to do it for me</summary>

```text
Set up https://github.com/Z1xus/tabunuki for yourself, so you can use my browser. Follow the README.
```

</details>
