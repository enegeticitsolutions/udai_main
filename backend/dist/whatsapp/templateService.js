import { WHATSAPP_TEMPLATES, buildTextComponents, } from "./templates/index.js";
import { sendTemplateMessage, } from "./whatsappClient.js";
// In-memory idempotency cache (prevents accidental duplicate template sends for the same bookingId)
const recentSentCache = new Map();
const DEDUPE_TTL_MS = 5 * 60 * 1000;
function markAndCheckDuplicate(dedupeKey) {
    if (!dedupeKey)
        return false;
    const now = Date.now();
    // Prune expired entries
    for (const [k, ts] of recentSentCache.entries()) {
        if (now - ts > DEDUPE_TTL_MS)
            recentSentCache.delete(k);
    }
    if (recentSentCache.has(dedupeKey))
        return true;
    recentSentCache.set(dedupeKey, now);
    return false;
}
/**
 * Sends the approved `udai_booking_confirmed` WhatsApp template.
 * Validates & sanitizes all 5 required body parameters (`body_1` .. `body_5`).
 */
export async function sendBookingConfirmedTemplate(input) {
    const dedupeKey = input.bookingId
        ? `udai_booking_confirmed:${input.bookingId}:${input.to}`
        : undefined;
    if (markAndCheckDuplicate(dedupeKey)) {
        console.log(`[WhatsApp Template] Skipped duplicate send for ${dedupeKey}`);
        return { success: true, data: { skippedDuplicate: true } };
    }
    const tpl = WHATSAPP_TEMPLATES.BOOKING_CONFIRMED;
    const components = buildTextComponents([
        input.body1,
        input.body2,
        input.body3,
        input.body4,
        input.body5,
    ]);
    return sendTemplateMessage({
        to: input.to,
        templateName: tpl.name,
        languageCode: tpl.language.code,
        namespace: tpl.namespace,
        components,
    });
}
/**
 * Sends the approved `udai_appointment_reminder` WhatsApp template.
 * Validates & sanitizes all 4 required body parameters (`body_1` .. `body_4`).
 */
export async function sendAppointmentReminderTemplate(input) {
    const dedupeKey = input.reminderKey
        ? `udai_appointment_reminder:${input.reminderKey}:${input.to}`
        : undefined;
    if (markAndCheckDuplicate(dedupeKey)) {
        console.log(`[WhatsApp Template] Skipped duplicate reminder for ${dedupeKey}`);
        return { success: true, data: { skippedDuplicate: true } };
    }
    const tpl = WHATSAPP_TEMPLATES.APPOINTMENT_REMINDER;
    const components = buildTextComponents([
        input.body1,
        input.body2,
        input.body3,
        input.body4,
    ]);
    return sendTemplateMessage({
        to: input.to,
        templateName: tpl.name,
        languageCode: tpl.language.code,
        namespace: tpl.namespace,
        components,
    });
}
/**
 * Sends the approved `udai_appointment_cancelled` WhatsApp template.
 * Validates & sanitizes all 5 required body parameters (`body_1` .. `body_5`).
 */
export async function sendAppointmentCancelledTemplate(input) {
    const dedupeKey = input.bookingId
        ? `udai_appointment_cancelled:${input.bookingId}:${input.to}`
        : undefined;
    if (markAndCheckDuplicate(dedupeKey)) {
        console.log(`[WhatsApp Template] Skipped duplicate cancellation notice for ${dedupeKey}`);
        return { success: true, data: { skippedDuplicate: true } };
    }
    const tpl = WHATSAPP_TEMPLATES.APPOINTMENT_CANCELLED;
    const components = buildTextComponents([
        input.body1,
        input.body2,
        input.body3,
        input.body4,
        input.body5,
    ]);
    return sendTemplateMessage({
        to: input.to,
        templateName: tpl.name,
        languageCode: tpl.language.code,
        namespace: tpl.namespace,
        components,
    });
}
/**
 * Sends the approved `udai_appointment_rescheduled` WhatsApp template.
 * Validates & sanitizes all 5 required body parameters (`body_1` .. `body_5`).
 */
export async function sendAppointmentRescheduledTemplate(input) {
    const dedupeKey = input.rescheduleKey
        ? `udai_appointment_rescheduled:${input.rescheduleKey}:${input.to}`
        : undefined;
    if (markAndCheckDuplicate(dedupeKey)) {
        console.log(`[WhatsApp Template] Skipped duplicate reschedule notice for ${dedupeKey}`);
        return { success: true, data: { skippedDuplicate: true } };
    }
    const tpl = WHATSAPP_TEMPLATES.APPOINTMENT_RESCHEDULED;
    const components = buildTextComponents([
        input.body1,
        input.body2,
        input.body3,
        input.body4,
        input.body5,
    ]);
    return sendTemplateMessage({
        to: input.to,
        templateName: tpl.name,
        languageCode: tpl.language.code,
        namespace: tpl.namespace,
        components,
    });
}
/**
 * Sends the approved `udai_payment_pending_reminder` WhatsApp template.
 * Validates & sanitizes all 5 required body parameters (`body_1` .. `body_5`).
 */
export async function sendPaymentPendingReminderTemplate(input) {
    const dedupeKey = input.bookingId
        ? `udai_payment_pending_reminder:${input.bookingId}:${input.to}`
        : undefined;
    if (markAndCheckDuplicate(dedupeKey)) {
        console.log(`[WhatsApp Template] Skipped duplicate payment reminder for ${dedupeKey}`);
        return { success: true, data: { skippedDuplicate: true } };
    }
    const tpl = WHATSAPP_TEMPLATES.PAYMENT_PENDING_REMINDER;
    const components = buildTextComponents([
        input.body1,
        input.body2,
        input.body3,
        input.body4,
        input.body5,
    ]);
    return sendTemplateMessage({
        to: input.to,
        templateName: tpl.name,
        languageCode: tpl.language.code,
        namespace: tpl.namespace,
        components,
    });
}
