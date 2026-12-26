import { Router } from "express";
import { AvailabilityModel } from "../models/Availability.js";
import { getAllClinicTimings, DEFAULT_CLINIC_TIMINGS, CLINIC_DEFAULT_KEY, normalizeTimingKey } from "../models/ClinicTiming.js";
import { getAllClinicHolidays } from "../models/ClinicHoliday.js";
import { sendAppointmentCancelledTemplate, sendAppointmentRescheduledTemplate, sendAppointmentReminderTemplate, sendPaymentPendingReminderTemplate, } from "../whatsapp/index.js";
import { connectMongoDb, getMongoDb, isMongoConnected } from "../lib/mongodb.js";
import mongoose from "mongoose";
export const availabilityRouter = Router();
// Configured clinic therapists grouped by department
export const CLINIC_THERAPISTS = [
    { department: "OT", therapistName: "Nikki" },
    { department: "OT", therapistName: "Harsimran" },
    { department: "Physiotherapy", therapistName: "Divya" },
    { department: "Special Educator", therapistName: "Sobha" },
    { department: "Special Educator", therapistName: "Ranjana" },
    { department: "Speech Therapy", therapistName: "Atal" },
    { department: "Speech Therapy", therapistName: "Sakshi" },
    { department: "Physical Therapy", therapistName: "Durgesh" },
    { department: "Counselling", therapistName: "Tanu" },
    { department: "Counselling", therapistName: "Sonia" },
];
/**
 * GET /api/availability
 * Returns availability status for clinic therapists for a date or date range.
 */
availabilityRouter.get("/", async (req, res) => {
    try {
        const { startDate, endDate, date, department } = req.query;
        const filter = {};
        if (date) {
            filter.date = String(date).trim();
        }
        else if (startDate && endDate) {
            filter.date = { $gte: String(startDate).trim(), $lte: String(endDate).trim() };
        }
        else if (startDate) {
            filter.date = { $gte: String(startDate).trim() };
        }
        if (department) {
            filter.department = String(department).trim();
        }
        // Try Mongoose first
        let records = [];
        if (mongoose.connection.readyState === 1) {
            records = await AvailabilityModel.find(filter).lean();
        }
        else {
            await connectMongoDb();
            const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
            if (db) {
                records = await db.collection("availabilities").find(filter).toArray();
            }
        }
        res.status(200).json({
            success: true,
            count: records.length,
            data: records,
            configuredTherapists: CLINIC_THERAPISTS,
        });
    }
    catch (error) {
        console.error("[Availability] Error fetching availability:", error);
        res.status(500).json({ success: false, message: error.message || "Failed to fetch availability" });
    }
});
/**
 * POST /api/availability/toggle
 * Accepts { therapistName, department, date, isAvailable } and upserts the document.
 */
availabilityRouter.post("/toggle", async (req, res) => {
    try {
        const { therapistName, department, date, isAvailable } = req.body;
        if (!therapistName || !date) {
            res.status(400).json({ success: false, message: "therapistName and date are required" });
            return;
        }
        const cleanDate = String(date).trim();
        const cleanName = String(therapistName).trim();
        const cleanDept = String(department || "").trim();
        const availableVal = isAvailable === undefined ? true : Boolean(isAvailable);
        let updatedDoc = null;
        if (mongoose.connection.readyState === 1) {
            updatedDoc = await AvailabilityModel.findOneAndUpdate({ therapistName: cleanName, date: cleanDate }, {
                $set: {
                    therapistName: cleanName,
                    department: cleanDept,
                    date: cleanDate,
                    isAvailable: availableVal,
                    updatedAt: new Date(),
                },
            }, { upsert: true, new: true, setDefaultsOnInsert: true });
        }
        else {
            await connectMongoDb();
            const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
            if (db) {
                await db.collection("availabilities").updateOne({ therapistName: cleanName, date: cleanDate }, {
                    $set: {
                        therapistName: cleanName,
                        department: cleanDept,
                        date: cleanDate,
                        isAvailable: availableVal,
                        updatedAt: new Date(),
                    },
                }, { upsert: true });
                updatedDoc = await db.collection("availabilities").findOne({ therapistName: cleanName, date: cleanDate });
            }
        }
        console.log(`[Availability Toggle] ${cleanName} (${cleanDept}) on ${cleanDate} -> isAvailable: ${availableVal}`);
        res.status(200).json({
            success: true,
            message: `Availability updated: ${cleanName} is now ${availableVal ? "Available" : "Not Available"} on ${cleanDate}`,
            data: updatedDoc,
        });
    }
    catch (error) {
        console.error("[Availability] Error toggling availability:", error);
        res.status(500).json({ success: false, message: error.message || "Failed to update availability" });
    }
});
/**
 * GET /api/availability/clinic-timings?therapistName=...
 * Returns Mon–Sun day-wise timing rules for Clinic Default or a specific therapist.
 */
