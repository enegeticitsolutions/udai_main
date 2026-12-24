import React, { useState, useEffect } from "react";
import Button from "./Button";
import {
  getClinicHolidays,
  saveClinicHoliday,
  deleteClinicHoliday,
  getAffectedBookings,
  bulkCancelAndNotify,
  getAdminBootstrap,
} from "../services/adminApi";
import { CLINIC_THERAPISTS_ROSTER } from "./AvailabilityManagerPage";

function getCanonicalTherapistKey(rawName) {
  const cleaned = String(rawName || "")
    .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
    .trim()
    .toLowerCase();
  if (!cleaned) return "";
  if (cleaned.includes("nikki")) return "nikki";
  if (cleaned.includes("harsimran")) return "harsimran";
  return cleaned;
}

export default function HolidayLeaveManagerPanel({ dynamicRoster = [], therapists = [], showToast, onChanged }) {
  const [holidays, setHolidays] = useState([]);
  const [liveTherapists, setLiveTherapists] = useState(therapists);
  const [localToast, setLocalToast] = useState("");
  const [holidayDate, setHolidayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [holidayType, setHolidayType] = useState("public_holiday");
  const [holidayTitle, setHolidayTitle] = useState("");

  const notify = (msg) => {
    if (showToast) showToast(msg);
    else {
      setLocalToast(msg);
      setTimeout(() => setLocalToast(""), 4000);
    }
  };

  useEffect(() => {
    if (Array.isArray(therapists) && therapists.length > 0) {
      setLiveTherapists(therapists);
    } else if (!dynamicRoster || dynamicRoster.length === 0) {
      getAdminBootstrap()
        .then((data) => {
          if (Array.isArray(data?.therapists)) setLiveTherapists(data.therapists);
        })
        .catch(() => {});
    }
  }, [therapists, dynamicRoster]);

  const resolvedRoster = React.useMemo(() => {
    if (Array.isArray(dynamicRoster) && dynamicRoster.length > 0) return dynamicRoster;
    const roster = [];
    const seen = new Set();
    if (Array.isArray(liveTherapists)) {
      liveTherapists.filter((t) => t.active !== false).forEach((t) => {
        const name = (t.name || t.therapistName || "").trim();
        const key = getCanonicalTherapistKey(name);
        if (name && key && !seen.has(key)) {
          seen.add(key);
          roster.push({ therapistName: name });
        }
      });
    }
    CLINIC_THERAPISTS_ROSTER.forEach((c) => {
      const key = getCanonicalTherapistKey(c.therapistName);
      if (key && !seen.has(key)) {
        seen.add(key);
        roster.push(c);
      }
    });
    return roster;
  }, [dynamicRoster, liveTherapists]);

  const [bulkScope, setBulkScope] = useState("therapist"); // "clinic" | "therapist"
  const [bulkDate, setBulkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [bulkTherapists, setBulkTherapists] = useState([]);
  const [bulkReason, setBulkReason] = useState("Therapist unavailable");

  // Half-day support
  const [isHalfDay, setIsHalfDay] = useState(false);
  const [fromTime, setFromTime] = useState("13:30");
  const [toTime, setToTime] = useState("17:00");

  // Action mode: Cancel vs Reschedule
  const [actionMode, setActionMode] = useState("cancel"); // "cancel" | "reschedule"
  const [rescheduleDate, setRescheduleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [rescheduleTime, setRescheduleTime] = useState("10:00");
  const [rescheduleTherapist, setRescheduleTherapist] = useState("");
  const [markLeaveOrHoliday, setMarkLeaveOrHoliday] = useState(true);

  // Affected children list + selective checkboxes
  const [affectedList, setAffectedList] = useState(null);
  const [selectedKeys, setSelectedKeys] = useState([]);
  const [bulkLoading, setBulkLoading] = useState(false);

  const getSessionKey = (item) => `${item.source}_${item.id}_${item.time}`;

  useEffect(() => {
    let active = true;
    getClinicHolidays()
      .then((data) => {
        if (active && Array.isArray(data)) setHolidays(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleCheckAffected = async () => {
    setBulkLoading(true);
    try {
      const res = await getAffectedBookings(
        bulkDate,
        bulkScope === "clinic" ? [] : bulkTherapists,
        isHalfDay ? fromTime : "",
        isHalfDay ? toTime : ""
      );
      const rows = res?.data || [];
      setAffectedList(rows);
      setSelectedKeys(rows.map(getSessionKey));
    } finally {
      setBulkLoading(false);
    }
  };

  const handleExecuteAction = async () => {
    const isSelective = Array.isArray(affectedList) && affectedList.length > 0;
    if (isSelective && selectedKeys.length === 0) {
      notify("Please select at least 1 child session.");
      return;
    }
    if (actionMode === "reschedule" && (!rescheduleDate || !rescheduleTime)) {
      notify("Please select New Date and New Time for reschedule.");
      return;
    }

    const actionText =
      actionMode === "reschedule"
        ? `reschedule ${isSelective ? selectedKeys.length : "all"} session(s) to ${rescheduleDate} at ${rescheduleTime} and send WhatsApp Reschedule notice`
        : `cancel ${isSelective ? selectedKeys.length : "all"} session(s) and send WhatsApp Cancellation notice`;

    if (!window.confirm(`This will ${actionText}. Continue?`)) return;

    setBulkLoading(true);
    try {
      const res = await bulkCancelAndNotify({
        date: bulkDate,
        therapistNames: bulkScope === "clinic" ? [] : bulkTherapists,
        scope: bulkScope,
        reason: bulkReason,
        actionMode,
        isHalfDay,
        fromTime: isHalfDay ? fromTime : "",
        toTime: isHalfDay ? toTime : "",
        selectedSessionKeys: isSelective ? selectedKeys : null,
        rescheduleDate,
        rescheduleTime,
        rescheduleTherapist,
        cancelBookings: actionMode === "cancel",
        notifyWhatsApp: true,
        markLeaveOrHoliday,
      });
      notify(res?.message || "Action completed!");
      if (onChanged) onChanged();
      setAffectedList(null);
      setSelectedKeys([]);
    } catch (err) {
      notify("Action failed: " + (err?.message || "Error"));
    } finally {
      setBulkLoading(false);
    }
  };

  return (
    <div>
      {localToast && (
        <div style={{ marginBottom: 12, padding: "8px 12px", borderRadius: 8, background: "#ecfdf5", border: "1px solid #a7f3d0", color: "#065f46", fontSize: 13, fontWeight: 600 }}>
          ✓ {localToast}
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: 16 }}>
      {/* Block 1: Schedule Clinic Holiday / Festival / Function */}
      <div style={{ padding: 18, borderRadius: 12, border: "1px solid #ddd6fe", background: "#faf5ff" }}>
        <h3 style={{ margin: "0 0 6px", fontSize: 15.5, fontWeight: 700, color: "#5b21b6" }}>
          📅 Schedule Clinic Holiday / Festival / Function
        </h3>
        <p style={{ margin: "0 0 12px", fontSize: 12.5, color: "#6b7280" }}>
          Add upcoming festivals or clinic events in advance. WhatsApp bookings will automatically close on these dates.
        </p>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="date"
            value={holidayDate}
            onChange={(e) => setHolidayDate(e.target.value)}
            style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13 }}
          />
          <select
            value={holidayType}
            onChange={(e) => setHolidayType(e.target.value)}
            style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13, background: "#fff" }}
          >
            <option value="public_holiday">Public Holiday</option>
            <option value="clinic_leave">Clinic Leave</option>
            <option value="emergency_leave">Emergency Leave</option>
          </select>
          <input
            type="text"
            placeholder="Reason (e.g. Christmas, Staff Meeting)"
            value={holidayTitle}
            onChange={(e) => setHolidayTitle(e.target.value)}
            style={{ flex: 1, minWidth: 160, padding: "7px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13 }}
          />
          <Button
            onClick={async () => {
              if (!holidayDate || !holidayTitle.trim()) return;
              try {
                const res = await saveClinicHoliday({
                  date: holidayDate,
                  type: holidayType,
                  title: holidayTitle.trim(),
                  reason: holidayTitle.trim(),
                  isActive: true,
                });
                if (Array.isArray(res?.data)) setHolidays(res.data);
                setHolidayTitle("");
                notify(`Holiday/Leave added for ${holidayDate} — WhatsApp bookings auto-closed!`);
                if (onChanged) onChanged();
              } catch (err) {
                notify("Failed to save holiday: " + (err?.message || "Error"));
              }
            }}
          >
            + Add Holiday
          </Button>
        </div>

        <div style={{ marginTop: 14 }}>
          {holidays.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "#6b7280" }}>No upcoming clinic holidays scheduled.</div>
          ) : (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {holidays.map((h) => {
                const hType = h.type || "public_holiday";
                const badgeStyle =
                  hType === "emergency_leave"
                    ? { bg: "#fee2e2", color: "#991b1b", label: "Emergency Leave" }
                    : hType === "clinic_leave"
                    ? { bg: "#fef3c7", color: "#92400e", label: "Clinic Leave" }
                    : { bg: "#ede9fe", color: "#5b21b6", label: "Public Holiday" };
                return (
                <span
                  key={h.date}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "5px 10px",
                    borderRadius: 999,
                    background: "#fff",
                    border: "1px solid #ddd6fe",
                    fontSize: 12,
                    fontWeight: 600,
                    color: "#5b21b6",
                  }}
                >
                  <span style={{ padding: "2px 6px", borderRadius: 999, fontSize: 10.5, fontWeight: 700, background: badgeStyle.bg, color: badgeStyle.color }}>
                    {badgeStyle.label}
                  </span>
                  <span>{h.date} — {h.reason || h.title}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await deleteClinicHoliday(h.date);
                      if (Array.isArray(res?.data)) setHolidays(res.data);
                      notify(`Removed holiday ${h.date}`);
                      if (onChanged) onChanged();
                    }}
                    style={{ border: "none", background: "transparent", color: "#dc2626", cursor: "pointer", fontWeight: 800 }}
                    title="Remove holiday"
                  >
                    ✕
                  </button>
                </span>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Block 2: Leave / Half-Day / Selective Cancel or Reschedule */}
      <div style={{ padding: 18, borderRadius: 12, border: "1px solid #fed7aa", background: "#fff7ed" }}>
        <h3 style={{ margin: "0 0 6px", fontSize: 15.5, fontWeight: 700, color: "#9a3412" }}>
          📢 Leave, Half-Day &amp; Cancel / Reschedule Manager
        </h3>
        <p style={{ margin: "0 0 12px", fontSize: 12.5, color: "#7c2d12" }}>
          Manage full-day leave, half-day absence, or just 1–2 specific children — and cancel or reschedule with WhatsApp notification.
        </p>

        {/* Row 1: Date, Scope, Reason */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <input
            type="date"
            value={bulkDate}
            onChange={(e) => {
              setBulkDate(e.target.value);
              setAffectedList(null);
            }}
            style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13 }}
          />
          <select
            value={bulkScope}
            onChange={(e) => {
              setBulkScope(e.target.value);
              setAffectedList(null);
              if (e.target.value === "clinic") setBulkReason("Clinic closed for function/holiday");
              else setBulkReason("Therapist unavailable");
            }}
            style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13, background: "#fff" }}
          >
            <option value="therapist">Specific Therapist(s)</option>
            <option value="clinic">Full Clinic (All Therapists)</option>
          </select>
          <input
            type="text"
            placeholder="Reason sent to parents..."
            value={bulkReason}
            onChange={(e) => setBulkReason(e.target.value)}
            style={{ flex: 1, minWidth: 150, padding: "7px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13 }}
          />
        </div>

        {/* Row 2: Half-Day Toggle + Time Window */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10, padding: "8px 10px", borderRadius: 8, background: "#fff", border: "1px solid #fed7aa" }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 700, color: "#9a3412", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={isHalfDay}
              onChange={(e) => {
                setIsHalfDay(e.target.checked);
                setAffectedList(null);
              }}
            />
            <span>⏰ Half Day Only (Custom Time Range)</span>
          </label>
          {isHalfDay && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
              <span>From:</span>
              <input
                type="time"
                value={fromTime}
                onChange={(e) => {
                  setFromTime(e.target.value);
                  setAffectedList(null);
                }}
                style={{ padding: "4px 6px", borderRadius: 6, border: "1px solid #cbd5e1" }}
              />
              <span>To:</span>
              <input
                type="time"
                value={toTime}
                onChange={(e) => {
                  setToTime(e.target.value);
                  setAffectedList(null);
                }}
                style={{ padding: "4px 6px", borderRadius: 6, border: "1px solid #cbd5e1" }}
              />
            </div>
          )}
        </div>

        {/* Therapist Checkboxes */}
        {bulkScope === "therapist" && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
            {resolvedRoster.map((t) => {
              const checked = bulkTherapists.includes(t.therapistName);
              return (
                <label
                  key={t.therapistName}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    padding: "4px 9px",
                    borderRadius: 6,
                    background: checked ? "#fed7aa" : "#fff",
                    border: checked ? "1px solid #f97316" : "1px solid #e2e8f0",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const isChecked = e.target.checked;
                      setBulkTherapists((prev) =>
                        isChecked ? [...prev, t.therapistName] : prev.filter((n) => n !== t.therapistName)
                      );
                      setAffectedList(null);
                    }}
                  />
                  <span>{t.therapistName}</span>
                </label>
              );
            })}
          </div>
        )}

        {/* Action Mode: Cancel vs Reschedule */}
        <div style={{ marginBottom: 10, padding: "10px", borderRadius: 8, background: "#fff", border: "1px solid #fed7aa" }}>
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: actionMode === "reschedule" ? 8 : 0 }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>Action:</span>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, fontWeight: 600, cursor: "pointer", color: "#dc2626" }}>
              <input
                type="radio"
                name="bulkActionMode"
                checked={actionMode === "cancel"}
                onChange={() => setActionMode("cancel")}
              />
              <span>❌ Cancel &amp; Notify</span>
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, fontWeight: 600, cursor: "pointer", color: "#0284c7" }}>
              <input
                type="radio"
                name="bulkActionMode"
                checked={actionMode === "reschedule"}
                onChange={() => setActionMode("reschedule")}
              />
              <span>🔄 Reschedule &amp; Notify</span>
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, color: "#475569", marginLeft: "auto", cursor: "pointer" }} title="Uncheck if you are only moving 1–2 children and keeping therapist available for others">
              <input
                type="checkbox"
                checked={markLeaveOrHoliday}
                onChange={(e) => setMarkLeaveOrHoliday(e.target.checked)}
              />
              <span>Block Therapist/Clinic Slot</span>
            </label>
          </div>

          {actionMode === "reschedule" && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", paddingTop: 8, borderTop: "1px solid #f1f5f9" }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>New Slot:</span>
              <input
                type="date"
                value={rescheduleDate}
                onChange={(e) => setRescheduleDate(e.target.value)}
                style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12.5 }}
              />
              <input
                type="time"
                value={rescheduleTime}
                onChange={(e) => setRescheduleTime(e.target.value)}
                style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12.5 }}
              />
              <select
                value={rescheduleTherapist}
                onChange={(e) => setRescheduleTherapist(e.target.value)}
                style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12.5, background: "#fff" }}
              >
                <option value="">Same Therapist</option>
                {resolvedRoster.map((t) => (
                  <option key={t.therapistName} value={t.therapistName}>
                    {t.therapistName}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Buttons */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button
            variant="secondary"
            disabled={bulkLoading || (bulkScope === "therapist" && bulkTherapists.length === 0)}
            onClick={handleCheckAffected}
          >
            🔍 Check Affected Sessions
          </Button>
          <Button
            disabled={bulkLoading || (bulkScope === "therapist" && bulkTherapists.length === 0)}
            onClick={handleExecuteAction}
          >
            {bulkLoading
              ? "Processing..."
              : actionMode === "reschedule"
              ? "🔄 Reschedule & Notify Selected"
              : "📢 Cancel & Notify Selected"}
          </Button>
        </div>

        {/* Selective Affected Children List */}
        {Array.isArray(affectedList) && (
          <div style={{ marginTop: 12, padding: 10, background: "#fff", borderRadius: 8, border: "1px solid #fed7aa", maxHeight: 220, overflowY: "auto", fontSize: 12.5 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <strong>
                Affected Sessions on {bulkDate}: {selectedKeys.length}/{affectedList.length} selected
              </strong>
              {affectedList.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedKeys.length === affectedList.length) setSelectedKeys([]);
                    else setSelectedKeys(affectedList.map(getSessionKey));
                  }}
                  style={{ border: "none", background: "transparent", color: "#0284c7", fontSize: 11.5, fontWeight: 700, cursor: "pointer" }}
                >
                  {selectedKeys.length === affectedList.length ? "Deselect All" : "Select All"}
                </button>
              )}
            </div>
            {affectedList.length === 0 ? (
              <div style={{ color: "#64748b", marginTop: 4 }}>No scheduled bookings or routines affected in this window.</div>
            ) : (
              affectedList.map((item) => {
                const sKey = getSessionKey(item);
                const isChecked = selectedKeys.includes(sKey);
                return (
                  <label
                    key={sKey}
                    style={{
                      marginTop: 5,
                      paddingTop: 5,
                      borderTop: "1px solid #f1f5f9",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      cursor: "pointer",
                    }}
                  >
                    <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => {
                          const c = e.target.checked;
                          setSelectedKeys((prev) => {
                            const next = c ? [...prev, sKey] : prev.filter((k) => k !== sKey);
                            if (next.length < affectedList.length) setMarkLeaveOrHoliday(false);
                            return next;
                          });
                        }}
                      />
                      <span>
                        <strong>{item.childName}</strong> ({item.phone || "No phone"}) • {item.therapistName}
                      </span>
                    </span>
                    <span style={{ color: "#9a3412", fontWeight: 600, whiteSpace: "nowrap" }}>
                      {item.time} ({item.source})
                    </span>
                  </label>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
    </div>
  );
}
