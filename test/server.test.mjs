import test from "node:test";
import assert from "node:assert/strict";
import { parseTelemetry, TelemetryStore } from "../dist/domain.js";

function sample(overrides = {}) {
  return {
    meterId: " feeder-a-17 ",
    sequence: 1,
    observedAt: "2026-06-15T10:00:00Z",
    activePowerKw: -2.4,
    voltageV: 230.1,
    frequencyHz: 50.02,
    ...overrides,
  };
}

test("parses signed real-time power and normalizes meter identity and timestamp", () => {
  const parsed = parseTelemetry(sample());

  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.reading, {
      meterId: "FEEDER-A-17",
      sequence: 1,
      observedAt: "2026-06-15T10:00:00.000Z",
      activePowerKw: -2.4,
      voltageV: 230.1,
      frequencyHz: 50.02,
    });
  }
});

test("rejects out-of-range grid measurements and ambiguous timestamps", () => {
  const parsed = parseTelemetry(sample({
    observedAt: "2026-06-15T10:00:00",
    activePowerKw: 100_001,
    voltageV: 0,
    frequencyHz: 70,
  }));

  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.deepEqual(parsed.errors, [
      "observedAt must be an ISO 8601 timestamp with a timezone",
      "activePowerKw must be finite and between -100000 and 100000 kW",
      "voltageV must be finite and greater than 0 and no more than 1000 V",
      "frequencyHz must be finite and between 45 and 65 Hz",
    ]);
  }
});

test("enforces increasing per-meter sequence and returns latest observations", () => {
  const store = new TelemetryStore();
  const first = parseTelemetry(sample());
  const second = parseTelemetry(sample({ sequence: 2, observedAt: "2026-06-15T10:00:05Z" }));
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (!first.ok || !second.ok) return;

  assert.equal(store.ingest(first.reading), "accepted");
  assert.equal(store.ingest(first.reading), "sequence_conflict");
  assert.equal(store.ingest({ ...first.reading, sequence: 0 }), "out_of_order");
  assert.equal(store.ingest(second.reading), "accepted");
  assert.equal(store.latest("feeder-a-17")?.sequence, 2);
  assert.deepEqual(store.list({ meterId: "FEEDER-A-17", limit: 1 }), [second.reading]);
});

test("retains only the most recent hundred readings for a meter", () => {
  const store = new TelemetryStore();
  for (let sequence = 0; sequence < 101; sequence += 1) {
    const observedAt = new Date(Date.parse("2026-06-15T10:00:00Z") + sequence * 1000).toISOString();
    const parsed = parseTelemetry(sample({ sequence, observedAt }));
    assert.equal(parsed.ok, true);
    if (parsed.ok) assert.equal(store.ingest(parsed.reading), "accepted");
  }

  const readings = store.list({ meterId: "FEEDER-A-17", limit: 100 });
  assert.equal(readings.length, 100);
  assert.equal(readings.some(({ sequence }) => sequence === 0), false);
  assert.equal(readings[0].sequence, 100);
});
