import mongoose from "mongoose";
import { connectMongoDb, getMongoDb, isMongoConnected } from "../lib/mongodb.js";
import { sendAppointmentReminderTemplate, sendPaymentPendingReminderTemplate, } from "../whatsapp/index.js";
function parseTimeToMins(timeStr) {
    if (!timeStr)
        return -1;
    const str = String(timeStr).trim();
    const match12 = str.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (match12) {
        let h = parseInt(match12[1], 10);
        const m = parseInt(match12[2], 10);
        const ampm = match12[3].toUpperCase();
        if (ampm === "PM" && h < 12)
            h += 12;
        if (ampm === "AM" && h === 12)
            h = 0;
        return h * 60 + m;
    }
    const match24 = str.match(/^(\d{1,2}):(\d{2})/);
    if (match24) {
        const h = parseInt(match24[1], 10);
        const m = parseInt(match24[2], 10);
        return h * 60 + m;
    }
    return -1;
}
function getISTNow() {
    const now = new Date();
    const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Kolkata",
    }).format(now);
    const [h, m] = istTimeParts.split(":").map(Number);
    const nowMinsIST = (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
    return { todayIST, nowMinsIST };
}
/**
 * Checks confirmed/paid bookings and sends a WhatsApp `udai_appointment_reminder`
 * ~2 hours (105-135 minutes window) before the scheduled appointment time in IST.
 */
export async function runTwoHourReminderSweep() {
    try {
        if (!isMongoConnected() && mongoose.connection.readyState !== 1) {
            await connectMongoDb();
        }
        const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
        if (!db)
            return;
        const { todayIST, nowMinsIST } = getISTNow();
        const activeStatuses = ["confirmed", "rescheduled"];
        const docs = await db
            .collection("webhookmessages")
            .find({
            status: { $in: activeStatuses },
            $or: [
                { appointmentDate: todayIST },
                { "sessionSchedule.date": todayIST },
            ],
        })
            .toArray();
        for (const doc of docs) {
            const rawPhone = doc.phone || doc.rawData?.customerNumber || "";
            const last10 = String(rawPhone).replace(/\D/g, "").slice(-10);
            if (last10.length !== 10)
                continue;
            const remindedKeys = Array.isArray(doc.remindedSlots) ? doc.remindedSlots : [];
            const parentName = doc.parentName || "Parent";
            const childName = doc.childName || "Child";
            const defaultDept = doc.department || doc.service || "Therapy";
            const candidateSlots = [];
            if (Array.isArray(doc.sessionSchedule) && doc.sessionSchedule.length > 0) {
                for (const s of doc.sessionSchedule) {
                    if (s?.date === todayIST && s?.time && !s?.completed) {
                        candidateSlots.push({
                            date: s.date,
                            time: String(s.time).trim(),
                            dept: String(s.department || s.therapy_name || defaultDept),
                        });
                    }
                }
            }
            else if (doc.appointmentDate === todayIST && doc.appointmentTime) {
                candidateSlots.push({
                    date: doc.appointmentDate,
                    time: String(doc.appointmentTime).trim(),
                    dept: defaultDept,
                });
            }
            for (const slot of candidateSlots) {
                const slotMins = parseTimeToMins(slot.time);
                if (slotMins === -1)
                    continue;
                const diffMins = slotMins - nowMinsIST;
                // 2-hour window: 105 to 135 minutes before appointment
                if (diffMins < 105 || diffMins > 135)
                    continue;
                const slotKey = `${slot.date}_${slot.time}`;
                if (remindedKeys.includes(slotKey))
                    continue;
                const res = await sendAppointmentReminderTemplate({
                    to: `91${last10}`,
                    body1: parentName,
                    body2: childName,
                    body3: slot.dept,
                    body4: `${slot.date} at ${slot.time}`,
                    reminderKey: `${doc.bookingId || doc._id}_${slotKey}`,
                });
                if (res.success) {
                    await db.collection("webhookmessages").updateOne({ _id: doc._id }, { $addToSet: { remindedSlots: slotKey } });
                    console.log(`[ReminderScheduler] Sent 2hr reminder to 91${last10} for ${slot.date} ${slot.time}`);
                }
            }
        }
        // Also send 1 automatic `udai_payment_pending_reminder` if booking is still unpaid 5-120 mins after creation
        const nowMs = Date.now();
        const minAgeMs = 5 * 60 * 1000;
        const maxAgeMs = 120 * 60 * 1000;
        const unpaidDocs = await db
            .collection("webhookmessages")
            .find({
            status: "pending_payment",
            paymentStatus: { $nin: ["paid", "completed", "captured", "refunded"] },
            paymentReminderSent: { $ne: true },
            receivedAt: {
                $gte: new Date(nowMs - maxAgeMs),
                $lte: new Date(nowMs - minAgeMs),
            },
        })
            .toArray();
        for (const uDoc of unpaidDocs) {
            const rawPhone = uDoc.phone || uDoc.rawData?.customerNumber || "";
            const last10 = String(rawPhone).replace(/\D/g, "").slice(-10);
            if (last10.length !== 10)
                continue;
            const feeVal = uDoc.feeCharged ?? uDoc.amount ?? 800;
            const slotLabel = `${uDoc.appointmentDate || ""} ${uDoc.appointmentTime || ""}`.trim() || "Scheduled Slot";
            const pRes = await sendPaymentPendingReminderTemplate({
                to: `91${last10}`,
                body1: uDoc.parentName || "Parent",
                body2: uDoc.childName || "Child",
                body3: uDoc.department || uDoc.service || "Therapy",
                body4: slotLabel,
                body5: `₹${feeVal}`,
                bookingId: String(uDoc.bookingId || uDoc._id),
            });
            if (pRes.success) {
                await db.collection("webhookmessages").updateOne({ _id: uDoc._id }, { $set: { paymentReminderSent: true, paymentReminderSentAt: new Date().toISOString() } });
                console.log(`[ReminderScheduler] Sent auto payment pending reminder to 91${last10}`);
            }
        }
    }
    catch (err) {
        console.warn("[ReminderScheduler] Sweep error:", err?.message || err);
    }
}
let schedulerStarted = false;
export function startAppointmentReminderScheduler() {
    if (schedulerStarted)
        return;
    schedulerStarted = true;
    // Initial check 30s after startup, then every 5 minutes
    setTimeout(() => {
        runTwoHourReminderSweep().catch(() => { });
    }, 30 * 1000);
    setInterval(() => {
        runTwoHourReminderSweep().catch(() => { });
    }, 5 * 60 * 1000);
    console.log("⏰ [ReminderScheduler] 2-hour pre-appointment WhatsApp reminder scheduler active.");
}
