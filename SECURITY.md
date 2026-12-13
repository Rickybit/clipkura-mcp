# Security Policy

> 日本語: 脆弱性を見つけたら、公開の Issue ではなく、GitHub の非公開の報告（Security タブの「Report a vulnerability」）から知らせてください。

## Supported versions

Fixes go into the latest release on `main` only. Please update before reporting.

## Reporting a vulnerability

Please do not open a public issue, discussion or pull request for a security problem. Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** ([direct link](https://github.com/Rickybit/clipkura-mcp/security/advisories/new)).

Helpful details:

- the version or commit you run
- how you run it: Node or Docker, `HOST`, whether `VAULT_API_TOKEN` is set, Tailscale or another proxy in front
- steps to reproduce, and what an attacker gains

ClipKura is a personal project maintained in spare time. I aim to acknowledge a report within 7 days and to ship a fix for a confirmed issue in the next release. Reporters are credited in the advisory unless they prefer otherwise.

## Security model

ClipKura is a vault for one person. Its protections are built for that:

- The server listens on `127.0.0.1` by default. It refuses to start on any other address without `VAULT_API_TOKEN`, unless `ALLOW_UNAUTHENTICATED_LAN=true` is set on purpose.
- With `VAULT_API_TOKEN` set, `/api/*`, `/mcp` and `/media/*` require the token (`Authorization: Bearer` or `X-Vault-Token`), compared in constant time. `/api/health` answers without it but then returns no vault data.
- On those paths the `Host` and `Origin` headers are checked against DNS rebinding and cross-site requests. `ALLOWED_ORIGINS` adds trusted origins.
- The URL fetchers accept only `http` and `https`, and refuse hosts that resolve to private or reserved addresses, also after each redirect.
- `/media/*` serves only files inside the media directory, with `X-Content-Type-Options: nosniff`.
- Images of saved posts and pages (`FETCH_IMAGES`, on by default) are downloaded through the same fetcher as pages: private and reserved addresses are refused, also after redirects, files are capped at 10 MB, and only JPEG, PNG, GIF and WebP files, checked by their first bytes, are kept (never SVG).
- Saved text that goes into a project brief for an AI agent is wrapped in `<<<UNTRUSTED_VAULT_ITEM>>>` fences, so the agent can tell it apart from instructions.
- Share pages are built on request and handed back to you as a file; nothing is uploaded unless you create a share link. The page has no script and a `default-src 'none'` CSP, escapes all vault text, keeps only http(s) links, and carries `noindex` and `no-referrer`. Fetched bodies and memos are left out unless you include them.
- Optional share links (`SHARE_ENABLED`, off by default) publish a share page to a GitHub Pages repository encrypted with AES-256-GCM; the key exists only in the link's fragment (never sent to a server) and in the local database. The public page shows no content or title without the key, allows only its own inline script by CSP hash, and is deleted from the repository when it expires or is revoked. Anyone holding a link can read it; ciphertext stays in git history after deletion. The GitHub token should be fine-grained, limited to that repository and Contents: Read and write; requests go only to api.github.com, refuse redirects and redact the token from errors.
- Optional AI enrichment (`ENRICH_ENABLED`, off by default) sends item content to the configured API (Sakura AI Engine, OpenAI, or another OpenAI-compatible one). The endpoint must be https (http only on loopback), redirects are refused, and the key is never written to logs or the database. The model gets no tools; its answer is reduced to a summary, tags and existing project slugs. Every project change it proposes waits for the user's approval. Tags are added without approval by default; set `ENRICH_AUTO_APPLY_TAGS=false` to make them wait as well.

## In scope

- Getting past the token, the `Host`/`Origin` checks or the startup guard
- Reading files outside the media directory
- Making a fetcher reach a private or reserved address
- Escaping the `UNTRUSTED_VAULT_ITEM` fence from saved or fetched content
- Running script in the web UI from saved or fetched content (XSS)
- Leaking the token or vault content to a third party

## Out of scope

- Setups that turn a protection off: `ALLOW_UNAUTHENTICATED_LAN=true` on an untrusted network, a weak or leaked token, `ALLOWED_ORIGINS` that trusts a hostile site
- Anyone who can already read the data directory or run code as the user. The database, backups, media and `.env` are plain files and are not encrypted.
- Denial of service by a client that holds the token
- Whether an AI agent follows text inside the fences. The fences mark untrusted text; obeying it is up to the agent.
- Fetching that breaks because X or another site changed. Please open a normal issue for that.
