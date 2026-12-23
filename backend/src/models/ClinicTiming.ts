import mongoose, { Schema, type Document } from "mongoose";
import { connectMongoDb, getMongoDb, isMongoConnected } from "../lib/mongodb.js";

export type DayOfWeekName =
  | "Monday"
  | "Tuesday"
  | "Wednesday"
  | "Thursday"
  | "Friday"
  | "Saturday"
  | "Sunday";

export interface IClinicTiming {
  therapistName?: string; // "CLINIC_DEFAULT" or therapist name
  dayOfWeek: DayOfWeekName;
  dayIndex: number; // 0 = Sun, 1 = Mon, ..., 6 = Sat
  isOpen: boolean;
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
  lunchStart: string | null;
  lunchEnd: string | null;
}

export interface IClinicTimingDoc extends Omit<IClinicTiming, "_id">, Document {
  updatedAt?: Date;
}

export const CLINIC_DEFAULT_KEY = "CLINIC_DEFAULT";

export const DEFAULT_CLINIC_TIMINGS: IClinicTiming[] = [
  { therapistName: CLINIC_DEFAULT_KEY, dayOfWeek: "Monday", dayIndex: 1, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { therapistName: CLINIC_DEFAULT_KEY, dayOfWeek: "Tuesday", dayIndex: 2, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { therapistName: CLINIC_DEFAULT_KEY, dayOfWeek: "Wednesday", dayIndex: 3, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { therapistName: CLINIC_DEFAULT_KEY, dayOfWeek: "Thursday", dayIndex: 4, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { therapistName: CLINIC_DEFAULT_KEY, dayOfWeek: "Friday", dayIndex: 5, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { therapistName: CLINIC_DEFAULT_KEY, dayOfWeek: "Saturday", dayIndex: 6, isOpen: true, startTime: "10:00", endTime: "15:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { therapistName: CLINIC_DEFAULT_KEY, dayOfWeek: "Sunday", dayIndex: 0, isOpen: false, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
];

const ClinicTimingSchema = new Schema<IClinicTimingDoc>(
  {
    therapistName: { type: String, required: true, default: CLINIC_DEFAULT_KEY },
    dayOfWeek: {
      type: String,
      required: true,
      enum: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    },
    dayIndex: { type: Number, required: true },
    isOpen: { type: Boolean, required: true, default: true },
    startTime: { type: String, required: true, default: "10:00" },
    endTime: { type: String, required: true, default: "17:00" },
    slotDurationMinutes: { type: Number, required: true, default: 45 },
    lunchStart: { type: String, default: "13:00" },
    lunchEnd: { type: String, default: "13:30" },
  },
  { timestamps: true, collection: "clinictimings" }
);

ClinicTimingSchema.index({ therapistName: 1, dayOfWeek: 1 }, { unique: true });

export const ClinicTimingModel =
  mongoose.models.ClinicTiming ||
  mongoose.model<IClinicTimingDoc>("ClinicTiming", ClinicTimingSchema);

const DAY_ORDER: DayOfWeekName[] = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

function sortByWeekOrder(rows: IClinicTiming[]): IClinicTiming[] {
  return [...rows].sort(
    (a, b) => DAY_ORDER.indexOf(a.dayOfWeek) - DAY_ORDER.indexOf(b.dayOfWeek)
  );
}

export function normalizeTimingKey(rawName?: string): string {
  const s = String(rawName || "").trim();
  if (!s || s === CLINIC_DEFAULT_KEY) return CLINIC_DEFAULT_KEY;
  const cleaned = s.toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
  if (cleaned.includes("nikki")) return "nikki";
  if (cleaned.includes("harsimran")) return "harsimran";
  return cleaned;
}

export function getDefaultTimingsForTherapist(therapistName: string): IClinicTiming[] {
  const key = normalizeTimingKey(therapistName);
  if (key === CLINIC_DEFAULT_KEY) return DEFAULT_CLINIC_TIMINGS;

  const makeRow = (
    dayOfWeek: DayOfWeekName,
    dayIndex: number,
    isOpen: boolean,
    startTime = "10:00",
    endTime = "17:00",
    lunchStart: string | null = "13:00",
    lunchEnd: string | null = "13:30",
    slotDurationMinutes = 45
  ): IClinicTiming => ({
    therapistName: key,
    dayOfWeek,
    dayIndex,
    isOpen,
    startTime,
    endTime,
    slotDurationMinutes,
    lunchStart,
    lunchEnd,
  });

  if (key.includes("sakshi")) {
    return [
      makeRow("Monday", 1, true, "10:00", "13:00", null, null),
      makeRow("Tuesday", 2, false, "10:00", "13:00", null, null),
      makeRow("Wednesday", 3, true, "10:00", "13:00", null, null),
      makeRow("Thursday", 4, false, "10:00", "13:00", null, null),
      makeRow("Friday", 5, true, "10:00", "13:00", null, null),
      makeRow("Saturday", 6, false, "10:00", "13:00", null, null),
      makeRow("Sunday", 0, false, "10:00", "13:00", null, null),
    ];
  }
  if (key.includes("atal")) {
    return [
      makeRow("Monday", 1, true, "10:00", "18:00"),
      makeRow("Tuesday", 2, true, "10:00", "18:00"),
      makeRow("Wednesday", 3, true, "10:00", "15:45"),
      makeRow("Thursday", 4, true, "10:00", "18:00"),
      makeRow("Friday", 5, true, "10:00", "18:00"),
      makeRow("Saturday", 6, true, "10:00", "16:30"),
      makeRow("Sunday", 0, false, "10:00", "17:00"),
    ];
  }
  if (key.includes("tanu")) {
    return [
      makeRow("Monday", 1, true, "11:00", "17:00"),
      makeRow("Tuesday", 2, true, "11:00", "17:00"),
      makeRow("Wednesday", 3, true, "11:00", "17:00"),
      makeRow("Thursday", 4, true, "11:00", "17:00"),
      makeRow("Friday", 5, true, "11:00", "17:00"),
      makeRow("Saturday", 6, false, "11:00", "15:00"),
      makeRow("Sunday", 0, false, "11:00", "17:00"),
    ];
  }
  if (key.includes("harsimran")) {
    return [
      makeRow("Monday", 1, false, "11:30", "16:00", null, null),
      makeRow("Tuesday", 2, false, "11:30", "16:00", null, null),
      makeRow("Wednesday", 3, false, "11:30", "16:00", null, null),
      makeRow("Thursday", 4, false, "11:30", "16:00", null, null),
      makeRow("Friday", 5, false, "11:30", "16:00", null, null),
      makeRow("Saturday", 6, true, "11:30", "16:00", null, null),
      makeRow("Sunday", 0, false, "11:30", "16:00", null, null),
    ];
  }
  if (key.includes("durgesh")) {
    return [
      makeRow("Monday", 1, true, "11:30", "17:30"),
      makeRow("Tuesday", 2, true, "11:30", "17:30"),
      makeRow("Wednesday", 3, true, "11:30", "17:30"),
      makeRow("Thursday", 4, true, "11:30", "17:30"),
      makeRow("Friday", 5, true, "11:30", "17:30"),
      makeRow("Saturday", 6, false, "11:30", "15:00"),
      makeRow("Sunday", 0, false, "11:30", "17:30"),
    ];
  }
  if (key.includes("divya")) {
    return [
      makeRow("Monday", 1, true, "10:00", "18:00"),
      makeRow("Tuesday", 2, true, "10:00", "18:00"),
      makeRow("Wednesday", 3, true, "10:00", "18:00"),
      makeRow("Thursday", 4, true, "10:00", "18:00"),
      makeRow("Friday", 5, true, "10:00", "18:00"),
      makeRow("Saturday", 6, true, "10:00", "15:00"),
      makeRow("Sunday", 0, false, "10:00", "18:00"),
    ];
  }
  if (key.includes("nikki")) {
    return [
      makeRow("Monday", 1, true, "10:00", "17:15"),
      makeRow("Tuesday", 2, true, "10:00", "17:15"),
      makeRow("Wednesday", 3, true, "10:00", "17:15"),
      makeRow("Thursday", 4, true, "10:00", "17:15"),
      makeRow("Friday", 5, true, "10:00", "17:15"),
      makeRow("Saturday", 6, true, "10:00", "15:00"),
      makeRow("Sunday", 0, false, "10:00", "17:15"),
    ];
  }
  if (key.includes("sonia") || key.includes("shobha") || key.includes("sobha") || key.includes("ranjana")) {
    return [
      makeRow("Monday", 1, true, "10:00", "16:30"),
      makeRow("Tuesday", 2, true, "10:00", "16:30"),
      makeRow("Wednesday", 3, true, "10:00", "16:30"),
      makeRow("Thursday", 4, true, "10:00", "16:30"),
      makeRow("Friday", 5, true, "10:00", "16:30"),
      makeRow("Saturday", 6, true, "10:00", "15:00"),
      makeRow("Sunday", 0, false, "10:00", "16:30"),
    ];
  }

  return DEFAULT_CLINIC_TIMINGS.map((d) => ({ ...d, therapistName: key }));
}

/**
 * Loads all 7 day-wise timings for Clinic Default or a specific therapist.
 */
export async function getAllClinicTimings(therapistName?: string): Promise<IClinicTiming[]> {
  const key = normalizeTimingKey(therapistName);
  const fallback = getDefaultTimingsForTherapist(key);

  try {
    if (mongoose.connection.readyState !== 1 && !isMongoConnected()) {
      await connectMongoDb();
    }

    const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
    if (!db) return fallback;

    const col = db.collection("clinictimings");
    const query =
      key === CLINIC_DEFAULT_KEY
        ? { $or: [{ therapistName: CLINIC_DEFAULT_KEY }, { therapistName: { $exists: false } }] }
        : { therapistName: key };

    let docs = await col.find(query).toArray();

    if (!docs || docs.length === 0) {
      if (key === CLINIC_DEFAULT_KEY) {
        const now = new Date();
        await col.insertMany(
          DEFAULT_CLINIC_TIMINGS.map((d) => ({ ...d, createdAt: now, updatedAt: now }))
        );
      }
      return fallback;
    }

    const mapped: IClinicTiming[] = docs.map((d: any) => ({
      therapistName: d.therapistName || CLINIC_DEFAULT_KEY,
      dayOfWeek: d.dayOfWeek,
      dayIndex: d.dayIndex,
      isOpen: Boolean(d.isOpen),
      startTime: String(d.startTime || "10:00"),
      endTime: String(d.endTime || "17:00"),
      slotDurationMinutes: Number(d.slotDurationMinutes) || 45,
      lunchStart: d.lunchStart ?? null,
      lunchEnd: d.lunchEnd ?? null,
    }));

    // Fill any missing days from fallback
    const existingDays = new Set(mapped.map((m) => m.dayOfWeek));
    for (const def of fallback) {
      if (!existingDays.has(def.dayOfWeek)) mapped.push(def);
    }

    return sortByWeekOrder(mapped);
  } catch (err: any) {
    console.warn("[ClinicTiming] Fallback to default timings:", err?.message);
    return fallback;
  }
}

/**
 * Returns the configured clinic default timing for a specific YYYY-MM-DD date.
 */
export async function getClinicTimingForDate(date: string): Promise<IClinicTiming> {
  const [yr, mo, dy] = date.split("-").map(Number);
  const dayIndex = new Date(yr, mo - 1, dy).getDay();
  const all = await getAllClinicTimings(CLINIC_DEFAULT_KEY);
  return (
    all.find((t) => t.dayIndex === dayIndex) ||
    DEFAULT_CLINIC_TIMINGS.find((t) => t.dayIndex === dayIndex) ||
    DEFAULT_CLINIC_TIMINGS[0]
  );
}

/**
 * Returns a therapist's explicitly saved custom day-wise timing for a YYYY-MM-DD date (or null if not customized).
 */
export async function getCustomTherapistTimingForDate(
  therapistName: string,
  date: string
): Promise<IClinicTiming | null> {
  const key = normalizeTimingKey(therapistName);
  if (!key || key === CLINIC_DEFAULT_KEY) return null;

  try {
    if (mongoose.connection.readyState !== 1 && !isMongoConnected()) {
      await connectMongoDb();
    }
    const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
    if (!db) return null;

    const [yr, mo, dy] = date.split("-").map(Number);
    const dayIndex = new Date(yr, mo - 1, dy).getDay();
    const doc = await db.collection("clinictimings").findOne({ therapistName: key, dayIndex });
    if (!doc) return null;

    return {
      therapistName: key,
      dayOfWeek: doc.dayOfWeek,
      dayIndex: doc.dayIndex,
      isOpen: Boolean(doc.isOpen),
      startTime: String(doc.startTime || "10:00"),
      endTime: String(doc.endTime || "17:00"),
      slotDurationMinutes: Number(doc.slotDurationMinutes) || 45,
      lunchStart: doc.lunchStart ?? null,
      lunchEnd: doc.lunchEnd ?? null,
    };
  } catch {
    return null;
  }
}
