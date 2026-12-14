import { sendTextMessage, sendTemplateMessage, sendBookingConfirmedTemplate, sendAppointmentReminderTemplate, sendAppointmentCancelledTemplate, sendAppointmentRescheduledTemplate, sendPaymentPendingReminderTemplate, WHATSAPP_TEMPLATES, } from "../whatsapp/index.js";
/**
 * Sends a free-form text message via MSG91 WhatsApp API.
 * MSG91 supports free-form messages only for replies within 24h window.
 * For outbound (first contact), templates are required.
 */
export async function sendWhatsAppText(to, message) {
    await sendTextMessage(to, message);
}
/**
 * Sends a template message via MSG91 WhatsApp API.
 * Used for outbound (first contact) messages.
 */
export async function sendWhatsAppTemplate(to, templateName, languageCode = "en", components = {}, namespace = null) {
    const matchedTemplate = Object.values(WHATSAPP_TEMPLATES).find((t) => t.name === templateName);
    const resolvedNamespace = namespace ?? matchedTemplate?.namespace ?? null;
    return sendTemplateMessage({
        to,
        templateName,
        languageCode,
        namespace: resolvedNamespace,
        components,
    });
}
export { sendBookingConfirmedTemplate, sendAppointmentReminderTemplate, sendAppointmentCancelledTemplate, sendAppointmentRescheduledTemplate, sendPaymentPendingReminderTemplate, WHATSAPP_TEMPLATES, };