availabilityRouter.get("/clinic-timings", async (req, res) => {
    try {
        const therapistName = String(req.query.therapistName || CLINIC_DEFAULT_KEY).trim();
        const timings = await getAllClinicTimings(therapistName);
        res.status(200).json({ success: true, data: timings });
    }
    catch (error) {
        console.error("[ClinicTimings] Error fetching:", error);
        res.status(500).json({ success: false, message: error.message || "Failed to fetch clinic timings" });
    }
});
/**
 * PUT /api/availability/clinic-timings
 * Updates Mon–Sun day-wise timing rules for Clinic Default or a specific therapist in MongoDB.
 */
availabilityRouter.put("/clinic-timings", async (req, res) => {
    try {
        const entries = Array.isArray(req.body?.timings) ? req.body.timings : Array.isArray(req.body) ? req.body : [];
        const targetKey = normalizeTimingKey(req.body?.therapistName || CLINIC_DEFAULT_KEY);
        if (entries.length === 0) {
            res.status(400).json({ success: false, message: "timings array is required" });
            return;
        }
        await connectMongoDb();
        const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
        if (!db) {
            res.status(500).json({ success: false, message: "Database not connected" });
            return;
        }
        const col = db.collection("clinictimings");
        // Drop legacy single-field unique index on dayOfWeek if present
        await col.dropIndex("dayOfWeek_1").catch(() => { });
        const now = new Date();
        for (const item of entries) {
            const def = DEFAULT_CLINIC_TIMINGS.find((d) => d.dayOfWeek === item.dayOfWeek);
            if (!def)
                continue;
            await col.updateOne({ therapistName: targetKey, dayOfWeek: def.dayOfWeek }, {
                $set: {
                    therapistName: targetKey,
                    dayOfWeek: def.dayOfWeek,
                    dayIndex: def.dayIndex,
                    isOpen: Boolean(item.isOpen),
                    startTime: String(item.startTime || def.startTime).trim(),
                    endTime: String(item.endTime || def.endTime).trim(),
                    slotDurationMinutes: Math.max(15, Number(item.slotDurationMinutes) || def.slotDurationMinutes),
                    lunchStart: item.lunchStart ? String(item.lunchStart).trim() : null,
                    lunchEnd: item.lunchEnd ? String(item.lunchEnd).trim() : null,
                    updatedAt: now,
                },
                $setOnInsert: { createdAt: now },
            }, { upsert: true });
        }
        const updated = await getAllClinicTimings(targetKey);
        res.status(200).json({ success: true, message: "Timings updated", data: updated });
    }
    catch (error) {
        console.error("[ClinicTimings] Error saving:", error);
        res.status(500).json({ success: false, message: error.message || "Failed to save clinic timings" });
    }
});
/**
 * GET /api/availability/holidays
 * Lists all scheduled clinic holidays / festival / function closures.
 */
availabilityRouter.get("/holidays", async (_req, res) => {
    try {
        const holidays = await getAllClinicHolidays();
        res.status(200).json({ success: true, data: holidays });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message || "Failed to load holidays" });
    }
});
/**
 * POST /api/availability/holidays
 * Creates or updates a clinic holiday { date, title, reason }.
 */
