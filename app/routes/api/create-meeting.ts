import type { ActionFunctionArgs } from "react-router";
import { doc, getDoc } from "firebase/firestore";
import { db } from "~/firebase";
import { getGoogleAccessToken } from "~/utils/auth.server";
import { getCalendarClient } from "./calendar.server";
import { ServiceTypeLabels, type ServiceType } from "~/types/mentor.types";

interface CreateMeetingRequestBody {
  mentorCalendar?: {
    id?: string;
    timeZone?: string;
  };
  meeting?: {
    id?: string;
    mentorId?: string;
    menteeId?: string;
    type?: ServiceType;
    scheduledDate?:
      | string
      | number
      | { seconds?: number; nanoseconds?: number; _seconds?: number };
    scheduledTime?: string;
    durationMinutes?: number;
    menteeNotes?: string;
  };
}

function parseScheduledDate(
  value: NonNullable<CreateMeetingRequestBody["meeting"]>["scheduledDate"]
): Date | null {
  if (!value) return null;

  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  if (typeof value === "object") {
    const seconds =
      typeof value.seconds === "number"
        ? value.seconds
        : typeof value._seconds === "number"
          ? value._seconds
          : null;
    if (seconds !== null) {
      const parsed = new Date(seconds * 1000);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }
  }

  return null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function getTimeZoneOffsetString(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  }).formatToParts(date);

  const tzName = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const match = tzName.match(/^GMT([+-]\d{2}:\d{2})$/);
  return match ? match[1] : "+00:00";
}

function offsetToMinutes(offset: string): number {
  const match = offset.match(/^([+-])(\d{2}):(\d{2})$/);
  if (!match) return 0;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3]));
}

function formatDateTimeInTimeZone(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): string {
  const wallClockAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
  const initialOffset = getTimeZoneOffsetString(
    new Date(wallClockAsUtcMs),
    timeZone
  );
  const adjustedInstant = new Date(
    wallClockAsUtcMs - offsetToMinutes(initialOffset) * 60_000
  );
  const resolvedOffset = getTimeZoneOffsetString(adjustedInstant, timeZone);

  return `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:00${resolvedOffset}`;
}

function buildEventDateTimes(
  scheduledDate: Date,
  scheduledTime: string,
  durationMinutes: number,
  timeZone: string
): { startDateTime: string; endDateTime: string } | null {
  const timeMatch = scheduledTime.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!timeMatch) return null;

  const startHour = Number(timeMatch[1]);
  const startMinute = Number(timeMatch[2]);
  if (
    startHour < 0 ||
    startHour > 23 ||
    startMinute < 0 ||
    startMinute > 59
  ) {
    return null;
  }

  const dateParts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(scheduledDate);

  const year = Number(dateParts.find((p) => p.type === "year")?.value);
  const month = Number(dateParts.find((p) => p.type === "month")?.value);
  const day = Number(dateParts.find((p) => p.type === "day")?.value);

  const endWallClock = new Date(
    Date.UTC(year, month - 1, day, startHour, startMinute + durationMinutes)
  );

  const startDateTime = formatDateTimeInTimeZone(
    year,
    month,
    day,
    startHour,
    startMinute,
    timeZone
  );
  const endDateTime = formatDateTimeInTimeZone(
    endWallClock.getUTCFullYear(),
    endWallClock.getUTCMonth() + 1,
    endWallClock.getUTCDate(),
    endWallClock.getUTCHours(),
    endWallClock.getUTCMinutes(),
    timeZone
  );

  return { startDateTime, endDateTime };
}

function resolveTimeZone(candidate?: string): string {
  const fallback = "America/Los_Angeles";
  if (!candidate) return fallback;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return fallback;
  }
}

