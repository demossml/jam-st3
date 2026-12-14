# St3 self-host profile (local/team pilot)

```bash
cd deploy/self-host
cp ../../packages/api/.dev.vars.example ../../packages/api/.dev.vars
docker compose up
```

Open `http://localhost:8787`. The service builds the Vite app first, then the
Worker serves both `/api` and built assets. Persistent local Worker state is in
the `api-state` volume. Back up `packages/api/.wrangler` and the bridge SQLite
file before upgrades.

Production multi-node self-host with Postgres/object storage is a separate
deployment adapter and is not implemented by this pilot compose profile.
