import axios from "axios";

const MSG91_WHATSAPP_ENDPOINT =
  "https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/";

export interface WhatsAppSendResult {
  success: boolean;
  data?: unknown;
  error?: string;
}

/**
 * Normalizes a phone number to E.164 digits without '+' (defaults 10-digit numbers to India 91).
 */
export function normalizeWhatsAppPhone(to: string): string {
  const digits = String(to ?? "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

function getMsg91Config(): { authKey: string; integratedNumber: string } | null {
  const authKey = (process.env.MSG91_AUTH_KEY || "").trim();
  const integratedNumber = (process.env.MSG91_NUMBER || "918882724057").trim();

  if (!authKey) {
    console.error("[WhatsApp Client] MSG91_AUTH_KEY is not configured in environment.");
    return null;
  }
  return { authKey, integratedNumber };
}

/**
 * Low-level MSG91 WhatsApp API caller with timeout and safe logging (never logs authkey).
 */
export async function postMsg91WhatsAppPayload(payload: Record<string, unknown>): Promise<WhatsAppSendResult> {
  const cfg = getMsg91Config();
  if (!cfg) {
    return { success: false, error: "MSG91_AUTH_KEY not configured" };
  }

  try {
    const response = await axios.post(MSG91_WHATSAPP_ENDPOINT, payload, {
      headers: {
        "Content-Type": "application/json",
        authkey: cfg.authKey,
      },
      timeout: 10000,
    });
    return { success: true, data: response.data };
  } catch (error: any) {
    const errMsg =
      error?.response?.data?.message ||
      error?.response?.data?.error ||
      error?.message ||
      "Failed to send WhatsApp message";
    console.error("[WhatsApp Client] API Error:", error?.response?.data || errMsg);
    return { success: false, error: String(errMsg) };
  }
}

/**
 * Sends a free-form text reply (valid within 24h customer service window).
 */
export async function sendTextMessage(to: string, message: string): Promise<WhatsAppSendResult> {
  const cfg = getMsg91Config();
  if (!cfg) return { success: false, error: "MSG91_AUTH_KEY not configured" };

  const phone = normalizeWhatsAppPhone(to);
  if (!phone || phone.length < 10) {
    return { success: false, error: "Invalid recipient phone number" };
  }

  const bodyText = String(message ?? "").trim();
  if (!bodyText) {
    return { success: false, error: "Message text cannot be empty" };
  }

  const payload = {
    integrated_number: cfg.integratedNumber,
    content_type: "text",
    payload: {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: phone,
      type: "text",
      text: { body: bodyText },
    },
  };

  const result = await postMsg91WhatsAppPayload(payload);
  if (result.success) {
    console.log(`[WhatsApp Client] Text sent to ${phone}`);
  }
  return result;
}

/**
 * Sends an approved MSG91 WhatsApp template message.
 */
export async function sendTemplateMessage(params: {
  to: string | string[];
  templateName: string;
  languageCode?: string;
  namespace?: string | null;
  components?: Record<string, unknown>;
}): Promise<WhatsAppSendResult> {
  const cfg = getMsg91Config();
  if (!cfg) return { success: false, error: "MSG91_AUTH_KEY not configured" };

  const rawList = Array.isArray(params.to) ? params.to : [params.to];
  const phones = rawList
    .map((p) => normalizeWhatsAppPhone(p))
    .filter((p) => p.length >= 10);

  if (phones.length === 0) {
    return { success: false, error: "No valid recipient phone numbers" };
  }

  const payload = {
    integrated_number: cfg.integratedNumber,
    content_type: "template",
    payload: {
      messaging_product: "whatsapp",
      type: "template",
      template: {
        name: params.templateName,
        language: {
          code: params.languageCode || "en",
          policy: "deterministic",
        },
        namespace: params.namespace ?? null,
        to_and_components: [
          {
            to: phones,
            components: params.components || {},
          },
        ],
      },
    },
  };

  console.log(`[WhatsApp Client] Sending template "${params.templateName}" to [${phones.join(", ")}]`);
  const result = await postMsg91WhatsAppPayload(payload);
  if (result.success) {
    console.log(`[WhatsApp Client] Template "${params.templateName}" accepted by MSG91`);
  }
  return result;
}
