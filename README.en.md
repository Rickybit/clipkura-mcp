<img src="web/public/favicon.svg" width="96" height="96" alt="ClipKura">

# ClipKura

[日本語](README.md) | English

[![CI](https://github.com/Rickybit/clipkura-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Rickybit/clipkura-mcp/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Rickybit/clipkura-mcp)](https://github.com/Rickybit/clipkura-mcp/releases/latest)
[![License: MIT](https://img.shields.io/github/license/Rickybit/clipkura-mcp)](LICENSE)

> *Kura* (蔵) is Japanese for a storehouse: clip the posts and articles you care about and keep them in your own.

ClipKura hands the context and decisions of a project to AI agents, backed by the material you collected. It keeps posts, articles, GitHub repositories, Hugging Face models and ideas in a local SQLite database, and gives them to agents such as Claude Code, Cursor or Codex over MCP: as searchable items, and as compact briefs for a project.

> [!NOTE]
> The web UI and the detailed docs are in Japanese only. This page covers what you need to try it.

![The ClipKura home screen: a card with today's pick from X on the left, item counts and the latest items on the right, projects below (fictional sample data)](docs/images/home.webp)

## How it differs from other tools

Tools for collecting material, for giving an AI a memory and for recording decisions each suit a different job.

| You want to | Better suited |
| --- | --- |
| Manage bookmarks and read-later lists thoroughly (browser extension, phone app, page archiving) | [Karakeep](https://github.com/karakeep-app/karakeep), [Linkwarden](https://github.com/linkwarden/linkwarden) |
| Have an AI remember preferences and facts from your conversations | [mem0](https://github.com/mem0ai/mem0), [basic-memory](https://github.com/basicmachines-co/basic-memory) |
| Keep only ADRs (architecture decision records) in a repository | [AdrMcp](https://github.com/Atypical-Consulting/AdrMcp) |
| Tie collected material to decisions and hand both to an AI as a project brief | ClipKura |

ClipKura is neither a bookmark manager nor an agent memory. It sits between the two. A browser extension and PDF import are out of scope on purpose.

## How you use it (example)

1. Fetch an article you like with `vault_fetch_url` and save it with `vault_save_item`.
2. Create a project with `vault_upsert_project` and assign items to it with `vault_assign_to_project`, each with a role such as reference or architecture.
3. When you settle on an approach, record it with `vault_record_decision`, together with the items it is based on.
4. In a new session, have the agent call `vault_get_project_context`. It gets a brief with your decisions pinned at the top.

For agents without MCP, the CLI command `export-brief` writes the brief to CLAUDE.md or AGENTS.md.

## Features

- **Runs on your machine.** It needs only Node.js with its built-in SQLite (no native build), or Docker. Full-text search works for Japanese.
- **Safe by default.** It listens on `127.0.0.1`; any other address needs an API token. It works well behind `tailscale serve`.
- **Fetches what you clip.** X posts and threads (text only out of the box; photos and whole threads with an X API token or fxtwitter), GitHub repositories, Hugging Face model cards and ordinary web pages. Their photos and page images are saved locally and shown in the web UI.
- **Briefs for agents.** Project briefs pin your decisions, rank items by a focus you write in plain words, stay within a character budget and fence off untrusted text.
- **AI summaries (optional, off by default).** With a Sakura AI Engine token (the same one [sakura-subagent-mcp](https://github.com/Rickybit/sakura-subagent-mcp) uses) or an OpenAI API key, each item gets a short summary and tags, and the AI files it into projects of its own, making new ones as themes come up. Your own projects are never changed by the AI; an AI project you like can be made yours with one button. Tags are added right away unless you set `ENRICH_AUTO_APPLY_TAGS=false`.
- **AI search (optional, off by default).** With an embedding server of your own (an OpenAI-compatible API), the search box finds items by meaning, even when no word matches; items that also match the words come first. [embed-server](embed-server/README.md) runs Ruri v3, a model for Japanese, on the GPU of a Jetson, reachable only inside your tailnet.
- **Recommendations (optional, off by default).** Each morning it searches X with terms made from your tags, projects and the authors you save most, and shows a few posts close to your vault. On the home screen, swipe a card right to save it or left to dismiss it. With AI summaries set up, the AI writes the search terms and picks the posts with reasons.
- **A home screen.** Today's picks, counts by kind and status, the latest items and your projects on one page. The app can open with the vault instead.
- **Share pages.** Turn a project, some tags or the results of a keyword or AI search into one read-only HTML file; bodies and memos are included only if you choose. With GitHub Pages set up, you can also share it as an encrypted link that expires.
- **Backups.** Full JSON backups and online SQLite snapshots.

## Quick start

Requires **Node.js 22.16 or later on the 22 line, or 24 or later** (23 does not work).

```bash
npm install
npm run seed   # optional: 41 fictional sample items (in Japanese)
npm run build
npm start      # http://127.0.0.1:3847
```

The sample items are removed automatically once you add an item of your own or import your own data.

## Connecting AI agents over MCP

From Claude Code or Cursor on the same machine, start the built file directly with `node`. Do not use `npm run mcp`: the banner that `npm run` prints to standard output breaks the MCP stream.

```json
{
  "mcpServers": {
    "clipkura": {
      "command": "node",
      "args": ["/path/to/clipkura-mcp/dist/mcp/stdio.js"]
    }
  }
}
```

Replace `/path/to/clipkura-mcp` with the absolute path of this repository. To connect from another device over your tailnet, set `VAULT_API_TOKEN` in `.env`, run `tailscale serve --bg 3847` on the server, and use the HTTP endpoint:

```json
{
  "mcpServers": {
    "clipkura-remote": {
      "type": "http",
      "url": "https://<tailscale-hostname>.<tailnet>.ts.net/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_VAULT_API_TOKEN>"
      }
    }
  }
}
```

## Documentation (in Japanese)

- [Setup](docs/setup.md): sample data, importing your own data, project presets
- [MCP](docs/mcp.md): local and remote configuration, list of tools
- [Running it on a home server](docs/server.md): Docker, Tailscale, environment variables, backups
- [CLI](docs/cli.md): fetching, searching, exporting briefs, snapshots
- [Features in detail](docs/features.md)
- [Embedding server](embed-server/README.md): setting up the server for AI search on a Jetson
- [Development](docs/development.md): development mode, tests, golden files, CI

## About fetching posts from X

Posts are read through the X API when an X API token is set, and otherwise from X's embed data (oEmbed), which gives only the text, author and date. To get photos and whole threads too, you can turn on the third-party fxtwitter service (off by default; fxtwitter sees which post is read). See [the feature notes](docs/features.md#x-の投稿の取り込み) (in Japanese). Fetching can stop working when X changes. The copyright of fetched posts and articles belongs to their authors. ClipKura is meant for personal research and notes: follow the terms of X and the other sites you fetch from, use it at your own risk, and do not redistribute what you fetch. The optional recommendations search through the unofficial API behind Yahoo! JAPAN's real-time search. They can break in the same way, and the search terms and the names of the accounts ClipKura watches are sent to Yahoo! JAPAN.

## Security

Please report vulnerabilities privately through GitHub, not in a public issue. [SECURITY.md](SECURITY.md) explains how, and what the design protects.

## License

[MIT License](LICENSE)

## Credits

- The X digest format and photo saving are based on [nyanshiba/muse-tan](https://github.com/nyanshiba/muse-tan) (`x_thread.py`, MIT License): the original is nyanshiba's `x-thread`, ported and extended by Museたん, with the article fallback by swizardlv. The ways of reading X were rewritten in December 2026. The full license text is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