availabilityRouter.post("/holidays", async (req, res) => {
    try {
        const { date, title, reason, type, isActive } = req.body || {};
        if (!date || (!title && !reason)) {
            res.status(400).json({ success: false, message: "date and title/reason are required" });
            return;
        }
        await connectMongoDb();
        const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
        if (!db) {
            res.status(500).json({ success: false, message: "Database not connected" });
            return;
        }
        const cleanDate = String(date).trim();
        const cleanTitle = String(title || reason).trim();
        const cleanReason = String(reason || title).trim();
        const allowedTypes = new Set(["public_holiday", "clinic_leave", "emergency_leave"]);
        const cleanType = allowedTypes.has(String(type)) ? String(type) : "public_holiday";
        const now = new Date();
        await db.collection("clinicholidays").updateOne({ date: cleanDate }, {
            $set: {
                date: cleanDate,
                type: cleanType,
                title: cleanTitle,
                reason: cleanReason,
                isActive: isActive !== false,
                updatedAt: now,
            },
            $setOnInsert: { createdAt: now },
        }, { upsert: true });
        const holidays = await getAllClinicHolidays();
        res.status(200).json({ success: true, message: `Holiday saved for ${cleanDate}`, data: holidays });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message || "Failed to save holiday" });
    }
});
/**
 * DELETE /api/availability/holidays/:date
 */
availabilityRouter.delete("/holidays/:date", async (req, res) => {
    try {
        await connectMongoDb();
        const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
        if (!db) {
            res.status(500).json({ success: false, message: "Database not connected" });
            return;
        }
        await db.collection("clinicholidays").deleteOne({ date: String(req.params.date).trim() });
        const holidays = await getAllClinicHolidays();
        res.status(200).json({ success: true, data: holidays });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message || "Failed to delete holiday" });
    }
});
function matchesTherapistList(targetName, therapistNames) {
    if (!therapistNames || therapistNames.length === 0)
        return true;
    const clean = (s) => String(s || "")
        .toLowerCase()
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim();
    const tNorm = clean(targetName);
    if (!tNorm)
        return false;
    return therapistNames.some((n) => {
        const nNorm = clean(n);
        return tNorm === nNorm || tNorm.includes(nNorm) || nNorm.includes(tNorm);
    });
}
async function findAffectedForDate(db, date, therapistNames) {
    const [yr, mo, dy] = date.split("-").map(Number);
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayName = dayNames[new Date(yr, mo - 1, dy).getDay()] || "";
    const affected = [];
    const seenKeys = new Set();
    // 1. Single-date appointments
    const appts = await db
        .collection("appointments")
        .find({
        appointmentDate: date,
        bookingStatus: { $nin: ["cancelled", "Cancelled", "rejected", "Rejected"] },
    })
        .toArray();
    for (const a of appts) {
        const tName = String(a.therapistName || a.assignedTherapist || "");
        if (!matchesTherapistList(tName, therapistNames))
            continue;
        const phone = String(a.phoneNumber || a.phone || "").replace(/\D/g, "").slice(-10);
        const time = String(a.appointmentTime || "10:00");
        const childName = String(a.patientName || a.childName || "Child");
        const key = `${phone}_${time}_${childName.toLowerCase()}`;
        seenKeys.add(key);
        affected.push({
            source: "appointment",
            id: String(a._id),
            bookingId: a.bookingId,
            childName,
            parentName: String(a.parentName || "Parent"),
            phone,
            department: String(a.department || a.therapy_type || "Therapy"),
            therapistName: tName || "Therapist",
            time,
            date,
        });
    }
    // 2. Active recurring routines on that day of week
    if (dayName) {
        const schedules = await db.collection("childschedules").find({ status: "ACTIVE" }).toArray();
        for (const s of schedules) {
            const slots = s.recurring_slots || s.sessions || [];
            for (const slot of slots) {
                const sDay = String(slot.day_of_week || slot.dayOfWeek || "");
                if (sDay.toLowerCase() !== dayName.toLowerCase())
                    continue;
                const tName = String(slot.therapist_id || slot.therapistId || s.therapist_id || "");
                if (!matchesTherapistList(tName, therapistNames))
                    continue;
                const phone = String(s.parent_phone || s.phone || "").replace(/\D/g, "").slice(-10);
                const time = String(slot.start_time || slot.startTime || "10:00");
                const childName = String(s.child_name || s.childName || "Child");
                const key = `${phone}_${time}_${childName.toLowerCase()}`;
                if (seenKeys.has(key))
                    continue;
                seenKeys.add(key);
                affected.push({
                    source: "recurring",
                    id: String(s._id),
                    childName,
                    parentName: String(s.parent_name || "Parent"),
                    phone,
                    department: String(slot.department || slot.therapy_name || slot.therapy_type || s.therapy_type || "Therapy"),
                    therapistName: tName || "Therapist",
                    time,
                    date,
                });
            }
        }
    }
    return affected;
}
/**
 * GET /api/availability/affected-bookings?date=YYYY-MM-DD&therapists=Name1,Name2&fromTime=13:30&toTime=17:00
 * Lists all appointments & recurring sessions affected on a date (optionally filtered by half-day time range).
 */
