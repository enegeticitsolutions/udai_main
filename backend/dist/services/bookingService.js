/**
 * bookingService.ts
 *
 * Core logic for the UDAI appointment booking system.
 *
 * Slot rules:
 *  - Duration: 45 minutes
 *  - Working hours: driven by therapist day-wise clinical shifts
 *  - Lunch break: 13:00 - 13:30 strictly excluded
 *  - Sunday: Clinic completely CLOSED for all
 *  - Global clinician slot locking across all departments
 *
 * Booking collection: `appointments` / `webhookmessages`
 * Leave collection:   `therapistUnavailability`
 * Dynamic unavail:    `availabilities`
 */
import { TherapistModel } from "../models/Therapist.js";
import { TherapistUnavailability } from "../models/TherapistUnavailability.js";
import { AvailabilityModel } from "../models/Availability.js";
import { getClinicTimingForDate, getCustomTherapistTimingForDate } from "../models/ClinicTiming.js";
import { getClinicHolidayForDate } from "../models/ClinicHoliday.js";
import { connectMongoDb, getMongoDb, isMongoConnected } from "../lib/mongodb.js";
import mongoose from "mongoose";
// ── Dynamic Availability Helper ──────────────────────────────────────────────
export async function getUnavailableTherapists(date) {
    try {
        let records = [];
        if (mongoose.connection.readyState === 1) {
            records = await AvailabilityModel.find({ date, isAvailable: false }).lean();
        }
        else {
            await connectMongoDb();
            const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
            if (db) {
                records = await db.collection("availabilities").find({ date, isAvailable: false }).toArray();
            }
        }
        return records.map((r) => String(r.therapistName ?? ""));
    }
    catch (err) {
        console.warn("[getUnavailableTherapists] Error reading availabilities:", err.message);
        return [];
    }
}
export function isTherapistUnavailable(name, unavailableNames) {
    if (!unavailableNames || unavailableNames.length === 0)
        return false;
    const n = name.toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
    return unavailableNames.some((un) => {
        const unNorm = un.toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
        return n === unNorm || n.includes(unNorm) || unNorm.includes(n);
    });
}
export async function getSpecialAvailableTherapists(date) {
    try {
        let records = [];
        if (mongoose.connection.readyState === 1) {
            records = await AvailabilityModel.find({ date, isAvailable: true }).lean();
        }
        else {
            await connectMongoDb();
            const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
            if (db) {
                records = await db.collection("availabilities").find({ date, isAvailable: true }).toArray();
            }
        }
        return records.map((r) => String(r.therapistName ?? ""));
    }
    catch (err) {
        console.warn("[getSpecialAvailableTherapists] Error reading availabilities:", err.message);
        return [];
    }
}
export function isTherapistSpecialAvailable(name, specialNames) {
    if (!specialNames || specialNames.length === 0)
        return false;
    const n = name.toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
    return specialNames.some((sn) => {
        const snNorm = sn.toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
        return n === snNorm || n.includes(snNorm) || snNorm.includes(n);
    });
}
async function getTherapistLeaves(therapistIds, date) {
    if (!therapistIds || therapistIds.length === 0)
        return [];
    try {
        if (mongoose.connection.readyState === 1) {
            return await TherapistUnavailability.find({
                therapistId: { $in: therapistIds },
                date,
            }).lean();
        }
        const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
        if (db) {
            return await db.collection("therapistunavailabilities").find({
                therapistId: { $in: therapistIds },
                date,
            }).toArray();
        }
        return [];
    }
    catch (err) {
        console.warn("[getTherapistLeaves] Error loading leaves:", err.message);
        return [];
    }
}
// ── Constants ────────────────────────────────────────────────────────────────
export const SLOT_DURATION_MINUTES = 45;
// ── Department Normalization ─────────────────────────────────────────────────
/**
 * Normalizes input department name to one of the public bookable departments.
 * Canonical name: "Child and Parental Counselling".
 * Aliases mapped:
 * - "Counselling" -> "Child and Parental Counselling"
 * - "counselling" -> "Child and Parental Counselling"
 * - "counseling" -> "Child and Parental Counselling"
 * - "parental counselling" -> "Child and Parental Counselling"
 * - "child counselling" -> "Child and Parental Counselling"
 * If incoming department is empty, whitespace, or invalid (e.g., user concern like "Disturb"):
 * - Do NOT use concern as the department.
 * - Fallback default MUST be "Child and Parental Counselling".
 */
export function normalizeDepartment(dept) {
    const d = String(dept ?? "").trim();
    if (!d)
        return "Child and Parental Counselling";
    if (/counsel|consult|home\s*prog|parental/i.test(d))
        return "Child and Parental Counselling";
    if (/^(ot|occupational(\s*therapy)?)$/i.test(d) || /occupational/i.test(d))
        return "Occupational Therapy";
    if (/speech/i.test(d))
        return "Speech Therapy";
    if (/physio/i.test(d))
        return "Physiotherapy";
    if (/special.*ed/i.test(d) || /special/i.test(d))
        return "Special Education";
    if (/physical.*th/i.test(d) || /physical/i.test(d))
        return "Physical Therapy";
    if (/academic|remedial/i.test(d))
        return "Academic Support";
    // Known roster departments
    const validDepartments = [
        "Child and Parental Counselling",
        "Counselling",
        "Occupational Therapy",
        "OT",
        "Speech Therapy",
        "Physiotherapy",
        "Special Education",
        "Special Educator",
        "Physical Therapy",
        "Academic Support",
    ];
    const exact = validDepartments.find((v) => v.toLowerCase() === d.toLowerCase());
    if (exact) {
        if (exact === "Counselling" || exact.toLowerCase().includes("counsel"))
            return "Child and Parental Counselling";
        if (exact === "OT" || exact.toLowerCase().includes("occupational"))
            return "Occupational Therapy";
        return exact === "Special Educator" ? "Special Education" : exact;
    }
    // Fallback default for unknown/invalid input (like "Disturb", "Hyperactive", etc.)
    return "Child and Parental Counselling";
}
/**
 * Clinical Roster by Department:
 * - Child and Parental Counselling / Counselling: ["Ms. Tanu Rajput", "Ms. Harsimran", "Ms. Sonia"]
 * - Occupational Therapy / OT: ["Ms. Nikki", "Ms. Harsimran"]
 * - Physiotherapy: ["Ms. Divya"]
 * - Special Educator / Special Education: ["Ms. Sonia", "Ms. Shobha", "Ms. Ranjana"]
 * - Speech Therapy: ["Ms. Sakshi", "Mr. Atal"]
 * - Physical Therapy: ["Mr. Durgesh"]
 * - Academic Support / Remedial and Academics Support: ["Ms. Sonia", "Ms. Shobha"]
 */
