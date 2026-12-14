import mongoose from "mongoose";
import { connectMongoDb, getMongoDb, isMongoConnected } from "../lib/mongodb.js";
import { verifyMsg91Request } from "../whatsapp/webhookGuard.js";
/**
 * Normalizes phone numbers to digits only
 */
function normalizePhone(value) {
    return String(value ?? "").replace(/[^\d]/g, "");
}
/**
 * Extracts a value from multiple possible object keys
 */
function pickFirst(obj, ...keys) {
    if (!obj || typeof obj !== "object")
        return "";
    for (const key of keys) {
        const val = obj[key];
        if (val !== undefined && val !== null && val !== "") {
            if (typeof val === "string" && val.trim() !== "")
                return val.trim();
            if (typeof val === "number" || typeof val === "boolean")
                return String(val);
            if (typeof val === "object") {
                const inner = String(val.value ?? val.id ?? val.reference_id ?? val.transaction_id ?? val.order_id ?? "").trim();
                if (inner)
                    return inner;
            }
        }
    }
    return "";
}
/**
 * Recursively searches or pulls fields from standard & nested MSG91 / WhatsApp webhook payloads
 */
function extractPaymentData(payload) {
    const body = payload || {};
    const data = body.data ?? body.payload ?? body.variables ?? body;
    const messages = body.data?.payload?.payload?.messages
        ?? body.entry?.[0]?.changes?.[0]?.value?.messages
        ?? body.messages
        ?? [];
    const message = messages[0] || {};
    const interactivePayment = message.interactive?.payment ?? message.payment ?? {};
    const orderDetails = message.order ?? {};
    // Extract phone number from all possible locations
    const rawPhone = pickFirst(data, "phoneNumber", "phone_number", "phone", "mobile", "mobileNumber", "customerPhone", "customer_phone", "sender", "from", "wa_id", "wa_number", "whatsapp_number", "customerNumber") ||
        pickFirst(body, "phone", "phoneNumber", "mobile", "from", "wa_id", "customerNumber") ||
        pickFirst(message, "from", "wa_id") ||
        "";
    const cleanPhone = normalizePhone(rawPhone);
    // Extract transaction ID / Payment reference
    const transactionId = pickFirst(data, "transaction_id", "transactionId", "txn_id", "txnId", "payment_id", "paymentId", "razorpay_payment_id", "gateway_payment_id", "reference_id", "ref_id", "requestId", "uuid") ||
        pickFirst(interactivePayment, "reference_id", "payment_id", "transaction_id") ||
        pickFirst(body, "transactionId", "transaction_id", "txnId", "paymentId", "requestId", "uuid") ||
        message.id ||
        "";
    // Extract order ID
    const orderId = pickFirst(data, "order_id", "orderId", "booking_id", "bookingId", "order_reference_id") ||
        pickFirst(orderDetails, "reference_id", "order_id") ||
        pickFirst(interactivePayment, "order_id") ||
        pickFirst(body, "orderId", "order_id", "bookingId", "booking_id") ||
        "";
    // Extract event / status
    const event = pickFirst(body, "event", "eventType", "type", "action") ||
        pickFirst(data, "event", "status", "payment_status", "order_status", "state") ||
        pickFirst(interactivePayment, "status", "payment_status") ||
        pickFirst(orderDetails, "status", "order_status") ||
        "";
    // Extract amount if present
    const amount = pickFirst(data, "amount", "order_amount", "paid_amount", "total_amount") ||
        pickFirst(interactivePayment, "amount") ||
        pickFirst(body, "amount") ||
        "";
    return {
        rawPhone,
        cleanPhone,
        transactionId,
        orderId,
        event,
        amount,
    };
}
/**
 * POST /api/msg91/payment-webhook
 * Handles MSG91 Native WhatsApp In-Chat Payment Webhooks
 */