export async function action({ request }: ActionFunctionArgs) {
  const url = new URL(request.url);
  const uid = url.searchParams.get("uid");

  if (!uid) {
    return Response.json(
      { error: "User ID (uid) is required" },
      { status: 400 }
    );
  }

  try {
    const body = (await request.json()) as CreateMeetingRequestBody;
    const { mentorCalendar, meeting } = body;

    if (!meeting) {
      return Response.json(
        { error: "Meeting details are required" },
        { status: 400 }
      );
    }

    if (!meeting.mentorId || !meeting.menteeId) {
      return Response.json(
        { error: "Meeting mentorId and menteeId are required" },
        { status: 400 }
      );
    }

    if (meeting.mentorId !== uid) {
      return Response.json(
        { error: "User ID does not match meeting mentor" },
        { status: 403 }
      );
    }

    const scheduledDate = parseScheduledDate(meeting.scheduledDate);
    if (!scheduledDate || !meeting.scheduledTime) {
      return Response.json(
        { error: "Valid meeting scheduledDate and scheduledTime are required" },
        { status: 400 }
      );
    }

    // Retrieve stored Google OAuth access token
    const accessToken = await getGoogleAccessToken(uid);
    if (!accessToken) {
      return Response.json(
        { error: "Access token not found for user. Please sign in again." },
        { status: 404 }
      );
    }

    // Look up authoritative mentor and mentee profiles from Firestore
    const [mentorSnap, menteeSnap] = await Promise.all([
      getDoc(doc(db, "mentors", meeting.mentorId)),
      getDoc(doc(db, "mentees", meeting.menteeId)),
    ]);

    const mentorData = mentorSnap.exists() ? mentorSnap.data() : null;
    const menteeData = menteeSnap.exists() ? menteeSnap.data() : null;

    const mentorName = mentorData
      ? `${mentorData.firstName ?? ""} ${mentorData.lastName ?? ""}`.trim() ||
        "Mentor"
      : "Mentor";
    const menteeName = menteeData
      ? `${menteeData.firstName ?? ""} ${menteeData.lastName ?? ""}`.trim() ||
        "Mentee"
      : "Mentee";

    const timeZone = resolveTimeZone(
      mentorCalendar?.timeZone || mentorData?.timezone
    );
    const durationMinutes =
      typeof meeting.durationMinutes === "number" &&
      meeting.durationMinutes > 0
        ? meeting.durationMinutes
        : 30;

    const dateTimes = buildEventDateTimes(
      scheduledDate,
      meeting.scheduledTime,
      durationMinutes,
      timeZone
    );
    if (!dateTimes) {
      return Response.json(
        { error: "Invalid meeting scheduledTime format (expected HH:MM)" },
        { status: 400 }
      );
    }

    const serviceLabel =
      meeting.type && meeting.type in ServiceTypeLabels
        ? ServiceTypeLabels[meeting.type]
        : "Mentorship Session";

    const attendeeEmails = Array.from(
      new Set(
        [mentorData?.email, menteeData?.email].filter(
          (email): email is string =>
            typeof email === "string" && email.trim().length > 0
        )
      )
    );

    const descriptionLines = [
      `Session Type: ${serviceLabel}`,
      `Mentor: ${mentorName}`,
      `Mentee: ${menteeName}`,
    ];
    if (meeting.menteeNotes?.trim()) {
      descriptionLines.push("", `Mentee Notes:\n${meeting.menteeNotes.trim()}`);
    }

    const event = {
      summary: `Redwood: ${serviceLabel} — ${mentorName} & ${menteeName}`,
      description: descriptionLines.join("\n"),
      start: {
        dateTime: dateTimes.startDateTime,
        timeZone,
      },
      end: {
        dateTime: dateTimes.endDateTime,
        timeZone,
      },
      attendees: attendeeEmails.map((email) => ({ email })),
      reminders: {
        useDefault: false,
        overrides: [
          { method: "email", minutes: 24 * 60 },
          { method: "popup", minutes: 10 },
        ],
      },
    };

    const calendar = getCalendarClient(accessToken);
    const response = await calendar.events.insert({
      calendarId: mentorCalendar?.id || "primary",
      sendUpdates: "all",
      requestBody: event,
    });

    return Response.json({
      success: true,
      message: "Meeting created successfully",
      eventId: response.data.id,
      eventLink: response.data.htmlLink,
    });
  } catch (error: any) {
    console.error("Error creating calendar event:", error);
    const status =
      typeof error?.code === "number" && error.code >= 400 && error.code < 600
        ? error.code
        : 500;
    return Response.json(
      {
        error: error?.message || "Failed to create calendar event",
      },
      { status }
    );
  }
}