export const CLINIC_ROSTER_BY_DEPARTMENT = {
    "Child and Parental Counselling": [
        { name: "Ms Tanu Rajput", role: "Psychological Counsellor" },
        { name: "Ms Harsimran", role: "Counsellor" },
        { name: "Ms Sonia", role: "Counsellor" },
    ],
    "Counselling": [
        { name: "Ms Tanu Rajput", role: "Psychological Counsellor" },
        { name: "Ms Harsimran", role: "Counsellor" },
        { name: "Ms Sonia", role: "Counsellor" },
    ],
    "Occupational Therapy": [
        { name: "Ms Harsimran Kaur", role: "Occupational Therapist" },
        { name: "Ms Nikki", role: "Occupational Therapist" },
    ],
    "OT": [
        { name: "Ms Harsimran Kaur", role: "Occupational Therapist" },
        { name: "Ms Nikki", role: "Occupational Therapist" },
    ],
    "Physiotherapy": [
        { name: "Ms. Divya", role: "Physiotherapist" },
    ],
    "Special Educator": [
        { name: "Ms Sonia", role: "Special Educator" },
        { name: "Ms Shobha", role: "Special Educator" },
        { name: "Ms Ranjana", role: "Special Educator" },
    ],
    "Special Education": [
        { name: "Ms Sonia", role: "Special Educator" },
        { name: "Ms Shobha", role: "Special Educator" },
        { name: "Ms Ranjana", role: "Special Educator" },
    ],
    "Speech Therapy": [
        { name: "Ms Sakshi", role: "Speech Therapist" },
        { name: "Mr Atal", role: "Speech Therapist" },
    ],
    "Physical Therapy": [
        { name: "Mr Durgesh", role: "Physical Therapist" },
    ],
    "Academic Support": [
        { name: "Ms Sonia", role: "Academic Support Specialist" },
        { name: "Ms Shobha", role: "Academic Support Specialist" },
    ],
};
// ── Helpers ──────────────────────────────────────────────────────────────────
/** Convert "HH:MM" to total minutes since midnight */
export function toMinutes(time) {
    const [h, m] = time.split(":").map(Number);
    return h * 60 + m;
}
/** Convert total minutes since midnight back to "HH:MM" */
export function fromMinutes(mins) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
/** Format "HH:MM" → "9:00 AM" style label */
export function formatLabel(time) {
    const [hourStr, minStr] = time.split(":");
    const hour = Number(hourStr);
    const min = Number(minStr);
    const suffix = hour >= 12 ? "PM" : "AM";
    const displayHour = hour % 12 === 0 ? 12 : hour % 12;
    return `${displayHour}:${String(min).padStart(2, "0")} ${suffix}`;
}
/**
 * Returns the exact clinical shift for a therapist on a given calendar date (YYYY-MM-DD).
 *
 * Rules:
 * - Sunday: Clinic completely CLOSED for all.
 * - Ms. Tanu Rajput: Mon-Fri 11:00-17:00 (Lunch: 13:00-13:30). Saturday: OFF.
 * - Ms. Harsimran: Saturday ONLY 11:30-16:00 (No lunch break). Mon-Fri: OFF.
 * - Ms. Nikki: Mon-Fri 10:00-17:15 (Lunch: 13:00-13:30). Saturday: 10:00-15:00 (Lunch: 13:00-13:30).
 * - Ms. Divya: Mon-Fri 10:00-18:00 (Lunch: 13:00-13:30). Saturday: 10:00-15:00 (Lunch: 13:00-13:30).
 * - Ms. Sonia, Ms. Shobha, Ms. Ranjana: Mon-Fri 09:30-16:30 (Lunch: 13:00-13:30). Saturday: 10:00-15:00 (Lunch: 13:00-13:30).
 * - Ms. Sakshi: Monday, Wednesday, Friday ONLY 10:00-13:00 (No lunch). Tue, Thu, Sat: OFF.
 * - Mr. Atal:
 *   * Mon, Tue, Thu, Fri: 10:00-18:00 (Lunch: 13:00-13:30)
 *   * Wednesday: 10:00-15:45 (Lunch: 13:00-13:30)
 *   * 2nd & 4th Saturday: 10:00-16:30 (Lunch: 13:00-13:30)
 *   * 1st, 3rd, 5th Saturday: OFF
 * - Mr. Durgesh: Mon-Fri 11:30-17:30 (Lunch: 13:00-13:30). Saturday: OFF.
 */
