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

- Client: http://localhost:5173 (Vite, `strictPort`: if 5173 is taken, Vite exits instead of moving to another port, because the server's CORS allowlist would reject it. If you change the port, set `ALLOWED_ORIGINS` in `server/.env` to match.)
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

### Testing notes

- Dev builds expose `window.__ccDebug` during a call (never in production): `dropSocket()` simulates a network drop (the e2e reconnect test proves the client rejoins its seat), and `openDuplicateSession()` opens a second, signaling-only socket with the same session id, like a duplicated tab. The e2e duplicate-session test uses it to prove the server evicts the old socket, the old tab stops with "This call is open in another tab." instead of reconnecting, and "Use it here" takes the seat back.
- Server-side eviction details (`peer:left`/`peer:joined` order, `session:replaced` before the disconnect) are covered by `server/test/socket.test.ts`.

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

## Deploying (first time)

The client is the Netlify site `clearconnect` (https://clearconnect.netlify.app); the signaling server is a Render web service. Both deploy from `master`. Order matters: Render reads `render.yaml` from GitHub, and linking Netlify before the new code is on `master` would publish the old app with empty settings.

1. **Netlify: remove the stale duplicate.** Delete the old Git-linked site `clear-connect` (Site configuration > General > Danger zone). It only ever published a 404.
2. **Push the code.** `git push origin master`.
3. **Render: create the server.** New > Blueprint > connect GitHub (only this repo is enough) > pick this repo, branch `master`. It reads `render.yaml`. Leave the `TURN_*` prompts empty unless you have TURN credentials (Render only prompts for `sync: false` variables on first creation; add them later under service > Environment). Wait for **Live**, copy the service URL without a trailing slash, and check `<URL>/healthz` returns `{"ok":true}`.
4. **Netlify: link the `clearconnect` site to GitHub.** Site configuration > Build & deploy > Continuous deployment > Link repository > GitHub > this repo, branch `master`. Leave base directory, build command and publish directory empty so `netlify.toml` is used.
5. **Netlify: set the server URL.** Site configuration > Environment variables > `VITE_SIGNALING_URL=<Render URL>` (no trailing slash). Then Deploys > Trigger deploy > Clear cache and deploy site. Builds without this variable fail on purpose, and a failed build never replaces the live site.
6. **Check.** Open https://clearconnect.netlify.app on a laptop and a phone and make a call.

After this, every push to `master` redeploys both. Pushing another branch or opening a PR gives at most a Netlify deploy preview; Render does not change.

Note: the Render free plan sleeps when idle, so the first request after a pause can take about a minute. The client pings `/healthz` once when Home or a room page loads to start waking it early, shows "Waking up the server…" after 3 s and gives up with "Can't reach the ClearConnect server." after 90 s.

## Roadmap

- **Now:** 1:1 calls via room links, copy/share invite, mic/camera controls, clear error states, reconnect after network drops.
- **Next:** responsive redesign of every screen for phones and desktop.
- **Then:** installable PWA (offline shell, install prompt, keep screen awake) and a "<name> joined the call" notification.
- **Later:** reliability work: short-lived TURN credentials, rate limiting, smoother reconnects.
