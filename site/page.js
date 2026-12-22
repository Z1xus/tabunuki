const releases = "https://github.com/Z1xus/tabunuki/releases/latest/download";
const prompt = "Set up https://github.com/Z1xus/tabunuki for yourself, so you can use my browser. Follow the README.";
const postQuantum = "-oKexAlgorithms=sntrup761x25519-sha512@openssh.com";

const systems = {
  unix: {
    install: `mkdir -p ~/.local && curl -fsSL "${releases}/tabunuki-$(uname -s)-$(uname -m).tar.gz" | tar xz -C ~/.local && ~/.local/bin/tabunuki install`,
    helper: "~/.local/bin/tabunuki",
    remoteHelper: ".local/bin/tabunuki",
    shell: ["sh", "-c", "exec ~/.local/bin/tabunuki"],
    separator: "--",
    quote: (json) => `'${json}'`,
  },
  windows: {
    install: `mkdir -Force ~\\.local | Out-Null; curl.exe -fsSLo $env:TEMP\\tabunuki.tar.gz ${releases}/tabunuki-Windows-x86_64.tar.gz; tar xf $env:TEMP\\tabunuki.tar.gz -C $HOME\\.local; & $HOME\\.local\\bin\\tabunuki install`,
    helper: "$HOME\\.local\\bin\\tabunuki.exe",
    remoteHelper: "'.local\\bin\\tabunuki.exe'",
    shell: ["cmd", "/c", "cd /d %USERPROFILE%&&.local\\bin\\tabunuki.exe"],
    separator: "'--'",
    quote: (json) => `'${json.replaceAll('"', '\\"')}'`,
  },
};

const form = document.forms[0];
const [install, commands, lazy] = document.querySelectorAll("#command, #commands, #prompt");

function make(tag, text, className = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
}

function row(text, ...before) {
  const button = make("button", "Copy");
  button.type = "button";
  button.onclick = async () => {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = "Copy"), 1500);
  };
  const element = make("div", "", "row");
  element.append(...before, make("code", text), button);
  return element;
}

function agentName(agent, logo) {
  const image = make("img", "", "logo");
  image.src = `logos/${logo}.svg`;
  image.alt = "";
  const name = make("span", agent, "name");
  name.prepend(image);
  return name;
}

function agentCommands() {
  const isRemote = form.place.value === "ssh";
  const local = systems[form.system.value];
  const { separator, quote } = isRemote ? systems.unix : local;
  const remote = ["ssh", postQuantum, "you@this-computer", local.remoteHelper];
  const [command, ...args] = isRemote ? remote.map((part) => part.replaceAll("'", "")) : local.shell;
  const server = `tabunuki ${separator} ${isRemote ? remote.join(" ") : local.helper}`;
  return [
    ["Claude Code", "claude", `claude mcp add -s user ${server}`],
    ["Codex", "openai", `codex mcp add ${server}`],
    ["VS Code", "vscode", `code --add-mcp ${quote(JSON.stringify({ name: "tabunuki", command, args }))}`],
    ["OpenCode", "opencode", `opencode mcp add --global ${server}`],
    ["Any other", "mcp", JSON.stringify({ mcpServers: { tabunuki: { command, args } } })],
  ];
}

function render() {
  install.replaceChildren(row(systems[form.system.value].install));
  commands.replaceChildren(...agentCommands().map(([agent, logo, command]) => row(command, agentName(agent, logo))));
}

if (navigator.userAgent.includes("Windows")) form.system.value = "windows";
form.onchange = render;
lazy.replaceChildren(row(prompt));
render();