export function getTherapistShiftForDate(therapistName, date, isSpecialWorkingOverride = false, therapistDoc) {
    const [yr, mo, dy] = date.split("-").map(Number);
    const dateObj = new Date(yr, mo - 1, dy);
    const dayOfWeek = dateObj.getDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
    const dayOfMonth = dateObj.getDate();
    const name = String(therapistName || "").toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
    // Dynamic DB shift settings (saved via Admin Panel -> Shift Settings)
    if (therapistDoc && (Array.isArray(therapistDoc.workingDays) || (therapistDoc.startTime && therapistDoc.endTime))) {
        const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
        const dayName = DAYS[dayOfWeek];
        const dbStart = therapistDoc.startTime || "10:00";
        const dbEnd = therapistDoc.endTime || "17:00";
        if (isSpecialWorkingOverride) {
            return { day: dayOfWeek, startTime: dbStart, endTime: dbEnd, lunchStart: "13:00", lunchEnd: "13:30" };
        }
        if (dayOfWeek === 0)
            return null; // Sunday closed unless special override
        if (Array.isArray(therapistDoc.workingDays)) {
            if (!therapistDoc.workingDays.includes(dayName))
                return null;
            if (dayOfWeek === 6) {
                const satRule = therapistDoc.saturdayRule || "ALL";
                if (satRule === "NONE")
                    return null;
                if (satRule === "2ND_4TH") {
                    const satIndex = Math.ceil(dayOfMonth / 7);
                    if (satIndex !== 2 && satIndex !== 4)
                        return null;
                }
            }
        }
        if (therapistDoc.startTime && therapistDoc.endTime) {
            return { day: dayOfWeek, startTime: dbStart, endTime: dbEnd, lunchStart: "13:00", lunchEnd: "13:30" };
        }
    }
    // If this is an admin-opened special shift on a weekoff/Sunday, provide their active clinical shift
    if (isSpecialWorkingOverride) {
        if (name.includes("tanu")) {
            return { day: dayOfWeek, startTime: "11:00", endTime: "17:00", lunchStart: "13:00", lunchEnd: "13:30" };
        }
        if (name.includes("harsimran")) {
            return { day: dayOfWeek, startTime: "11:30", endTime: "16:00", lunchStart: "00:00", lunchEnd: "00:00" };
        }
        if (name.includes("nikki")) {
            return { day: dayOfWeek, startTime: "10:00", endTime: "17:15", lunchStart: "13:00", lunchEnd: "13:30" };
        }
        if (name.includes("divya")) {
            return { day: dayOfWeek, startTime: "10:00", endTime: "18:00", lunchStart: "13:00", lunchEnd: "13:30" };
        }
        if (name.includes("sonia") || name.includes("shobha") || name.includes("sobha") || name.includes("ranjana")) {
            return { day: dayOfWeek, startTime: "10:00", endTime: "16:30", lunchStart: "13:00", lunchEnd: "13:30" };
        }
        if (name.includes("sakshi")) {
            return { day: dayOfWeek, startTime: "10:00", endTime: "13:00", lunchStart: "00:00", lunchEnd: "00:00" };
        }
        if (name.includes("atal")) {
            return { day: dayOfWeek, startTime: "10:00", endTime: "16:30", lunchStart: "13:00", lunchEnd: "13:30" };
        }
        if (name.includes("durgesh")) {
            return { day: dayOfWeek, startTime: "11:30", endTime: "17:30", lunchStart: "13:00", lunchEnd: "13:30" };
        }
        return { day: dayOfWeek, startTime: "10:00", endTime: "17:00", lunchStart: "13:00", lunchEnd: "13:30" };
    }
    // Sunday: Clinic completely CLOSED for all (unless special override)
    if (dayOfWeek === 0) {
        return null;
    }
    // 1. Ms. Tanu Rajput: Mon-Fri 11:00-17:00 (Lunch: 13:00-13:30). Saturday: OFF.
    if (name.includes("tanu")) {
        if (dayOfWeek >= 1 && dayOfWeek <= 5) {
            return {
                day: dayOfWeek,
                startTime: "11:00",
                endTime: "17:00",
                lunchStart: "13:00",
                lunchEnd: "13:30",
            };
        }
        return null; // Saturday: OFF
    }
    // 2. Ms. Harsimran: Saturday ONLY 11:30-16:00 (No lunch break). Mon-Fri: OFF.
    if (name.includes("harsimran")) {
        if (dayOfWeek === 6) {
            return {
                day: 6,
                startTime: "11:30",
                endTime: "16:00",
                lunchStart: "00:00",
                lunchEnd: "00:00",
            };
        }
        return null; // Mon-Fri: OFF
    }
    // 3. Ms. Nikki: Mon-Fri 10:00-17:15 (Lunch: 13:00-13:30). Saturday: 10:00-15:00 (Lunch: 13:00-13:30).
    if (name.includes("nikki")) {
        if (dayOfWeek >= 1 && dayOfWeek <= 5) {
            return {
                day: dayOfWeek,
                startTime: "10:00",
                endTime: "17:15",
                lunchStart: "13:00",
                lunchEnd: "13:30",
            };
        }
        if (dayOfWeek === 6) {
            return {
                day: 6,
                startTime: "10:00",
                endTime: "15:00",
                lunchStart: "13:00",
                lunchEnd: "13:30",
            };
        }
        return null;
    }
    // 4. Ms. Divya: Mon-Fri 10:00-18:00 (Lunch: 13:00-13:30). Saturday: 10:00-15:00 (Lunch: 13:00-13:30).
    if (name.includes("divya")) {
        if (dayOfWeek >= 1 && dayOfWeek <= 5) {
            return {
                day: dayOfWeek,
                startTime: "10:00",
                endTime: "18:00",
                lunchStart: "13:00",
                lunchEnd: "13:30",
            };
        }
        if (dayOfWeek === 6) {
            return {
                day: 6,
                startTime: "10:00",
                endTime: "15:00",
                lunchStart: "13:00",
                lunchEnd: "13:30",
            };
        }
        return null;
    }
    // 5. Ms. Sonia, Ms. Shobha, Ms. Ranjana:
    // Mon-Fri 10:00-16:30 (Lunch: 13:00-13:30). Saturday: 10:00-15:00 (Lunch: 13:00-13:30).
    if (name.includes("sonia") || name.includes("shobha") || name.includes("sobha") || name.includes("ranjana")) {
        if (dayOfWeek >= 1 && dayOfWeek <= 5) {
            return {
                day: dayOfWeek,
                startTime: "10:00",
                endTime: "16:30",
                lunchStart: "13:00",
                lunchEnd: "13:30",
            };
        }
        if (dayOfWeek === 6) {
            return {
                day: 6,
                startTime: "10:00",
                endTime: "15:00",
                lunchStart: "13:00",
                lunchEnd: "13:30",
            };
        }
        return null;
    }
    // 6. Ms. Sakshi: Monday, Wednesday, Friday ONLY 10:00-13:00 (No lunch). Tue, Thu, Sat: OFF.
    if (name.includes("sakshi")) {
        if (dayOfWeek === 1 || dayOfWeek === 3 || dayOfWeek === 5) {
            return {
                day: dayOfWeek,
                startTime: "10:00",
                endTime: "13:00",
                lunchStart: "00:00",
                lunchEnd: "00:00",
            };
        }
        return null; // Tue, Thu, Sat: OFF
    }
    // 7. Mr. Atal:
    // Mon, Tue, Thu, Fri: 10:00-18:00 (Lunch: 13:00-13:30)
    // Wednesday: 10:00-15:45 (Lunch: 13:00-13:30)
    // 2nd & 4th Saturday: 10:00-16:30 (Lunch: 13:00-13:30)
    // 1st, 3rd, 5th Saturday: OFF
    if (name.includes("atal")) {
        if (dayOfWeek === 1 || dayOfWeek === 2 || dayOfWeek === 4 || dayOfWeek === 5) {
            return {
                day: dayOfWeek,
                startTime: "10:00",
                endTime: "18:00",
                lunchStart: "13:00",
                lunchEnd: "13:30",
            };
        }
        if (dayOfWeek === 3) {
            return {
                day: 3,
                startTime: "10:00",
                endTime: "15:45",
                lunchStart: "13:00",
                lunchEnd: "13:30",
            };
        }
        if (dayOfWeek === 6) {
            const saturdayIndex = Math.ceil(dayOfMonth / 7);
            if (saturdayIndex === 2 || saturdayIndex === 4) {
                return {
                    day: 6,
                    startTime: "10:00",
                    endTime: "16:30",
                    lunchStart: "13:00",
                    lunchEnd: "13:30",
                };
            }
            return null; // 1st, 3rd, 5th Saturday: OFF
        }
        return null;
    }
    // 8. Mr. Durgesh: Mon-Fri 11:30-17:30 (Lunch: 13:00-13:30). Saturday: OFF.
    if (name.includes("durgesh")) {
        if (dayOfWeek >= 1 && dayOfWeek <= 5) {
            return {
                day: dayOfWeek,
                startTime: "11:30",
                endTime: "17:30",
                lunchStart: "13:00",
                lunchEnd: "13:30",
            };
        }
        return null; // Saturday: OFF
    }
    // Fallback default Mon-Fri
    if (dayOfWeek >= 1 && dayOfWeek <= 5) {
        return {
            day: dayOfWeek,
            startTime: "10:00",
            endTime: "17:00",
            lunchStart: "13:00",
            lunchEnd: "13:30",
        };
    }
    return null;
}
/**
 * Returns the weekly schedule entries across days (Mon-Sat) for a therapist.
 */
