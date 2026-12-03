// Zinc's status line for Claude Code (written next to its settings by pty.rs). Claude Code runs it after each
// reply with the session as JSON on stdin; it saves the plan limits (rate_limits) for Zinc's Home and then
// shows the user's own status line, if they have one. Nothing is typed into the terminal.
// It runs from the home folder, never the session's folder, so a repo cannot plant the programs it calls.
const fs = require("fs"), path = require("path"), os = require("os"), { execSync } = require("child_process");
let input = "";
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  try {
    const j = JSON.parse(input);
    if (j.rate_limits) fs.writeFileSync(path.join(__dirname, "claude-limits.json"), JSON.stringify({ ...j.rate_limits, updated_at: Math.floor(Date.now() / 1000) }));
  } catch { /* not JSON: nothing to save */ }
  try {
    const dir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
    const cmd = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8")).statusLine?.command;
    if (cmd && !cmd.includes("zinc-statusline")) process.stdout.write(execSync(cmd, { input, encoding: "utf8", timeout: 5000, windowsHide: true, cwd: os.homedir(), env: { ...process.env, NoDefaultCurrentDirectoryInExePath: "1" } }));
  } catch { /* no status line of their own, or it failed */ }
});