availabilityRouter.get("/affected-bookings", async (req, res) => {
    try {
        const date = String(req.query.date || "").trim();
        if (!date) {
            res.status(400).json({ success: false, message: "date query param is required" });
            return;
        }
        const rawTherapists = String(req.query.therapists || "").trim();
        const therapistNames = rawTherapists
            ? rawTherapists.split(",").map((s) => s.trim()).filter(Boolean)
            : [];
        const fromTime = String(req.query.fromTime || "").trim();
        const toTime = String(req.query.toTime || "").trim();
        await connectMongoDb();
        const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
        if (!db) {
            res.status(500).json({ success: false, message: "Database not connected" });
            return;
        }
        let affected = await findAffectedForDate(db, date, therapistNames);
        if (fromTime && toTime) {
            const toMins = (t) => {
                const [h, m] = t.split(":").map(Number);
                return h * 60 + (m || 0);
            };
            const fM = toMins(fromTime);
            const tM = toMins(toTime);
            affected = affected.filter((item) => {
                const m = toMins(item.time);
                return m >= fM && m < tM;
            });
        }
        res.status(200).json({ success: true, count: affected.length, data: affected });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message || "Failed to find affected bookings" });
    }
});
/**
 * POST /api/availability/bulk-cancel-notify
 * Supports:
 *  - Full-day or Half-day (`isHalfDay`, `fromTime`, `toTime`)
 *  - Selective 1 or 2 children (`selectedSessionKeys`) or all affected
 *  - Action: `cancel` (`udai_appointment_cancelled`) OR `reschedule` (`udai_appointment_rescheduled`)
 */
