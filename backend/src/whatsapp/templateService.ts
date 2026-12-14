import {
  WHATSAPP_TEMPLATES,
  buildTextComponents,
} from "./templates/index.js";
import {
  sendTemplateMessage,
  type WhatsAppSendResult,
} from "./whatsappClient.js";

// In-memory idempotency cache (prevents accidental duplicate template sends for the same bookingId)
const recentSentCache = new Map<string, number>();
const DEDUPE_TTL_MS = 5 * 60 * 1000;

function markAndCheckDuplicate(dedupeKey?: string): boolean {
  if (!dedupeKey) return false;
  const now = Date.now();
  // Prune expired entries
  for (const [k, ts] of recentSentCache.entries()) {
    if (now - ts > DEDUPE_TTL_MS) recentSentCache.delete(k);
  }
  if (recentSentCache.has(dedupeKey)) return true;
  recentSentCache.set(dedupeKey, now);
  return false;
}

export interface BookingConfirmedTemplateInput {
  to: string;
  body1: string; // e.g., Parent / Child Name
  body2: string; // e.g., Service / Department
  body3: string; // e.g., Date / Schedule summary
  body4: string; // e.g., Time / Therapist
  body5: string; // e.g., Booking ID / Fee / Clinic note
  bookingId?: string; // Optional idempotency key to prevent duplicate sends
}

/**
 * Sends the approved `udai_booking_confirmed` WhatsApp template.
 * Validates & sanitizes all 5 required body parameters (`body_1` .. `body_5`).
 */
export async function sendBookingConfirmedTemplate(
  input: BookingConfirmedTemplateInput
): Promise<WhatsAppSendResult> {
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

export interface AppointmentReminderTemplateInput {
  to: string;
  body1: string;
  body2: string;
  body3: string;
  body4: string;
  reminderKey?: string; // Optional idempotency key (e.g. bookingId + date)
}

/**
 * Sends the approved `udai_appointment_reminder` WhatsApp template.
 * Validates & sanitizes all 4 required body parameters (`body_1` .. `body_4`).
 */
export async function sendAppointmentReminderTemplate(
  input: AppointmentReminderTemplateInput
): Promise<WhatsAppSendResult> {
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

export interface AppointmentCancelledTemplateInput {
  to: string;
  body1: string; // Parent Name
  body2: string; // Child Name
  body3: string; // Service / Department
  body4: string; // Date & Time
  body5: string; // Reason
  bookingId?: string;
}

/**
 * Sends the approved `udai_appointment_cancelled` WhatsApp template.
 * Validates & sanitizes all 5 required body parameters (`body_1` .. `body_5`).
 */
export async function sendAppointmentCancelledTemplate(
  input: AppointmentCancelledTemplateInput
): Promise<WhatsAppSendResult> {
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

export interface AppointmentRescheduledTemplateInput {
  to: string;
  body1: string; // Parent Name
  body2: string; // Child Name
  body3: string; // Service / Department
  body4: string; // New Date & Time
  body5: string; // Therapist Name
  rescheduleKey?: string;
}

/**
 * Sends the approved `udai_appointment_rescheduled` WhatsApp template.
 * Validates & sanitizes all 5 required body parameters (`body_1` .. `body_5`).
 */
export async function sendAppointmentRescheduledTemplate(
  input: AppointmentRescheduledTemplateInput
): Promise<WhatsAppSendResult> {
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

export interface PaymentPendingReminderTemplateInput {
  to: string;
  body1: string; // Parent Name
  body2: string; // Child Name
  body3: string; // Service / Department
  body4: string; // Date & Time
  body5: string; // Amount
  bookingId?: string;
}

/**
 * Sends the approved `udai_payment_pending_reminder` WhatsApp template.
 * Validates & sanitizes all 5 required body parameters (`body_1` .. `body_5`).
 */
export async function sendPaymentPendingReminderTemplate(
  input: PaymentPendingReminderTemplateInput
): Promise<WhatsAppSendResult> {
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