export function getTherapistClinicalSchedule(therapistName) {
    const name = String(therapistName || "").toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
    if (name.includes("tanu")) {
        return [1, 2, 3, 4, 5].map((day) => ({
            day,
            startTime: "11:00",
            endTime: "17:00",
            lunchStart: "13:00",
            lunchEnd: "13:30",
        }));
    }
    if (name.includes("harsimran")) {
        return [{
                day: 6,
                startTime: "11:30",
                endTime: "16:00",
                lunchStart: "00:00",
                lunchEnd: "00:00",
            }];
    }
    if (name.includes("nikki")) {
        const entries = [1, 2, 3, 4, 5].map((day) => ({
            day,
            startTime: "10:00",
            endTime: "17:15",
            lunchStart: "13:00",
            lunchEnd: "13:30",
        }));
        entries.push({
            day: 6,
            startTime: "10:00",
            endTime: "15:00",
            lunchStart: "13:00",
            lunchEnd: "13:30",
        });
        return entries;
    }
    if (name.includes("divya")) {
        const entries = [1, 2, 3, 4, 5].map((day) => ({
            day,
            startTime: "10:00",
            endTime: "18:00",
            lunchStart: "13:00",
            lunchEnd: "13:30",
        }));
        entries.push({
            day: 6,
            startTime: "10:00",
            endTime: "15:00",
            lunchStart: "13:00",
            lunchEnd: "13:30",
        });
        return entries;
    }
    if (name.includes("sonia") || name.includes("shobha") || name.includes("sobha") || name.includes("ranjana")) {
        const entries = [1, 2, 3, 4, 5].map((day) => ({
            day,
            startTime: "10:00",
            endTime: "16:30",
            lunchStart: "13:00",
            lunchEnd: "13:30",
        }));
        entries.push({
            day: 6,
            startTime: "10:00",
            endTime: "15:00",
            lunchStart: "13:00",
            lunchEnd: "13:30",
        });
        return entries;
    }
    if (name.includes("sakshi")) {
        return [1, 3, 5].map((day) => ({
            day,
            startTime: "10:00",
            endTime: "13:00",
            lunchStart: "00:00",
            lunchEnd: "00:00",
        }));
    }
    if (name.includes("atal")) {
        const entries = [1, 2, 4, 5].map((day) => ({
            day,
            startTime: "10:00",
            endTime: "18:00",
            lunchStart: "13:00",
            lunchEnd: "13:30",
        }));
        entries.push({
            day: 3,
            startTime: "10:00",
            endTime: "15:45",
            lunchStart: "13:00",
            lunchEnd: "13:30",
        });
        // 2nd & 4th Saturday: 10:00-16:30
        entries.push({
            day: 6,
            startTime: "10:00",
            endTime: "16:30",
            lunchStart: "13:00",
            lunchEnd: "13:30",
        });
        return entries;
    }
    if (name.includes("durgesh")) {
        return [1, 2, 3, 4, 5].map((day) => ({
            day,
            startTime: "11:30",
            endTime: "17:30",
            lunchStart: "13:00",
            lunchEnd: "13:30",
        }));
    }
    return [1, 2, 3, 4, 5].map((day) => ({
        day,
        startTime: "10:00",
        endTime: "17:00",
        lunchStart: "13:00",
        lunchEnd: "13:30",
    }));
}
/**
 * Generates 45-minute slots between startTime and endTime for a single contiguous block of time.
 */
function generateSlotsForBlock(startTime, endTime, slotDurationMinutes = SLOT_DURATION_MINUTES) {
    const startMins = toMinutes(startTime);
    const endMins = toMinutes(endTime);
    const step = Math.max(15, Number(slotDurationMinutes) || SLOT_DURATION_MINUTES);
    const slots = [];
    let current = startMins;
    while (current + step <= endMins) {
        slots.push(fromMinutes(current));
        current += step;
    }
    return slots;
}
/**
 * Generate slots between startTime and endTime,
 * generating slots independently for the morning block (before lunch)
 * and the afternoon block (after lunch).
 */
export function generateSlots(startTime, endTime, lunchStart, lunchEnd, slotDurationMinutes = SLOT_DURATION_MINUTES) {
    const hasLunch = lunchStart &&
        lunchEnd &&
        lunchStart !== "00:00" &&
        lunchEnd !== "00:00" &&
        lunchStart !== lunchEnd;
    let slots = [];
    if (!hasLunch) {
        slots = generateSlotsForBlock(startTime, endTime, slotDurationMinutes);
    }
    else {
        const morningSlots = generateSlotsForBlock(startTime, lunchStart, slotDurationMinutes);
        const afternoonSlots = generateSlotsForBlock(lunchEnd, endTime, slotDurationMinutes);
        slots = [...morningSlots, ...afternoonSlots];
    }
    return slots;
}
/** Get day-of-week (0=Sunday … 6=Saturday) from YYYY-MM-DD */
export function getDayOfWeek(dateStr) {
    const [year, month, day] = dateStr.split("-").map(Number);
    return new Date(year, month - 1, day).getDay();
}
/** Returns true if `time` falls within [blockStart, blockEnd) */
export function timeInRange(time, blockStart, blockEnd) {
    const t = toMinutes(time);
    return t >= toMinutes(blockStart) && t < toMinutes(blockEnd);
}
/**
 * Checks whether a given slot start time falls within the therapist's working shift hours,
 * taking calendar date and strict lunch break exclusion (13:00-13:30) into account.
 */
