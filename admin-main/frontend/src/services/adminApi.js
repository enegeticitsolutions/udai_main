const getAdminApiBase = () => {
  if (typeof window === "undefined") {
    return (import.meta.env.VITE_ADMIN_API_BASE ?? "http://localhost:5003/api/admin").replace(/\/$/, "");
  }

  const { hostname } = window.location;
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    const envUrl = import.meta.env.VITE_ADMIN_API_BASE;
    return envUrl && (envUrl.includes("localhost") || envUrl.includes("127.0.0.1"))
      ? envUrl.replace(/\/$/, "")
      : "http://localhost:5003/api/admin";
  }

  // Production: use env var if set, otherwise use a RELATIVE path so that
  // Nginx on pms.datamoshtechnologies.com proxies /api/admin/* to port 5003.
  // Never hardcode udaiapi.datamoshtechnologies.com here — that's the main
  // backend (port 4000) and does NOT serve /api/admin routes.
  const envUrl = import.meta.env.VITE_ADMIN_API_BASE;
  if (envUrl) {
    return envUrl.replace(/\/$/, "");
  }

  return "/api/admin";
};

const getPublicUploadBase = () => {
  if (typeof window === "undefined") {
    return (
      import.meta.env.VITE_PUBLIC_UPLOAD_BASE_URL ??
      import.meta.env.VITE_PUBLIC_API_BASE_URL ??
      import.meta.env.VITE_BASE_URL ??
      "http://localhost:4000"
    ).replace(/\/$/, "");
  }

  const { hostname } = window.location;
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    return "http://localhost:4000";
  }

  const envUrl = import.meta.env.VITE_PUBLIC_UPLOAD_BASE_URL ?? import.meta.env.VITE_PUBLIC_API_BASE_URL ?? import.meta.env.VITE_BASE_URL;
  return envUrl?.replace(/\/$/, "") ?? "https://udairehab.org";
};

const API_BASE = getAdminApiBase();
export const PUBLIC_UPLOAD_BASE = getPublicUploadBase();
export const APPOINTMENT_EVENTS_URL = `${API_BASE}/appointments/events`;

export function resolveImageUrl(url) {
  if (!url) return "";
  const val = String(url).trim();
  if (!val) return "";
  if (val.startsWith("http://") || val.startsWith("https://") || val.startsWith("data:")) {
    try {
      const parsed = new URL(val);
      if (
        (parsed.hostname === "localhost" ||
          parsed.hostname === "127.0.0.1" ||
          parsed.hostname === "0.0.0.0") &&
        parsed.pathname.startsWith("/uploads/")
      ) {
        return `${PUBLIC_UPLOAD_BASE}${parsed.pathname}`;
      }
    } catch {}
    return val;
  }
  if (val.startsWith("/uploads/")) {
    return `${PUBLIC_UPLOAD_BASE}${val}`;
  }
  if (val.startsWith("/images/")) {
    const siteUrl = import.meta.env.VITE_SITE_URL ?? "http://localhost:5173";
    return `${siteUrl.replace(/\/$/, "")}${val}`;
  }
  return val;
}

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
    ...options,
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(data?.message ?? `Request failed with ${response.status}`);
  }

  if (data && data.success === false) {
    throw new Error(data.message ?? "Admin request failed");
  }

  return data?.data ?? null;
}

export function getAdminBootstrap() {
  return request("/bootstrap");
}

export function adminLogin(credentials) {
  return request("/login", {
    method: "POST",
    body: JSON.stringify(credentials),
  });
}

