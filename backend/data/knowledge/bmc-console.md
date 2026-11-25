# BMC KVM / SOL / web console

In-browser HTML5 KVM, serial-over-LAN, and the BMC web UI for a compute tray,
ported from L12. The operator never talks to a `10.10.x` BMC IP; the browser
only sees the Argus API.

## Why a hop

`l12cm-backend` is on the compose bridge (`l12cm_net`) and cannot reach rack
BMC addresses. The head node can. The backend opens an SSH hop to the head
node (`BMC_HOP_HOST`, default `host.docker.internal`) and pipes HTTPS +
WebSocket to BMC port 443 through a userspace TCP helper on the hop (so
`sshd` does not need `AllowTcpForwarding` into the BMC network). Helper
scripts are written to `/tmp/argus-bmc-*.py` on the hop at connect time.

## Operator flow

1. Open a compute node page. The header has **SOL**, **KVM**, **BMC**, and
   **Hop**. The rack page's compute node table also has a **Console** column
   with SOL / KVM / BMC icons per tray; both open the console in an in-app
   window with zoom and a clipboard panel. KVM paste types the text in as keystrokes.
2. **Hop** SSH-connects the backend container to the head node. Password empty
   uses `BMC_HOP_KEY_PATH` or `COMPUTE_SSH_KEY_PATH`. Opening a console tries
   this automatically.
3. **KVM** / **SOL** / **BMC** `POST /api/nodes/{bmc_mac}/kvm?view=kvm|sol|bmc`,
   then loads an iframe at `/api/kvm/{token}/?view=…`. The proxy logs into the
   NVIDIA / OpenBMC HTML5 UI with the tray's `bmc_username` / `bmc_password`
   (falling back to `L11_BMC_USER` / `L11_BMC_PWD`) and rewrites cookies,
   fetch, XHR, history, and WebSocket so the session stays under the Argus
   prefix. If the BMC's own login form does not complete, the injected script
   falls back to a Redfish session (`POST /redfish/v1/SessionService/Sessions`)
   and the proxy captures that `X-Auth-Token` for later requests.

Hop not connected returns **409** (not 401), both from the JSON endpoints and
from the `/api/kvm/{token}` proxy, so the SPA login interceptor does not treat
it as a JWT expiry. An unknown or expired session token returns **410**.

## Hop lifecycle

- The last login that connected (including a password typed into the Hop
  dialog) is remembered in memory. When the SSH transport drops, the next
  console request reconnects with it. A failed reconnect blocks further
  automatic attempts for 60 s; an explicit **Connect** in the Hop dialog
  ignores that cooldown.
- `DELETE /api/console/hop` drops the hop and forgets the remembered login.
- At most 6 hop commands run at once (each is an SSH channel, and `sshd`'s
  `MaxSessions` defaults to 10).

## Console sessions

Sessions live in backend memory and hold the BMC password, so they are not
kept forever: a session idle for 4 h is dropped, at most 64 are kept (oldest
dropped first), and a tray's hop tunnel is closed once no session uses it.
Restarting the backend drops every session; the operator reopens the console.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/console/hop` | hop status |
| POST | `/api/console/hop` | connect (`host`, `username`, `password` optional); an empty body reconnects with the remembered login |
| DELETE | `/api/console/hop` | drop the hop and forget its login |
| POST | `/api/nodes/{bmc_mac}/kvm?view=` | start a proxied session; returns `path`, `view`, `url`, and the tray's `bmc_user`/`bmc_password`/`os_user`/`os_password` for the console header (operator-only, `require_usr`) |
| * | `/api/kvm/{token}/…` | HTTP + WebSocket reverse proxy to that BMC |

Hop and session-create require `require_usr`. The `/api/kvm/{token}` tree is
unauthenticated on purpose: the URL token is the capability, and the iframe
cannot attach the JWT.

## Config

In `env/backend.env` (override in `env/backend.local.env`):

- `BMC_HOP_HOST` — default `host.docker.internal`
- `BMC_HOP_USER` — default `root`
- `BMC_HOP_KEY_PATH` — optional; defaults to `COMPUTE_SSH_KEY_PATH`
- `BMC_HOP_PASSWORD` — optional password instead of the key

The head node's `sshd` must accept that user from the docker bridge (or
whatever `BMC_HOP_HOST` resolves to).
