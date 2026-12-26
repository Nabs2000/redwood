# Tasks — `youssef-qteishat` (Youssef)

> Check off items (`- [x]`) as each task is completed.

**Focus:** Additional Service Requests, Onboarding & Discovery UX, Dashboard Polish & Branding  
**Primary files:** `app/routes/mentee/request-service.$mentorId.tsx`, `app/routes/mentee/browse-mentors.tsx`, `app/routes/mentee/dashboard.tsx`, `app/routes/register.tsx`, `app/routes/mentor/profile-setup.tsx`, `app/routes/home.tsx`

---

## 1. Additional Service Requests (End-to-End)

- [x] Finalize the `ServiceRequest` schema in `app/types/meeting.types.ts` (add `id`, `mentorId`, `menteeId`, and `careerAdviceDetails` fields)
- [x] Connect `app/routes/mentee/request-service.$mentorId.tsx` to Firestore: fetch the real mentor by `mentorId` (replacing `MOCK_MENTOR`) and save submitted requests to a `serviceRequests` collection
- [x] Surface pending and completed service requests on `app/routes/mentee/dashboard.tsx` and remove unused `MOCK_MEETINGS` / `MOCK_MENTOR_INFO` constants
- [ ] _(Stretch)_ Add resume file upload via Firebase Storage in `app/routes/mentee/request-service.$mentorId.tsx` as an alternative to external URLs

## 2. Registration & Onboarding Improvements (`#16`)

- [ ] Update mentee registration in `app/routes/register.tsx`: add interest selection (`interestedIndustries` / `interestedRoles`) for future mentor ranking and make the bio placeholder text more inviting
- [ ] Remove unused `phoneNumber` field from `app/types/mentee.types.ts`
- [ ] Update mentor registration & profile setup in `app/routes/register.tsx` and `app/routes/mentor/profile-setup.tsx`: change the initial button label to `"Next Steps"`, remove redundant `(optional)` tags where required fields use `*`, and fix the unauthenticated redirect from `/login` to `/register`
- [ ] Upgrade the weekly availability step in `app/routes/mentor/profile-setup.tsx` to a cleaner Google Calendar / Calendly-style appointment booking setup

## 3. Mentor Discovery & Ranking (`#16`)

- [ ] Filter mentors in `app/routes/mentee/browse-mentors.tsx` so only active mentors with completed profiles (`registrationComplete === true` / `isActive`) appear
- [ ] Rank/sort mentors in `app/routes/mentee/browse-mentors.tsx` using the signed-in mentee's saved interests (`interestedIndustries` / `interestedRoles`)

## 4. Mentor Dashboard UX (`#16`) & Branding Cleanup (`#14`)

- [ ] _(Coordinate on `mentor/dashboard.tsx`)_ Make stat cards (`Pending Requests`, `Upcoming Sessions`, `Total Mentored`) in `app/routes/mentor/dashboard.tsx` clickable to scroll smoothly to their corresponding sections
- [ ] _(Coordinate on `mentor/dashboard.tsx`)_ Add request-type filtering (`Initial Consultation`, `Mock Interview`, `Resume Review`, `Career Advice`, `Referral Request`) and a service-requests review panel in `app/routes/mentor/dashboard.tsx`
- [ ] Replace remaining `"Mozlem Mentorz"` branding with **Redwood** in `app/routes/home.tsx`, `package.json`, and `IMPLEMENTATION_GUIDE.md` (`#14`)
