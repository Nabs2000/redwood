import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { MdLogout } from "react-icons/md";
import { Button } from "~/components/ui/Button";
import { Card, CardHeader, CardTitle, CardContent } from "~/components/ui/Card";
import { Avatar } from "~/components/ui/Avatar";
import { Badge } from "~/components/ui/Badge";
import { getAuth, onAuthStateChanged, signOut } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  updateDoc,
} from "firebase/firestore";
import { db } from "~/firebase";
import { type Meeting, MeetingStatusLabels } from "~/types/meeting.types";
import { type Mentee } from "~/types/mentee.types";
import { ServiceTypeLabels } from "~/types/mentor.types";
import { toast } from "sonner";

const auth = getAuth();

interface GoogleCalendarSummary {
  id: string;
  summary?: string;
  timeZone?: string;
  primary?: boolean;
}

function toDate(value: unknown): Date {
  if (value instanceof Date) return value;
  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as { toDate: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate();
  }
  return new Date(value as string | number);
}

function getMeetingStartDateTime(meeting: Meeting): Date {
  const date = new Date(toDate(meeting.scheduledDate));
  const match = meeting.scheduledTime?.match(/^(\d{1,2}):(\d{2})$/);
  if (match) {
    date.setHours(Number(match[1]), Number(match[2]), 0, 0);
  }
  return date;
}

