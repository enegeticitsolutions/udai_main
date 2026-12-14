export interface WhatsAppTemplateDefinition {
  name: string;
  language: {
    code: string;
    policy: "deterministic";
  };
  namespace: string | null;
  requiredParams: readonly string[];
}

export const WHATSAPP_TEMPLATES = {
  BOOKING_CONFIRMED: {
    name: "udai_booking_confirmed",
    language: {
      code: "en",
      policy: "deterministic" as const,
    },
    namespace: "a306c33c_9f08_449a_bac1_6fee42062afc",
    requiredParams: ["body_1", "body_2", "body_3", "body_4", "body_5"] as const,
  },
  APPOINTMENT_REMINDER: {
    name: "udai_appointment_reminder",
    language: {
      code: "en",
      policy: "deterministic" as const,
    },
    namespace: "a306c33c_9f08_449a_bac1_6fee42062afc",
    requiredParams: ["body_1", "body_2", "body_3", "body_4"] as const,
  },
  APPOINTMENT_CANCELLED: {
    name: "udai_appointment_cancelled",
    language: {
      code: "en",
      policy: "deterministic" as const,
    },
    namespace: "a306c33c_9f08_449a_bac1_6fee42062afc",
    requiredParams: ["body_1", "body_2", "body_3", "body_4", "body_5"] as const,
  },
  APPOINTMENT_RESCHEDULED: {
    name: "udai_appointment_rescheduled",
    language: {
      code: "en",
      policy: "deterministic" as const,
    },
    namespace: "a306c33c_9f08_449a_bac1_6fee42062afc",
    requiredParams: ["body_1", "body_2", "body_3", "body_4", "body_5"] as const,
  },
  PAYMENT_PENDING_REMINDER: {
    name: "udai_payment_pending_reminder",
    language: {
      code: "en",
      policy: "deterministic" as const,
    },
    namespace: "a306c33c_9f08_449a_bac1_6fee42062afc",
    requiredParams: ["body_1", "body_2", "body_3", "body_4", "body_5"] as const,
  },
} as const;

export type TemplateComponentValue = {
  type: "text";
  value: string;
};

/**
 * Sanitizes a template variable value for Meta/MSG91 WhatsApp API:
 * - Never sends empty/null/undefined (Meta rejects empty params)
 * - Strips newlines/tabs/excess spaces (Meta rejects \n or >4 consecutive spaces in template params)
 */
export function sanitizeTemplateParam(raw: unknown, fallback = "N/A"): string {
  const cleaned = String(raw ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, 1000);
}

/**
 * Builds `body_1`, `body_2`, ... components cleanly from ordered values.
 */
export function buildTextComponents(
  values: Array<unknown>,
  fallback = "N/A"
): Record<string, TemplateComponentValue> {
  const components: Record<string, TemplateComponentValue> = {};
  values.forEach((val, idx) => {
    components[`body_${idx + 1}`] = {
      type: "text",
      value: sanitizeTemplateParam(val, fallback),
    };
  });
  return components;
}