export function isTimeInTherapistShift(time, therapist, dateOrDay, isSpecialOverride = false, slotDurationMinutes = SLOT_DURATION_MINUTES, clinicTiming) {
    let schedule = null;
    if (typeof dateOrDay === "string") {
        schedule = getTherapistShiftForDate(therapist.name, dateOrDay, isSpecialOverride, therapist);
    }
    else {
        schedule = therapist.weeklySchedule?.find((s) => s.day === dateOrDay) || null;
    }
    if (!schedule)
        return false;
    const step = Math.max(15, Number(slotDurationMinutes) || SLOT_DURATION_MINUTES);
    const t = toMinutes(time);
    const start = clinicTiming
        ? Math.max(toMinutes(schedule.startTime), toMinutes(clinicTiming.startTime))
        : toMinutes(schedule.startTime);
    const end = clinicTiming
        ? Math.min(toMinutes(schedule.endTime), toMinutes(clinicTiming.endTime))
        : toMinutes(schedule.endTime);
    const slotEnd = t + step;
    // Must fit within the effective shift & clinic boundaries
    if (t < start || slotEnd > end)
        return false;
    // Exclude if it overlaps with lunch (if clinicTiming explicitly sets null/"", respect No Lunch)
    const clinicHasNoLunch = clinicTiming && (!clinicTiming.lunchStart || !clinicTiming.lunchEnd || clinicTiming.lunchStart === "00:00");
    const effectiveLunchStart = clinicHasNoLunch
        ? "00:00"
        : clinicTiming?.lunchStart && clinicTiming?.lunchEnd
            ? clinicTiming.lunchStart
            : schedule.lunchStart;
    const effectiveLunchEnd = clinicHasNoLunch
        ? "00:00"
        : clinicTiming?.lunchStart && clinicTiming?.lunchEnd
            ? clinicTiming.lunchEnd
            : schedule.lunchEnd;
    const hasLunch = effectiveLunchStart &&
        effectiveLunchEnd &&
        effectiveLunchStart !== "00:00" &&
        effectiveLunchEnd !== "00:00" &&
        effectiveLunchStart !== effectiveLunchEnd;
    if (hasLunch) {
        const lunchStartMins = toMinutes(effectiveLunchStart);
        const lunchEndMins = toMinutes(effectiveLunchEnd);
        const overlapsLunch = t < lunchEndMins && slotEnd > lunchStartMins;
        if (overlapsLunch)
            return false;
    }
    return true;
}
// ── Therapist data loader ─────────────────────────────────────────────────────
/**
 * Load active therapists for a department with clinical shift schedules applied.
 */
export async function loadTherapists(department) {
    const normalizedDept = normalizeDepartment(department);
    // 1. Defined clinic roster is the primary source of truth for all departments
    const roster = CLINIC_ROSTER_BY_DEPARTMENT[normalizedDept] || CLINIC_ROSTER_BY_DEPARTMENT["Child and Parental Counselling"];
    if (roster && roster.length > 0) {
        return roster.map((m, idx) => ({
            _id: `roster-${normalizedDept.toLowerCase().replace(/\s+/g, "-")}-${idx + 1}`,
            name: m.name,
            department: normalizedDept,
            role: m.role,
            active: true,
            weeklySchedule: getTherapistClinicalSchedule(m.name),
        }));
    }
    // 2. Fallback to MongoDB therapists collection supporting both new and legacy names
    const deptFilter = normalizedDept === "Child and Parental Counselling"
        ? { $in: ["Child and Parental Counselling", "Counselling", "Counselling / Home Programme"] }
        : normalizedDept;
    const mongoTherapists = await TherapistModel.find({
        department: deptFilter,
        active: true,
    }).lean();
    if (mongoTherapists.length > 0) {
        return mongoTherapists.map((t) => ({
            ...t,
            weeklySchedule: getTherapistClinicalSchedule(t.name),
        }));
    }
    // 3. Fallback: JSON-based content service with clinical shift schedules
    const { getTherapists } = await import("./contentService.js");
    const allTherapists = await getTherapists();
    return allTherapists
        .filter((t) => normalizeDepartment(t.department) === normalizedDept &&
        t.active !== false &&
        t.isActive !== false)
        .map((t) => ({
        _id: String(t.id ?? t._id ?? `json-${t.name}`),
        name: t.name,
        department: normalizeDepartment(t.department),
        role: t.role ?? "",
        image: t.image ?? "",
        summary: t.summary ?? "",
        active: true,
        weeklySchedule: getTherapistClinicalSchedule(t.name),
    }));
}
// ── Active Appointments & Global Clinician Slot Locking ───────────────────────
/**
 * Loads all active (non-cancelled, non-rejected) appointments for a date
 * across ALL departments in the clinic.
 */
export async function getActiveAppointmentsForDate(date) {
    try {
        if (!isMongoConnected() && mongoose.connection.readyState !== 1) {
            await connectMongoDb();
        }
        const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
        if (db) {
            const docs = await db.collection("appointments").find({
                appointmentDate: date,
                bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending"] },
            }).toArray();
            return docs;
        }
    }
    catch (err) {
        console.warn("[getActiveAppointmentsForDate] Error fetching appointments:", err.message);
    }
    return [];
}
/**
 * GLOBAL CLINICIAN-LEVEL SLOT LOCKING:
 * Checks if a therapist is booked globally across ANY department in the clinic
 * for active non-cancelled bookings.
 *
 * Can optionally accept pre-fetched active appointments for the date to avoid
 * redundant database queries when evaluating multi-slot capacities.
 */
