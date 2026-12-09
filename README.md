# ECO Energy Realtime API

A typed HTTP service for ingesting and querying near-real-time meter telemetry. It accepts signed active power (so export remains distinguishable from import), voltage, frequency, meter identity, observation time, and a per-meter sequence number. The bounded in-memory store supports latest-reading lookups and time-filtered feeds. Example data is synthetic; this project is not connected to a live grid.

## Run locally

Requires Node.js 22 or later.

```powershell
npm ci
npm run check
npm test
npm start
```

By default the service listens on `http://127.0.0.1:4173`; set `PORT` to change it.

## API

- `GET /health` — service health.
- `POST /v1/telemetry` — validate and ingest one telemetry observation.
- `GET /v1/telemetry?meterId=FEEDER-A-17&since=2026-06-15T10:00:00Z&limit=50` — return newest matching observations first. `meterId` and `since` are optional; `limit` is 1–100 and defaults to 50.
- `GET /v1/meters/FEEDER-A-17/latest` — latest accepted observation for one meter.

Example request:

```json
{
  "meterId": "feeder-a-17",
  "sequence": 4821,
  "observedAt": "2026-06-15T10:04:05Z",
  "activePowerKw": -2.4,
  "voltageV": 230.1,
  "frequencyHz": 50.02
}
```

```powershell
curl.exe -X POST http://127.0.0.1:4173/v1/telemetry -H "Content-Type: application/json" --data-binary "@telemetry.json"
```

Meter IDs are trimmed and uppercased. Timestamps must include an ISO 8601 timezone. Active power is signed and bounded to ±100,000 kW; voltage must be above 0 and no greater than 1,000 V; frequency must be 45–65 Hz. Per-meter sequence numbers must increase, making duplicate submissions return `409` rather than silently overwrite data.

The in-memory store retains the latest 100 readings per meter and supports up to 2,000 meters; data is lost when the process restarts. Deployments requiring durable history, authentication, or utility-specific electrical limits should add those controls for their environment.

## Project checks

```powershell
npm run check
npm test
npm run build
```

The strict TypeScript compiler provides type-check/build checks. There is no separate linter configured in this repository.
