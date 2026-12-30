import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { getSchedules, getAdminBootstrap } from "../services/adminApi";

// All API calls use relative paths so Nginx on pms.datamoshtechnologies.com
// proxies them to the admin backend (port 5003) without any cross-origin issues.

export function normalizeDepartmentDisplay(dept) {
  if (!dept || typeof dept !== "string") return dept || "—";
  const trimmed = dept.trim();
  const lower = trimmed.toLowerCase();
  if (
    lower === "counselling" ||
    lower === "counseling" ||
    lower === "child counselling" ||
    lower === "parental counselling" ||
    lower === "child and parental counselling" ||
    lower.includes("counsel") ||
    lower.includes("parental")
  ) {
    return "Child and Parental Counselling";
  }
  return trimmed;
}

function formatTime(dateStr) {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function isPlaceholderValue(val) {
  const s = String(val ?? "").trim();
  return !s || s === "—" || s === "Not specified" || s.startsWith("{{") || s.startsWith("@") || s.includes("{{");
}

function extractField(raw, ...keys) {
  if (!raw || typeof raw !== "object") return "—";
  const containers = [
    raw,
    raw.data,
    raw.variables,
    raw.payload,
    raw.customer,
    raw.contact,
    raw.userDetails,
    raw.data?.customer,
    raw.data?.contact,
  ].filter((c) => c && typeof c === "object");

  for (const container of containers) {
    for (const key of keys) {
      const val = container[key];
      if (val !== undefined && val !== null && !isPlaceholderValue(val)) {
        return String(val).trim();
      }
    }
  }
  return "—";
}

export function getScheduleDays(item) {
  if (!item) return [];
  const raw = item.rawData || {};

  if (Array.isArray(item.sessionSchedule) && item.sessionSchedule.length > 0) {
    return item.sessionSchedule;
  }
  if (Array.isArray(raw.sessionSchedule) && raw.sessionSchedule.length > 0) {
    return raw.sessionSchedule;
  }
  if (Array.isArray(raw.session_dates) && raw.session_dates.length > 0) {
    return raw.session_dates.map((d, i) => ({
      sessionNumber: i + 1,
      date: typeof d === "string" ? d : d.date,
      time: (typeof d === "object" && d.time) || item.appointmentTime || raw.appointmentTime || "10:00",
      day: ""
    }));
  }

  const rawFreq = String(
    item.session_frequency ||
    raw.session_frequency ||
    item.childName ||
    raw.childName ||
    raw.patientName ||
    ""
  );

  const total = Number(
    item.totalSessions ??
    raw.totalSessions ??
    (rawFreq.includes("3") || /3\s*day/i.test(rawFreq) ? 3 : rawFreq.includes("2") || /2\s*day/i.test(rawFreq) ? 2 : 1)
  );

  const startDateStr = item.appointmentDate || raw.appointmentDate || raw.appointment_date || "";
  const timeStr = item.appointmentTime || raw.appointmentTime || raw.appointment_time || "10:00";

  if (!startDateStr || startDateStr === "—") return [];

  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  let curr;
  const ymdMatch = String(startDateStr).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymdMatch) {
    curr = new Date(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]), 12, 0, 0);
  } else {
    const parsed = new Date(startDateStr);
    if (isNaN(parsed.getTime())) {
      return [{ sessionNumber: 1, date: startDateStr, time: timeStr, day: "" }];
    }
    curr = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 12, 0, 0);
  }

  const formatYMD = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  const schedule = [{
    sessionNumber: 1,
    date: formatYMD(curr),
    time: timeStr,
    day: dayNames[curr.getDay()]
  }];

  while (schedule.length < total) {
    curr.setDate(curr.getDate() + 2);
    if (curr.getDay() === 0) {
      curr.setDate(curr.getDate() + 1); // Skip Sunday
    }
    schedule.push({
      sessionNumber: schedule.length + 1,
      date: formatYMD(curr),
      time: timeStr,
      day: dayNames[curr.getDay()]
    });
  }

  return schedule;
}