export async function isTherapistOccupiedGlobally(therapistName, date, time, cachedAppointments) {
    const tClean = therapistName.toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
    if (!tClean)
        return false;
    // In-memory check against preloaded clinic-wide bookings for the date
    if (cachedAppointments && Array.isArray(cachedAppointments)) {
        const isApptOccupied = cachedAppointments.some((appt) => {
            if (appt.appointmentDate && appt.appointmentDate !== date)
                return false;
            if (appt.appointmentTime !== time)
                return false;
            const status = String(appt.bookingStatus || "").toLowerCase();
            if (["cancelled", "rejected"].includes(status))
                return false;
            const aName = String(appt.therapistName || appt.assignedTherapist || "")
                .toLowerCase()
                .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
                .trim();
            return aName && (aName === tClean || aName.includes(tClean) || tClean.includes(aName));
        });
        if (isApptOccupied)
            return true;
    }
    // Direct MongoDB query WITHOUT any department filter
    try {
        if (!isMongoConnected() && mongoose.connection.readyState !== 1) {
            await connectMongoDb();
        }
        const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
        if (!db)
            return false;
        const count = await db.collection("appointments").countDocuments({
            appointmentDate: date,
            appointmentTime: time,
            bookingStatus: { $nin: ["cancelled", "rejected"] },
            $or: [
                { therapistName: new RegExp(tClean, "i") },
                { assignedTherapist: new RegExp(tClean, "i") },
            ],
        });
        if (count > 0)
            return true;
        // Check date-specific slot overrides (e.g. Admin School Hold or OTA release)
        const slotOverride = await db.collection("slotOverrides").findOne({
            date,
            time,
            $or: [
                { therapistName: new RegExp(tClean, "i") },
                { therapistId: new RegExp(tClean, "i") },
            ],
        });
        if (slotOverride) {
            if (slotOverride.overrideType === "School" || slotOverride.status === "HELD") {
                return true; // School hold / admin hold -> completely hidden from WhatsApp & Web
            }
            if (slotOverride.overrideType === "OTA") {
                // Explicitly released as OTA for today: bypass recurring schedule lock!
                return false; // Available on WhatsApp & Web until booked!
            }
        }
        // Check recurring reservations in ChildSchedule
        const [yr, mo, dy] = date.split("-").map(Number);
        const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
        const dayOfWeek = dayNames[new Date(yr, mo - 1, dy).getDay()];
        if (dayOfWeek && dayOfWeek !== "Sunday") {
            const recurringCount = await db.collection("childSchedules").countDocuments({
                status: "ACTIVE",
                $or: [
                    {
                        therapist_id: new RegExp(tClean, "i"),
                        recurring_slots: {
                            $elemMatch: {
                                day_of_week: dayOfWeek,
                                start_time: time,
                            },
                        },
                    },
                    {
                        recurring_slots: {
                            $elemMatch: {
                                $and: [
                                    {
                                        $or: [
                                            { therapist_id: new RegExp(tClean, "i") },
                                            { therapistId: new RegExp(tClean, "i") },
                                            { therapist_name: new RegExp(tClean, "i") },
                                        ],
                                    },
                                    {
                                        $or: [
                                            { day_of_week: dayOfWeek, start_time: time },
                                            { dayOfWeek: dayOfWeek, startTime: time },
                                        ],
                                    },
                                ],
                            },
                        },
                    },
                    {
                        sessions: {
                            $elemMatch: {
                                $and: [
                                    {
                                        $or: [
                                            { therapist_id: new RegExp(tClean, "i") },
                                            { therapistId: new RegExp(tClean, "i") },
                                            { therapist_name: new RegExp(tClean, "i") },
                                        ],
                                    },
                                    {
                                        $or: [
                                            { day_of_week: dayOfWeek, start_time: time },
                                            { dayOfWeek: dayOfWeek, startTime: time },
                                        ],
                                    },
                                ],
                            },
                        },
                    },
                ],
            });
            if (recurringCount > 0)
                return true;
            // School Hold exclusion: Any slot held or tagged as School must never be shown on WhatsApp
            const schoolHoldCount = await db.collection("childSchedules").countDocuments({
                $or: [
                    { slot_type: "School" },
                    { slotType: "School" },
                    { child_name: /school/i },
                    { "recurring_slots.slot_type": "School" },
                    { "recurring_slots.slotType": "School" },
                    { "sessions.slot_type": "School" },
                    { "sessions.slotType": "School" },
                ],
                $and: [
                    {
                        $or: [
                            { therapist_id: new RegExp(tClean, "i") },
                            { "recurring_slots.therapist_id": new RegExp(tClean, "i") },
                            { "sessions.therapist_id": new RegExp(tClean, "i") },
                        ],
                    },
                    {
                        $or: [
                            { "recurring_slots.day_of_week": dayOfWeek, "recurring_slots.start_time": time },
                            { "recurring_slots.dayOfWeek": dayOfWeek, "recurring_slots.startTime": time },
                            { "sessions.day_of_week": dayOfWeek, "sessions.start_time": time },
                            { "sessions.dayOfWeek": dayOfWeek, "sessions.startTime": time },
                        ],
                    },
                ],
            });
            if (schoolHoldCount > 0)
                return true;
        }
        return false;
    }
    catch (err) {
        console.warn("[isTherapistOccupiedGlobally] Error checking global occupancy:", err.message);
        return false;
    }
}
/**
 * Check if a specific therapist is booked for a slot among a list of appointments.
 */
export function isTherapistBookedForSlot(therapist, time, appointments) {
    const tName = therapist.name.toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
    const tid = String(therapist._id || "");
    return appointments.some((appt) => {
        if (appt.appointmentTime !== time)
            return false;
        const status = String(appt.bookingStatus || "").toLowerCase();
        if (["cancelled", "rejected"].includes(status))
            return false;
        const aName = String(appt.therapistName || appt.assignedTherapist || "")
            .toLowerCase()
            .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
            .trim();
        const aId = String(appt.therapistId || appt.assignedTherapistId || "");
        if (tid && aId && tid === aId)
            return true;
        if (aName && (tName === aName || tName.includes(aName) || aName.includes(tName)))
            return true;
        return false;
    });
}
/**
 * Returns ONLY the available 45-min slots for a department on a given date.
 * Strictly enforces:
 *  - Sunday completely closed (0 slots)
 *  - Individual clinician day-wise shift hours
 *  - Strict lunch break exclusion (13:00 - 13:30)
 *  - Global clinician-level slot locking: A slot is ONLY included if at least
 *    one therapist in that department is globally free at that time.
 */
