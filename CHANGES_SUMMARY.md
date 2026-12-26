# UDAI WebApp — Recent Changes Summary

## 1. WhatsApp Booking & Slot Availability Fixes (`backend`)
- **Day-Wise Clinic Schedule (`ClinicTiming`):** Replaced hardcoded `09:30 AM` slot defaults with dynamic Monday–Sunday timings (`10:00–17:00` Mon–Fri, `10:00–15:00` Sat, Sunday closed, `45` min slots, configurable lunch break) in [ClinicTiming.ts](backend/src/models/ClinicTiming.ts) and [bookingService.ts](backend/src/services/bookingService.ts).
- **Dynamic Holidays & Emergency Leave (`clinicholidays`):** Added `type` (`public_holiday` | `clinic_leave` | `emergency_leave`) and `isActive` to [ClinicHoliday.ts](backend/src/models/ClinicHoliday.ts). Excluded active holidays from available dates/slots and returned clear closure reason messages in [msg91Booking.ts](backend/src/routes/msg91Booking.ts).
- **Today Past-Slot Filter & 7 Open Working Dates:**
  - `handleSlots` in [msg91Booking.ts](backend/src/routes/msg91Booking.ts) reliably filters out past IST time slots for today using `Asia/Kolkata` time.
  - `getAvailableDates` in [bookingService.ts](backend/src/services/bookingService.ts) collects **7 open working dates** (skipping closed days, active holidays, and today if no future slots remain).
- **Prescribed Routine `start_date`, Exact Dates & Returning Child Data:**
  - `saveMsg91Appointment` ([msg91AppointmentService.ts](backend/src/services/msg91AppointmentService.ts)) and `detect-routine` / `custom-slots-handler` ([msg91Booking.ts](backend/src/routes/msg91Booking.ts)) look up `childSchedules` and the live PMS API (`lookupPmsChildSchedule`) to populate the child's name, all prescribed sessions, all therapists, all departments, and the next open working `start_date` (skipping holidays).
- **Payment-Gated Booking & Anti-Spam:**
  - Unpaid bookings stay `pending_payment` and do **not** lock/block slots in `getAvailableSlots` until payment is confirmed (`Paid`).
  - Plain-text chat messages without booking fields are ignored so fake bookings are not created.

## 2. Per-Child Pricing, Child Wallet & Refunds (`backend` + `admin-main`)
- **Per-Child `session_fee`:** Added `session_fee` to [ChildSchedule.ts](backend/src/models/ChildSchedule.ts), [scheduleService.ts](backend/src/services/scheduleService.ts), [scheduleService.js](admin-main/backend/src/services/scheduleService.js), and [RecurringSlotsPage.jsx](admin-main/frontend/src/components/RecurringSlotsPage.jsx) (`💰 Price per session` button). Used automatically in WhatsApp fee calculation and Razorpay payment links.
- **Child Wallet & Refunds:**
  - Cancelling a `Paid` booking automatically credits the paid amount to `childwallets` in [admin.js](admin-main/backend/src/routes/admin.js).
  - Wallet balances (`👛 Wallet: ₹...`), transaction history, **Razorpay Refund**, and **Manual Refund** controls added in [WhatsAppMessagesPage.jsx](admin-main/frontend/src/components/WhatsAppMessagesPage.jsx) and [RecurringSlotsPage.jsx](admin-main/frontend/src/components/RecurringSlotsPage.jsx).
  - Wallet balance auto-adjusts on subsequent bookings and deducts on `payment_link.paid` in [payments.ts](backend/src/routes/payments.ts).

## 3. WhatsApp Templates & Automated Reminders (`backend` + `admin-main`)
- **Auto Cancel & Reschedule WhatsApp Notifications:** Added `/api/availability/notify-booking-status` in [availability.ts](backend/src/routes/availability.ts) and wired `PATCH /webhook/messages/:id` in [admin.js](admin-main/backend/src/routes/admin.js) to send `udai_appointment_cancelled` and `udai_appointment_rescheduled` on admin cancel/reschedule.
- **1-Click Admin Reminders:** Added `💸 Send Payment Reminder` and `⏰ Send Session Reminder` in the `Booked Appointment` 3-dot menu via `POST /api/admin/webhook/messages/:id/send-reminder`.
- **Automatic Schedulers ([reminderScheduler.ts](backend/src/services/reminderScheduler.ts), started in [server.ts](backend/src/server.ts)):**
  - Sends `udai_appointment_reminder` ~2 hours (`105–135` mins) before scheduled confirmed sessions.
  - Sends `udai_payment_pending_reminder` automatically 5 minutes after an unpaid (`pending_payment`) booking is created.

## 4. Admin Panel UI & UX Improvements (`admin-main/frontend`)
- Renamed sidebar & module label to **`Booked Appointment`** in [App.jsx](admin-main/frontend/src/App.jsx) and [AdminManagementPage.jsx](admin-main/frontend/src/components/AdminManagementPage.jsx).
- Added **Password visibility eye toggle** on the Admin Login screen in [App.jsx](admin-main/frontend/src/App.jsx).
- Added **`Paid` / `Pending` / `Failed` / `Refunded`** badges in the Fee column, compact table rows, scrollable `Child & Booking Details` modal, inline **Edit Parent / Age / Problem**, **Full Admin Booking & Payment Controls** (Status dropdown, `↻ Revert / Restore Booking`, Payment Status dropdown, audit log), and **Cancelled Session Checklist Guard** in [WhatsAppMessagesPage.jsx](admin-main/frontend/src/components/WhatsAppMessagesPage.jsx) and [admin.js](admin-main/backend/src/routes/admin.js).
- Added **Per-Session `↻ Reschedule`** with live **`GET /api/admin/availability/free-slots`** and **Active Therapist Dropdown** in [WhatsAppMessagesPage.jsx](admin-main/frontend/src/components/WhatsAppMessagesPage.jsx) and [admin.js](admin-main/backend/src/routes/admin.js).
- Added `Type` selector (`Public Holiday`, `Clinic Leave`, `Emergency Leave`) and badges in [HolidayLeaveManagerPanel.jsx](admin-main/frontend/src/components/HolidayLeaveManagerPanel.jsx).

## 5. Website Image Optimization (`frontend`)
- Resized and compressed oversized images in `frontend/public/images` (`157 MB` → `105 MB`) and converted 13 opaque photo PNGs to optimized JPEGs with updated references in `frontend/src`.
