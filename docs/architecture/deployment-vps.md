# Deploying to a VPS (prepared, **not deployed**)

Decision: nothing is deployed until the user asks. Everything here was exercised locally with Docker.

## Topology
```
phone / desktop ──HTTPS──▶ Caddy (80/443, auto TLS) ──▶ server:8787 (loopback only) ── SQLite + files volumes
                                                         ▲
                       runner (VPS, Linux, Claude Code) ─┘ pull-based over the same HTTPS URL
                       runner (Mac)  ───────────────────────┘
```
Runners only make *outbound* HTTPS requests, so they work behind NAT and survive server restarts (retry loop, verified).

## Steps
1. DNS A record → VPS. In `.env`: `POS_DOMAIN=pos.example.com`, strong `API_TOKEN`, `RUNNER_TOKEN`, optional `MCP_TOKEN`.
2. `docker compose -f docker-compose.yml -f docker-compose.vps.yml up -d --build` — Caddy obtains a certificate; the API port is bound to 127.0.0.1 only.
3. Mint one token per runner: `POST /api/runner-tokens {"name":"vps-1"}` (client token). The plaintext is returned **once**; only its sha256 is stored. Set it as `RUNNER_TOKEN` on that runner and `SERVER_URL` to the HTTPS address. Revoke with `POST /api/runner-tokens/:id/revoke`. Audit log shows `runner:<name>` / `worker:<name>`.
4. Hardening still to do once a real VPS exists: remove the shared `RUNNER_TOKEN` (it still works as a fallback), firewall to 22/80/443, SSH keys only, unattended upgrades, rate limiting at Caddy.
5. Claude Code login on the VPS runner: `docker compose run --rm -it runner claude auth login` (subscription, official flow).

## Backups
```bash
docker compose exec server pnpm -s backup /data/backups/$(date +%F)     # SQLite online backup + files + sha256 manifest
docker compose exec server pnpm -s backup:verify /data/backups/<dir>
# restore (server stopped): DATA_DIR=<data dir> pnpm --filter @pos/server restore <backup dir>   — old data is moved aside, never deleted
```
Copy backups off the machine yourself (rsync/rclone); there is no built-in off-site upload and no scheduler yet.

## Not done
No real VPS run; no off-site backup; no automatic backup schedule; shared runner token not removable yet; no rate limiting / lockout on bad tokens.