export async function getAvailableSlots(department, date) {
    const normalizedDept = normalizeDepartment(department);
    // 1. Fetch clinic holiday, day-wise clinic timing, special working overrides, and marked unavailabilities
    const [holiday, clinicTiming, specialNames, unavailNames] = await Promise.all([
        getClinicHolidayForDate(date),
        getClinicTimingForDate(date),
        getSpecialAvailableTherapists(date),
        getUnavailableTherapists(date),
    ]);
    // Scheduled clinic holiday / festival / function closure
    if (holiday && specialNames.length === 0) {
        console.log(`[Slots Log] Raw Dept: "${department}", Normalized: "${normalizedDept}", Date: "${date}", Generated Slots: 0 (Holiday: ${holiday.title})`);
        return [];
    }
    // Day-wise open/closed check (unless admin opened a special shift on that date)
    if (!clinicTiming.isOpen && specialNames.length === 0) {
        console.log(`[Slots Log] Raw Dept: "${department}", Normalized: "${normalizedDept}", Date: "${date}", Matched Therapists: [], Generated Slots: 0 (${clinicTiming.dayOfWeek}: Clinic Closed)`);
        return [];
    }
    // 2. Load active therapists for this department + any per-therapist custom day-wise timings
    const therapists = await loadTherapists(normalizedDept);
    if (therapists.length === 0) {
        console.log(`[Slots Log] Raw Dept: "${department}", Normalized: "${normalizedDept}", Date: "${date}", Matched Therapists: [], Generated Slots: 0`);
        return [];
    }
    const customTimingMap = new Map();
    await Promise.all(therapists.map(async (t) => {
        const custom = await getCustomTherapistTimingForDate(t.name, date);
        if (custom)
            customTimingMap.set(t.name, custom);
    }));
    // A therapist is active and working if:
    // - Admin explicitly opened this date (isSpecialAvailable === true)
    // OR
    // - Custom day-wise timing isOpen (or regular shift) AND not marked unavailable
    const activeWorkingTherapists = therapists.filter((t) => {
        const isSpecial = isTherapistSpecialAvailable(t.name, specialNames);
        if (isSpecial)
            return true;
        const custom = customTimingMap.get(t.name);
        if (custom) {
            if (!custom.isOpen)
                return false;
            return !isTherapistUnavailable(t.name, unavailNames);
        }
        const normalShift = getTherapistShiftForDate(t.name, date, false, t);
        if (!normalShift)
            return false;
        return !isTherapistUnavailable(t.name, unavailNames);
    });
    const activeTherapistNames = activeWorkingTherapists.map((t) => t.name);
    if (activeWorkingTherapists.length === 0) {
        console.log(`[Slots Log] Raw Dept: "${department}", Normalized: "${normalizedDept}", Date: "${date}", Matched Therapists: [], Generated Slots: 0 (No therapists available/scheduled)`);
        return [];
    }
    // 3. Load leave records for these therapists on this date
    const therapistIds = activeWorkingTherapists.map((t) => String(t._id));
    const leaves = await getTherapistLeaves(therapistIds, date);
    // 4. Load confirmed bookings globally from appointments collection (NO department filter!)
    const activeBookings = await getActiveAppointmentsForDate(date);
    // 5. Generate candidate slot times from working therapists (per-therapist custom timing or clinic default)
    const slotTimesSet = new Set();
    const defaultStep = Math.max(15, Number(clinicTiming.slotDurationMinutes) || SLOT_DURATION_MINUTES);
    for (const therapist of activeWorkingTherapists) {
        const isSpecial = isTherapistSpecialAvailable(therapist.name, specialNames);
        const custom = customTimingMap.get(therapist.name);
        const sched = getTherapistShiftForDate(therapist.name, date, isSpecial, therapist);
        const effectiveTiming = custom || clinicTiming;
        const step = Math.max(15, Number(effectiveTiming.slotDurationMinutes) || defaultStep);
        let effStart = effectiveTiming.startTime;
        let effEnd = effectiveTiming.endTime;
        if (!custom && sched) {
            effStart = fromMinutes(Math.max(toMinutes(sched.startTime), toMinutes(clinicTiming.startTime)));
            effEnd = fromMinutes(Math.min(toMinutes(sched.endTime), toMinutes(clinicTiming.endTime)));
        }
        if (toMinutes(effStart) >= toMinutes(effEnd))
            continue;
        const noLunch = !effectiveTiming.lunchStart || !effectiveTiming.lunchEnd || effectiveTiming.lunchStart === "00:00";
        const effLunchStart = noLunch ? "00:00" : String(effectiveTiming.lunchStart);
        const effLunchEnd = noLunch ? "00:00" : String(effectiveTiming.lunchEnd);
        const tSlots = generateSlots(effStart, effEnd, effLunchStart, effLunchEnd, step);
        for (const time of tSlots) {
            slotTimesSet.add(time);
        }
    }
    // Sort unique slot times chronologically
    const sortedSlotTimes = Array.from(slotTimesSet).sort((a, b) => {
        return toMinutes(a) - toMinutes(b);
    });
    // 6. Evaluate each slot capacity with GLOBAL CLINICIAN-LEVEL LOCKING
    const availableSlots = [];
    for (const time of sortedSlotTimes) {
        const freeTherapistsAtSlot = [];
        for (const therapist of activeWorkingTherapists) {
            const isSpecial = isTherapistSpecialAvailable(therapist.name, specialNames);
            const custom = customTimingMap.get(therapist.name);
            const effectiveTiming = custom || clinicTiming;
            const step = Math.max(15, Number(effectiveTiming.slotDurationMinutes) || defaultStep);
            // Check shift & timing bounds & lunch
            if (custom) {
                const t = toMinutes(time);
                const start = toMinutes(custom.startTime);
                const end = toMinutes(custom.endTime);
                if (t < start || t + step > end)
                    continue;
                if (custom.lunchStart && custom.lunchEnd && custom.lunchStart !== "00:00") {
                    if (t < toMinutes(custom.lunchEnd) && t + step > toMinutes(custom.lunchStart))
                        continue;
                }
            }
            else {
                if (!isTimeInTherapistShift(time, therapist, date, isSpecial, step, clinicTiming))
                    continue;
            }
            // Must not be on leave
            const tid = String(therapist._id);
            if (leaves.some((l) => l.therapistId === tid && l.type === "full"))
                continue;
            if (leaves.some((l) => l.therapistId === tid &&
                l.type === "partial" &&
                l.startTime &&
                l.endTime &&
                timeInRange(time, l.startTime, l.endTime))) {
                continue;
            }
            // GLOBAL LOCK: Must not be occupied in ANY department in the clinic
            const isOccupied = await isTherapistOccupiedGlobally(therapist.name, date, time, activeBookings);
            if (isOccupied)
                continue;
            freeTherapistsAtSlot.push(therapist);
        }
        const availableCount = freeTherapistsAtSlot.length;
        const totalTherapists = activeWorkingTherapists.filter((t) => {
            const isSpecial = isTherapistSpecialAvailable(t.name, specialNames);
            const custom = customTimingMap.get(t.name);
            if (custom) {
                const tm = toMinutes(time);
                const st = Math.max(15, Number(custom.slotDurationMinutes) || defaultStep);
                if (tm < toMinutes(custom.startTime) || tm + st > toMinutes(custom.endTime))
                    return false;
                if (custom.lunchStart && custom.lunchEnd && custom.lunchStart !== "00:00") {
                    if (tm < toMinutes(custom.lunchEnd) && tm + st > toMinutes(custom.lunchStart))
                        return false;
                }
                return true;
            }
            return isTimeInTherapistShift(time, t, date, isSpecial, defaultStep, clinicTiming);
        }).length;
        // GLOBAL SLOT LOCKING RULE:
        // If availableCount === 0 (all therapists booked globally or off), OMIT this slot completely!
        if (availableCount > 0) {
            availableSlots.push({
                time,
                label: formatLabel(time),
                totalTherapists,
                bookedCount: totalTherapists - availableCount,
                availableCount,
                isAvailable: true,
            });
        }
    }
    console.log(`[Slots Log] Raw Dept: "${department}", Normalized: "${normalizedDept}", Date: "${date}", Matched Therapists: [${activeTherapistNames.join(", ")}], Generated Slots: ${availableSlots.length}`);
    return availableSlots;
}
/** Alias for WhatsApp / bot flow */
export const getAvailableSlotsForDepartment = getAvailableSlots;
/**
 * Returns dates from today through the next 4 days (5 days total)
 * that have at least one available slot for the given department.
 * Dates are returned as objects with title ("Thu, 16 Jul") and value ("2026-07-16").
 */
