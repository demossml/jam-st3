# St3 self-host profile (local/team pilot)

This profile is for local/team pilot deployments. It runs the Worker API in
local workerd/Miniflare mode and the Vite preview app.

```bash
cd deploy/self-host
cp ../../packages/api/.dev.vars.example ../../packages/api/.dev.vars
docker compose up --build
```

Open `http://localhost:5173`. Persistent local API state is kept in the
`api-state` volume. Back up `packages/api/.wrangler` and the bridge SQLite file
before upgrades.

Production self-host with multi-node Postgres/object storage is a separate
deployment adapter and is not implemented by this pilot compose profile.
