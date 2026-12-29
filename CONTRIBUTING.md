# Contributing to Metro Rush

Contributions that improve gameplay feel, 60 FPS WebGL efficiency, test coverage, online security, or clean modular architecture are welcome.

---

## Development Setup

1. **Prerequisites:** Node.js **v24+** (required for built-in `node:sqlite` and `node:test`), npm, and Google Chrome (optional, required for live WebGL E2E tests).
2. **Install dependencies:**
   ```bash
   npm install
   ```
3. **Configure local environment (optional):**
   ```bash
   cp .env.example .env
   ```
4. **Run frontend + online API locally:**
   ```bash
   # Terminal 1: Node.js + SQLite API on port 8787
   npm run server

   # Terminal 2: Vite dev server on port 5173 (proxies /api -> 127.0.0.1:8787)
   npm run dev
   ```

---

## Consistent Commit Conventions

Metro Rush follows **Conventional Commits (`<type>[optional scope]: <description>`)** so automated changelogs and history scans remain clear for technical reviewers:

| Type | When to Use | Example |
| --- | --- | --- |
| `feat` | New gameplay mechanic, UI screen, API route, or progression system | `feat(env): add rainy surface wetness transitions for 5 cities` |
| `fix` | Bug fix affecting runtime, saves, security, or responsive layout | `fix(sync): merge save.upgrades monotonically across devices` |
| `perf` | Frame-time, GPU memory, instancing, or Vite bundle improvements | `perf(render): share horizon curve program key across coins` |
| `refactor` | Code restructuring preserving external behavior | `refactor(ui): extract shop view presenter from UIManager` |
| `security` | Auth, rate limiting, input validation, or XSS hardening | `security(api): issue server-signed run tokens on run start` |
| `test` | Unit, integration, or Chrome DevTools E2E coverage | `test(qa): add localStorage corruption resilience tests` |
| `docs` | Documentation, diagrams, issue templates, or README updates | `docs(arch): document SQLite schema and leaderboard indexes` |
| `chore` | Tooling, ignore rules, or dependency housekeeping | `chore(git): ignore sqlite data directory and keep .env.example` |

### Commit Rules
- Keep subject lines imperative, lowercase after `:`, and under **72 characters**.
- Never commit `.env`, SQLite `data/*.sqlite` files, or API credentials.
- Avoid bundling unrelated UI refactors and backend schema changes into one commit.

---

## Coding & Architectural Standards

- **60 FPS Budget:** Pre-allocate `THREE.Vector3`, `THREE.Color`, and mesh pools during construction (`TrackManager`, `Game`); never allocate geometries/textures per frame inside `_step()`.
- **Offline-First Compatibility:** Every online endpoint called via [OnlineServicesClient](src/api/onlineClient.js) must degrade cleanly when offline or behind a `502`/`503` proxy error without interrupting local gameplay.
- **Persistence Safety:** Update `sanitizeSaveData()` in [src/ui/saveStore.js](src/ui/saveStore.js) whenever adding save fields so older `localStorage` data upgrades cleanly.
- **XSS Hygiene:** Sanitize or escape dynamic text via `escapeHtml()` before DOM HTML interpolation; prefer `textContent` and explicit element creation for user-editable values.
- **Disposal Discipline:** Register DOM listeners with `AbortController` and release created Three.js geometries, materials, and `CanvasTexture` objects inside `dispose()`.

---

## Pre-PR Verification Checklist

Before opening a pull request against `main`, verify all checks pass locally:

```bash
find src server tests -name '*.js' -print0 | xargs -0 -n 1 node --check
npm run build
npm test
```

Ensure `npm run test:e2e` passes as well if touching UI dialogs, WebGL setup, or `/api/*` flows (requires Google Chrome on macOS or configuring `CHROME_BIN` locally).