export async function getAvailableDates(department) {
    const normalizedDept = normalizeDepartment(department);
    const results = [];
    // Get current date/time in Asia/Kolkata
    const kolkataTime = new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" });
    const localDate = new Date(kolkataTime);
    const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Kolkata",
    }).format(new Date());
    const [istH, istM] = istTimeParts.split(":").map(Number);
    const currentTotalMinsIST = (Number.isFinite(istH) ? istH : 0) * 60 + (Number.isFinite(istM) ? istM : 0);
    for (let i = 0; i < 30 && results.length < 7; i++) {
        const d = new Date(localDate);
        d.setDate(d.getDate() + i);
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, "0");
        const day = String(d.getDate()).padStart(2, "0");
        const dateStr = `${year}-${month}-${day}`;
        // If Sunday, only skip if NO therapist has special working day opened
        if (d.getDay() === 0) {
            const specialTherapists = await getSpecialAvailableTherapists(dateStr);
            if (specialTherapists.length === 0)
                continue;
        }
        let slots = await getAvailableSlots(normalizedDept, dateStr);
        if (i === 0) {
            slots = slots.filter((s) => {
                const [sh, sm] = String(s.time || "").split(":").map(Number);
                if (!Number.isFinite(sh) || !Number.isFinite(sm))
                    return true;
                return sh * 60 + sm > currentTotalMinsIST;
            });
        }
        if (slots.length > 0) {
            const weekdayStr = weekdays[d.getDay()];
            const dayStr = d.getDate();
            const monthStr = months[d.getMonth()];
            const title = `${weekdayStr}, ${dayStr} ${monthStr}`;
            results.push({
                title,
                value: dateStr,
            });
        }
    }
    return results;
}
/**
 * Assigns the best available therapist for a department / date / time
 * using balanced alternating (round-robin) assignment across globally free doctors.
 */
export async function assignTherapist(department, date, time) {
    const normalizedDept = normalizeDepartment(department);
    const [yr, mo, dy] = date.split("-").map(Number);
    const dateObj = new Date(yr, mo - 1, dy);
    const isSunday = dateObj.getDay() === 0;
    const [specialNames, unavailNames] = await Promise.all([
        getSpecialAvailableTherapists(date),
        getUnavailableTherapists(date),
    ]);
    // If Sunday and no therapist is marked special available, clinic is closed
    if (isSunday && specialNames.length === 0)
        return null;
    const therapists = await loadTherapists(normalizedDept);
    const activeWorkingTherapists = therapists.filter((t) => {
        const isSpecial = isTherapistSpecialAvailable(t.name, specialNames);
        if (isSpecial)
            return true;
        const normalShift = getTherapistShiftForDate(t.name, date, false, t);
        if (!normalShift)
            return false;
        return !isTherapistUnavailable(t.name, unavailNames);
    });
    const therapistIds = activeWorkingTherapists.map((t) => String(t._id));
    const leaves = await getTherapistLeaves(therapistIds, date);
    const activeBookings = await getActiveAppointmentsForDate(date);
    // Collect all eligible therapists globally free at this specific slot
    const eligibleTherapists = [];
    for (const therapist of activeWorkingTherapists) {
        const tid = String(therapist._id);
        const isSpecial = isTherapistSpecialAvailable(therapist.name, specialNames);
        // Verify the slot falls within this therapist's shift hours & not in lunch
        if (!isTimeInTherapistShift(time, therapist, date, isSpecial))
            continue;
        // Skip: full-day leave
        if (leaves.some((l) => l.therapistId === tid && l.type === "full"))
            continue;
        // Skip: partial leave covering this time
        if (leaves.some((l) => l.therapistId === tid &&
            l.type === "partial" &&
            l.startTime &&
            l.endTime &&
            timeInRange(time, l.startTime, l.endTime))) {
            continue;
        }
        // Skip: globally occupied across ANY department in the clinic
        const isOccupied = await isTherapistOccupiedGlobally(therapist.name, date, time, activeBookings);
        if (isOccupied)
            continue;
        eligibleTherapists.push(therapist);
    }
    // Safe fallback if no eligible therapists found for requested department
    if (eligibleTherapists.length === 0) {
        if (normalizedDept !== "Child and Parental Counselling" && normalizedDept !== "Counselling") {
            console.warn(`[assignTherapist] No therapist free for ${normalizedDept} on ${date} at ${time}. Falling back to Child and Parental Counselling.`);
            const counselFallback = await assignTherapist("Child and Parental Counselling", date, time);
            if (counselFallback)
                return counselFallback;
        }
        return { id: "roster-counselling-1", name: "Ms. Tanu Rajput" };
    }
    if (eligibleTherapists.length === 1) {
        return { id: String(eligibleTherapists[0]._id), name: eligibleTherapists[0].name };
    }
    // ── Multi-Therapist Balanced Assignment (Round-Robin / Alternating) ──
    let db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
    if (!db) {
        await connectMongoDb();
        db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
    }
    const scoredTherapists = await Promise.all(eligibleTherapists.map(async (t) => {
        const tName = t.name;
        const tClean = tName.toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
        let count = 0;
        if (db) {
            // Query global appointment count for today without department filter
            count = await db.collection("appointments").countDocuments({
                appointmentDate: date,
                bookingStatus: { $nin: ["cancelled", "rejected"] },
                $or: [
                    { therapistName: tName },
                    { therapistName: new RegExp(tClean, "i") },
                    { assignedTherapist: new RegExp(tClean, "i") },
                    { therapistId: String(t._id || "") },
                ],
            });
        }
        return { therapist: t, count };
    }));
    // Sort ascending by booking count today (lowest count first = alternates evenly)
    scoredTherapists.sort((a, b) => a.count - b.count);
    const selected = scoredTherapists[0].therapist;
    console.log(`[Balanced Assignment] Dept: "${normalizedDept}", Date: "${date}", Time: "${time}" -> Assigned to "${selected.name}" (Bookings today: ${scoredTherapists[0].count} vs other candidate counts: ${scoredTherapists.slice(1).map((s) => `${s.therapist.name}: ${s.count}`).join(", ")})`);
    return { id: String(selected._id || ""), name: selected.name };
}
/**
 * Returns a list of all public bookable departments.
 */
export async function getDepartments() {
    return [
        "Child and Parental Counselling",
        "Occupational Therapy",
        "Speech Therapy",
        "Physiotherapy",
        "Special Education",
        "Physical Therapy",
        "Academic Support",
        "OT",
    ];
}
