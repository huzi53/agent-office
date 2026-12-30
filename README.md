# Agent Office

**A live 3D office that shows what each of your Claude Code chats is doing, and which ones are waiting for you.**

![Three robots in a 3D office. One is waiting for an answer, two are working.](assets/readme/screen.jpg)

*Demo data. Each robot is a chat, and each room is the tool it is using.*

- **"Waiting on you"** lists every chat that has a question or needs a permission, and how long it has waited.
- **Click a robot** to see its task, its last steps and its plan.
- **Your chats stay on your computer:** the log is one file, `~/.claude/agent-office/events.jsonl`. It keeps one short line per step, such as the start of your message, a file name or a command, and hides common passwords, keys, card numbers and phone numbers. Hiding is by pattern, so it can miss some. The page itself loads its 3D code, font and robot from the internet.
- **Screen sharing?** Open `/#private` and all names, questions and file names disappear.

## Try it

You need [Node.js](https://nodejs.org) and [Claude Code](https://claude.com/claude-code). I use it on Windows; other systems are not tested.

1. Get the code and start the page, then open http://localhost:4777
   ```
   git clone https://github.com/huzi53/agent-office
   cd agent-office
   node server.js
   ```
2. Tell Claude Code to report its steps. In `~/.claude/settings.json`, add this under `hooks` for each of these events: `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `Notification`, `Stop`, `SubagentStart`, `SubagentStop`.
   ```json
   "PreToolUse": [
     { "hooks": [{ "type": "command", "command": "node", "args": ["C:/full/path/to/agent-office/hook.js"], "async": true }] }
   ]
   ```
3. Start a new chat. A robot walks in.

**Optional Windows app:** `pip install pywebview pystray pillow windows-toasts`, then `pythonw app.py` for its own window, a tray icon and a pop-up when a robot needs you.

**Tests:** `node test.js`, and for the Windows app `python app.py --selftest`

## Credits

Made by **Huzi**. The 3D engine is [three.js](https://threejs.org) (MIT), loaded from a CDN. The robot is [RobotExpressive](https://github.com/mrdoob/three.js/tree/r170/examples/models/gltf/RobotExpressive) by Tomás Laulhé, changed by Don McCurdy (CC0).
