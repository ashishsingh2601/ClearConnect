# ClearConnect

One-to-one video calls through a shareable room link. Open the app, create a room, send the link, and the other person joins from their browser. No accounts. Works on phones.

Live client: https://clearconnect.netlify.app

## Local development

```bash
nvm use          # Node 24 (.nvmrc)
npm install
cp server/.env.example server/.env          # optional, defaults work
cp client/.env.example client/.env.local    # optional in dev (defaults to localhost:3001)
npm run dev
```

- Client: http://localhost:5173 (Vite)
- Signaling server: http://localhost:3001 (health check at `/healthz`)

Open a room in two tabs or two devices on the same network to try a call.

## Scripts (run from the repo root)

| Script              | What it does                                                   |
| ------------------- | -------------------------------------------------------------- |
| `npm run dev`       | Server (tsx watch) and client (Vite) together                  |
| `npm run build`     | Builds `server/dist/index.js` and `client/dist`                |
| `npm test`          | Vitest unit and component tests                                |
| `npm run lint`      | ESLint                                                         |
| `npm run typecheck` | `tsc --noEmit` in every workspace                              |
| `npm run format`    | Prettier                                                       |
| `npm run e2e`       | Playwright end-to-end calls (starts its own server and client) |

The production client build fails unless `VITE_SIGNALING_URL` is set, for example:
`VITE_SIGNALING_URL=http://localhost:3001 npm run build`.

The e2e suite runs on ports 3199 (server) and 5199 (client), so it does not clash with `npm run dev`. First run needs `npx playwright install chromium`.

## Architecture

Media flows peer to peer over WebRTC. The Express + Socket.IO server only does signaling: it tracks rooms (max 2 people), relays offers, answers and ICE candidates between members of the same room, and hands out the ICE server list (Google STUN, plus TURN if configured). The client uses the "perfect negotiation" pattern, restarts ICE after network drops, and shows "left"/waiting states when the other side disappears.

Workspaces:

- `shared/` - types, room ID and name validation, and the socket event contract used by both sides
- `server/` - Express + Socket.IO signaling server (bundled with esbuild to `server/dist/index.js`)
- `client/` - Vite + React 19 + Tailwind 4 single-page app
- `e2e/` - Playwright tests (repo root, not a workspace)

## Environment variables

Never commit real values. Local values go in the git-ignored `server/.env` and `client/.env.local`; production values go in the Render and Netlify dashboards.

| Where  | Variable             | Default                 | Notes                                                          |
| ------ | -------------------- | ----------------------- | -------------------------------------------------------------- |
| client | `VITE_SIGNALING_URL` | none (build fails)      | Base URL of the signaling server, e.g. `http://localhost:3001` |
| server | `PORT`               | `3001`                  | Render sets this automatically                                 |
| server | `ALLOWED_ORIGINS`    | `http://localhost:5173` | Comma-separated CORS allowlist (HTTP and Socket.IO). Never `*` |
| server | `TURN_URLS`          | unset                   | Comma-separated, e.g. `turn:turn.example.com:3478`             |
| server | `TURN_USERNAME`      | unset                   | TURN is enabled only when all three `TURN_*` variables are set |
| server | `TURN_CREDENTIAL`    | unset                   |                                                                |

## Deployment

- Client: Netlify, configured by `netlify.toml` (builds `client`, publishes `client/dist`, SPA redirect, camera/microphone permissions policy).
- Server: Render web service, configured by `render.yaml` (`clearconnect-signaling`, free plan, health check `/healthz`, deploys from `master`).

## Before you push this branch

Render is intentionally not set up yet. Nothing below has been done for you.

1. Render: New > Blueprint > select this repo. It reads `render.yaml`. Note the service URL. Confirm auto-deploy is on for the service in the dashboard.
2. Netlify: Site configuration > Build & deploy. Clear "Base directory" (leave it empty) and clear any custom build command and publish directory, so `netlify.toml` is used.
3. Netlify: Environment variables. Set `VITE_SIGNALING_URL=<Render URL>`.
4. Optional: add `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL` in the Render dashboard (they are declared in `render.yaml` with `sync: false`, so Render prompts for them).
5. Push `rewrite/v2` and open a PR, or merge to `master`. Both services deploy.

Note: the Render free plan sleeps when idle, so the first request after a pause can take about a minute.

## Phases

See `docs/superpowers/specs/2026-12-13-clearconnect-v2-design.md` for the phased plan and design.