export async function handleMsg91PaymentWebhook(req, res) {
    const authCheck = verifyMsg91Request(req);
    if (!authCheck.ok) {
        console.warn("🔒 [MSG91 Payment Webhook] Rejected unauthorized request:", authCheck.reason);
        res.status(401).json({ success: false, message: authCheck.reason || "Unauthorized" });
        return;
    }
    const payload = req.body;
    console.log("=================================================");
    console.log("💳 [MSG91 Payment Webhook] Received incoming payload:");
    console.log(JSON.stringify(payload, null, 2));
    console.log("=================================================");
    try {
        const { cleanPhone, rawPhone, transactionId, orderId, event, amount } = extractPaymentData(payload);
        console.log(`🔍 [MSG91 Payment Webhook] Parsed Details:`, {
            phone: cleanPhone || rawPhone,
            transactionId,
            orderId,
            event,
            amount,
        });
        // Check if status/event indicates cancellation/failure vs actual payment success
        // (Common success values: 'payment_success', 'PAID', 'paid', 'success', 'captured', 'completed', 'order_status: PAID')
        const normalizedEvent = event.toLowerCase().trim();
        const isPaymentCancelledOrFailed = normalizedEvent.includes("cancel") ||
            normalizedEvent.includes("fail") ||
            normalizedEvent.includes("reject") ||
            normalizedEvent.includes("declin") ||
            normalizedEvent.includes("expir") ||
            normalizedEvent.includes("abandon") ||
            normalizedEvent.includes("void") ||
            normalizedEvent.includes("error");
        const isPaymentSuccess = !isPaymentCancelledOrFailed &&
            (normalizedEvent.includes("success") ||
                normalizedEvent.includes("paid") ||
                normalizedEvent.includes("captured") ||
                normalizedEvent.includes("completed") ||
                normalizedEvent.includes("order_status: paid") ||
                (!normalizedEvent && Boolean(transactionId)));
        // Ensure MongoDB connection is active
        let db = null;
        try {
            await connectMongoDb();
            if (isMongoConnected()) {
                db = getMongoDb();
            }
            else if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
                db = mongoose.connection.db;
            }
        }
        catch (dbConnErr) {
            console.warn("[MSG91 Payment Webhook] connectMongoDb fallback to mongoose connection:", dbConnErr.message);
            if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
                db = mongoose.connection.db;
            }
        }
        if (!db) {
            console.error("🚨 [MSG91 Payment Webhook] Could not establish MongoDB database connection.");
            res.status(200).json({ success: true, message: "Database connection not ready, webhook acknowledged" });
            return;
        }
        const appointmentsCollection = db.collection("appointments");
        // Build phone matching patterns (e.g. 10 digits, +91, 91)
        const phoneVariants = [];
        if (cleanPhone) {
            phoneVariants.push(cleanPhone);
            if (cleanPhone.length === 10) {
                phoneVariants.push(`91${cleanPhone}`);
                phoneVariants.push(`+91${cleanPhone}`);
            }
            else if (cleanPhone.length === 12 && cleanPhone.startsWith("91")) {
                phoneVariants.push(cleanPhone.slice(2));
                phoneVariants.push(`+${cleanPhone}`);
            }
        }
        if (rawPhone && !phoneVariants.includes(rawPhone)) {
            phoneVariants.push(rawPhone);
        }
        // 1. Build Query for finding the appointment
        const queryConditions = [];
        // If orderId or bookingId is present, prioritize finding by that exact ID
        if (orderId) {
            queryConditions.push({ bookingId: orderId });
            queryConditions.push({ orderId: orderId });
        }
        // If transactionId is present, check if appointment already has it
        if (transactionId) {
            queryConditions.push({ transactionId: transactionId });
        }
        // Match by phone number if available
        if (phoneVariants.length > 0) {
            queryConditions.push({ phoneNumber: { $in: phoneVariants } });
            queryConditions.push({ phone: { $in: phoneVariants } });
        }
        const searchQuery = {};
        if (queryConditions.length > 0) {
            searchQuery.$or = queryConditions;
        }
        // First try to find the latest appointment matching query where paymentStatus is 'pending'
        let appointment = await appointmentsCollection
            .find({
            ...searchQuery,
            paymentStatus: { $in: ["pending", "unpaid", "pending_payment", "created"] },
        })
            .sort({ createdAt: -1, _id: -1 })
            .limit(1)
            .next();
        // If no pending appointment found, find latest appointment for this phone/order regardless of status
        if (!appointment && queryConditions.length > 0) {
            appointment = await appointmentsCollection
                .find(searchQuery)
                .sort({ createdAt: -1, _id: -1 })
                .limit(1)
                .next();
        }
        const effectiveTxnId = transactionId || orderId || `TXN-${Date.now()}`;
        const nowIso = new Date().toISOString();
        const nowDate = new Date();
        // If order was cancelled / payment failed / not explicitly successful, NEVER mark as paid or confirmed!
        if (!isPaymentSuccess) {
            const cancelOrFailStatus = isPaymentCancelledOrFailed ? "cancelled" : (normalizedEvent || "pending");
            console.warn(`⚠️ [MSG91 Payment Webhook] Order NOT confirmed (event="${event || "empty"}", status="${cancelOrFailStatus}")`);
            if (appointment && isPaymentCancelledOrFailed) {
                await appointmentsCollection.updateOne({ _id: appointment._id }, {
                    $set: {
                        paymentStatus: "cancelled",
                        bookingStatus: "cancelled",
                        status: "CANCELLED",
                        updatedAt: nowIso,
                    },
                });
                try {
                    if (appointment.bookingId) {
                        await db.collection("routineBookings").updateOne({ bookingId: appointment.bookingId }, { $set: { paymentStatus: "cancelled", bookingStatus: "cancelled", status: "CANCELLED", updatedAt: nowDate } });
                        await db.collection("chatbotsubmissions").updateOne({ transactionId: appointment.bookingId }, { $set: { paymentStatus: "cancelled", status: "cancelled", updatedAt: nowDate } });
                    }
                    const bookingKey = appointment.bookingId || orderId || transactionId;
                    if (bookingKey) {
                        await db.collection("webhookmessages").updateOne({ $or: [{ bookingId: bookingKey }, { "rawData.bookingId": bookingKey }] }, { $set: { paymentStatus: "cancelled", status: "cancelled", bookingStatus: "cancelled", updatedAt: nowDate } });
                    }
                }
                catch (cancelSyncErr) {
                    console.warn("⚠️ [MSG91 Payment Webhook] cancel sync warning:", cancelSyncErr.message);
                }
            }
            res.status(200).json({
                success: false,
                payment_confirmed: false,
                booking_confirmed: false,
                status: cancelOrFailStatus,
                appointmentId: appointment?._id || appointment?.bookingId || null,
                message: isPaymentCancelledOrFailed
                    ? "Order was cancelled or payment failed. Booking not confirmed."
                    : "Payment not completed yet.",
            });
            return;
        }
        if (appointment) {
            const updateResult = await appointmentsCollection.updateOne({ _id: appointment._id }, {
                $set: {
                    paymentStatus: "completed",
                    bookingStatus: "confirmed",
                    transactionId: effectiveTxnId,
                    ...(orderId ? { orderId } : {}),
                    ...(amount ? { amountPaid: amount } : {}),
                    paymentCompletedAt: nowIso,
                    updatedAt: nowIso,
                },
            });
            console.log(`✅ [MSG91 Payment Webhook] Updated appointment (${appointment._id || appointment.bookingId}):`, {
                matchedCount: updateResult.matchedCount,
                modifiedCount: updateResult.modifiedCount,
                paymentStatus: "completed",
                bookingStatus: "confirmed",
                transactionId: effectiveTxnId,
            });
            // Also sync updates to chatbotsubmissions collection for this single transaction
            try {
                const txnTarget = appointment.bookingId || effectiveTxnId;
                if (txnTarget) {
                    await db.collection("chatbotsubmissions").updateOne({ transactionId: txnTarget }, {
                        $set: {
                            paymentStatus: "completed",
                            status: "confirmed",
                            transactionId: effectiveTxnId,
                            updatedAt: nowDate,
                        },
                    });
                }
            }
            catch (syncErr) {
                console.warn("⚠️ [MSG91 Payment Webhook] chatbotsubmissions sync warning:", syncErr.message);
            }
            // Also sync to webhookmessages collection for ONLY this specific session document
            try {
                const bookingKey = appointment.bookingId || orderId || effectiveTxnId;
                let targetWh = null;
                if (bookingKey) {
                    targetWh = await db.collection("webhookmessages").findOne({
                        $or: [
                            { bookingId: bookingKey },
                            { "rawData.bookingId": bookingKey },
                            { transactionId: effectiveTxnId },
                        ],
                    });
                }
                if (!targetWh && phoneVariants.length > 0) {
                    // Find ONLY the single matching webhook document for this appointment
                    const whFilter = { phone: { $in: phoneVariants } };
                    if (appointment.appointmentDate) {
                        whFilter.appointmentDate = appointment.appointmentDate;
                    }
                    targetWh = await db.collection("webhookmessages").findOne(whFilter, { sort: { receivedAt: -1, createdAt: -1, _id: -1 } });
                }
                if (targetWh) {
                    await db.collection("webhookmessages").updateOne({ _id: targetWh._id }, {
                        $set: {
                            status: "confirmed",
                            paymentStatus: "completed",
                            ...(effectiveTxnId ? { transactionId: effectiveTxnId } : {}),
                            updatedAt: nowDate,
                        },
                    });
                    console.log(`✅ [MSG91 Payment Webhook] Updated specific webhook message (_id: ${targetWh._id})`);
                }
            }
            catch (syncErr) {
                console.warn("⚠️ [MSG91 Payment Webhook] webhookmessages sync warning:", syncErr.message);
            }
        }
        else {
            console.warn(`⚠️ [MSG91 Payment Webhook] No matching appointment record found for query:`, searchQuery);
        }
        // Always return 200 OK to acknowledge MSG91 webhook
        res.status(200).json({
            success: true,
            payment_confirmed: true,
            booking_confirmed: true,
            status: "paid",
            message: appointment ? "Appointment payment marked as completed" : "Webhook received and logged",
            appointmentId: appointment?._id || appointment?.bookingId || null,
            transactionId: effectiveTxnId,
        });
    }
    catch (error) {
        console.error("❌ [MSG91 Payment Webhook] Error processing payment webhook:", error.message || error);
        // Still return 200 so MSG91 doesn't perpetually retry on uncaught format exceptions
        res.status(200).json({
            success: true,
            error: error.message || "Internal processing error acknowledged",
        });
    }
}
