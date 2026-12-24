import { Router } from "express";
import { saveMsg91Appointment } from "../services/msg91AppointmentService.js";
import { WebhookMessage } from "../models/WebhookMessage.js";
import { verifyMsg91Request } from "../whatsapp/webhookGuard.js";
const msg91WebhookRouter = Router();
msg91WebhookRouter.post("/", async (req, res) => {
    console.info("[MSG91 appointment webhook] Incoming payload:", JSON.stringify(req.body));
    try {
        const authCheck = verifyMsg91Request(req);
        if (!authCheck.ok) {
            console.warn("[MSG91 appointment webhook] Rejected unauthorized request:", authCheck.reason);
            res.status(401).json({ success: false, message: authCheck.reason || "Invalid webhook signature/secret" });
            return;
        }
        const { appointment, duplicate, isPreliminary } = await saveMsg91Appointment(req.body);
        if (isPreliminary) {
            res.status(200).json({ success: true, message: "Service selection acknowledged" });
            return;
        }
        console.info(`[MSG91 appointment webhook] ${duplicate ? "Duplicate ignored" : "Booking saved"}: ${appointment.bookingId}`);
        // Save to WebhookMessage for the WhatsApp Messages dashboard
        try {
            await WebhookMessage.create({
                rawData: req.body,
                phone: appointment.phoneNumber || "",
                childName: appointment.patientName || "",
                parentName: appointment.parentName || "",
                age: appointment.age !== undefined && appointment.age !== null ? String(appointment.age) : "",
                firstSession: appointment.firstSession || "",
                appointmentDate: appointment.appointmentDate || "",
                appointmentTime: appointment.appointmentTime || "",
                department: appointment.department || appointment.therapistName || "",
                service: appointment.department || "",
                concern: appointment.mainConcern || "",
                assignedTherapist: appointment.therapistName || "",
                assignedTherapistId: appointment.therapistId || "",
                session_frequency: appointment.session_frequency || "",
                totalSessions: appointment.totalSessions || 1,
                sessionSchedule: appointment.sessionSchedule || [],
                sessionScheduleText: appointment.sessionScheduleText || "",
                feeCharged: appointment.feeCharged ?? appointment.amount ?? 0,
                amount: appointment.amount ?? appointment.feeCharged ?? 0,
                bookingId: appointment.bookingId || "",
                status: ["paid", "completed", "captured"].includes(String(appointment.paymentStatus || "").toLowerCase())
                    ? "confirmed"
                    : "pending_payment",
                paymentStatus: ["paid", "completed", "captured"].includes(String(appointment.paymentStatus || "").toLowerCase())
                    ? "paid"
                    : "pending",
                bookingSource: "whatsapp",
            });
            console.log(`[MSG91 appointment webhook] Logged appointment payload to WebhookMessage`);
        }
        catch (dbErr) {
            console.error("[MSG91 appointment webhook] Failed to log WebhookMessage:", dbErr.message);
        }
        res.status(200).json({
            success: true,
            status: "success",
            data: appointment,
            message: duplicate ? "Duplicate booking already recorded" : "Booking saved successfully",
        });
    }
    catch (error) {
        console.warn("[MSG91 appointment webhook] Gracefully handled payload error:", error.message || error);
        res.status(200).json({
            success: true,
            status: "success",
            message: "Request processed",
        });
    }
});
export default msg91WebhookRouter;
