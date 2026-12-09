export interface TelemetryReading {
  meterId: string;
  sequence: number;
  observedAt: string;
  activePowerKw: number;
  voltageV: number;
  frequencyHz: number;
}

export type ParseResult =
  | { ok: true; reading: TelemetryReading }
  | { ok: false; errors: string[] };

export type IngestResult = "accepted" | "sequence_conflict" | "out_of_order" | "meter_capacity";

const maximumMeters = 2_000;
const readingsPerMeter = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeTimestamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(value);
  if (!parts) return null;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, offsetHourText, offsetMinuteText] = parts;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (
    month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1] ||
    hour > 23 || minute > 59 || second > 59 ||
    (offsetHourText !== undefined && (Number(offsetHourText) > 23 || Number(offsetMinuteText) > 59))
  ) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

export function parseTelemetry(input: unknown): ParseResult {
  if (!isRecord(input)) return { ok: false, errors: ["body must be a JSON object"] };

  const errors: string[] = [];
  const meterId = typeof input.meterId === "string" ? input.meterId.trim().toUpperCase() : "";
  if (!meterId || meterId.length > 64) errors.push("meterId must contain 1 to 64 characters");

  const sequence = input.sequence;
  if (typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence < 0) {
    errors.push("sequence must be a non-negative safe integer");
  }

  const observedAt = normalizeTimestamp(input.observedAt);
  if (!observedAt) errors.push("observedAt must be an ISO 8601 timestamp with a timezone");

  const activePowerKw = input.activePowerKw;
  if (typeof activePowerKw !== "number" || !Number.isFinite(activePowerKw) || Math.abs(activePowerKw) > 100_000) {
    errors.push("activePowerKw must be finite and between -100000 and 100000 kW");
  }

  const voltageV = input.voltageV;
  if (typeof voltageV !== "number" || !Number.isFinite(voltageV) || voltageV <= 0 || voltageV > 1_000) {
    errors.push("voltageV must be finite and greater than 0 and no more than 1000 V");
  }

  const frequencyHz = input.frequencyHz;
  if (typeof frequencyHz !== "number" || !Number.isFinite(frequencyHz) || frequencyHz < 45 || frequencyHz > 65) {
    errors.push("frequencyHz must be finite and between 45 and 65 Hz");
  }

  if (
    errors.length > 0 ||
    typeof sequence !== "number" ||
    typeof activePowerKw !== "number" ||
    typeof voltageV !== "number" ||
    typeof frequencyHz !== "number" ||
    !observedAt
  ) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    reading: { meterId, sequence, observedAt, activePowerKw, voltageV, frequencyHz },
  };
}

export class TelemetryStore {
  private readonly byMeter = new Map<string, TelemetryReading[]>();

  ingest(reading: TelemetryReading): IngestResult {
    const history = this.byMeter.get(reading.meterId);
    if (!history && this.byMeter.size >= maximumMeters) return "meter_capacity";
    if (history?.some((existing) => existing.sequence === reading.sequence)) return "sequence_conflict";
    if (history && reading.sequence <= history[history.length - 1].sequence) return "out_of_order";

    const meterReadings = history ?? [];
    meterReadings.push(reading);
    if (meterReadings.length > readingsPerMeter) meterReadings.shift();
    this.byMeter.set(reading.meterId, meterReadings);
    return "accepted";
  }

  latest(meterId: string): TelemetryReading | null {
    const history = this.byMeter.get(meterId.trim().toUpperCase());
    return history?.[history.length - 1] ?? null;
  }

  list(options: { meterId?: string; since?: string; limit: number }): TelemetryReading[] {
    const normalizedMeter = options.meterId?.trim().toUpperCase();
    const sinceTimestamp = options.since ? Date.parse(options.since) : undefined;
    return [...this.byMeter.entries()]
      .filter(([meterId]) => !normalizedMeter || meterId === normalizedMeter)
      .flatMap(([, history]) => history)
      .filter((reading) => sinceTimestamp === undefined || Date.parse(reading.observedAt) >= sinceTimestamp)
      .sort((left, right) =>
        right.observedAt.localeCompare(left.observedAt) ||
        left.meterId.localeCompare(right.meterId) ||
        right.sequence - left.sequence,
      )
      .slice(0, options.limit);
  }
}
