# Video Side Notes Privacy Policy

Last updated: 2026-12-19

Video Side Notes (视频旁注) is a desktop Obsidian plugin. **It has no developer-operated
server, does not require an account, and collects no telemetry, analytics, or
advertising data.**

## Stored on your device

The plugin stores the following inside your vault, in
`.obsidian/plugins/video-side-notes/data.json` unless noted otherwise:

- plugin settings, including API endpoints, model names, API keys, and a Pro
  license key you enter;
- watched-page history, resume positions, page favorites, and learning-time
  records (timestamps, duration, video title, and multi-part title);
- AI chat conversations and long-term memory entries that you create;
- AI-generated note blocks are stored in your ordinary Markdown notes;
- screenshots and saved learning reports are ordinary files in your vault.

Web pages opened in the plugin use a path-specific Electron persistent partition
(`persist:video-notes-…`). Their cookies, login state, and site storage are
stored on this device and are not synced by the plugin. If you synchronize your
vault, vault files — including the plugin data file — may be copied according
to your own sync configuration.

## Network requests

The plugin connects to the network only in these cases:

- **Pages you open**: the embedded browser connects to the website you enter,
  including third-party resources embedded by that page. The surrounding
  website's own privacy policy applies. The plugin does not download videos or
  bypass logins or DRM.
- **AI features you invoke**: when you run an AI action or send an AI chat
  message, the relevant prompt, selected note text, recent chat messages,
  long-term memory, tool definitions, and tool results may be sent to the API
  endpoint you configured. AI courseware generation also sends the recorded
  audio to the transcription endpoint you configured. If you select DeepSeek,
  that endpoint is DeepSeek's API; with the OpenAI-compatible option, it is the
  service address you enter. Those providers' privacy terms apply.
- **Optional research**: when “联网查证（Bing 可信站点）” is enabled and you
  click “整理我的笔记”, the plugin sends a short query derived from the note
  title and text to Bing and fetches result pages on its allowlist. The query
  may include note title and snippet text. The plugin validates quoted excerpts
  literally before inserting an inline citation. Disable the setting to skip
  this step.
- **API keys** you enter are sent as authorization headers only to the API
  endpoint you configure. They are not included in Bing research requests.
- **Pro license keys** are verified locally by the plugin. Entering, saving, or
  removing a key does not make any network request, and the key is not sent to
  the developer or any license server.

The plugin's AI features are optional and require your own compatible API key
or endpoint. The plugin does not supply a model or quota. Learning reports and
the AI features are unlocked by a Pro license; free features remain available
without one.

## Your control

You can edit or delete plugin settings and records through the plugin's
settings and commands. Removing the plugin's folder from your vault removes its
`data.json` and the persistent web-partition data; screenshots, notes, and
saved reports remain in your vault until you delete them yourself. Back up
important notes before using any feature that edits them.

If you have questions about this policy, open an issue in the project's GitHub
repository.
