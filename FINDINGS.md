# Findings

Issues found while testing that were **not** changed because they change how the app is used or need a product decision. Everything else was fixed (see `CHANGELOG.md`, 2.13.0).

1. **Unauthenticated read access.** `GET /api/bookings`, `/api/bookings/dashboard`, `/api/bookings/count`, `/api/events`, `/api/spaces` and `/api/categories` work without a session. Anonymous callers get _all_ bookings (including `bookedBy` ids and `info`), while a logged-in normal user only gets their own. Probably meant for the public `/info/screen`.
2. **Booking locking is per process.** Only matters if two server instances ever share one database (not planned).
3. **Admins editing themselves in the user form** (`/dash/users/edit/<own id>`) cannot change their password there, because that form has no "current password" field; they use the profile page instead.

## Cleanup candidates (dead code)

- `db/bookingsService.js`: `enableBooking`, `disableBooking`, `getBookingByEventAndDate`, `getBookingStatus`, `checkBookingStatus`.
- `db/eventsService.js`: `checkEventExists`.
- `scripts/mockSeed.js` does not pass `prettier --check`.
- ~146 unused i18n keys per language.