availabilityRouter.post("/bulk-cancel-notify", async (req, res) => {
    try {
        const { date, therapistNames = [], scope = "therapist", // "clinic" | "therapist"
        reason = "Clinic unavailable", actionMode = "cancel", // "cancel" | "reschedule"
        isHalfDay = false, fromTime = "", toTime = "", selectedSessionKeys = null, // optional string[] of `${source}_${id}_${time}`
        rescheduleDate = "", rescheduleTime = "", rescheduleTherapist = "", cancelBookings = true, notifyWhatsApp = true, markLeaveOrHoliday = true, } = req.body || {};
        if (!date) {
            res.status(400).json({ success: false, message: "date is required" });
            return;
        }
        if (actionMode === "reschedule" && (!rescheduleDate || !rescheduleTime)) {
            res.status(400).json({ success: false, message: "rescheduleDate and rescheduleTime are required for reschedule" });
            return;
        }
        await connectMongoDb();
        const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
        if (!db) {
            res.status(500).json({ success: false, message: "Database not connected" });
            return;
        }
        const cleanDate = String(date).trim();
        const cleanReason = String(reason || "Clinic unavailable").trim();
        const targetTherapists = scope === "clinic" ? [] : Array.isArray(therapistNames) ? therapistNames.filter(Boolean) : [];
        // 1. Persist holiday, full-day leave, or partial half-day leave
        const now = new Date();
        if (markLeaveOrHoliday) {
            if (isHalfDay && fromTime && toTime && scope === "therapist" && targetTherapists.length > 0) {
                const therapistDocs = await db.collection("therapists").find({}).toArray();
                for (const tName of targetTherapists) {
                    const cleanT = tName.toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
                    const matchedDoc = therapistDocs.find((td) => {
                        const dn = String(td.name || "").toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
                        return dn === cleanT || dn.includes(cleanT) || cleanT.includes(dn);
                    });
                    if (matchedDoc?._id) {
                        await db.collection("therapistunavailabilities").insertOne({
                            therapistId: String(matchedDoc._id),
                            therapistName: tName,
                            date: cleanDate,
                            type: "partial",
                            startTime: String(fromTime).trim(),
                            endTime: String(toTime).trim(),
                            reason: cleanReason,
                            createdAt: now,
                        });
                    }
                }
            }
            else if (scope === "clinic" && !isHalfDay) {
                await db.collection("clinicholidays").updateOne({ date: cleanDate }, {
                    $set: { date: cleanDate, title: cleanReason, reason: cleanReason, updatedAt: now },
                    $setOnInsert: { createdAt: now },
                }, { upsert: true });
            }
            else if (targetTherapists.length > 0 && !isHalfDay) {
                for (const tName of targetTherapists) {
                    await db.collection("availabilities").updateOne({ therapistName: tName, date: cleanDate }, {
                        $set: { therapistName: tName, date: cleanDate, isAvailable: false, updatedAt: now },
                    }, { upsert: true });
                }
            }
        }
        // 2. Find affected appointments & recurring routines (filtered by half-day & selectedSessionKeys)
        let affected = await findAffectedForDate(db, cleanDate, targetTherapists);
        if (isHalfDay && fromTime && toTime) {
            const toMins = (t) => {
                const [h, m] = t.split(":").map(Number);
                return h * 60 + (m || 0);
            };
            const fM = toMins(String(fromTime));
            const tM = toMins(String(toTime));
            affected = affected.filter((item) => {
                const m = toMins(item.time);
                return m >= fM && m < tM;
            });
        }
        if (Array.isArray(selectedSessionKeys)) {
            const keySet = new Set(selectedSessionKeys.map(String));
            affected = affected.filter((item) => keySet.has(`${item.source}_${item.id}_${item.time}`));
        }
        let updatedCount = 0;
        let notifiedCount = 0;
        let failedNotifyCount = 0;
        for (const item of affected) {
            if (actionMode === "reschedule") {
                const newTherapist = String(rescheduleTherapist || item.therapistName || "Assigned Therapist").trim();
                if (item.source === "appointment") {
                    try {
                        await db.collection("appointments").updateOne({ _id: new mongoose.Types.ObjectId(item.id) }, {
                            $set: {
                                appointmentDate: String(rescheduleDate).trim(),
                                appointmentTime: String(rescheduleTime).trim(),
                                therapistName: newTherapist,
                                bookingStatus: "rescheduled",
                                status: "rescheduled",
                                rescheduleReason: cleanReason,
                                updatedAt: now.toISOString(),
                            },
                        });
                        if (item.bookingId) {
                            await db.collection("webhookmessages").updateMany({ $or: [{ bookingId: item.bookingId }, { "rawData.bookingId": item.bookingId }] }, {
                                $set: {
                                    appointmentDate: String(rescheduleDate).trim(),
                                    appointmentTime: String(rescheduleTime).trim(),
                                    assignedTherapist: newTherapist,
                                    status: "rescheduled",
                                    bookingStatus: "rescheduled",
                                    updatedAt: now,
                                },
                            });
                        }
                        updatedCount++;
                    }
                    catch (err) {
                        console.warn("[BulkReschedule] Failed updating appointment:", err?.message);
                    }
                }
                if (notifyWhatsApp && item.phone && item.phone.length >= 10) {
                    const waRes = await sendAppointmentRescheduledTemplate({
                        to: item.phone,
                        body1: item.parentName || "Parent",
                        body2: item.childName || "Child",
                        body3: item.department || "Therapy",
                        body4: `${String(rescheduleDate).trim()} at ${String(rescheduleTime).trim()}`,
                        body5: newTherapist,
                        rescheduleKey: `${cleanDate}_${rescheduleDate}_${rescheduleTime}_${item.phone}`,
                    });
                    if (waRes.success)
                        notifiedCount++;
                    else
                        failedNotifyCount++;
                }
            }
            else {
                if (cancelBookings && item.source === "appointment") {
                    try {
                        await db.collection("appointments").updateOne({ _id: new mongoose.Types.ObjectId(item.id) }, {
                            $set: {
                                bookingStatus: "cancelled",
                                status: "CANCELLED",
                                cancelReason: cleanReason,
                                updatedAt: now.toISOString(),
                            },
                        });
                        if (item.bookingId) {
                            await db.collection("webhookmessages").updateMany({ $or: [{ bookingId: item.bookingId }, { "rawData.bookingId": item.bookingId }] }, { $set: { status: "cancelled", bookingStatus: "cancelled", updatedAt: now } });
                        }
                        updatedCount++;
                    }
                    catch (err) {
                        console.warn("[BulkCancel] Failed cancelling appointment:", err?.message);
                    }
                }
                if (notifyWhatsApp && item.phone && item.phone.length >= 10) {
                    const waRes = await sendAppointmentCancelledTemplate({
                        to: item.phone,
                        body1: item.parentName || "Parent",
                        body2: item.childName || "Child",
                        body3: item.department || "Therapy",
                        body4: `${cleanDate} at ${item.time}`,
                        body5: cleanReason,
                        bookingId: `${cleanDate}_${item.phone}_${item.time}`,
                    });
                    if (waRes.success)
                        notifiedCount++;
                    else
                        failedNotifyCount++;
                }
            }
        }
        res.status(200).json({
            success: true,
            message: actionMode === "reschedule"
                ? `Rescheduled ${affected.length} session(s) to ${rescheduleDate} ${rescheduleTime}: ${notifiedCount} WhatsApp notification(s) sent.`
                : `Processed ${affected.length} session(s): ${updatedCount} cancelled, ${notifiedCount} WhatsApp notification(s) sent.`,
            data: {
                totalAffected: affected.length,
                updatedCount,
                notifiedCount,
                failedNotifyCount,
            },
        });
    }
    catch (error) {
        console.error("[BulkCancelNotify] Error:", error);
        res.status(500).json({ success: false, message: error.message || "Failed bulk action & notify" });
    }
});
/**
 * POST /api/availability/notify-booking-status
 * Sends WhatsApp template notification when an admin cancels or reschedules a booking.
 */
