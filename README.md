# backend
```bash
go run .
```
# frontend
Dev:
```bash
npm run dev
```
Test:
```bash
npm test
```

# Build & Deploy

Build a single self-contained binary (embeds `backend/dist/`):
```bash
make build
```

Run the binary on any host (default port `9090`):
```bash
./backend/target/goShop -p 9090
```

Deploy to any Linux server over SSH (`make deploy` builds the frontend first and then runs `backend/deploy.sh` with `CGO_ENABLED=0` for a static binary compatible with both glibc and musl/Alpine):
```bash
REMOTE_HOST=example.com \
REMOTE_PATH=/root/go-shop \
STOP_CMD="rc-service goshop stop" \
START_CMD="rc-service goshop start" \
make deploy
```

Available `backend/deploy.sh` environment variables:
- `REMOTE_HOST` *(required)* — remote hostname or IP
- `REMOTE_PATH` *(required)* — remote directory where the binary is uploaded
- `REMOTE_USER` *(default: `root`)* — SSH username
- `REMOTE_PORT` *(default: `22`)* — SSH port
- `SSH_KEY` *(optional)* — path to SSH private key (`-i`)
- `TARGET_OS` *(default: `linux`)* — Go `GOOS`
- `TARGET_ARCH` *(default: `amd64`)* — Go `GOARCH` (e.g. `amd64`, `arm64`)
- `BINARY_NAME` *(default: `goShop`)* — binary filename uploaded to `REMOTE_PATH`
- `STOP_CMD` *(optional)* — command run over SSH before uploading (e.g. `rc-service goshop stop` or `sudo systemctl stop goshop.service`)
- `START_CMD` *(optional)* — command run over SSH after uploading (e.g. `rc-service goshop start` or `sudo systemctl start goshop.service`)



## PWA & Offline Support

The app is a Progressive Web App built on SvelteKit 3's native Service Worker support:

- **Offline app shell & sync**: On install, `/service-worker.js` precaches the clean `/` app shell and immutable static assets (`goshop-cache-<version>`). Navigations use a Network-First strategy and fall back to the cached `/` shell without caching per-basket HTML (preventing stale `window.__INITIAL_DATA__`). Pending edits are persisted in `localStorage` per basket and synced over WebSocket when connectivity returns.
- **PWA launch & recent baskets**: Installed launches use `start_url: "/?source=pwa"` to automatically resume the most recently visited basket (online or offline). Clicking the `Shopping List` header link returns to `/`, where recently visited baskets are stored in `localStorage` with item previews, quick switching, removal, and a shared basket link/ID input.
- **Controlled updates**: New Service Worker builds wait until confirmed. When an update is ready, an in-app `"New version available"` prompt lets the user trigger `Reload` (sending `SKIP_WAITING` and reloading once) or `Dismiss`. Service Worker registration is disabled in `dev` and unit-test environments.
- **Production HTTPS requirement**: Service Workers require a Secure Context — serve the binary behind **HTTPS** in production (locally, `http://localhost` and `http://127.0.0.1` are treated as secure).
- **Regenerating icons**: To rebuild PNG icons (`192×192`, `512×512`, maskable `512×512`, and `apple-touch-icon.png`) from `frontend/static/icons/*.svg`, run:

```bash
cd frontend && node scripts/generate-icons.mjs
```

## Notes
* Front end communicated with backend over websocket.
* Item is identified by its name, case-insensitive.
* Goal: PWA, so has to support offline mode
* The work made offline should sync after getting back oline


### How to support item rename?
#### If the item is identified by its name 
This can be problematic when the item name is updated in offline mode.
It might be difficult to keep track of what item is what.
Unless we allow changing item name only when connected to the server,
and the change would be server-first (meaning that the local state is not updated until server doesn't confirm it)

Then, the clients that are offline, when getting online would receive the new name, update the name locally, 
and only then send updates made offline - already using the new name.

#### If the item is identified by id
It should be no problem, because we can still identify the item, no matter the name.

### How to add new item when offline?
The issue is with id, if two offline clients add new items, how to resolve it when they come online?
Ideally the client would already have an id.
#### Use unique ID for each item, generate it on the frontend.
What if two clients add the same item when offline? - The item will be duplicated.