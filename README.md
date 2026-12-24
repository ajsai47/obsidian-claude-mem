# Claude-Mem for Obsidian

Search, recall, and save persistent cross-session AI agent memory directly inside your Obsidian vault via the local [Claude-Mem](https://github.com/thedotmack/claude-mem) worker (`http://127.0.0.1:37777`).

## Why Claude-Mem for Obsidian users

- **Proven ecosystem adoption:** Built on [`thedotmack/claude-mem`](https://github.com/thedotmack/claude-mem) (Apache-2.0, **124k+ GitHub stars**) — the most widely adopted open-source persistent memory layer for AI agents.
- **3-step progressive disclosure without context bloat:** Queries the compact observation index first (`GET /api/search?format=json` with `POST /api/context/semantic` fallback), optionally loads chronological context (`GET /api/timeline`), and fetches full records only when you choose to insert (`POST /api/observations/batch` with `countAccess: false`). Tracks multi-revision decisions across sessions with strict per-vault/project isolation and requires **zero API keys** for local SQLite/FTS5 MCP reads (`npx -y claude-mem@17.18.1 mcp`) or `https://cmem.ai/api/mcp` via OAuth 2.1 PKCE + RFC 7591 DCR.
- **Benchmarked recall & isolation:** In a sealed held-out evaluation (`gemini-2.5-flash`, `seed=20261222`, 4 unseen workspaces × 64 notes = 256 notes, 72 unseen questions), Claude-Mem Hybrid ranked **#1 overall at 60/72 (83.3%, 87.5% Ret@k, 12/12 prior-decision recall, 12/12 workspace isolation)** vs. **56/72** Mem0 vector-only proxy, **55/72** Cherry Studio memory proxy, **45/72** static monorepo markdown file, and **12/72** 5-turn sliding window. *(Note: the Mem0 and Cherry Studio baselines in that sealed evaluation are retrieval proxy reconstructions evaluated on the identical 256-note corpus rather than live external vendor SaaS runs.)*

## Features

- **Search and insert memory:** Command Palette action opens a progressive-disclosure search modal (`Search -> Timeline -> Insert into note`) that inserts formatted Obsidian callout blocks into the active Markdown note.
- **Save selection to memory:** Opt-in command saves the selected text from your active note to the local worker (`POST /api/memory/save`), automatically stripping `<private>...</private>` blocks and common secret tokens.
- **Strict vault isolation:** Defaults `project` to your active Obsidian vault name (configurable via **Project scope** in settings).
- **Status bar health indicator:** Monitors `GET /api/health` and degrades cleanly when the local worker is offline.
- **Desktop-safe transport:** Uses Obsidian's native `requestUrl` without browser `Origin`, `Referer`, or `Sec-Fetch-*` headers, and optionally sends both `X-Claude-Mem-Token` and `Authorization: Bearer`.

## Requirements

- Desktop Obsidian `>= 1.5.0` (`isDesktopOnly: true`).
- A running local Claude-Mem worker on `http://127.0.0.1:37777` (for example via `npx -y claude-mem@17.18.1 mcp` or the Claude-Mem daemon; Node `^20.19.0 || >=22.12.0` + Bun `>=1.2.16`).

## Development

```bash
npm install
npm run build
npm test
```

## License

Apache-2.0 — see [LICENSE](./LICENSE). Plugin repository: https://github.com/ajsai47/obsidian-claude-mem · Upstream Claude-Mem documentation: https://github.com/thedotmack/claude-mem