availabilityRouter.post("/notify-booking-status", async (req, res) => {
    try {
        const { type, phone, parentName, childName, department, dateTime, reasonOrTherapist, amount, bookingId, } = req.body || {};
        if (!phone || String(phone).replace(/\D/g, "").length < 10) {
            res.status(400).json({ success: false, message: "Valid phone is required" });
            return;
        }
        if (type === "cancelled") {
            const result = await sendAppointmentCancelledTemplate({
                to: String(phone),
                body1: String(parentName || "Parent"),
                body2: String(childName || "Child"),
                body3: String(department || "Therapy"),
                body4: String(dateTime || "Scheduled Slot"),
                body5: String(reasonOrTherapist || "Cancelled by clinic admin"),
                bookingId: String(bookingId || `CANCEL-${Date.now()}`),
            });
            res.status(200).json({ success: result.success, data: result });
            return;
        }
        if (type === "rescheduled") {
            const result = await sendAppointmentRescheduledTemplate({
                to: String(phone),
                body1: String(parentName || "Parent"),
                body2: String(childName || "Child"),
                body3: String(department || "Therapy"),
                body4: String(dateTime || "Updated Slot"),
                body5: String(reasonOrTherapist || "Assigned Therapist"),
                rescheduleKey: String(bookingId || `RESCH-${Date.now()}`),
            });
            res.status(200).json({ success: result.success, data: result });
            return;
        }
        if (type === "appointment_reminder") {
            const result = await sendAppointmentReminderTemplate({
                to: String(phone),
                body1: String(parentName || "Parent"),
                body2: String(childName || "Child"),
                body3: String(department || "Therapy"),
                body4: String(dateTime || "Scheduled Slot"),
                reminderKey: String(bookingId || `REM-${Date.now()}`),
            });
            res.status(200).json({ success: result.success, data: result });
            return;
        }
        if (type === "payment_reminder") {
            const result = await sendPaymentPendingReminderTemplate({
                to: String(phone),
                body1: String(parentName || "Parent"),
                body2: String(childName || "Child"),
                body3: String(department || "Therapy"),
                body4: String(dateTime || "Scheduled Slot"),
                body5: String(amount || "₹800"),
                bookingId: String(bookingId || `PAYREM-${Date.now()}`),
            });
            res.status(200).json({ success: result.success, data: result });
            return;
        }
        res.status(400).json({ success: false, message: "Invalid notification type" });
    }
    catch (error) {
        console.error("[NotifyBookingStatus] Error:", error?.message || error);
        res.status(500).json({ success: false, message: error?.message || "Notification failed" });
    }
});
export default availabilityRouter;