export function patchInquiry(id, updates) {
  return request(`/inquiries/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function patchVolunteer(id, updates) {
  return request(`/volunteers/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function approveVolunteer(volunteer) {
  return request("/approve-volunteer", {
    method: "POST",
    body: JSON.stringify({ volunteer }),
  });
}

export function patchOrder(id, updates) {
  return request(`/orders/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function patchTherapist(id, updates) {
  return request(`/therapists/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function createTherapist(therapist) {
  return request("/therapists", {
    method: "POST",
    body: JSON.stringify(therapist),
  });
}

export function deleteTherapist(id) {
  return request(`/therapists/${id}`, {
    method: "DELETE",
  });
}

export function addSubscriber(email) {
  return request("/subscribers", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export function toggleDeactivateDate(therapistId, date) {
  return request("/therapists/deactivate-date", {
    method: "POST",
    body: JSON.stringify({ therapistId, date }),
  });
}

export function sendNotification(payload) {
  return request("/notifications/send", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function createProduct(product) {
  return request("/products", {
    method: "POST",
    body: JSON.stringify(product),
  });
}

export function patchProduct(id, updates) {
  return request(`/products/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function deleteProduct(id) {
  return request(`/products/${id}`, {
    method: "DELETE",
  });
}

export function createCareer(career) {
  return request("/careers", {
    method: "POST",
    body: JSON.stringify(career),
  });
}

export function patchCareer(id, updates) {
  return request(`/careers/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function deleteCareer(id) {
  return request(`/careers/${id}`, {
    method: "DELETE",
  });
}

export function getEvents() {
  return request("/events");
}

export function createEvent(event) {
  return request("/events", {
    method: "POST",
    body: JSON.stringify(event),
  });
}

export function patchEvent(id, updates) {
  return request(`/events/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function deleteEvent(id) {
  return request(`/events/${id}`, {
    method: "DELETE",
  });
}

export function getAppointments(params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && String(value).trim() !== "") query.set(key, value);
  });
  return request(`/appointments?${query.toString()}`);
}

export function getAppointment(id) {
  return request(`/appointments/${id}`);
}

export function getAppointmentMetrics() {
  return request("/appointments/metrics");
}

export function patchAppointmentStatus(id, bookingStatus) {
  return request(`/appointments/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ bookingStatus }),
  });
}

export function createDirectBooking(payload) {
  return request("/appointments/direct-booking", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteAppointment(id) {
  return request(`/appointments/${id}`, {
    method: "DELETE",
  });
}

export function getSlotOverrides(params = {}) {
  const query = new URLSearchParams(params).toString();
  return request(`/slot-overrides${query ? `?${query}` : ""}`);
}

export function createSlotOverride(payload) {
  return request("/slot-overrides", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteSlotOverride(id) {
  return request(`/slot-overrides/${id}`, {
    method: "DELETE",
  });
}


export async function uploadImageFile(file) {
  const formData = new FormData();
  formData.append("image", file);

  const response = await fetch(`${API_BASE}/upload`, {
    method: "POST",
    body: formData,
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.message ?? `Upload failed with ${response.status}`);
  }
  if (data && data.success === false) {
    throw new Error(data.message ?? "Upload failed");
  }
  return data; // returns { success: true, url: "/uploads/filename", message: "..." }
}

export async function getTherapistLeaves() {
  const response = await fetch(`${PUBLIC_UPLOAD_BASE}/api/therapists/unavailability`);
  const data = await response.json().catch(() => null);
  return data?.data ?? [];
}

export async function addTherapistLeave(payload) {
  const response = await fetch(`${PUBLIC_UPLOAD_BASE}/api/therapists/unavailability`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.message ?? "Failed to add leave.");
  }
  return data?.data ?? null;
}

export async function deleteTherapistLeave(id) {
  const response = await fetch(`${PUBLIC_UPLOAD_BASE}/api/therapists/unavailability/${id}`, {
    method: "DELETE",
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.message ?? "Failed to delete leave.");
  }
  return data;
}

export async function getAvailability(params = {}) {
  const query = new URLSearchParams(params).toString();
  const urls = [
    `${PUBLIC_UPLOAD_BASE}/api/availability${query ? `?${query}` : ""}`,
    `${API_BASE}/availability${query ? `?${query}` : ""}`,
    `/api/availability${query ? `?${query}` : ""}`,
    `/api/admin/availability${query ? `?${query}` : ""}`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data && (data.success !== false || Array.isArray(data.data))) {
          return data.data || [];
        }
      }
    } catch {}
  }
  return [];
}

export async function toggleAvailability(payload) {
  const urls = [
    `${PUBLIC_UPLOAD_BASE}/api/availability/toggle`,
    `${API_BASE}/availability/toggle`,
    `/api/availability/toggle`,
    `/api/admin/availability/toggle`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        return data;
      }
    } catch {}
  }
  throw new Error("Failed to toggle availability across endpoints");
}

export async function getClinicTimings(therapistName = "CLINIC_DEFAULT") {
  const qs = new URLSearchParams({ therapistName: therapistName || "CLINIC_DEFAULT" });
  const urls = [
    `${PUBLIC_UPLOAD_BASE}/api/availability/clinic-timings?${qs}`,
    `${API_BASE}/availability/clinic-timings?${qs}`,
    `/api/availability/clinic-timings?${qs}`,
    `/api/admin/availability/clinic-timings?${qs}`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.data)) return data.data;
      }
    } catch {}
  }
  return [];
}

export async function saveClinicTimings(timings, therapistName = "CLINIC_DEFAULT") {
  const urls = [
    `${PUBLIC_UPLOAD_BASE}/api/availability/clinic-timings`,
    `${API_BASE}/availability/clinic-timings`,
    `/api/availability/clinic-timings`,
    `/api/admin/availability/clinic-timings`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ therapistName: therapistName || "CLINIC_DEFAULT", timings }),
      });
      if (res.ok) {
        const data = await res.json();
        return data;
      }
    } catch {}
  }
  throw new Error("Failed to save clinic timings across endpoints");
}

export async function getClinicHolidays() {
  const urls = [
    `${PUBLIC_UPLOAD_BASE}/api/availability/holidays`,
    `${API_BASE}/availability/holidays`,
    `/api/availability/holidays`,
    `/api/admin/availability/holidays`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.data)) return data.data;
      }
    } catch {}
  }
  return [];
}