function normalizePhone(val) {
  const digits = String(val || "").replace(/[^\d]/g, "");
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

function getStatusBadge(status) {
  const s = (status || "confirmed").toLowerCase();
  let bg = "#eef2ff";
  let color = "#4338ca";
  let label = "Confirmed";

  if (s.includes("cancel")) {
    bg = "#fee2e2";
    color = "#991b1b";
    label = "Cancelled";
  } else if (s.includes("no-show") || s.includes("noshow")) {
    bg = "#f3e8ff";
    color = "#6b21a8";
    label = "No-Show";
  } else if (s.includes("complet")) {
    bg = "#dbeafe";
    color = "#1e40af";
    label = "Completed";
  } else if (s.includes("resched")) {
    bg = "#e0f2fe";
    color = "#0369a1";
    label = "Rescheduled";
  } else if (s.includes("pend")) {
    bg = "#fef3c7";
    color = "#92400e";
    label = "Pending";
  } else if (s.includes("confirm")) {
    bg = "#dcfce7";
    color = "#166534";
    label = "Confirmed";
  }

  return (
    <span
      style={{
        display: "inline-block",
        padding: "3px 10px",
        borderRadius: 12,
        fontSize: 12,
        fontWeight: 600,
        background: bg,
        color,
        letterSpacing: 0.3,
      }}
    >
      {label}
    </span>
  );
}

export default function WhatsAppMessagesPage() {
  const [messages, setMessages] = useState([]);
  const [childSchedules, setChildSchedules] = useState([]);
  const [activeTherapists, setActiveTherapists] = useState([]);
  const [rescheduleSlotsInfo, setRescheduleSlotsInfo] = useState({ loading: false, closed: false, reason: "", slots: [] });
  const [walletsMap, setWalletsMap] = useState({});
  const [walletModal, setWalletModal] = useState(null);
  const [walletRefundAmt, setWalletRefundAmt] = useState("");
  const [walletBusy, setWalletBusy] = useState(false);
  const [editingDetailsInfo, setEditingDetailsInfo] = useState(false);
  const [detailsEditForm, setDetailsEditForm] = useState({ parentName: "", age: "", concern: "" });
  const [statusReasonNote, setStatusReasonNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastRefresh, setLastRefresh] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);

  // 3-dot dropdown menu state
  const [openMenuId, setOpenMenuId] = useState(null);

  // Modals state
  const [rescheduleItem, setRescheduleItem] = useState(null);
  const [cancelItem, setCancelItem] = useState(null);
  const [detailsItem, setDetailsItem] = useState(null);

  // Search, Filter & Pagination state
  const [searchQuery, setSearchQuery] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [dateFilter, setDateFilter] = useState("");
  const [timeFilter, setTimeFilter] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Daily Slot Board & Urgent Walk-in Booking state
  const getIstDateOffset = (days = 0) => {
    const d = new Date(Date.now() + days * 86400000);
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
  };
  const [slotBoardOpen, setSlotBoardOpen] = useState(false);
  const [slotBoardDate, setSlotBoardDate] = useState(() => getIstDateOffset(0));
  const [slotBoardTime, setSlotBoardTime] = useState("");
  const [slotBoardData, setSlotBoardData] = useState(null);
  const [slotBoardLoading, setSlotBoardLoading] = useState(false);
  const [urgentModal, setUrgentModal] = useState(null);
  const [urgentSaving, setUrgentSaving] = useState(false);

  // Reschedule form state
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [rescheduleTime, setRescheduleTime] = useState("");
  const [rescheduleTherapist, setRescheduleTherapist] = useState("");
  const [rescheduleSessionIdx, setRescheduleSessionIdx] = useState(null);
  const [isUpdating, setIsUpdating] = useState(false);

  const menuRef = useRef(null);

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setOpenMenuId(null);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (detailsItem || rescheduleItem || cancelItem) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [detailsItem, rescheduleItem, cancelItem]);

  useEffect(() => {
    getSchedules()
      .then((res) => {
        if (Array.isArray(res)) setChildSchedules(res);
        else if (Array.isArray(res?.data)) setChildSchedules(res.data);
      })
      .catch(() => {});
    getAdminBootstrap()
      .then((data) => {
        const list = Array.isArray(data?.therapists) ? data.therapists : [];
        const seen = new Set();
        const cleaned = [];
        list
          .filter((t) => t.active !== false)
          .forEach((t) => {
            const name = String(t.name || t.therapistName || "").trim();
            const key = name.replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim().toLowerCase();
            if (name && key && !seen.has(key)) {
              seen.add(key);
              cleaned.push({ name, department: t.department || "" });
            }
          });
        setActiveTherapists(cleaned);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!rescheduleItem || !rescheduleDate || !/^\d{4}-\d{2}-\d{2}$/.test(rescheduleDate)) return;
    let cancelled = false;
    setRescheduleSlotsInfo((prev) => ({ ...prev, loading: true }));
    const qs = new URLSearchParams({
      date: rescheduleDate,
      ...(rescheduleTherapist ? { therapist: rescheduleTherapist } : {}),
    });
    fetch(`/api/admin/availability/free-slots?${qs.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (cancelled || !j) return;
        const slots = Array.isArray(j.slots) ? j.slots : [];
        setRescheduleSlotsInfo({
          loading: false,
          closed: Boolean(j.closed),
          reason: j.reason || "",
          slots,
        });
      })
      .catch(() => {
        if (!cancelled) setRescheduleSlotsInfo({ loading: false, closed: false, reason: "", slots: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [rescheduleItem, rescheduleDate, rescheduleTherapist]);

  const findChildScheduleByPhone = useCallback(
    (rawPhone) => {
      const last10 = String(rawPhone || "").replace(/\D/g, "").slice(-10);
      if (last10.length !== 10) return null;
      return (
        childSchedules.find((cs) => {
          const p = String(cs.parent_phone || cs.parentPhone || cs.phone || "").replace(/\D/g, "").slice(-10);
          return p === last10;
        }) || null
      );
    },
    [childSchedules]
  );

  const fetchMessages = useCallback(async () => {
    // Use relative path — Nginx on pms.datamoshtechnologies.com proxies
    // /api/admin/* to the admin backend (port 5003), no CORS needed.
    const url = "/api/admin/webhook/messages";
    try {
      const [res, wRes] = await Promise.all([
        fetch(url),
        fetch("/api/admin/wallets").catch(() => null),
      ]);
      if (res.ok) {
        const json = await res.json();
        setMessages(json.data || []);
        setError(null);
        setLastRefresh(new Date());
      } else {
        setError(`Server returned ${res.status}`);
      }
      if (wRes && wRes.ok) {
        const wJson = await wRes.json();
        const nextMap = {};
        (wJson.data || []).forEach((w) => {
          if (w.phone) nextMap[String(w.phone).slice(-10)] = w;
        });
        setWalletsMap(nextMap);
      }
    } catch (err) {
      setError(err.message);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchMessages();
    const interval = setInterval(fetchMessages, 5000);
    return () => clearInterval(interval);
  }, [fetchMessages]);

  const patchMessage = async (targetId, updatePayload) => {
    // Relative path — proxied by Nginx to admin backend.
    try {
      const res = await fetch(`/api/admin/webhook/messages/${targetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updatePayload),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  // Toggle individual session completion checkbox (persists to sessionSchedule in DB)
  const handleToggleSessionCompleted = async (msg, sessionIndex) => {
    if (String(msg.status || "").toLowerCase() === "cancelled") {
      showToast("Booking is cancelled. Revert status first to update sessions.");
      return;
    }
    const targetId = msg._id || msg.id;
    if (!targetId) return;

    const currentSchedule = getScheduleDays(msg);
    if (!currentSchedule || currentSchedule.length === 0) return;

    const updatedSchedule = currentSchedule.map((s, idx) => {
      if (idx !== sessionIndex) return s;
      const nextCompleted = !Boolean(s.completed);
      return {
        ...s,
        completed: nextCompleted,
        completedAt: nextCompleted ? new Date().toISOString() : null,
      };
    });

    // Optimistic UI update for both table rows and open details modal
    setMessages((prev) =>
      prev.map((m) =>
        (m._id || m.id) === targetId
          ? { ...m, sessionSchedule: updatedSchedule }
          : m
      )
    );
    setDetailsItem((prev) =>
      prev && (prev._id || prev.id) === targetId
        ? { ...prev, sessionSchedule: updatedSchedule }
        : prev
    );

    const ok = await patchMessage(targetId, { sessionSchedule: updatedSchedule });
    if (!ok) {
      // Revert if server update fails
      fetchMessages();
    }
  };

  // 1. Mark as Paid handler
  const handleMarkAsPaid = async (msg) => {
    const targetId = msg._id || msg.id;
    setOpenMenuId(null);
    try {
      setIsUpdating(true);
      const success = await patchMessage(targetId, {
        paymentStatus: "completed",
        paymentMode: "offline",
        status: "confirmed",
      });

      if (!success) throw new Error("Could not connect to server");

      // Optimistic update
      setMessages((prev) =>
        prev.map((m) =>
          m._id === targetId || m.id === targetId
            ? { ...m, paymentStatus: "completed", paymentMode: "offline" }
            : m
        )
      );
      showToast("Payment marked as Paid successfully! ✓");
    } catch (err) {
      alert("Failed to mark as paid: " + err.message);
    } finally {
      setIsUpdating(false);
    }
  };

  // 1b. 1-Click WhatsApp Reminder (Payment Pending or Session Reminder)
  const handleSendReminder = async (msg, type) => {
    setOpenMenuId(null);
    const targetId = msg._id || msg.id;
    if (!targetId) return;
    try {
      setIsUpdating(true);
      const res = await fetch(`/api/admin/webhook/messages/${targetId}/send-reminder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.message || "Failed to send WhatsApp reminder");
      }
      showToast(
        type === "payment_reminder"
          ? "Payment reminder sent on WhatsApp! 💸"
          : "Session reminder sent on WhatsApp! ⏰"
      );
    } catch (err) {
      alert("Reminder failed: " + err.message);
    } finally {
      setIsUpdating(false);
    }
  };

  // 1c. Collect Remaining Offline Balance
  const handleCollectOffline = async (msg) => {
    setOpenMenuId(null);
    const targetId = msg._id || msg.id;
    if (!targetId) return;
    const dueAmt = Number(msg.offlineDueAmount ?? Math.max(0, (msg.feeCharged ?? msg.amount ?? 0) - (msg.paidOnlineAmount ?? 0) - (msg.offlinePaidAmount ?? 0)));
    try {
      setIsUpdating(true);
      const res = await fetch(`/api/admin/webhook/messages/${targetId}/collect-offline`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ collectedAmount: dueAmt, paymentMode: "offline" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.message || "Failed to record offline payment");
      if (json.data) {
        setMessages((prev) => prev.map((m) => ((m._id || m.id) === targetId ? json.data : m)));
        if (detailsItem && (detailsItem._id || detailsItem.id) === targetId) setDetailsItem(json.data);
      }
      showToast(`Offline balance ₹${dueAmt} collected! ✓`);
    } catch (err) {
      alert(err.message);
    } finally {
      setIsUpdating(false);
    }
  };

  // 1d. Delete Test / Duplicate Record
  const handleDeleteRecord = async (msg) => {
    setOpenMenuId(null);
    const targetId = msg._id || msg.id;
    if (!targetId) return;
    const label = msg.childName || msg.phone || "this record";
    if (!window.confirm(`Permanently delete booking record for "${label}"? This will also free its slot.`)) return;
    try {
      setIsUpdating(true);
      const res = await fetch(`/api/admin/webhook/messages/${targetId}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.message || "Failed to delete record");
      setMessages((prev) => prev.filter((m) => (m._id || m.id) !== targetId));
      if (detailsItem && (detailsItem._id || detailsItem.id) === targetId) setDetailsItem(null);
      showToast("Record deleted successfully! 🗑️");
    } catch (err) {
      alert(err.message);
    } finally {
      setIsUpdating(false);
    }
  };

  // 2. Reschedule handler (supports both full booking & individual session index)
  const handleOpenReschedule = (msg, sessionIdx = null) => {
    const raw = msg.rawData || {};
    if (sessionIdx !== null) {
      const schedule = getScheduleDays(msg);
      const targetSlot = schedule[sessionIdx] || {};
      setRescheduleItem(msg);
      setRescheduleSessionIdx(sessionIdx);
      setRescheduleDate(targetSlot.date || msg.appointmentDate || raw.appointmentDate || "");
      setRescheduleTime(targetSlot.time || msg.appointmentTime || raw.appointmentTime || "");
      setRescheduleTherapist(
        targetSlot.therapistName || targetSlot.therapist_name || msg.assignedTherapist || raw.assignedTherapist || ""
      );
      setOpenMenuId(null);
      return;
    }

    const currentDate = msg.appointmentDate || raw.appointmentDate || raw.appointment_date || "";
    const currentTime = msg.appointmentTime || raw.appointmentTime || raw.appointment_time || "";
    const currentTherapist = msg.assignedTherapist || raw.assignedTherapist || "";

    setRescheduleItem(msg);
    setRescheduleSessionIdx(null);
    setRescheduleDate(currentDate);
    setRescheduleTime(currentTime);
    setRescheduleTherapist(currentTherapist);
    setOpenMenuId(null);
  };

  const handleSaveReschedule = async (e) => {
    e.preventDefault();
    if (!rescheduleItem) return;

    try {
      setIsUpdating(true);
      const targetId = rescheduleItem._id || rescheduleItem.id;

      if (rescheduleSessionIdx !== null) {
        const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
        let dayLabel = "";
        const ymdMatch = String(rescheduleDate || "").match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (ymdMatch) {
          const dt = new Date(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]), 12, 0, 0);
          dayLabel = dayNames[dt.getDay()] || "";
        }

        const currentSchedule = getScheduleDays(rescheduleItem);
        const updatedSchedule = currentSchedule.map((s, idx) =>
          idx === rescheduleSessionIdx
            ? {
                ...s,
                date: rescheduleDate,
                ...(dayLabel ? { day: dayLabel } : {}),
                time: rescheduleTime,
                ...(rescheduleTherapist ? { therapistName: rescheduleTherapist } : {}),
                rescheduled: true,
              }
            : s
        );

        const patchPayload = {
          sessionSchedule: updatedSchedule,
          ...(rescheduleSessionIdx === 0
            ? { appointmentDate: rescheduleDate, appointmentTime: rescheduleTime }
            : {}),
        };
        const success = await patchMessage(targetId, patchPayload);
        if (!success) throw new Error("Could not connect to server");

        const updateRow = (m) =>
          m._id === targetId || m.id === targetId
            ? {
                ...m,
                sessionSchedule: updatedSchedule,
                ...(rescheduleSessionIdx === 0
                  ? { appointmentDate: rescheduleDate, appointmentTime: rescheduleTime }
                  : {}),
              }
            : m;

        setMessages((prev) => prev.map(updateRow));
        if (detailsItem && (detailsItem._id === targetId || detailsItem.id === targetId)) {
          setDetailsItem((prev) => updateRow(prev));
        }

        showToast(`Session ${rescheduleSessionIdx + 1} rescheduled to ${rescheduleDate} ${rescheduleTime}!`);
        setRescheduleItem(null);
        setRescheduleSessionIdx(null);
        return;
      }

      const success = await patchMessage(targetId, {
        status: "rescheduled",
        bookingStatus: "rescheduled",
        appointmentDate: rescheduleDate,
        appointmentTime: rescheduleTime,
        assignedTherapist: rescheduleTherapist,
      });

      if (!success) throw new Error("Could not connect to server");

      setMessages((prev) =>
        prev.map((m) =>
          m._id === targetId || m.id === targetId
            ? {
                ...m,
                status: "rescheduled",
                appointmentDate: rescheduleDate,
                appointmentTime: rescheduleTime,
                assignedTherapist: rescheduleTherapist,
              }
            : m
        )
      );

      showToast("Appointment rescheduled successfully!");
      setRescheduleItem(null);
    } catch (err) {
      alert("Failed to reschedule: " + err.message);
    } finally {
      setIsUpdating(false);
    }
  };

  // 3. WhatsApp Chat handler
  const handleChatOnWhatsApp = (msg) => {
    setOpenMenuId(null);
    const raw = msg.rawData || {};
    const rawPhone =
      msg.phone ||
      raw.customerNumber ||
      raw.phoneNumber ||
      raw.phone_number ||
      raw.from ||
      raw.sender ||
      "";
    const phone = normalizePhone(rawPhone);
    if (!phone) {
      alert("No valid phone number found for this booking.");
      return;
    }
    window.open(`https://wa.me/${phone}`, "_blank");
  };

  // 4. Cancel handler
  const handleConfirmCancel = async () => {
    if (!cancelItem) return;

    try {
      setIsUpdating(true);
      const targetId = cancelItem._id || cancelItem.id;
      const success = await patchMessage(targetId, {
        status: "cancelled",
        bookingStatus: "cancelled",
      });

      if (!success) throw new Error("Could not connect to server");

      setMessages((prev) =>
        prev.map((m) =>
          m._id === targetId || m.id === targetId ? { ...m, status: "cancelled" } : m
        )
      );

      showToast("Appointment cancelled successfully.");
      setCancelItem(null);
    } catch (err) {
      alert("Failed to cancel: " + err.message);
    } finally {
      setIsUpdating(false);
    }
  };

  const filteredMessages = useMemo(() => {
    return messages.filter((msg) => {
      const raw = msg.rawData || {};
      const field = (...keys) => {
        for (const k of keys) {
          if (msg[k] !== undefined && msg[k] !== null && msg[k] !== "") return String(msg[k]);
        }
        return extractField(raw, ...keys);
      };
      const childName = field("childName", "child_name", "name", "patientName");
      const phone = field("phone", "customerNumber", "phoneNumber", "phone_number", "from", "sender");
      const rawService = field("department", "service", "selected_service", "concern", "mainConcern", "therapistName", "doctor", "problem");
      const dept = normalizeDepartmentDisplay(rawService);

      const q = searchQuery.toLowerCase().trim();
      const therapistName = field("therapistName", "assignedTherapist", "doctor");
      const primaryDate = field("appointmentDate", "appointment_date", "date");
      const primaryTime = field("appointmentTime", "appointment_time", "time");
      const slotStr = field("appointmentSlot", "appointment_slot", "schedule");
      const sessionsArr = Array.isArray(msg.sessions) ? msg.sessions : Array.isArray(raw.sessions) ? raw.sessions : [];

      const dateTimePairs = [];
      if (primaryDate || primaryTime) {
        dateTimePairs.push({ date: primaryDate, time: primaryTime });
      }
      if (slotStr) {
        const mDate = slotStr.match(/\d{4}-\d{2}-\d{2}/)?.[0] || "";
        const mTime = slotStr.match(/\d{2}:\d{2}/)?.[0] || "";
        if (mDate || mTime) dateTimePairs.push({ date: mDate, time: mTime });
      }
      for (const s of sessionsArr) {
        if (s?.date || s?.time) {
          dateTimePairs.push({ date: String(s.date || ""), time: String(s.time || "") });
        }
      }

      const sessionSearchText = sessionsArr
        .map((s) => `${s?.date || ""} ${s?.time || ""} ${s?.therapist || ""} ${s?.department || ""}`)
        .join(" ")
        .toLowerCase();

      const matchesSearch =
        !q ||
        childName.toLowerCase().includes(q) ||
        phone.toLowerCase().includes(q) ||
        dept.toLowerCase().includes(q) ||
        therapistName.toLowerCase().includes(q) ||
        slotStr.toLowerCase().includes(q) ||
        primaryDate.toLowerCase().includes(q) ||
        primaryTime.toLowerCase().includes(q) ||
        sessionSearchText.includes(q);

      const matchesDept =
        departmentFilter === "All" ||
        dept === departmentFilter;

      const rawStatus = String(msg.status || raw.status || "confirmed").toLowerCase();
      const matchesStatus =
        statusFilter === "All" ||
        (statusFilter === "confirmed" && rawStatus.includes("confirm")) ||
        (statusFilter === "pending" && rawStatus.includes("pend")) ||
        (statusFilter === "cancelled" && rawStatus.includes("cancel"));

      const matchesDateAndTime =
        (!dateFilter && !timeFilter) ||
        dateTimePairs.some((p) => {
          const dOk = !dateFilter || p.date === dateFilter;
          const tOk = !timeFilter || p.time === timeFilter;
          return dOk && tOk;
        });

      return matchesSearch && matchesDept && matchesStatus && matchesDateAndTime;
    });
  }, [messages, searchQuery, departmentFilter, statusFilter, dateFilter, timeFilter]);

  const availableTimeFilterOptions = useMemo(() => {
    const set = new Set(["10:00", "10:45", "11:30", "12:15", "13:30", "14:15", "15:00", "15:45", "16:30"]);
    for (const m of messages) {
      if (m.appointmentTime) set.add(String(m.appointmentTime).trim());
      if (Array.isArray(m.sessions)) {
        for (const s of m.sessions) {
          if (s?.time) set.add(String(s.time).trim());
        }
      }
    }
    return Array.from(set).filter((t) => /^\d{2}:\d{2}$/.test(t)).sort();
  }, [messages]);

  const fetchDailySlotBoard = async (targetDate, targetTime = "") => {
    if (!targetDate) return;
    setSlotBoardLoading(true);
    try {
      const qs = new URLSearchParams({ date: targetDate });
      if (targetTime) qs.set("time", targetTime);
      const res = await fetch(`/api/admin/availability/daily-board?${qs.toString()}`);
      const json = await res.json();
      if (json.success) {
        setSlotBoardData(json);
      } else {
        setSlotBoardData({ closed: false, therapists: [], candidateTimes: [], summary: { totalBooked: 0, totalFree: 0 }, error: json.message });
      }
    } catch {
      setSlotBoardData({ closed: false, therapists: [], candidateTimes: [], summary: { totalBooked: 0, totalFree: 0 }, error: "Failed to load slot board" });
    } finally {
      setSlotBoardLoading(false);
    }
  };

  useEffect(() => {
    if (slotBoardOpen) {
      fetchDailySlotBoard(slotBoardDate, slotBoardTime);
    }
  }, [slotBoardOpen, slotBoardDate, slotBoardTime]);

  const openUrgentBookingModal = (preset = {}) => {
    setUrgentModal({
      childName: "",
      parentName: "",
      phone: "",
      age: "",
      date: preset.date || dateFilter || getIstDateOffset(0),
      time: preset.time || timeFilter || "10:00",
      therapist: preset.therapist || (activeTherapists[0]?.name || ""),
      department: preset.department || "Speech Therapy",
      fee: "800",
      paymentStatus: "completed",
      paymentMethod: "cash",
      problem: "Walk-in / Urgent Slot",
    });
  };

  const handleSaveUrgentBooking = async (e) => {
    e.preventDefault();
    const cleanPhone = String(urgentModal?.phone || "").replace(/\D/g, "");
    if (!urgentModal?.childName?.trim() || !/^\d{10}$/.test(cleanPhone)) {
      showToast("Please enter Child Name and a valid 10-digit Parent Phone");
      return;
    }
    setUrgentSaving(true);
    try {
      const res = await fetch("/api/admin/webhook/urgent-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(urgentModal),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        showToast(json.message || "Failed to book urgent slot");
        return;
      }
      showToast(`⚡ Urgent slot booked for ${urgentModal.childName} (${urgentModal.date} ${urgentModal.time})`);
      setUrgentModal(null);
      await fetchMessages();
      if (slotBoardOpen) {
        fetchDailySlotBoard(slotBoardDate, slotBoardTime);
      }
    } catch {
      showToast("Error saving urgent booking");
    } finally {
      setUrgentSaving(false);
    }
  };

  // Reset to page 1 when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, departmentFilter, statusFilter, dateFilter, timeFilter, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filteredMessages.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedMessages = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredMessages.slice(start, start + pageSize);
  }, [filteredMessages, safePage, pageSize]);

  return (
    <div style={{ padding: 0, position: "relative", width: "100%", maxWidth: "100%", boxSizing: "border-box" }}>
      {/* ── Child Wallet & Refund Modal ─────────────────────── */}
      {walletModal && (
        <div style={{ ...modalOverlayStyle, zIndex: 10060 }}>
          <div style={{ ...modalBoxStyle, maxWidth: 500 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#1e293b" }}>
                👛 Child Wallet &amp; Refunds
              </h3>
              <button type="button" onClick={() => setWalletModal(null)} style={closeBtnStyle}>✕</button>
            </div>

            <div style={{ padding: 12, borderRadius: 10, background: "#fef3c7", border: "1px solid #f59e0b", marginBottom: 14, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14, color: "#78350f" }}>{walletModal.childName}</div>
                <div style={{ fontSize: 12, color: "#92400e", fontFamily: "monospace" }}>{walletModal.phone}</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontSize: 11, color: "#92400e", fontWeight: 600 }}>Available Balance</div>
                <div style={{ fontSize: 22, fontWeight: 800, color: "#78350f" }}>
                  ₹{Number(walletModal.wallet?.balance || 0)}
                </div>
              </div>
            </div>

            {Number(walletModal.wallet?.balance || 0) > 0 && (
              <div style={{ padding: 12, borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", marginBottom: 14 }}>
                <label style={labelStyle}>Refund Amount (₹)</label>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <input
                    type="number"
                    min="1"
                    max={Number(walletModal.wallet?.balance || 0)}
                    value={walletRefundAmt}
                    onChange={(e) => setWalletRefundAmt(e.target.value)}
                    style={{ ...inputStyle, width: 120 }}
                  />
                  {walletModal.wallet?.lastPaymentId && (
                    <button
                      type="button"
                      disabled={walletBusy}
                      onClick={async () => {
                        setWalletBusy(true);
                        try {
                          const r = await fetch("/api/admin/wallets/refund", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              phone: walletModal.phone,
                              amount: Number(walletRefundAmt || walletModal.wallet.balance),
                              mode: "razorpay",
                            }),
                          });
                          const j = await r.json();
                          if (!r.ok || !j.success) throw new Error(j.message || "Refund failed");
                          setWalletModal((prev) => ({ ...prev, wallet: j.data }));
                          setWalletRefundAmt(String(j.data?.balance || 0));
                          fetchMessages();
                          showToast("Razorpay refund issued successfully!");
                        } catch (err) {
                          alert(err.message);
                        } finally {
                          setWalletBusy(false);
                        }
                      }}
                      style={{ ...primaryBtnStyle, background: "#2563eb", padding: "8px 12px" }}
                    >
                      💸 Refund via Razorpay
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={walletBusy}
                    onClick={async () => {
                      setWalletBusy(true);
                      try {
                        const r = await fetch("/api/admin/wallets/refund", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            phone: walletModal.phone,
                            amount: Number(walletRefundAmt || walletModal.wallet.balance),
                            mode: "manual",
                          }),
                        });
                        const j = await r.json();
                        if (!r.ok || !j.success) throw new Error(j.message || "Refund failed");
                        setWalletModal((prev) => ({ ...prev, wallet: j.data }));
                        setWalletRefundAmt(String(j.data?.balance || 0));
                        fetchMessages();
                        showToast("Manual refund recorded!");
                      } catch (err) {
                        alert(err.message);
                      } finally {
                        setWalletBusy(false);
                      }
                    }}
                    style={{ ...primaryBtnStyle, background: "#16a34a", padding: "8px 12px" }}
                  >
                    ✓ Mark Manual Refund
                  </button>
                </div>
              </div>
            )}

            <div style={{ fontSize: 12.5, fontWeight: 700, color: "#334155", marginBottom: 6 }}>
              Transaction History
            </div>
            <div style={{ maxHeight: 200, overflowY: "auto", display: "grid", gap: 6 }}>
              {(walletModal.wallet?.transactions || []).length === 0 ? (
                <div style={{ fontSize: 12, color: "#64748b", padding: 10, background: "#f8fafc", borderRadius: 6 }}>
                  No wallet transactions yet. When a Paid booking is cancelled, its amount is automatically credited here.
                </div>
              ) : (
                [...(walletModal.wallet?.transactions || [])].reverse().map((tx, tIdx) => (
                  <div
                    key={tx.id || tIdx}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: "8px 10px",
                      borderRadius: 6,
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      fontSize: 12,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, color: "#1e293b" }}>{tx.reason || tx.type}</div>
                      <div style={{ fontSize: 10.5, color: "#64748b" }}>{tx.createdAt ? formatTime(tx.createdAt) : ""}</div>
                    </div>
                    <div
                      style={{
                        fontWeight: 800,
                        color: tx.type === "credit" ? "#15803d" : "#b91c1c",
                      }}
                    >
                      {tx.type === "credit" ? `+₹${tx.amount}` : `-₹${tx.amount}`}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Toast Notification ────────────────────────────── */}
      {toastMessage && (
        <div
          style={{
            position: "fixed",
            bottom: 24,
            right: 24,
            zIndex: 9999,
            background: "#0f172a",
            color: "#fff",
            padding: "12px 20px",
            borderRadius: 10,
            boxShadow: "0 10px 25px rgba(0,0,0,0.25)",
            fontSize: 14,
            fontWeight: 500,
            display: "flex",
            alignItems: "center",
            gap: 10,
            animation: "fadeIn 0.2s ease-in-out",
          }}
        >
          <span>✓</span>
          <span>{toastMessage}</span>
        </div>
      )}

      {/* ── Compact Header ───────────────────────────────── */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 12,
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#0f172a" }}>
            📩 WhatsApp Bookings &amp; Messages
          </h2>
          <span style={{ fontSize: 12, color: "#64748b" }}>
            Auto-refreshes every 5s
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {lastRefresh && (
            <span style={{ fontSize: 11, color: "#94a3b8" }}>
              Updated {lastRefresh.toLocaleTimeString("en-IN")}
            </span>
          )}
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "3px 10px",
              borderRadius: 20,
              fontSize: 11.5,
              fontWeight: 600,
              background: error ? "#fee2e2" : "#dcfce7",
              color: error ? "#991b1b" : "#166534",
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: error ? "#dc2626" : "#16a34a",
                display: "inline-block",
              }}
            />
            {error ? "Disconnected" : "Live"}
          </span>
          <button
            onClick={() => setSlotBoardOpen(true)}
            style={{
              padding: "5px 12px",
              borderRadius: 8,
              border: "1px solid #bfdbfe",
              background: "#eff6ff",
              cursor: "pointer",
              fontSize: 12,
              fontWeight: 600,
              color: "#1d4ed8",
            }}
          >
            📅 Daily Slot Board
          </button>
          <button
            onClick={() => openUrgentBookingModal()}
            style={{
              padding: "5px 12px",
              borderRadius: 8,
              border: "none",
              background: "#059669",
              cursor: "pointer",
              fontSize: 12,
              fontWeight: 600,
              color: "#fff",
            }}
          >
            ⚡ Urgent / Walk-in
          </button>
          <button
            onClick={fetchMessages}
            style={{
              padding: "5px 12px",
              borderRadius: 8,
              border: "1px solid #cbd5e1",
              background: "#fff",
              cursor: "pointer",
              fontSize: 12,
              fontWeight: 600,
              color: "#334155",
            }}
          >
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* ── Compact Stats Row (4 cards in single row) ─────── */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
          gap: 10,
          marginBottom: 12,
        }}
      >
        {[
          { label: "Total Records", value: messages.length, icon: "📋", bg: "#eef2ff", accent: "#4f46e5" },
          {
            label: "With Appointment",
            value: messages.filter((m) => {
              const raw = m.rawData || {};
              return m.appointmentDate || raw.appointmentDate || raw.appointment_date || raw.date || raw.schedule;
            }).length,
            icon: "📅",
            bg: "#ecfdf5",
            accent: "#059669",
          },
          {
            label: "First-Time Patients",
            value: messages.filter((m) => {
              const raw = m.rawData || {};
              const val = String(m.firstSession ?? raw.firstSession ?? raw.first_session ?? raw.isFirstSession ?? "").toLowerCase();
              return val === "true" || val === "yes" || val === "1";
            }).length,
            icon: "🌟",
            bg: "#eff6ff",
            accent: "#2563eb",
          },
          {
            label: "Average Age",
            value: (() => {
              const ages = messages
                .map((m) => Number(m.age ?? m.rawData?.age ?? m.rawData?.child_age ?? m.rawData?.patientAge))
                .filter((a) => a > 0);
              return ages.length > 0 ? (ages.reduce((s, a) => s + a, 0) / ages.length).toFixed(1) : "—";
            })(),
            icon: "👶",
            bg: "#fef2f2",
            accent: "#dc2626",
          },
        ].map((stat) => (
          <div
            key={stat.label}
            style={{
              background: stat.bg,
              borderRadius: 10,
              padding: "10px 12px",
              display: "flex",
              alignItems: "center",
              gap: 10,
              minWidth: 0,
            }}
          >
            <span style={{ fontSize: 20, flexShrink: 0 }}>{stat.icon}</span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 17, fontWeight: 700, color: stat.accent, lineHeight: 1.1 }}>{stat.value}</div>
              <div style={{ fontSize: 11, color: "#475569", fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{stat.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* ── Search & Filter Controls ──────────────────────── */}
      <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap", alignItems: "center" }}>
        <input
          type="text"
          placeholder="Search child, phone, date (2026-12-30), time (10:00), therapist..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          style={{
            padding: "7px 12px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            fontSize: 12.5,
            minWidth: 220,
            flex: 1,
          }}
        />
        <select
          value={departmentFilter}
          onChange={(e) => setDepartmentFilter(e.target.value)}
          style={{
            padding: "7px 10px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            fontSize: 12.5,
            background: "#fff",
            cursor: "pointer",
          }}
        >
          <option value="All">All Departments</option>
          <option value="Child and Parental Counselling">Child &amp; Parental Counselling</option>
          <option value="OT">OT</option>
          <option value="Speech Therapy">Speech Therapy</option>
          <option value="Physiotherapy">Physiotherapy</option>
          <option value="Special Educator">Special Education</option>
          <option value="Physical Therapy">Physical Therapy</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          style={{
            padding: "7px 10px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            fontSize: 12.5,
            background: "#fff",
            cursor: "pointer",
          }}
        >
          <option value="All">All Statuses</option>
          <option value="confirmed">Confirmed</option>
          <option value="pending">Pending</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <select
          value={pageSize}
          onChange={(e) => setPageSize(Number(e.target.value))}
          style={{
            padding: "7px 10px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            fontSize: 12.5,
            background: "#fff",
            cursor: "pointer",
          }}
          title="Rows per page"
        >
          <option value={10}>10 / page</option>
          <option value={15}>15 / page</option>
          <option value={25}>25 / page</option>
          <option value={50}>50 / page</option>
        </select>
      </div>

      {/* ── Date & Time Filter Bar ──────────────────────── */}
      <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap", alignItems: "center", background: "#f8fafc", padding: "8px 10px", borderRadius: 10, border: "1px solid #e2e8f0" }}>
        <span style={{ fontSize: 11.5, fontWeight: 700, color: "#475569", marginRight: 2 }}>📅 Date &amp; Time:</span>
        {[
          { label: "All Dates", val: "" },
          { label: "Today", val: getIstDateOffset(0) },
          { label: "Tomorrow", val: getIstDateOffset(1) },
        ].map((btn) => {
          const active = dateFilter === btn.val;
          return (
            <button
              key={btn.label}
              type="button"
              onClick={() => setDateFilter(btn.val)}
              style={{
                padding: "5px 10px",
                borderRadius: 7,
                border: active ? "1px solid #2563eb" : "1px solid #cbd5e1",
                background: active ? "#2563eb" : "#fff",
                color: active ? "#fff" : "#334155",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {btn.label}
            </button>
          );
        })}
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          style={{
            padding: "4px 8px",
            borderRadius: 7,
            border: "1px solid #cbd5e1",
            fontSize: 12,
            background: "#fff",
          }}
        />
        <select
          value={timeFilter}
          onChange={(e) => setTimeFilter(e.target.value)}
          style={{
            padding: "5px 8px",
            borderRadius: 7,
            border: "1px solid #cbd5e1",
            fontSize: 12,
            background: "#fff",
            cursor: "pointer",
          }}
        >
          <option value="">All Times</option>
          {availableTimeFilterOptions.map((t) => (
            <option key={t} value={t}>
              🕒 {t}
            </option>
          ))}
        </select>
        {(dateFilter || timeFilter) && (
          <button
            type="button"
            onClick={() => {
              setDateFilter("");
              setTimeFilter("");
            }}
            style={{
              padding: "4px 9px",
              borderRadius: 7,
              border: "1px solid #fecaca",
              background: "#fef2f2",
              color: "#dc2626",
              fontSize: 11.5,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            ✕ Clear
          </button>
        )}
        <span style={{ marginLeft: "auto", fontSize: 11.5, fontWeight: 600, color: "#475569" }}>
          Showing {filteredMessages.length} booking{filteredMessages.length === 1 ? "" : "s"}
        </span>
      </div>

      {/* ── Table ────────────────────────────────────────── */}
      {loading ? (
        <div style={{ textAlign: "center", padding: 40, color: "#888" }}>Loading messages...</div>
      ) : error ? (
        <div
          style={{
            textAlign: "center",
            padding: 30,
            color: "#721c24",
            background: "#f8d7da",
            borderRadius: 10,
            fontSize: 14,
          }}
        >
          ⚠️ Could not fetch messages: {error}
        </div>
      ) : filteredMessages.length === 0 ? (
        <div
          style={{
            textAlign: "center",
            padding: 40,
            color: "#888",
            background: "#f9fafb",
            borderRadius: 10,
            border: "1px dashed #d0d5dd",
          }}
        >
          {messages.length === 0 ? "No webhook messages received yet. Send a WhatsApp message to see data here." : "No messages match your filter."}
        </div>
      ) : (
        <div style={{ borderRadius: 10, border: "1px solid #e2e8f0", background: "#fff", overflow: "visible" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, tableLayout: "fixed" }}>
            <thead>
              <tr style={{ background: "#f8fafc", textAlign: "left" }}>
                <th style={{ ...thStyle, width: 38, textAlign: "center" }}>#</th>
                <th style={{ ...thStyle, width: "20%" }}>Patient &amp; Phone</th>
                <th style={{ ...thStyle, width: "15%" }}>Service</th>
                <th style={{ ...thStyle, width: "12%", textAlign: "center" }}>Sessions</th>
                <th style={{ ...thStyle, width: 68, textAlign: "center" }}>Fee</th>
                <th style={{ ...thStyle, width: "24%" }}>Schedule &amp; Checklist</th>
                <th style={{ ...thStyle, width: 105, textAlign: "center" }}>Status</th>
                <th style={{ ...thStyle, width: 52, textAlign: "center" }}>•••</th>
              </tr>
            </thead>
            <tbody>
              {paginatedMessages.map((msg, idx) => {
                const rowNum = (safePage - 1) * pageSize + idx + 1;
                const raw = msg.rawData || {};
                const field = (...keys) => {
                  for (const k of keys) {
                    if (msg[k] !== undefined && msg[k] !== null && !isPlaceholderValue(msg[k])) return String(msg[k]).trim();
                  }
                  return extractField(raw, ...keys);
                };

                const phone = field("phone", "customerNumber", "phoneNumber", "phone_number", "from", "sender");
                let childName = field("childName", "child_name", "patientName", "patient_name", "name", "full_name", "fullName", "customerName", "profileName");
                let parentName = field("parentName", "parent_name", "parent", "guardianName", "customerName", "profileName");

                // Fallback: if this row had "Not specified", look up known name for same phone from other records or childSchedules
                if (isPlaceholderValue(childName) && phone !== "—") {
                  const last10 = phone.replace(/\D/g, "").slice(-10);
                  if (last10.length === 10) {
                    const namedPeer = messages.find((m) => {
                      const mPhone = String(m.phone || m.phoneNumber || m.rawData?.customerNumber || "").replace(/\D/g, "").slice(-10);
                      return mPhone === last10 && !isPlaceholderValue(m.childName || m.rawData?.childName || m.rawData?.patientName);
                    });
                    if (namedPeer) {
                      childName = namedPeer.childName || namedPeer.rawData?.childName || namedPeer.rawData?.patientName || childName;
                      if (isPlaceholderValue(parentName)) {
                        parentName = namedPeer.parentName || namedPeer.rawData?.parentName || parentName;
                      }
                    } else {
                      const schedMatch = findChildScheduleByPhone(phone);
                      if (schedMatch?.child_name) {
                        childName = schedMatch.child_name;
                        if (isPlaceholderValue(parentName) && schedMatch.parent_name) {
                          parentName = schedMatch.parent_name;
                        }
                      }
                    }
                  }
                }

                const statusVal = msg.status || raw.status || "confirmed";
                const isMenuOpen = openMenuId === (msg._id || idx);

                // First Session tag
                const rawFirst = msg.isFirstSession !== undefined
                  ? String(msg.isFirstSession).toLowerCase()
                  : String(
                      msg.firstSession ??
                      raw.isFirstSession ??
                      raw.firstSession ??
                      raw.first_session ??
                      ""
                    ).toLowerCase();
                const isFirstTime = rawFirst === "true" || rawFirst === "yes" || rawFirst === "1";
                const isReturning = rawFirst === "false" || rawFirst === "no" || rawFirst === "0";

                // Service / Concern
                const rawService =
                  field("department", "service", "selected_service", "concern", "mainConcern", "therapistName", "doctor", "problem");
                let serviceOrConcern = normalizeDepartmentDisplay(rawService);
                if (isFirstTime && (serviceOrConcern === "—" || serviceOrConcern === "General Consultation" || !serviceOrConcern)) {
                  serviceOrConcern = "Child and Parental Counselling";
                }

                // Payment Status & Mode
                const pStatus = (msg.paymentStatus || raw.paymentStatus || raw.payment_status || "").toLowerCase();
                const pMode = (msg.paymentMode || raw.paymentMode || raw.payment_mode || "").toLowerCase();
                const isPaid = pStatus === "completed" || pStatus === "paid";

                const apptDate = field("appointmentDate", "appointment_date", "date", "schedule");
                const apptTime = field("appointmentTime", "appointment_time", "time", "slot");

                // Session Freq, Total Sessions & Fee
                const rawFreq =
                  msg.session_frequency ||
                  raw.session_frequency ||
                  field("session_frequency", "sessionFrequency", "frequency", "package");
                const sessionFreq = rawFreq && rawFreq !== "—" ? rawFreq : "Single Session";

                const sDays = getScheduleDays(msg);
                const totalSessions = Math.max(
                  Number(
                    msg.totalSessions ?? raw.totalSessions ?? (
                      sessionFreq.includes("3") ? 3 : sessionFreq.includes("2") ? 2 : 1
                    )
                  ) || 1,
                  sDays.length
                );
                const completedCount = sDays.filter((s) => Boolean(s.completed)).length;

                const rawFee = msg.feeCharged ?? msg.amount ?? raw.feeCharged ?? raw.amount;
                const isCounsel = serviceOrConcern.includes("Counsel");
                const feeCharged = rawFee !== undefined && rawFee !== null && rawFee !== ""
                  ? Number(rawFee)
                  : isCounsel
                  ? (totalSessions === 3 ? 4500 : totalSessions === 2 ? 3000 : 1500)
                  : (totalSessions === 3 ? 2400 : totalSessions === 2 ? 1600 : 800);

                const ageVal = field("age", "child_age", "patientAge");
                const hasAge = ageVal !== "—" && ageVal !== "0";
                const paidOnline = Number(msg.paidOnlineAmount ?? raw.paidOnlineAmount ?? 0);
                const offlinePaid = Number(msg.offlinePaidAmount ?? raw.offlinePaidAmount ?? 0);
                const offlineDue = Number(
                  msg.offlineDueAmount !== undefined
                    ? msg.offlineDueAmount
                    : pStatus === "partial"
                    ? Math.max(0, feeCharged - paidOnline - offlinePaid)
                    : 0
                );

                const last10Phone = String(phone || "").replace(/\D/g, "").slice(-10);
                const childWallet = last10Phone.length === 10 ? walletsMap[last10Phone] : null;
                const walletBalance = Number(childWallet?.balance || 0);

                return (
                  <tr
                    key={msg._id || idx}
                    style={{
                      borderBottom: "1px solid #f1f5f9",
                      background: idx % 2 === 0 ? "#fff" : "#fafbfc",
                      transition: "background 0.15s",
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "#f0f4ff")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = idx % 2 === 0 ? "#fff" : "#fafbfc")}
                  >
                    <td style={{ ...tdStyle, textAlign: "center", color: "#64748b", fontWeight: 600 }}>{rowNum}</td>

                    {/* ── Patient & Phone (Compact) ── */}
                    <td style={{ ...tdStyle, overflow: "hidden" }}>
                      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 4 }}>
                        <span style={{ fontWeight: 700, color: "#0f172a", fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>
                          {childName !== "—" ? childName : "N/A"}
                        </span>
                        {hasAge && (
                          <span style={{ fontSize: 10.5, color: "#64748b", fontWeight: 600 }}>
                            ({ageVal}y)
                          </span>
                        )}
                        {isFirstTime && (
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              padding: "1px 5px",
                              borderRadius: 4,
                              background: "#ecfdf5",
                              color: "#047857",
                              border: "1px solid #a7f3d0",
                            }}
                          >
                            New
                          </span>
                        )}
                        {isReturning && (
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 600,
                              padding: "1px 5px",
                              borderRadius: 4,
                              background: "#f1f5f9",
                              color: "#64748b",
                              border: "1px solid #e2e8f0",
                            }}
                          >
                            Returning
                          </span>
                        )}
                        {walletBalance > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setWalletModal({ phone: last10Phone, childName, wallet: childWallet });
                              setWalletRefundAmt(String(walletBalance));
                            }}
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              padding: "1px 6px",
                              borderRadius: 4,
                              background: "#fef3c7",
                              color: "#92400e",
                              border: "1px solid #f59e0b",
                              cursor: "pointer",
                            }}
                            title="Click to view Wallet History or Issue Refund"
                          >
                            👛 Wallet: ₹{walletBalance}
                          </button>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: "#64748b", marginTop: 2, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <span style={{ fontFamily: "monospace", fontWeight: 600, color: "#334155" }}>{phone}</span>
                        {parentName !== "—" && <span>• {parentName}</span>}
                      </div>
                    </td>

                    {/* ── Service / Concern ── */}
                    <td style={{ ...tdStyle, overflow: "hidden" }}>
                      <span
                        style={{
                          fontWeight: 600,
                          color: "#334155",
                          background: "#f8fafc",
                          padding: "2px 7px",
                          borderRadius: 6,
                          border: "1px solid #e2e8f0",
                          fontSize: 11.5,
                          display: "inline-block",
                          maxWidth: "100%",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={serviceOrConcern}
                      >
                        {serviceOrConcern !== "—" ? serviceOrConcern : "General"}
                      </span>
                    </td>

                    {/* ── Sessions & Frequency ── */}
                    <td style={{ ...tdStyle, textAlign: "center" }}>
                      <div
                        style={{
                          display: "inline-block",
                          padding: "2px 7px",
                          borderRadius: 6,
                          fontSize: 11,
                          fontWeight: 600,
                          background: totalSessions >= 3 ? "#eff6ff" : totalSessions === 2 ? "#f5f3ff" : "#f8fafc",
                          color: totalSessions >= 3 ? "#1d4ed8" : totalSessions === 2 ? "#6d28d9" : "#475569",
                          border: "1px solid",
                          borderColor: totalSessions >= 3 ? "#bfdbfe" : totalSessions === 2 ? "#ddd6fe" : "#e2e8f0",
                        }}
                      >
                        {totalSessions > 1 ? `${totalSessions} Sessions` : "1 Session"}
                      </div>
                      {sDays.length > 0 && (
                        <div
                          style={{
                            marginTop: 3,
                            fontSize: 10,
                            fontWeight: 700,
                            padding: "1px 6px",
                            borderRadius: 999,
                            display: "inline-block",
                            background:
                              completedCount === sDays.length
                                ? "#dcfce7"
                                : completedCount > 0
                                ? "#dbeafe"
                                : "#fef3c7",
                            color:
                              completedCount === sDays.length
                                ? "#15803d"
                                : completedCount > 0
                                ? "#1d4ed8"
                                : "#b45309",
                          }}
                          title={`${completedCount} completed, ${sDays.length - completedCount} remaining`}
                        >
                          {completedCount}/{sDays.length} Done
                        </div>
                      )}
                    </td>

                    {/* ── Fee & Payment Status ── */}
                    <td style={{ ...tdStyle, textAlign: "center", fontWeight: 700, color: "#0f172a", fontSize: 12.5 }}>
                      <div>₹{feeCharged}</div>
                      {pStatus === "partial" || offlineDue > 0 ? (
                        <div style={{ marginTop: 3, display: "flex", flexDirection: "column", gap: 2, alignItems: "center" }}>
                          <span style={{ padding: "1px 6px", borderRadius: 999, fontSize: 9.5, fontWeight: 700, background: "#dbeafe", color: "#1d4ed8" }}>
                            ₹{paidOnline} Online
                          </span>
                          <span style={{ padding: "1px 6px", borderRadius: 999, fontSize: 9.5, fontWeight: 700, background: "#fef3c7", color: "#b45309" }}>
                            ₹{offlineDue} Due (Offline)
                          </span>
                        </div>
                      ) : (
                        <div
                          style={{
                            marginTop: 3,
                            display: "inline-block",
                            padding: "1px 6px",
                            borderRadius: 999,
                            fontSize: 10,
                            fontWeight: 700,
                            background: isPaid
                              ? "#dcfce7"
                              : pStatus === "refunded"
                              ? "#ede9fe"
                              : pStatus === "failed" || pStatus === "cancelled"
                              ? "#fee2e2"
                              : "#fef3c7",
                            color: isPaid
                              ? "#15803d"
                              : pStatus === "refunded"
                              ? "#6d28d9"
                              : pStatus === "failed" || pStatus === "cancelled"
                              ? "#b91c1c"
                              : "#b45309",
                          }}
                        >
                          {isPaid
                            ? "✓ Paid"
                            : pStatus === "refunded"
                            ? "💸 Refunded"
                            : pStatus === "failed" || pStatus === "cancelled"
                            ? "✕ Failed"
                            : "⏳ Pending"}
                        </div>
                      )}
                    </td>

                    {/* ── Schedule (Full Checklist inside 3-dot -> View Details) ── */}
                    <td style={{ ...tdStyle, fontSize: 11.5, color: "#334155" }}>
                      <div>
                        <div style={{ fontWeight: 600 }}>{apptDate !== "—" ? apptDate : "—"}</div>
                        {apptTime !== "—" && (
                          <div style={{ fontSize: 11, color: "#64748b" }}>🕒 {apptTime}</div>
                        )}
                        {sDays.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setDetailsItem(msg)}
                            style={{
                              marginTop: 4,
                              padding: "2px 8px",
                              borderRadius: 6,
                              border: "1px solid #cbd5e1",
                              background: "#f8fafc",
                              color: "#2563eb",
                              fontSize: 10.5,
                              fontWeight: 700,
                              cursor: "pointer",
                            }}
                            title="Open 3-dot View Details to view/mark all sessions"
                          >
                            📋 Checklist ({completedCount}/{sDays.length})
                          </button>
                        )}
                      </div>
                    </td>

                    {/* ── Status & Payment ── */}
                    <td style={{ ...tdStyle, textAlign: "center" }}>
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                        {getStatusBadge(statusVal)}
                        {isPaid && (
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              padding: "1px 6px",
                              borderRadius: 4,
                              background: "#ecfdf5",
                              color: "#065f46",
                              border: "1px solid #a7f3d0",
                            }}
                          >
                            Paid
                          </span>
                        )}
                      </div>
                    </td>

                    {/* ── Actions (3-dots) ── */}
                    <td style={{ ...tdStyle, textAlign: "center", position: "relative" }}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuId(isMenuOpen ? null : (msg._id || idx));
                        }}
                        style={{
                          background: isMenuOpen ? "#e2e8f0" : "transparent",
                          border: "none",
                          borderRadius: "50%",
                          width: 32,
                          height: 32,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: 18,
                          color: "#475569",
                          fontWeight: 700,
                          transition: "background 0.2s",
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.background = "#e2e8f0")}
                        onMouseLeave={(e) => {
                          if (!isMenuOpen) e.currentTarget.style.background = "transparent";
                        }}
                        title="Actions"
                      >
                        ⋮
                      </button>

                      {/* ── Dropdown Menu ────────────────── */}
                      {isMenuOpen && (
                        <div
                          ref={menuRef}
                          style={{
                            position: "absolute",
                            right: 12,
                            top: 38,
                            zIndex: 1000,
                            background: "#ffffff",
                            borderRadius: 10,
                            boxShadow: "0 10px 25px rgba(0,0,0,0.15)",
                            border: "1px solid #e2e8f0",
                            width: 185,
                            padding: "6px 0",
                            textAlign: "left",
                            animation: "fadeIn 0.15s ease-out",
                          }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {/* View Details */}
                          <button
                            type="button"
                            onClick={() => {
                              setDetailsItem(msg);
                              setOpenMenuId(null);
                            }}
                            style={menuItemStyle}
                            onMouseEnter={(e) => (e.currentTarget.style.background = "#f1f5f9")}
                            onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                          >
                            <span style={{ fontSize: 14 }}>ℹ️</span> View Details
                          </button>

                          {/* Mark as Paid / Collect Offline Due */}
                          {offlineDue > 0 && (
                            <button
                              type="button"
                              onClick={() => handleCollectOffline(msg)}
                              style={{ ...menuItemStyle, color: "#047857", fontWeight: 700 }}
                              onMouseEnter={(e) => (e.currentTarget.style.background = "#ecfdf5")}
                              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                            >
                              <span style={{ fontSize: 14 }}>💵</span> Collect Offline Due (₹{offlineDue})
                            </button>
                          )}
                          {!isPaid && offlineDue === 0 && (
                            <button
                              type="button"
                              onClick={() => handleMarkAsPaid(msg)}
                              style={{ ...menuItemStyle, color: "#047857" }}
                              onMouseEnter={(e) => (e.currentTarget.style.background = "#ecfdf5")}
                              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                            >
                              <span style={{ fontSize: 14 }}>💳</span> Mark as Paid
                            </button>
                          )}

                          {/* 1-Click Payment Pending Reminder (unpaid & active rows) */}
                          {!isPaid && String(statusVal).toLowerCase() !== "cancelled" && (
                            <button
                              type="button"
                              onClick={() => handleSendReminder(msg, "payment_reminder")}
                              style={{ ...menuItemStyle, color: "#b45309" }}
                              onMouseEnter={(e) => (e.currentTarget.style.background = "#fffbeb")}
                              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                            >
                              <span style={{ fontSize: 14 }}>💸</span> Send Payment Reminder
                            </button>
                          )}

                          {/* 1-Click Session Reminder (non-cancelled rows) */}
                          {String(statusVal).toLowerCase() !== "cancelled" && (
                            <button
                              type="button"
                              onClick={() => handleSendReminder(msg, "appointment_reminder")}
                              style={{ ...menuItemStyle, color: "#1d4ed8" }}
                              onMouseEnter={(e) => (e.currentTarget.style.background = "#eff6ff")}
                              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                            >
                              <span style={{ fontSize: 14 }}>⏰</span> Send Session Reminder
                            </button>
                          )}

                          {/* Wallet & Refund */}
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              setWalletModal({
                                phone: last10Phone,
                                childName,
                                wallet: childWallet || { phone: last10Phone, childName, balance: 0, transactions: [] },
                              });
                              setWalletRefundAmt(String(walletBalance || ""));
                            }}
                            style={menuItemStyle}
                            onMouseEnter={(e) => (e.currentTarget.style.background = "#f1f5f9")}
                            onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                          >
                            <span style={{ fontSize: 14 }}>👛</span> Wallet / Refund {walletBalance > 0 ? `(₹${walletBalance})` : ""}
                          </button>

                          {/* Chat on WhatsApp */}
                          <button
                            type="button"
                            onClick={() => handleChatOnWhatsApp(msg)}
                            style={{ ...menuItemStyle, color: "#16a34a" }}
                            onMouseEnter={(e) => (e.currentTarget.style.background = "#f0fdf4")}
                            onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                          >
                            <span style={{ fontSize: 14 }}>💬</span> Chat on WhatsApp
                          </button>

                          <div style={{ height: 1, background: "#f1f5f9", margin: "4px 0" }} />

                          {/* Cancel Appointment */}
                          <button
                            type="button"
                            onClick={() => {
                              setCancelItem(msg);
                              setOpenMenuId(null);
                            }}
                            style={{ ...menuItemStyle, color: "#dc2626" }}
                            onMouseEnter={(e) => (e.currentTarget.style.background = "#fee2e2")}
                            onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                          >
                            <span style={{ fontSize: 14 }}>❌</span> Cancel Appointment
                          </button>

                          {/* Delete Record */}
                          <button
                            type="button"
                            onClick={() => handleDeleteRecord(msg)}
                            style={{ ...menuItemStyle, color: "#991b1b" }}
                            onMouseEnter={(e) => (e.currentTarget.style.background = "#fef2f2")}
                            onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                          >
                            <span style={{ fontSize: 14 }}>🗑️</span> Delete Record
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {/* ── Pagination Footer ─────────────────────────────── */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "10px 14px",
              borderTop: "1px solid #e2e8f0",
              background: "#f8fafc",
              fontSize: 12,
              color: "#475569",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <div>
              Showing{" "}
              <strong>
                {filteredMessages.length === 0 ? 0 : (safePage - 1) * pageSize + 1}–
                {Math.min(safePage * pageSize, filteredMessages.length)}
              </strong>{" "}
              of <strong>{filteredMessages.length}</strong> records
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                style={{
                  padding: "4px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: safePage <= 1 ? "#f1f5f9" : "#fff",
                  color: safePage <= 1 ? "#94a3b8" : "#334155",
                  cursor: safePage <= 1 ? "not-allowed" : "pointer",
                  fontWeight: 600,
                  fontSize: 12,
                }}
              >
                ◀ Prev
              </button>
              <span style={{ fontWeight: 600, padding: "0 6px" }}>
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                style={{
                  padding: "4px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: safePage >= totalPages ? "#f1f5f9" : "#fff",
                  color: safePage >= totalPages ? "#94a3b8" : "#334155",
                  cursor: safePage >= totalPages ? "not-allowed" : "pointer",
                  fontWeight: 600,
                  fontSize: 12,
                }}
              >
                Next ▶
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Reschedule Modal ─────────────────────────────────── */}
      {rescheduleItem && (
        <div style={{ ...modalOverlayStyle, zIndex: 10050 }}>
          <div style={modalBoxStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#1e293b" }}>
                📅 Reschedule Appointment Slot
              </h3>
              <button
                type="button"
                onClick={() => setRescheduleItem(null)}
                style={closeBtnStyle}
              >
                ✕
              </button>
            </div>

            <div style={{ background: "#f8fafc", padding: 12, borderRadius: 8, marginBottom: 16, fontSize: 13 }}>
              <div>
                <strong>Child:</strong>{" "}
                {(() => {
                  const rawN = rescheduleItem.childName || rescheduleItem.rawData?.childName || "";
                  if (!isPlaceholderValue(rawN)) return rawN;
                  const schedM = findChildScheduleByPhone(rescheduleItem.phone || rescheduleItem.rawData?.customerNumber || "");
                  return schedM?.child_name || "Not specified";
                })()}
              </div>
              <div style={{ marginTop: 4 }}>
                <strong>Phone:</strong> {rescheduleItem.phone || rescheduleItem.rawData?.customerNumber || "—"}
              </div>
              {rescheduleSessionIdx !== null && (
                <div style={{ marginTop: 4, color: "#2563eb", fontWeight: 700 }}>
                  Editing Only: Session {rescheduleSessionIdx + 1}
                </div>
              )}
            </div>

            <form onSubmit={handleSaveReschedule}>
              <div style={{ marginBottom: 14 }}>
                <label style={labelStyle}>New Appointment Date</label>
                <input
                  type="date"
                  required
                  min={new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())}
                  value={rescheduleDate}
                  onChange={(e) => setRescheduleDate(e.target.value)}
                  style={inputStyle}
                />
                {rescheduleSlotsInfo.closed && (
                  <div style={{ marginTop: 6, fontSize: 11.5, fontWeight: 600, color: "#b91c1c" }}>
                    ⚠️ {rescheduleSlotsInfo.reason || "Clinic is closed on this date."}
                  </div>
                )}
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={labelStyle}>New Appointment Time / Slot (Available Slots)</label>
                {rescheduleSlotsInfo.loading ? (
                  <div style={{ ...inputStyle, color: "#64748b", background: "#f8fafc" }}>Loading available slots...</div>
                ) : rescheduleSlotsInfo.slots.length > 0 ? (
                  <select
                    required
                    value={rescheduleTime}
                    onChange={(e) => setRescheduleTime(e.target.value)}
                    style={{ ...inputStyle, background: "#fff" }}
                  >
                    <option value="">-- Select Available Slot --</option>
                    {rescheduleSlotsInfo.slots.map((sl) => (
                      <option key={sl.time} value={sl.time} disabled={!sl.available}>
                        {sl.time} {sl.available ? "(Available)" : "(Booked)"}
                      </option>
                    ))}
                    {rescheduleTime && !rescheduleSlotsInfo.slots.some((sl) => sl.time === rescheduleTime) && (
                      <option value={rescheduleTime}>{rescheduleTime} (Current)</option>
                    )}
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    placeholder={rescheduleSlotsInfo.closed ? "No slots (Clinic closed)" : "e.g. 10:00 or 11:30"}
                    value={rescheduleTime}
                    onChange={(e) => setRescheduleTime(e.target.value)}
                    style={inputStyle}
                  />
                )}
              </div>

              <div style={{ marginBottom: 20 }}>
                <label style={labelStyle}>Assigned Therapist</label>
                <select
                  value={rescheduleTherapist}
                  onChange={(e) => setRescheduleTherapist(e.target.value)}
                  style={{ ...inputStyle, background: "#fff" }}
                >
                  <option value="">-- Select Therapist --</option>
                  {activeTherapists.map((t) => (
                    <option key={t.name} value={t.name}>
                      {t.name}{t.department ? ` (${t.department})` : ""}
                    </option>
                  ))}
                  {rescheduleTherapist && !activeTherapists.some((t) => t.name === rescheduleTherapist) && (
                    <option value={rescheduleTherapist}>{rescheduleTherapist}</option>
                  )}
                </select>
              </div>

              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                <button
                  type="button"
                  onClick={() => setRescheduleItem(null)}
                  style={cancelBtnStyle}
                  disabled={isUpdating}
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={isUpdating}
                  style={primaryBtnStyle}
                >
                  {isUpdating ? "Saving..." : "Save Reschedule"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Cancel Confirmation Modal ──────────────────────── */}
      {cancelItem && (
        <div style={modalOverlayStyle}>
          <div style={{ ...modalBoxStyle, maxWidth: 420 }}>
            <h3 style={{ margin: "0 0 10px", fontSize: 18, fontWeight: 700, color: "#dc2626" }}>
              Cancel Appointment?
            </h3>
            <p style={{ fontSize: 14, color: "#475569", lineHeight: 1.5, marginBottom: 20 }}>
              Are you sure you want to cancel the appointment for{" "}
              <strong>
                {cancelItem.childName || cancelItem.rawData?.childName || "this child"}
              </strong>{" "}
              ({cancelItem.phone || cancelItem.rawData?.customerNumber || "N/A"})?
            </p>

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button
                type="button"
                onClick={() => setCancelItem(null)}
                style={cancelBtnStyle}
                disabled={isUpdating}
              >
                No, Keep It
              </button>
              <button
                type="button"
                onClick={handleConfirmCancel}
                disabled={isUpdating}
                style={{ ...primaryBtnStyle, background: "#dc2626" }}
              >
                {isUpdating ? "Cancelling..." : "Yes, Cancel"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Details Modal ──────────────────────────────────── */}
      {detailsItem && (
        <div style={modalOverlayStyle}>
          <div style={{ ...modalBoxStyle, maxWidth: 540 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#1e293b" }}>
                ℹ️ Child &amp; Booking Details
              </h3>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {!editingDetailsInfo && (
                  <button
                    type="button"
                    onClick={() => {
                      setDetailsEditForm({
                        parentName: detailsItem.parentName || detailsItem.rawData?.parentName || "",
                        age: detailsItem.age || detailsItem.rawData?.age || "",
                        concern: detailsItem.concern || detailsItem.rawData?.concern || "",
                      });
                      setEditingDetailsInfo(true);
                    }}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      background: "#f8fafc",
                      color: "#2563eb",
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    ✎ Edit Parent / Age / Problem
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setEditingDetailsInfo(false);
                    setDetailsItem(null);
                  }}
                  style={closeBtnStyle}
                >
                  ✕
                </button>
              </div>
            </div>

            {editingDetailsInfo && (
              <div style={{ marginBottom: 14, padding: 12, borderRadius: 10, background: "#eff6ff", border: "1px solid #bfdbfe", display: "grid", gap: 10 }}>
                <div>
                  <label style={labelStyle}>Parent Name</label>
                  <input
                    type="text"
                    placeholder="Enter Parent Name"
                    value={detailsEditForm.parentName}
                    onChange={(e) => setDetailsEditForm((f) => ({ ...f, parentName: e.target.value }))}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Age</label>
                  <input
                    type="text"
                    placeholder="e.g. 6"
                    value={detailsEditForm.age}
                    onChange={(e) => setDetailsEditForm((f) => ({ ...f, age: e.target.value }))}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Problem / Concern</label>
                  <input
                    type="text"
                    placeholder="Enter Problem / Concern"
                    value={detailsEditForm.concern}
                    onChange={(e) => setDetailsEditForm((f) => ({ ...f, concern: e.target.value }))}
                    style={inputStyle}
                  />
                </div>
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    onClick={() => setEditingDetailsInfo(false)}
                    style={cancelBtnStyle}
                    disabled={isUpdating}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isUpdating}
                    onClick={async () => {
                      const targetId = detailsItem._id || detailsItem.id;
                      setIsUpdating(true);
                      try {
                        const ok = await patchMessage(targetId, {
                          parentName: detailsEditForm.parentName.trim(),
                          age: detailsEditForm.age.trim(),
                          concern: detailsEditForm.concern.trim(),
                        });
                        if (!ok) throw new Error("Failed to save");
                        const patchObj = {
                          parentName: detailsEditForm.parentName.trim(),
                          age: detailsEditForm.age.trim(),
                          concern: detailsEditForm.concern.trim(),
                        };
                        setMessages((prev) =>
                          prev.map((m) => (m._id === targetId || m.id === targetId ? { ...m, ...patchObj } : m))
                        );
                        setDetailsItem((prev) => ({ ...prev, ...patchObj }));
                        setEditingDetailsInfo(false);
                        showToast("Parent Name, Age & Problem updated!");
                      } catch (err) {
                        alert(err.message);
                      } finally {
                        setIsUpdating(false);
                      }
                    }}
                    style={primaryBtnStyle}
                  >
                    {isUpdating ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </div>
            )}

            {(() => {
              const rawDetailsPhone = detailsItem.phone || detailsItem.rawData?.customerNumber || "";
              const schedFallback = findChildScheduleByPhone(rawDetailsPhone);
              const rawDetailsChild = detailsItem.childName || detailsItem.rawData?.childName || "";
              const resolvedModalChild = !isPlaceholderValue(rawDetailsChild)
                ? rawDetailsChild
                : schedFallback?.child_name || "Not specified";
              const rawDetailsParent = detailsItem.parentName || detailsItem.rawData?.parentName || "";
              const resolvedModalParent = !isPlaceholderValue(rawDetailsParent)
                ? rawDetailsParent
                : schedFallback?.parent_name || "—";
              return (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 14px", fontSize: 12.5, color: "#334155", background: "#f8fafc", padding: 12, borderRadius: 8, border: "1px solid #e2e8f0" }}>
              <div><strong>Child:</strong> {resolvedModalChild}</div>
              <div><strong>Parent:</strong> {resolvedModalParent}</div>
              <div><strong>Phone:</strong> {rawDetailsPhone || "—"}</div>
              <div><strong>Age:</strong> {detailsItem.age || detailsItem.rawData?.age || "—"}</div>
              <div style={{ gridColumn: "1 / -1" }}><strong>Service:</strong> {normalizeDepartmentDisplay(detailsItem.department || detailsItem.rawData?.department || "—")}</div>
              <div style={{ gridColumn: "1 / -1" }}><strong>Therapist:</strong> {detailsItem.assignedTherapist || detailsItem.rawData?.assignedTherapist || "—"}</div>
              <div><strong>Total Fee:</strong> ₹{detailsItem.feeCharged ?? detailsItem.amount ?? detailsItem.rawData?.feeCharged ?? detailsItem.rawData?.amount ?? 0}</div>
              <div><strong>Sessions:</strong> {detailsItem.totalSessions ?? detailsItem.rawData?.totalSessions ?? 1}</div>
              <div style={{ gridColumn: "1 / -1" }}><strong>Problem:</strong> {detailsItem.concern || detailsItem.rawData?.concern || "—"}</div>
              {(Number(detailsItem.paidOnlineAmount || 0) > 0 || Number(detailsItem.offlineDueAmount || 0) > 0) && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <strong>Split Payment:</strong>{" "}
                  <span style={{ color: "#1d4ed8", fontWeight: 700 }}>₹{Number(detailsItem.paidOnlineAmount || 0)} Online Paid</span>
                  {Number(detailsItem.offlinePaidAmount || 0) > 0 && (
                    <span style={{ color: "#15803d", fontWeight: 700 }}> • ₹{Number(detailsItem.offlinePaidAmount || 0)} Offline Paid</span>
                  )}
                  {Number(detailsItem.offlineDueAmount || 0) > 0 && (
                    <span style={{ color: "#b45309", fontWeight: 700 }}> • ₹{Number(detailsItem.offlineDueAmount || 0)} Offline Due</span>
                  )}
                </div>
              )}
              <div style={{ gridColumn: "1 / -1", fontSize: 11.5, color: "#64748b" }}>
                <strong>Booked At:</strong> {formatTime(detailsItem.receivedAt)} • <strong>ID:</strong> {detailsItem.transactionId || detailsItem.bookingId || detailsItem._id || "—"}
              </div>
            </div>
              );
            })()}

            {/* ── Full Admin Status, Revert & Payment Controls ── */}
            {(() => {
              const currStatus = String(detailsItem.status || "confirmed").toLowerCase();
              const isModalCancelled = currStatus === "cancelled";
              const currPayStatus = String(detailsItem.paymentStatus || detailsItem.rawData?.paymentStatus || "pending").toLowerCase();
              const applyAdminUpdate = async (patchPayload, toastText) => {
                const targetId = detailsItem._id || detailsItem.id;
                setIsUpdating(true);
                try {
                  const ok = await patchMessage(targetId, {
                    ...patchPayload,
                    ...(statusReasonNote.trim() ? { statusNote: statusReasonNote.trim() } : {}),
                  });
                  if (!ok) throw new Error("Failed to update");
                  const newAudit = statusReasonNote.trim() || patchPayload.status || patchPayload.paymentStatus
                    ? [
                        ...(Array.isArray(detailsItem.auditLog) ? detailsItem.auditLog : []),
                        {
                          action: patchPayload.status ? `Status -> ${patchPayload.status}` : `Payment -> ${patchPayload.paymentStatus}`,
                          note: statusReasonNote.trim(),
                          at: new Date().toISOString(),
                        },
                      ]
                    : detailsItem.auditLog;
                  const nextItem = { ...detailsItem, ...patchPayload, auditLog: newAudit };
                  setMessages((prev) => prev.map((m) => (m._id === targetId || m.id === targetId ? { ...m, ...patchPayload, auditLog: newAudit } : m)));
                  setDetailsItem(nextItem);
                  setStatusReasonNote("");
                  showToast(toastText);
                } catch (err) {
                  alert(err.message);
                } finally {
                  setIsUpdating(false);
                }
              };

              return (
                <div style={{ marginTop: 12, padding: 12, borderRadius: 8, background: isModalCancelled ? "#fef2f2" : "#f8fafc", border: isModalCancelled ? "1px solid #fecaca" : "1px solid #e2e8f0", display: "grid", gap: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <strong style={{ fontSize: 12.5, color: "#1e293b" }}>Booking &amp; Payment Status</strong>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {Number(detailsItem.offlineDueAmount || 0) > 0 && (
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => handleCollectOffline(detailsItem)}
                          style={{ padding: "5px 10px", borderRadius: 6, border: "none", background: "#047857", color: "#fff", fontSize: 11.5, fontWeight: 700, cursor: "pointer" }}
                        >
                          💵 Collect Offline Due (₹{Number(detailsItem.offlineDueAmount)})
                        </button>
                      )}
                      {isModalCancelled && (
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => applyAdminUpdate({ status: "confirmed", bookingStatus: "confirmed" }, "Booking restored to Confirmed!")}
                          style={{ padding: "5px 10px", borderRadius: 6, border: "none", background: "#16a34a", color: "#fff", fontSize: 11.5, fontWeight: 700, cursor: "pointer" }}
                        >
                          ↻ Restore Booking
                        </button>
                      )}
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <div>
                      <label style={{ ...labelStyle, marginBottom: 4 }}>Booking Status</label>
                      <select
                        value={currStatus}
                        disabled={isUpdating}
                        onChange={(e) => applyAdminUpdate({ status: e.target.value, bookingStatus: e.target.value }, `Booking status updated to ${e.target.value}`)}
                        style={{ ...inputStyle, padding: "6px 8px", fontSize: 12, background: "#fff" }}
                      >
                        <option value="pending">Pending</option>
                        <option value="confirmed">Confirmed</option>
                        <option value="completed">Completed</option>
                        <option value="no-show">No-Show</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                    </div>
                    <div>
                      <label style={{ ...labelStyle, marginBottom: 4 }}>Payment Status</label>
                      <select
                        value={currPayStatus === "paid" ? "completed" : currPayStatus}
                        disabled={isUpdating}
                        onChange={(e) => applyAdminUpdate({ paymentStatus: e.target.value }, `Payment status updated to ${e.target.value}`)}
                        style={{ ...inputStyle, padding: "6px 8px", fontSize: 12, background: "#fff" }}
                      >
                        <option value="pending">Pending</option>
                        <option value="partial">Partial (Online + Offline Due)</option>
                        <option value="completed">Paid / Completed</option>
                        <option value="refunded">Refunded</option>
                      </select>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* ── Multi-Session Schedule Breakdown ── */}
            {(() => {
              const modalSchedule = getScheduleDays(detailsItem);
              const modalTotal = modalSchedule.length;
              const modalDone = modalSchedule.filter((s) => Boolean(s.completed)).length;
              const isModalCancelled = String(detailsItem.status || "").toLowerCase() === "cancelled";
              return (
                <div style={{ marginTop: 14, padding: 12, background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <strong style={{ color: "#1e293b", fontSize: 13 }}>
                      📅 Session Checklist ({modalDone}/{modalTotal} Done • {modalTotal - modalDone} Remaining)
                    </strong>
                    <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 6, background: isModalCancelled ? "#fee2e2" : modalTotal > 1 ? "#eff6ff" : "#f1f5f9", color: isModalCancelled ? "#991b1b" : modalTotal > 1 ? "#1d4ed8" : "#475569" }}>
                      {isModalCancelled ? "Cancelled" : (detailsItem.session_frequency || (modalTotal > 1 ? `${modalTotal} Sessions` : "Single Session"))}
                    </span>
                  </div>
                  {isModalCancelled && (
                    <div style={{ marginBottom: 8, padding: "6px 10px", borderRadius: 6, background: "#fee2e2", color: "#991b1b", fontSize: 11.5, fontWeight: 600 }}>
                      Booking is Cancelled — session checklist &amp; reschedule are disabled. Click "Revert / Restore Booking" above to re-enable.
                    </div>
                  )}
                  <div style={{ display: "grid", gap: 6, opacity: isModalCancelled ? 0.65 : 1 }}>
                    {modalSchedule.map((s, sIdx) => {
                      const isDone = !isModalCancelled && Boolean(s.completed);
                      return (
                        <label
                          key={sIdx}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            padding: "7px 10px",
                            background: isModalCancelled ? "#fef2f2" : isDone ? "#f0fdf4" : "#fff",
                            borderRadius: 6,
                            border: isModalCancelled ? "1px solid #fecaca" : isDone ? "1px solid #bbf7d0" : "1px solid #e2e8f0",
                            fontSize: 12.5,
                            cursor: isModalCancelled ? "not-allowed" : "pointer",
                          }}
                        >
                          <span style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, color: isModalCancelled ? "#991b1b" : isDone ? "#15803d" : "#334155", textDecoration: isDone ? "line-through" : "none" }}>
                            <input
                              type="checkbox"
                              checked={isDone}
                              disabled={isModalCancelled}
                              onChange={() => handleToggleSessionCompleted(detailsItem, sIdx)}
                              style={{ cursor: isModalCancelled ? "not-allowed" : "pointer", accentColor: "#16a34a", width: 15, height: 15 }}
                            />
                            <span>
                              🗓️ Session {s.sessionNumber || sIdx + 1}: {s.date} {s.day ? `(${s.day})` : ""}
                              {(s.department || s.therapy_name || s.therapistName || s.therapist_name) && (
                                <span style={{ display: "block", fontSize: 11, fontWeight: 500, color: "#64748b", marginTop: 1 }}>
                                  {[s.department || s.therapy_name, s.therapistName || s.therapist_name].filter(Boolean).join(" • ")}
                                </span>
                              )}
                            </span>
                          </span>
                          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span style={{ fontWeight: 700, color: "#4338ca", whiteSpace: "nowrap" }}>
                              🕒 {s.time}
                            </span>
                            {isModalCancelled ? (
                              <span style={{ fontSize: 10.5, fontWeight: 700, padding: "2px 6px", borderRadius: 4, background: "#fee2e2", color: "#991b1b" }}>
                                Cancelled
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleOpenReschedule(detailsItem, sIdx);
                                }}
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: 700,
                                  padding: "2px 7px",
                                  borderRadius: 4,
                                  border: "1px solid #cbd5e1",
                                  background: "#f8fafc",
                                  color: "#2563eb",
                                  cursor: "pointer",
                                }}
                                title={`Reschedule only Session ${s.sessionNumber || sIdx + 1}`}
                              >
                                ↻ Reschedule
                              </button>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            <div style={{ marginTop: 20, display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button
                type="button"
                onClick={() => handleChatOnWhatsApp(detailsItem)}
                style={{ ...primaryBtnStyle, background: "#16a34a" }}
              >
                💬 Chat on WhatsApp
              </button>
              <button
                type="button"
                onClick={() => setDetailsItem(null)}
                style={cancelBtnStyle}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Daily Slot Board Modal (Free & Booked Slots by Date & Time) ── */}
      {slotBoardOpen && (
        <div style={modalOverlayStyle} onClick={() => setSlotBoardOpen(false)}>
          <div style={{ ...modalBoxStyle, maxWidth: 820 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#0f172a" }}>
                  📅 Daily Slot Board (Booked vs Free Slots)
                </h3>
                <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
                  Click any green Free slot to instantly create an Urgent / Walk-in booking.
                </p>
              </div>
              <button type="button" onClick={() => setSlotBoardOpen(false)} style={closeBtnStyle}>✕</button>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 14, background: "#f8fafc", padding: 10, borderRadius: 10, border: "1px solid #e2e8f0" }}>
              {[
                { label: "Today", val: getIstDateOffset(0) },
                { label: "Tomorrow", val: getIstDateOffset(1) },
              ].map((b) => (
                <button
                  key={b.label}
                  type="button"
                  onClick={() => setSlotBoardDate(b.val)}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 7,
                    border: slotBoardDate === b.val ? "1px solid #2563eb" : "1px solid #cbd5e1",
                    background: slotBoardDate === b.val ? "#2563eb" : "#fff",
                    color: slotBoardDate === b.val ? "#fff" : "#334155",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {b.label}
                </button>
              ))}
              <input
                type="date"
                value={slotBoardDate}
                onChange={(e) => setSlotBoardDate(e.target.value)}
                style={{ padding: "5px 9px", borderRadius: 7, border: "1px solid #cbd5e1", fontSize: 12, background: "#fff" }}
              />
              <select
                value={slotBoardTime}
                onChange={(e) => setSlotBoardTime(e.target.value)}
                style={{ padding: "6px 9px", borderRadius: 7, border: "1px solid #cbd5e1", fontSize: 12, background: "#fff" }}
              >
                <option value="">All Time Slots</option>
                {(slotBoardData?.candidateTimes || availableTimeFilterOptions).map((t) => (
                  <option key={t} value={t}>🕒 {t}</option>
                ))}
              </select>
              {slotBoardData && !slotBoardData.closed && (
                <div style={{ marginLeft: "auto", display: "flex", gap: 8, fontSize: 12, fontWeight: 700 }}>
                  <span style={{ background: "#dcfce7", color: "#15803d", padding: "4px 10px", borderRadius: 999 }}>
                    🟢 {slotBoardData.summary?.totalFree ?? 0} Free
                  </span>
                  <span style={{ background: "#fee2e2", color: "#b91c1c", padding: "4px 10px", borderRadius: 999 }}>
                    🔴 {slotBoardData.summary?.totalBooked ?? 0} Booked
                  </span>
                </div>
              )}
            </div>

            {slotBoardLoading ? (
              <div style={{ padding: 30, textAlign: "center", color: "#64748b", fontSize: 13 }}>Loading slots...</div>
            ) : slotBoardData?.closed ? (
              <div style={{ padding: 20, borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", fontWeight: 600, textAlign: "center" }}>
                🚫 {slotBoardData.reason || "Clinic closed on this date"}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {/* ── Day-wise Booked Patients Summary Table ── */}
                <div style={{ border: "1px solid #fecaca", borderRadius: 10, overflow: "hidden", background: "#fff" }}>
                  <div style={{ background: "#fef2f2", padding: "8px 12px", borderBottom: "1px solid #fecaca", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontWeight: 700, fontSize: 13, color: "#991b1b" }}>
                      📋 Confirmed Bookings on {slotBoardDate} ({slotBoardData?.dayOfWeek || ""})
                    </span>
                    <span style={{ fontSize: 11.5, fontWeight: 700, color: "#b91c1c" }}>
                      {(slotBoardData?.bookedList || []).length} Booked
                    </span>
                  </div>
                  {(slotBoardData?.bookedList || []).length === 0 ? (
                    <div style={{ padding: "12px 14px", fontSize: 12.5, color: "#64748b" }}>
                      No confirmed bookings on {slotBoardDate}{slotBoardTime ? ` at ${slotBoardTime}` : ""}.
                      {(slotBoardData?.upcomingBooked || []).length > 0 && (
                        <div style={{ marginTop: 10 }}>
                          <div style={{ fontWeight: 700, fontSize: 12, color: "#0f172a", marginBottom: 6 }}>
                            📅 Upcoming Confirmed Bookings (Click any date to inspect slots):
                          </div>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                            {slotBoardData.upcomingBooked.slice(0, 12).map((ub, i) => (
                              <button
                                key={`${ub.date}-${ub.time}-${i}`}
                                type="button"
                                onClick={() => setSlotBoardDate(ub.date)}
                                style={{
                                  padding: "4px 9px",
                                  borderRadius: 7,
                                  border: "1px solid #fecaca",
                                  background: "#fff5f5",
                                  color: "#991b1b",
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  cursor: "pointer",
                                }}
                              >
                                📅 {ub.date} {ub.time} • <b>{ub.childName}</b> ({ub.therapist || ub.department})
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                        <thead>
                          <tr style={{ background: "#fffafa", borderBottom: "1px solid #fee2e2", textAlign: "left", color: "#64748b", fontSize: 11, textTransform: "uppercase" }}>
                            <th style={{ padding: "7px 10px" }}>Time</th>
                            <th style={{ padding: "7px 10px" }}>Child Name</th>
                            <th style={{ padding: "7px 10px" }}>Phone</th>
                            <th style={{ padding: "7px 10px" }}>Therapist</th>
                            <th style={{ padding: "7px 10px" }}>Department</th>
                            <th style={{ padding: "7px 10px" }}>Source / Payment</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(slotBoardData?.bookedList || []).map((bk, idx) => (
                            <tr key={`${bk.bookingId || idx}-${bk.time}`} style={{ borderBottom: "1px solid #f1f5f9" }}>
                              <td style={{ padding: "7px 10px", fontWeight: 700, color: "#b91c1c" }}>🕒 {bk.time}</td>
                              <td style={{ padding: "7px 10px", fontWeight: 700, color: "#0f172a" }}>{bk.childName}</td>
                              <td style={{ padding: "7px 10px", color: "#475569" }}>{bk.phone || "—"}</td>
                              <td style={{ padding: "7px 10px", fontWeight: 600, color: "#334155" }}>{bk.therapist || "—"}</td>
                              <td style={{ padding: "7px 10px", color: "#475569" }}>{bk.department || "—"}</td>
                              <td style={{ padding: "7px 10px" }}>
                                <span style={{ background: bk.source === "Walk-in" ? "#ecfdf5" : "#eff6ff", color: bk.source === "Walk-in" ? "#047857" : "#1d4ed8", padding: "2px 7px", borderRadius: 6, fontSize: 11, fontWeight: 600, marginRight: 6 }}>
                                  {bk.source || "WhatsApp"}
                                </span>
                                <span style={{ fontSize: 11, fontWeight: 600, color: bk.paymentStatus === "completed" || bk.paymentStatus === "paid" ? "#15803d" : "#c2410c" }}>
                                  {bk.paymentStatus || "pending"}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* ── Therapist-wise Free vs Booked Grid ── */}
                {(slotBoardData?.therapists || []).map((th) => (
                  <div key={th.id} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: 12, background: "#fff" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                      <div>
                        <span style={{ fontWeight: 700, fontSize: 13.5, color: "#0f172a" }}>{th.name}</span>
                        <span style={{ marginLeft: 8, fontSize: 11.5, color: "#64748b", background: "#f1f5f9", padding: "2px 8px", borderRadius: 6 }}>
                          {th.department}
                        </span>
                      </div>
                      <span style={{ fontSize: 11.5, color: "#475569", fontWeight: 600 }}>
                        {th.slots.filter((s) => s.status === "free").length} Free / {th.slots.filter((s) => s.status === "booked").length} Booked
                      </span>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {th.slots.map((sl) => {
                        if (sl.status === "free") {
                          return (
                            <button
                              key={sl.time}
                              type="button"
                              onClick={() => openUrgentBookingModal({ date: slotBoardDate, time: sl.time, therapist: th.name, department: th.department })}
                              title={`Click to book ${th.name} at ${sl.time}`}
                              style={{
                                padding: "5px 10px",
                                borderRadius: 7,
                                border: "1px solid #86efac",
                                background: "#f0fdf4",
                                color: "#15803d",
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              🟢 {sl.time} • Free
                            </button>
                          );
                        }
                        if (sl.status === "booked") {
                          return (
                            <span
                              key={sl.time}
                              title={`${sl.booking?.childName || "Booked"} (${sl.booking?.phone || ""})`}
                              style={{
                                padding: "5px 10px",
                                borderRadius: 7,
                                border: "1px solid #fecaca",
                                background: "#fef2f2",
                                color: "#b91c1c",
                                fontSize: 12,
                                fontWeight: 600,
                              }}
                            >
                              🔴 {sl.time} • {sl.booking?.childName || "Booked"}
                            </span>
                          );
                        }
                        return (
                          <span
                            key={sl.time}
                            style={{
                              padding: "5px 10px",
                              borderRadius: 7,
                              border: "1px solid #e2e8f0",
                              background: "#f8fafc",
                              color: "#94a3b8",
                              fontSize: 12,
                            }}
                          >
                            {sl.time} (Past)
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Urgent / Walk-in Booking Modal ── */}
      {urgentModal && (
        <div style={modalOverlayStyle} onClick={() => setUrgentModal(null)}>
          <div style={{ ...modalBoxStyle, maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#0f172a" }}>
                ⚡ Urgent / Walk-in Slot Booking
              </h3>
              <button type="button" onClick={() => setUrgentModal(null)} style={closeBtnStyle}>✕</button>
            </div>
            <form onSubmit={handleSaveUrgentBooking} style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div>
                  <label style={labelStyle}>Child Name *</label>
                  <input
                    required
                    value={urgentModal.childName}
                    onChange={(e) => setUrgentModal({ ...urgentModal, childName: e.target.value })}
                    placeholder="e.g. Aarav"
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Parent Phone *</label>
                  <input
                    required
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    pattern="\d{10}"
                    title="Enter 10-digit mobile number"
                    value={urgentModal.phone}
                    onChange={(e) => setUrgentModal({ ...urgentModal, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })}
                    placeholder="10-digit number (e.g. 9876543210)"
                    style={inputStyle}
                  />
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 100px", gap: 10 }}>
                <div>
                  <label style={labelStyle}>Parent Name</label>
                  <input
                    value={urgentModal.parentName}
                    onChange={(e) => setUrgentModal({ ...urgentModal, parentName: e.target.value })}
                    placeholder="Optional"
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Age</label>
                  <input
                    type="number"
                    min="0"
                    value={urgentModal.age}
                    onChange={(e) => setUrgentModal({ ...urgentModal, age: e.target.value })}
                    placeholder="Years"
                    style={inputStyle}
                  />
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div>
                  <label style={labelStyle}>Date *</label>
                  <input
                    type="date"
                    required
                    min={getIstDateOffset(0)}
                    value={urgentModal.date}
                    onChange={(e) => setUrgentModal({ ...urgentModal, date: e.target.value })}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Time Slot *</label>
                  <input
                    type="time"
                    required
                    value={urgentModal.time}
                    onChange={(e) => setUrgentModal({ ...urgentModal, time: e.target.value })}
                    style={inputStyle}
                  />
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div>
                  <label style={labelStyle}>Therapist</label>
                  <select
                    value={urgentModal.therapist}
                    onChange={(e) => setUrgentModal({ ...urgentModal, therapist: e.target.value })}
                    style={inputStyle}
                  >
                    <option value="">Any / Unassigned</option>
                    {activeTherapists.map((t) => (
                      <option key={t.name} value={t.name}>{t.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={labelStyle}>Department</label>
                  <select
                    value={urgentModal.department}
                    onChange={(e) => setUrgentModal({ ...urgentModal, department: e.target.value })}
                    style={inputStyle}
                  >
                    <option value="Speech Therapy">Speech Therapy</option>
                    <option value="OT">OT</option>
                    <option value="Physiotherapy">Physiotherapy</option>
                    <option value="Special Educator">Special Education</option>
                    <option value="Child and Parental Counselling">Child &amp; Parental Counselling</option>
                  </select>
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                <div>
                  <label style={labelStyle}>Fee (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={urgentModal.fee}
                    onChange={(e) => setUrgentModal({ ...urgentModal, fee: e.target.value })}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Payment Status</label>
                  <select
                    value={urgentModal.paymentStatus}
                    onChange={(e) => setUrgentModal({ ...urgentModal, paymentStatus: e.target.value })}
                    style={inputStyle}
                  >
                    <option value="completed">Paid</option>
                    <option value="pending">Pending</option>
                  </select>
                </div>
                <div>
                  <label style={labelStyle}>Mode</label>
                  <select
                    value={urgentModal.paymentMethod}
                    onChange={(e) => setUrgentModal({ ...urgentModal, paymentMethod: e.target.value })}
                    style={inputStyle}
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="online">Online</option>
                  </select>
                </div>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 8 }}>
                <button type="button" onClick={() => setUrgentModal(null)} style={cancelBtnStyle}>
                  Cancel
                </button>
                <button type="submit" disabled={urgentSaving} style={{ ...primaryBtnStyle, background: "#059669" }}>
                  {urgentSaving ? "Booking..." : "✓ Confirm & Lock Slot"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

const thStyle = {
  padding: "9px 10px",
  fontSize: 10.5,
  fontWeight: 700,
  color: "#64748b",
  textTransform: "uppercase",
  letterSpacing: 0.4,
  borderBottom: "2px solid #e2e8f0",
  whiteSpace: "nowrap",
};

const tdStyle = {
  padding: "8px 10px",
  color: "#334155",
  verticalAlign: "middle",
};

const menuItemStyle = {
  width: "100%",
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "8px 14px",
  border: "none",
  background: "transparent",
  fontSize: 13,
  fontWeight: 500,
  color: "#334155",
  cursor: "pointer",
  textAlign: "left",
  transition: "background 0.15s",
};

const modalOverlayStyle = {
  position: "fixed",
  inset: 0,
  background: "rgba(15, 23, 42, 0.5)",
  backdropFilter: "blur(2px)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  zIndex: 9999,
  padding: 16,
};

const modalBoxStyle = {
  background: "#ffffff",
  borderRadius: 16,
  width: "100%",
  maxWidth: 480,
  maxHeight: "90vh",
  overflowY: "auto",
  padding: 24,
  boxShadow: "0 20px 40px rgba(0,0,0,0.2)",
  animation: "fadeIn 0.15s ease-out",
};

const labelStyle = {
  display: "block",
  fontSize: 12,
  fontWeight: 600,
  color: "#475569",
  marginBottom: 6,
};

const inputStyle = {
  width: "100%",
  padding: "9px 12px",
  borderRadius: 8,
  border: "1px solid #cbd5e1",
  fontSize: 13,
  outline: "none",
  boxSizing: "border-box",
};

const primaryBtnStyle = {
  padding: "9px 18px",
  borderRadius: 8,
  border: "none",
  background: "#2563eb",
  color: "#fff",
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
  transition: "opacity 0.2s",
};

const cancelBtnStyle = {
  padding: "9px 16px",
  borderRadius: 8,
  border: "1px solid #cbd5e1",
  background: "#f8fafc",
  color: "#475569",
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
};

const closeBtnStyle = {
  background: "transparent",
  border: "none",
  fontSize: 18,
  color: "#94a3b8",
  cursor: "pointer",
  padding: 4,
};