export default function MentorDashboard() {
  const [loadingAction, setLoadingAction] = useState<{
    meetingId: string;
    action: "approve" | "decline";
  } | null>(null);
  const [mentorCalendar, setMentorCalendar] =
    useState<GoogleCalendarSummary | null>(null);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [menteeData, setMenteeData] = useState<Record<string, Mentee>>({});
  const navigate = useNavigate();
  const auth = getAuth();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        const uid = user.uid;
        try {
          const response = await fetch("/api/get-calendars?uid=" + uid);
          const calendarData = await response.json();
          const calendarItems: GoogleCalendarSummary[] =
            calendarData?.calendars?.items ?? [];
          if (calendarItems.length > 0) {
            const primaryCalendar =
              calendarItems.find((cal) => cal.primary) ?? calendarItems[0];
            setMentorCalendar(primaryCalendar);
          }
        } catch (error) {
          console.error("Error loading mentor calendars:", error);
        }
        // Load data only after confirming user is authenticated
        try {
          const querySnap = await getDocs(collection(db, "meetings"));
          const meetings = querySnap.empty
            ? []
            : querySnap.docs.map((docSnap) => {
                const data = docSnap.data();
                return {
                  id: docSnap.id,
                  ...data,
                  scheduledDate: toDate(data.scheduledDate),
                  createdAt: toDate(data.createdAt),
                  updatedAt: toDate(data.updatedAt),
                } as Meeting;
              });
          const userMeetings = meetings.filter((m) => m.mentorId === uid);
          setMeetings(userMeetings);

          // Now obtain mentee details
          const menteeIds = Array.from(
            new Set(userMeetings.map((m) => m.menteeId))
          );
          const menteeData: Record<string, Mentee> = {};
          for (const menteeId of menteeIds) {
            const menteeDoc = await getDoc(doc(db, "mentees", menteeId));
            if (!menteeDoc.exists()) {
              continue;
            }
            menteeData[menteeId] = menteeDoc.data() as Mentee;
          }
          setMenteeData(menteeData);
        } catch (error) {
          console.error("Error loading mentee data:", error);
        }
      } else {
        navigate("/register");
      }
    });

    return () => unsubscribe();
  }, []);

  const user = auth.currentUser;
  if (!user) {
    return null; // Or a loading state
  }

  async function handleLogout() {
    try {
      await signOut(auth);
      navigate("/register");
      // Sign-out successful.
    } catch (error) {
      // An error happened
      console.error("Error signing out:", error);
    }
  }

  const firstName = user.displayName?.split(" ")[0] || "Mentor";
  const now = new Date();

  const pendingMeetings = meetings.filter((m) => m.status === "pending");

  const upcomingMeetings = meetings
    .filter(
      (m) => m.status === "confirmed" && getMeetingStartDateTime(m) >= now
    )
    .sort(
      (a, b) =>
        getMeetingStartDateTime(a).getTime() -
        getMeetingStartDateTime(b).getTime()
    );

  const pastMeetings = meetings
    .filter(
      (m) =>
        m.status === "completed" ||
        (m.status === "confirmed" && getMeetingStartDateTime(m) < now)
    )
    .sort(
      (a, b) =>
        getMeetingStartDateTime(b).getTime() -
        getMeetingStartDateTime(a).getTime()
    );

  const handleApproveMeeting = async (meetingId: string) => {
    if (loadingAction?.meetingId === meetingId) return;
    const meeting = meetings.find((m) => m.id === meetingId);
    if (!meeting) return;
    if (!mentorCalendar) {
      console.error("No calendar ID available");
      toast.error("Calendar not available");
      return;
    }

    setLoadingAction({ meetingId, action: "approve" });
    try {
      const response = await fetch(
        "/api/create-meeting?uid=" + meeting.mentorId,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            mentorCalendar,
            meeting,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok || data.error) {
        console.error("Failed to create calendar event:", data.error);
        toast.error(data.error || "Failed to create meeting");
        return;
      }

      const updatedAt = new Date();
      const updates: Partial<Meeting> = {
        status: "confirmed",
        updatedAt,
        ...(data.meetingLink ? { meetingLink: data.meetingLink } : {}),
      };

      await updateDoc(doc(db, "meetings", meetingId), updates);

      setMeetings((prev) =>
        prev.map((m) => (m.id === meetingId ? { ...m, ...updates } : m))
      );

      toast.success("Meeting created successfully! 🎉");
    } catch (error) {
      console.error("Error creating calendar event:", error);
      toast.error("An error occurred while creating the meeting");
    } finally {
      setLoadingAction(null);
    }
  };

  const handleDeclineMeeting = async (meetingId: string) => {
    if (loadingAction?.meetingId === meetingId) return;

    setLoadingAction({ meetingId, action: "decline" });
    try {
      const nowDate = new Date();
      const updates: Partial<Meeting> = {
        status: "cancelled",
        cancelledAt: nowDate,
        updatedAt: nowDate,
      };

      await updateDoc(doc(db, "meetings", meetingId), updates);

      setMeetings((prev) =>
        prev.map((m) => (m.id === meetingId ? { ...m, ...updates } : m))
      );

      toast.success("Meeting request declined");
    } catch (error) {
      console.error("Error declining meeting:", error);
      toast.error("Failed to decline meeting request");
    } finally {
      setLoadingAction(null);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-emerald-50 dark:from-slate-900 dark:to-slate-800">
      {/* Header */}
      <div className="bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 py-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-2">
                Hello {firstName}!
              </h1>
              <p className="text-slate-600 dark:text-slate-400">
                Manage your mentoring sessions and help others grow
              </p>
            </div>
            <div className="flex items-center justify-end gap-4">
              <Link to="/mentor/profile-setup">
                <Button variant="primary">
                  <svg
                    className="w-5 h-5 mr-2"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                    />
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                    />
                  </svg>
                  Edit Profile
                </Button>
              </Link>
              <Button
                className="bg-red-600 text-white hover:bg-red-700 focus:ring-red-500 shadow-sm hover:shadow-md"
                onClick={handleLogout}
              >
                <MdLogout />
                <span className="ml-2">Logout</span>
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 py-8">
        {/* Stats Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          <Card>
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mb-1">
                    Pending Requests
                  </p>
                  <p className="text-3xl font-bold text-amber-600">
                    {meetings.filter((m) => m.status === "pending").length}
                  </p>
                </div>
                <div className="w-12 h-12 bg-amber-100 dark:bg-amber-900 rounded-lg flex items-center justify-center">
                  <svg
                    className="w-6 h-6 text-amber-600"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mb-1">
                    Upcoming Sessions
                  </p>
                  <p className="text-3xl font-bold text-emerald-600">
                    {upcomingMeetings.length}
                  </p>
                </div>
                <div className="w-12 h-12 bg-emerald-100 dark:bg-emerald-900 rounded-lg flex items-center justify-center">
                  <svg
                    className="w-6 h-6 text-emerald-600"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                    />
                  </svg>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mb-1">
                    Total Mentored
                  </p>
                  <p className="text-3xl font-bold text-blue-600">
                    {meetings.filter((m) => m.status === "completed").length}
                  </p>
                </div>
                <div className="w-12 h-12 bg-blue-100 dark:bg-blue-900 rounded-lg flex items-center justify-center">
                  <svg
                    className="w-6 h-6 text-blue-600"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"
                    />
                  </svg>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Pending Requests */}
        {pendingMeetings.length > 0 && menteeData && (
          <div className="mb-8">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                Pending Requests
              </h2>
              <Badge variant="warning">
                {pendingMeetings.length} awaiting response
              </Badge>
            </div>
            <div className="space-y-4">
              {pendingMeetings.map((meeting) => (
                <MentorMeetingCard
                  key={meeting.id}
                  meeting={meeting}
                  menteeData={menteeData}
                  onApprove={handleApproveMeeting}
                  onDecline={handleDeclineMeeting}
                  isApproving={
                    loadingAction?.meetingId === meeting.id &&
                    loadingAction.action === "approve"
                  }
                  isDeclining={
                    loadingAction?.meetingId === meeting.id &&
                    loadingAction.action === "decline"
                  }
                />
              ))}
            </div>
          </div>
        )}

        {/* Upcoming Meetings */}
        <div className="mb-8">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mb-4">
            Upcoming Sessions
          </h2>
          {upcomingMeetings.length === 0 || !menteeData ? (
            <Card>
              <CardContent className="text-center py-12">
                <svg
                  className="w-16 h-16 mx-auto text-slate-300 dark:text-slate-600 mb-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                  />
                </svg>
                <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100 mb-2">
                  No upcoming sessions
                </h3>
                <p className="text-slate-600 dark:text-slate-400">
                  Review pending requests or wait for new mentee bookings
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {upcomingMeetings.map((meeting) => (
                <MentorMeetingCard
                  key={meeting.id}
                  meeting={meeting}
                  menteeData={menteeData}
                />
              ))}
            </div>
          )}
        </div>

        {/* Past Meetings */}
        {pastMeetings.length > 0 && menteeData && (
          <div>
            <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mb-4">
              Past Sessions
            </h2>
            <div className="space-y-4">
              {pastMeetings.slice(0, 5).map((meeting) => (
                <MentorMeetingCard
                  key={meeting.id}
                  meeting={meeting}
                  menteeData={menteeData}
                />
              ))}
            </div>
            {pastMeetings.length > 5 && (
              <div className="text-center mt-4">
                <Button variant="outline">View All Past Sessions</Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface MentorMeetingCardProps {
  meeting: Meeting;
  menteeData: Record<string, Mentee>;
  onApprove?: (meetingId: string) => void;
  onDecline?: (meetingId: string) => void;
  isApproving?: boolean;
  isDeclining?: boolean;
}

function MentorMeetingCard({
  meeting,
  menteeData,
  onApprove,
  onDecline,
  isApproving = false,
  isDeclining = false,
}: MentorMeetingCardProps) {
  const menteeInfo = menteeData[meeting.menteeId];

  // Don't render if mentee data hasn't loaded yet
  if (!menteeInfo) {
    return null;
  }

  const isPending = meeting.status === "pending";
  const isBusy = isApproving || isDeclining;

  const getStatusBadgeVariant = (status: string) => {
    switch (status) {
      case "confirmed":
        return "success";
      case "pending":
        return "warning";
      case "completed":
        return "info";
      case "cancelled":
        return "danger";
      default:
        return "default";
    }
  };

  return (
    <Card hover>
      <CardContent>
        <div className="flex items-start gap-4">
          <Avatar
            size="lg"
            fallback={menteeInfo.firstName + " " + menteeInfo.lastName}
          />

          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between mb-2">
              <div>
                <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {menteeInfo.firstName} {menteeInfo.lastName}
                </h3>
                {menteeInfo.currentRole && (
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    {menteeInfo.currentRole}
                  </p>
                )}
              </div>
              <Badge variant={getStatusBadgeVariant(meeting.status)}>
                {MeetingStatusLabels[meeting.status]}
              </Badge>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
              <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
                <svg
                  className="w-4 h-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                  />
                </svg>
                {new Date(meeting.scheduledDate).toLocaleDateString("en-US", {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}
              </div>

              <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
                <svg
                  className="w-4 h-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
                {meeting.scheduledTime} ({meeting.durationMinutes} min)
              </div>

              <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
                <svg
                  className="w-4 h-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"
                  />
                </svg>
                {ServiceTypeLabels[meeting.type]}
              </div>
            </div>

            {meeting.menteeNotes && (
              <div className="bg-slate-50 dark:bg-slate-900 rounded-lg p-3 mb-3">
                <p className="text-sm text-slate-700 dark:text-slate-300">
                  <strong className="text-slate-900 dark:text-slate-100">
                    Mentee notes:
                  </strong>{" "}
                  {meeting.menteeNotes}
                </p>
              </div>
            )}

            <div className="flex gap-2">
              {isPending && onApprove && onDecline ? (
                <>
                  <Button
                    size="sm"
                    onClick={() => onApprove(meeting.id)}
                    isLoading={isApproving}
                    disabled={isBusy}
                  >
                    {!isApproving && (
                      <svg
                        className="w-4 h-4 mr-2"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M5 13l4 4L19 7"
                        />
                      </svg>
                    )}
                    {isApproving ? "Approving..." : "Approve"}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => onDecline(meeting.id)}
                    isLoading={isDeclining}
                    disabled={isBusy}
                  >
                    {!isDeclining && (
                      <svg
                        className="w-4 h-4 mr-2"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M6 18L18 6M6 6l12 12"
                        />
                      </svg>
                    )}
                    {isDeclining ? "Declining..." : "Decline"}
                  </Button>
                </>
              ) : meeting.status === "confirmed" && meeting.meetingLink ? (
                <a
                  href={meeting.meetingLink}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Button size="sm">
                    <svg
                      className="w-4 h-4 mr-2"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z"
                      />
                    </svg>
                    Join Meeting
                  </Button>
                </a>
              ) : null}

              {meeting.status === "confirmed" && (
                <Button size="sm" variant="outline">
                  Add Notes
                </Button>
              )}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