export async function saveClinicHoliday(payload) {
  const urls = [
    `${PUBLIC_UPLOAD_BASE}/api/availability/holidays`,
    `${API_BASE}/availability/holidays`,
    `/api/availability/holidays`,
    `/api/admin/availability/holidays`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) return await res.json();
    } catch {}
  }
  throw new Error("Failed to save clinic holiday");
}

export async function deleteClinicHoliday(date) {
  const urls = [
    `${PUBLIC_UPLOAD_BASE}/api/availability/holidays/${encodeURIComponent(date)}`,
    `${API_BASE}/availability/holidays/${encodeURIComponent(date)}`,
    `/api/availability/holidays/${encodeURIComponent(date)}`,
    `/api/admin/availability/holidays/${encodeURIComponent(date)}`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, { method: "DELETE" });
      if (res.ok) return await res.json();
    } catch {}
  }
  throw new Error("Failed to delete clinic holiday");
}

export async function getAffectedBookings(date, therapistNames = [], fromTime = "", toTime = "") {
  const qs = new URLSearchParams({ date });
  if (therapistNames.length > 0) qs.set("therapists", therapistNames.join(","));
  if (fromTime && toTime) {
    qs.set("fromTime", fromTime);
    qs.set("toTime", toTime);
  }
  const urls = [
    `${PUBLIC_UPLOAD_BASE}/api/availability/affected-bookings?${qs}`,
    `${API_BASE}/availability/affected-bookings?${qs}`,
    `/api/availability/affected-bookings?${qs}`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {}
  }
  return { success: false, count: 0, data: [] };
}

export async function bulkCancelAndNotify(payload) {
  const urls = [
    `${PUBLIC_UPLOAD_BASE}/api/availability/bulk-cancel-notify`,
    `${API_BASE}/availability/bulk-cancel-notify`,
    `/api/availability/bulk-cancel-notify`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) return await res.json();
    } catch {}
  }
  throw new Error("Failed to run bulk cancel & notify");
}

export function fetchAdminUsers() {
  return request("/users");
}

export function createAdminUser(data) {
  return request("/users", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateAdminUser(id, data) {
  return request(`/users/${id}`, {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

export function deleteAdminUser(id, requesterEmail = "") {
  return request(`/users/${id}`, {
    method: "DELETE",
    headers: {
      "x-admin-email": requesterEmail,
    },
  });
}

export function resetAdminCredentials(payload) {
  return request("/reset-credentials", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteSubscriber(id) {
  return request(`/subscribers/${id}`, {
    method: "DELETE",
  });
}

export function patchContact(id, updates) {
  return request(`/contacts/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function deleteContact(id) {
  return request(`/contacts/${id}`, {
    method: "DELETE",
  });
}

export function fetchNotifications() {
  return request("/notifications");
}

export function deleteNotification(id) {
  return request(`/notifications/${id}`, {
    method: "DELETE",
  });
}

export function fetchBroadcastHistory() {
  return request("/broadcast/history");
}

export function sendBroadcast(payload) {
  return request("/broadcast/send", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchSettings() {
  return request("/settings");
}

export function updateSettings(payload) {
  return request("/settings", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function testSmtpEmail(targetEmail) {
  return request("/settings/test-email", {
    method: "POST",
    body: JSON.stringify({ targetEmail }),
  });
}

export function patchCorporateInquiry(id, updates) {
  return request(`/corporate-inquiries/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function deleteCorporateInquiry(id) {
  return request(`/corporate-inquiries/${id}`, {
    method: "DELETE",
  });
}

export function getCorporateInquiries() {
  return request("/corporate-inquiries");
}

// ── Recurring Slot Reservation API Methods ────────────────────────

export function getSchedules(params = {}) {
  const query = new URLSearchParams();
  if (params.search) query.set("search", params.search);
  if (params.therapist_id) query.set("therapist_id", params.therapist_id);
  if (params.therapy_type) query.set("therapy_type", params.therapy_type);
  if (params.day_of_week) query.set("day_of_week", params.day_of_week);
  if (params.status) query.set("status", params.status);
  const qStr = query.toString();
  return request(`/schedules${qStr ? `?${qStr}` : ""}`);
}

export function createSchedule(payload) {
  return request("/schedules", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function patchSchedule(id, updates) {
  return request(`/schedules/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function deleteSchedule(id) {
  return request(`/schedules/${id}`, {
    method: "DELETE",
  });
}

export function bulkUploadSchedules(rows) {
  return request("/schedules/bulk", {
    method: "POST",
    body: JSON.stringify({ rows }),
  });
}

export function getAvailableSlots(date, therapistId = "") {
  const query = new URLSearchParams({ date });
  if (therapistId) query.set("therapist_id", therapistId);
  return request(`/slots/available?${query.toString()}`);
}

export function verifyParentPhone(phone) {
  return request("/whatsapp/verify-parent", {
    method: "POST",
    body: JSON.stringify({ phone }),
  });
}

export function confirmWeeklySchedule(phone) {
  return request("/whatsapp/confirm-weekly", {
    method: "POST",
    body: JSON.stringify({ phone }),
  });
}

