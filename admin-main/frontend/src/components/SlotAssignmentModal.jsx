import React, { useState, useEffect, useMemo } from "react";
import Button from "./Button";
import { getDefaultDiscipline, DEPARTMENT_OPTIONS } from "./RecurringSlotsPage";
import { isTherapistScheduledWorking } from "./AvailabilityManagerPage";

const DAY_NAME_TO_INDEX = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

export default function SlotAssignmentModal({
  isOpen,
  mode = "create", // "create" | "edit"
  day = "Monday",
  time = "10:00",
  initialTherapist = "",
  initialDepartment = "",
  initialSlotType = "OTA",
  childName = "",
  therapistsList = [],
  liveTherapists = [],
  onSave,
  onDelete,
  onClose,
  getTherapistOccupiedSlots,
  excludeScheduleId = null,
}) {
  const [selectedTherapist, setSelectedTherapist] = useState(initialTherapist || therapistsList[0] || "Ms. Nikki");
  const [selectedDepartment, setSelectedDepartment] = useState(() => {
    if (initialDepartment) return initialDepartment;
    const initialT = initialTherapist || therapistsList[0] || "Ms. Nikki";
    return getDefaultDiscipline(initialT, liveTherapists);
  });
  const [selectedSlotType, setSelectedSlotType] = useState(initialSlotType || "OTA");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Sync state if modal props change
  useEffect(() => {
    if (isOpen) {
      const t = initialTherapist || therapistsList[0] || "Ms. Nikki";
      setSelectedTherapist(t);
      const dept = initialDepartment || getDefaultDiscipline(t, liveTherapists);
      setSelectedDepartment(dept);
      setSelectedSlotType(initialSlotType || "OTA");
      setSaving(false);
      setDeleting(false);
    }
  }, [isOpen, initialTherapist, initialDepartment, initialSlotType]);

  // When therapist changes, automatically update department to that therapist's primary department
  const handleTherapistChange = (newTherapist) => {
    setSelectedTherapist(newTherapist);
    const autoDept = getDefaultDiscipline(newTherapist, liveTherapists);
    setSelectedDepartment(autoDept);
  };

  // Manual override for department
  const handleDepartmentChange = (newDept) => {
    setSelectedDepartment(newDept);
  };

  // Collision & working schedule check
  const collisionInfo = useMemo(() => {
    if (!selectedTherapist || !day || !time) return null;
    const dayIdx = DAY_NAME_TO_INDEX[day] ?? 1;
    const isWorking = isTherapistScheduledWorking(selectedTherapist, null, dayIdx, liveTherapists);

    let clashName = null;
    let hasClash = false;

    if (typeof getTherapistOccupiedSlots === "function") {
      const occMap = getTherapistOccupiedSlots(selectedTherapist, excludeScheduleId);
      const bookedChild = occMap[`${day}_${time}`];
      if (bookedChild) {
        const occString = typeof bookedChild === "string" ? bookedChild : bookedChild.child_name || bookedChild.childName || "";
        const isCurrentChild = childName && occString.toLowerCase().trim() === childName.toLowerCase().trim();
        if (!isCurrentChild && occString) {
          hasClash = true;
          clashName = occString;
        }
      }
    }

    return {
      isWorking,
      hasClash,
      clashName,
    };
  }, [selectedTherapist, day, time, liveTherapists, getTherapistOccupiedSlots, excludeScheduleId, childName]);

  if (!isOpen) return null;

  const handleSaveClick = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave({
        therapist: selectedTherapist,
        department: selectedDepartment,
        slotType: selectedSlotType,
      });
      onClose();
    } catch (err) {
      alert("Failed to save slot: " + (err?.message || "Unknown error"));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteClick = async () => {
    if (deleting) return;
    const confirmed = window.confirm(
      `⚠️ Remove Prescribed Slot?\n\n` +
      `Child: ${childName || "Child"}\n` +
      `Session: ${day} at ${time}\n` +
      `Therapist: ${selectedTherapist}\n` +
      `Department: ${selectedDepartment}\n\n` +
      `Are you sure you want to release this slot from routine?`
    );
    if (!confirmed) return;

    setDeleting(true);
    try {
      if (onDelete) {
        await onDelete();
      }
      onClose();
    } catch (err) {
      alert("Failed to delete slot: " + (err?.message || "Unknown error"));
    } finally {
      setDeleting(false);
    }
  };

  // Helper to format end time for display
  const calculateEndTime = (startStr) => {
    if (!startStr) return "";
    const [h, m] = startStr.split(":").map(Number);
    const date = new Date(2000, 0, 1, h, m);
    date.setMinutes(date.getMinutes() + 45);
    return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  };

  return (
    <div
      className="modal-backdrop"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.65)",
        display: "grid",
        placeItems: "center",
        zIndex: 1200,
        padding: 16,
        backdropFilter: "blur(3px)",
      }}
      onClick={onClose}
    >
      <div
        className="modal-card"
        style={{
          width: "min(520px, 96vw)",
          background: "var(--surface, #ffffff)",
          borderRadius: 14,
          boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
          border: "1px solid var(--line, #e2e8f0)",
          overflow: "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "16px 20px",
            borderBottom: "1px solid var(--line, #e2e8f0)",
            background: "var(--surface-2, #f8fafc)",
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "var(--text, #0f172a)" }}>
              {mode === "edit" ? "✏️ Edit Slot Assignment" : "➕ Assign Slot to Routine"}
            </h3>
            <div style={{ fontSize: 12, color: "var(--muted, #64748b)", marginTop: 2 }}>
              For <strong>{childName || "Child"}</strong> • {day} at {time} - {calculateEndTime(time)}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              border: "none",
              background: "transparent",
              fontSize: 20,
              cursor: "pointer",
              color: "var(--muted, #64748b)",
              padding: 4,
              lineHeight: 1,
            }}
            title="Close"
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: "20px", display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Linked Therapist Dropdown */}
          <div>
            <label style={{ display: "block", fontSize: 12.5, fontWeight: 700, color: "var(--text, #334155)", marginBottom: 6 }}>
              👤 Assigned Therapist
            </label>
            <select
              value={selectedTherapist}
              onChange={(e) => handleTherapistChange(e.target.value)}
              style={{
                width: "100%",
                padding: "9px 12px",
                borderRadius: 8,
                border: "1.5px solid var(--line, #cbd5e1)",
                background: "var(--surface, #ffffff)",
                fontSize: 13.5,
                fontWeight: 600,
                color: "var(--text, #0f172a)",
              }}
            >
              {therapistsList.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <div style={{ fontSize: 11, color: "var(--muted, #64748b)", marginTop: 4 }}>
              💡 Selecting a therapist automatically defaults the Department below to their primary discipline.
            </div>
          </div>

          {/* Linked Department Dropdown */}
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <label style={{ fontSize: 12.5, fontWeight: 700, color: "var(--text, #334155)" }}>
                🏥 Clinical Department
              </label>
              <span style={{ fontSize: 11, color: "var(--accent, #0284c7)", fontWeight: 600 }}>
                (Manual override enabled)
              </span>
            </div>
            <select
              value={selectedDepartment}
              onChange={(e) => handleDepartmentChange(e.target.value)}
              style={{
                width: "100%",
                padding: "9px 12px",
                borderRadius: 8,
                border: "1.5px solid var(--line, #cbd5e1)",
                background: "var(--surface, #ffffff)",
                fontSize: 13.5,
                fontWeight: 600,
                color: "var(--text, #0f172a)",
              }}
            >
              {DEPARTMENT_OPTIONS.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
              {!DEPARTMENT_OPTIONS.includes(selectedDepartment) && selectedDepartment && (
                <option value={selectedDepartment}>
                  {selectedDepartment}
                </option>
              )}
            </select>
          </div>

          {/* Booking Mode Dropdown */}
          <div>
            <label style={{ display: "block", fontSize: 12.5, fontWeight: 700, color: "var(--text, #334155)", marginBottom: 6 }}>
              🌐 Booking Mode / Slot Visibility
            </label>
            <select
              value={selectedSlotType}
              onChange={(e) => setSelectedSlotType(e.target.value)}
              style={{
                width: "100%",
                padding: "9px 12px",
                borderRadius: 8,
                border: selectedSlotType === "School" ? "1.5px solid #f59e0b" : "1.5px solid #10b981",
                background: selectedSlotType === "School" ? "#fffbeb" : "#ecfdf5",
                color: selectedSlotType === "School" ? "#b45309" : "#065f46",
                fontSize: 13,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              <option value="OTA">🌐 OTA — Open to All / WhatsApp Bot Visible</option>
              <option value="School">🏫 School Hold — Admin Only (Hidden from WhatsApp)</option>
            </select>
          </div>

          {/* Live Conflict & Shift Preview Banner */}
          {collisionInfo && (
            <div
              style={{
                padding: "10px 14px",
                borderRadius: 8,
                fontSize: 12,
                background: collisionInfo.hasClash
                  ? "#fef2f2"
                  : !collisionInfo.isWorking
                  ? "#fffbeb"
                  : "#f0fdf4",
                border: collisionInfo.hasClash
                  ? "1px solid #fecaca"
                  : !collisionInfo.isWorking
                  ? "1px solid #fde68a"
                  : "1px solid #bbf7d0",
                color: collisionInfo.hasClash
                  ? "#991b1b"
                  : !collisionInfo.isWorking
                  ? "#92400e"
                  : "#166534",
                display: "flex",
                flexDirection: "column",
                gap: 4,
              }}
            >
              <div style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                <span>{collisionInfo.hasClash ? "⚠️" : !collisionInfo.isWorking ? "☕" : "✓"}</span>
                <span>
                  {collisionInfo.hasClash
                    ? `Conflict Warning: ${selectedTherapist} is already booked for "${collisionInfo.clashName}" at this time.`
                    : !collisionInfo.isWorking
                    ? `Shift Notice: ${selectedTherapist} is scheduled OFF on ${day}s.`
                    : `Slot is Available for ${selectedTherapist}.`}
                </span>
              </div>
              <div style={{ fontSize: 11, opacity: 0.9 }}>
                Matrix Pill Preview: <strong>{selectedTherapist} • {selectedDepartment}</strong>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div
          style={{
            display: "flex",
            justifyContent: mode === "edit" ? "space-between" : "flex-end",
            alignItems: "center",
            padding: "14px 20px",
            borderTop: "1px solid var(--line, #e2e8f0)",
            background: "var(--surface-2, #f8fafc)",
            gap: 10,
          }}
        >
          {mode === "edit" && (
            <Button
              variant="danger"
              onClick={handleDeleteClick}
              disabled={deleting || saving}
            >
              {deleting ? "Removing…" : "🗑️ Remove Slot"}
            </Button>
          )}
          <div style={{ display: "flex", gap: 10 }}>
            <Button variant="secondary" onClick={onClose} disabled={saving || deleting}>
              Cancel
            </Button>
            <Button
              onClick={handleSaveClick}
              disabled={saving || deleting}
            >
              {saving ? "Saving…" : mode === "edit" ? "Save Changes" : "Assign Slot"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

