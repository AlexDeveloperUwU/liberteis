# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

Mostly performance work: pages look the same, and permissions don't change. The bug fixes are listed under "Fixed".

### Added

- `scripts/perf/measure.mjs`: repeatable measurements of the API, pages, interactions, memory and startup against a throwaway database.

### Changed

- Pages load faster, above all on phones: scripts, styles and JSON are sent compressed, browsers keep built files and uploaded images, each language is one file, the components shared by several pages are one file, and the session, messages, view code and page data download at the same time.
- Sorting, searching and changing month no longer slow down with many bookings, and long dropdowns open faster.
- Signing in, creating users and changing passwords no longer make everyone else wait while the password is hashed. The algorithm and its strength are the same.
- Recurring bookings are checked and created in a few queries instead of several per date.
- Counts are done by MySQL instead of loading every row, booking lists come with their dates already formatted, and single reads no longer open a transaction.
- New indexes on `bookings` (`bookings_date_deleted` and `bookings_group`), created at startup if they are missing.
- Static files are served without loading the session from the database.

### Removed

- The unused tests logger, which started a thread of its own.

### Fixed

- Every visit to the home page kept the previous one and its bookings in memory until the tab was closed.
- With `NODE_ENV=production` behind a reverse proxy (such as Caddy), signing in succeeded but the session cookie was never sent.
- Creating, deactivating or reactivating a user returned an error although the change was saved, because the `lucide-static` dependency was missing.
- A space could be booked twice at the same time when a request sent the event ID in lower case.
- Dialogs close with Escape, are announced to screen readers, and keep the keyboard focus inside while open.
- `/api` responses no longer send `X-Powered-By`.
- Missing files under `/assets` return a 404 instead of the page with status 200.

## [2.13.2] - 2026-12-16

### Changed

- Dates in the user, booking and user-table views follow the app language instead of the browser locale.
- Login shows the server's message for disabled accounts and rate-limit lockouts instead of "Invalid email or password".
- The user list no longer offers Edit on the bootstrap admin to other users.

### Fixed

- Opening the edit page of a booking, event, category, space or user that does not exist showed an empty form; it now goes to the 404 page.
- `GET /api/bookings/count` and `GET /api/events/count` returned system-wide totals to normal users, who only see their own items; they now count only their own.
- "Created by" and "Booked by" showed raw IDs for normal users and deactivated users; names are now resolved.

## [2.13.1] - 2026-12-15

### Changed

- Updated backend and client dependencies to their latest versions, including `helmet` 9, `vite` 8 and `@types/node` 24.

### Fixed

- Database connections failed with `mysql2` 3.27 against MySQL 9; the pool, the session store and the mock seeder now set `allowPublicKeyRetrieval`.
- Invalid CSS in the dashboard calendar (`var(--primary-500/30)`, `var(--background-100/80)`) that the `vite` 8 build rejected; now uses `color-mix`.

## [2.13.0] - 2026-12-15

### Added

- `routeNotFound` API error; unknown `/api/*` routes now return a JSON 404 instead of the SPA page.
- JSON error handler for malformed JSON bodies and upload failures (non-image files, oversized files), replacing Express's HTML error page.

### Changed

- Booking times are now stored as UTC instants in a `DATETIME` column (migrated automatically on first start, converting existing bookings from the server's timezone). The server timezone no longer affects them, and the 2037 limit is gone. The client sends ISO instants; recurring bookings are expanded in the browser's timezone (DST-aware), and month filters take a `timeZone` parameter.
- Space, category and event names must be unique among active records. A new "Allow duplicate names" setting (default off) turns the check off.
- Changing your own password now requires the current password.
- The Events entry is now in the sidebar for normal users.
- Bookings can no longer be created, or moved, into the past (single and recurring); editing other fields of a past booking still works.
- The seeded bootstrap admin can only be changed by its own session: other admins get 403 on edit, password reset and disable, and its own email can no longer be changed.
- Emails that fail on a transport error (SMTP down) are stored encrypted in a new `mailqueue` table and retried after 1 min, 5 min, 30 min, 2 h, 6 h and 24 h, surviving restarts, so a new user's temporary password is still delivered.
- New users default to the "system" theme instead of "light".
- `NODE_ENV=production` is set in the `prod` Docker Compose service (secure session cookies).
- `GET /api/bookings/user`, `/api/bookings/event` and `/api/events/category` now require a session, and normal users only see their own data there.
- Config values must be a string, number or boolean of at most 255 characters (stored as text); `appName` and `domain` cannot be blank, and the mail password is never echoed back.
- The last active administrator can no longer be disabled or demoted.
- When a user's email changes, the "account changed" notice is sent to the previous address as well as the new one.
- The login page now honors the `?redirect=` target set by the route guard (same-site paths only).
- Request bodies now strip unknown fields (no more setting `id`, `deleted`, `status`, `groupId`, ... from the client) and validate lengths (matching the column sizes), `lang` (`en`/`es`/`gl`), `theme` (`light`/`dark`/`system`), event duration (1-1440 min) and recurrence times (`HH:mm`).
- Creating or editing an event checks that its category exists; creating or editing a category checks that its spaces exist.
- Recurring bookings are limited to a 366-day range.
- Booking writes (create, update, re-enable) are serialized, so two simultaneous requests can no longer double-book a space.
- Booking dates are normalized (ISO and date-only inputs accepted; values without an offset are read as UTC) and must be between 1970 and 9999.
- Managers and admins creating a booking without `bookedBy` now book for themselves.
- Spaces and categories now take `createdBy` from the session instead of the request body.
- `GET /api/users?id=` now requires a session; normal users only receive `{id, name}` for other users.
- Login and magic-login rate limits count only failed attempts, so shared IPs are not locked out by successful logins.
- Plain-text versions of emails now include the info value (e.g. temporary password) and the action link.

### Fixed

- Login took measurably less time for an unknown email than for a wrong password, revealing which emails exist.
- On the profile and user forms, a valid name showed a "name too short" error and disabled the submit button after the first attempt.
- Taking an email already in use on the profile page now says so instead of a generic "update failed".
- The event cover picker never worked in the deployed app: the Content-Security-Policy blocked `blob:` images, so the aspect-ratio check could not load the file. `blob:` is now allowed in `img-src`.
- The event cover picker gave no feedback for a corrupt image (it hung waiting for it to load), and kept a rejected file selected so picking it again did nothing.
- Updating an event, space or category with an empty body no longer builds an invalid SQL statement; it is a no-op.
- Uploading a corrupt or non-image file as an event cover returned 500; it now returns 400.
- The breached-password check (Have I Been Pwned) was blocked by the Content-Security-Policy, so it silently never worked; `api.pwnedpasswords.com` is now allowed in `connect-src`.
- The client accepted passwords of 6-7 characters that the server then rejected; the minimum is 8 everywhere (including messages).
- Normal users could not change their email in their profile: the pre-check hit a manager-only endpoint and always reported "email already exists".
- The profile page read a non-existent `language` field, so every save also overwrote the stored language with the current UI language, and the theme list lacked "System".
- An expired session on a public page (login, screen) showed the 401 error page; `/api/auth/me` failures no longer trigger it.
- `GET /api/users?status=inactive` returned 404 when there were no disabled users.
- Recurring bookings are inserted in a single statement (all or nothing), and the availability check queries only nearby bookings and loads event durations in one query (a 366-day series went from ~20 s per 1,000 bookings to ~2.5 s).
- `.dockerignore` now keeps `data/` secrets (other than `dbcreds.env`), `.git` and build output out of the image.
- Emails declared `lang="en"` regardless of the recipient's language.
- Choosing the "system" theme failed with a 500: the `users.theme` column is widened to `varchar(10)` on startup.
- `GET /api/events` and `GET /api/spaces` returned 404 when the list was empty; they now return an empty list like categories and bookings.
- Invalid `startDate`/`endDate`/`startMonth`/`endMonth` on `/api/bookings/dashboard` returned 500 instead of 400.
- Over-long names/info, bad durations, bad recurrence times and non-existent categories returned 500 instead of 400/404.
- Booking conflicts, wrong-category spaces and denied access returned `500 Undefined error`; the missing error codes (`spaceNotAvailable`, `spaceNotInCategory`, `invalidCategoryData`, `accessDenied`) are now defined with en/es/gl translations.
- Admins could disable their own account.
- `/api/auth/me` accepted sessions of disabled users.
- Toggling a non-existent event and updating a non-existent user returned 200 instead of 404.
- Bookings could be created on disabled events or spaces.
- Re-enabling a cancelled booking (single or group) skipped the space availability check and could double-book.
- Invalid booking dates returned 500 instead of 400.

## [2.12.1] - 2026-11-02

### Changed

- Email icons are now fully dynamic: `ensureIcon(name, color)` resolves any Lucide icon directly
  from `lucide-static`, so new templates can use any `titleIcon`/`infoIcon` without registering it
  in `emails/generate-icons.mjs` (the hardcoded `ICONS` map is gone). The color comes from the
  template's `accent` (default `#2159a3`) and is part of the cached PNG filename
  (`<icon>-<hex>.png`), so the same icon in different colors never collides. Unknown icon names
  or invalid colors now throw a descriptive error.

### Removed

- The `npm run email:icons` script; icons are generated at runtime on first send.

## [2.12.0] - 2026-09-29

### Added

- Passwordless magic-link login: users can request a single-use login link by email from the
  login page. Links expire after 15 minutes, invalid or expired links show an error page with an
  option to request a new one, and every request and login attempt is logged.

### Changed

- The login page now starts with a choice of login method (email and password, or email link)
  and shows the matching form.

## [2.11.0] - 2026-09-26

### Added

- Account-change emails (profile edits, password changes, deactivation/reactivation) now
  name the admin who made the change when it wasn't the user themselves.

### Changed

- All account emails (welcome, profile changed, password changed, deactivated,
  reactivated) now use the shared HTML template system instead of plain text.
- The email info-badge row is now hidden when it would just repeat the body text,
  instead of always showing.
- Removed the drop shadow from the email card.

### Fixed

- Account-change emails no longer show the raw English word "profile" instead of a
  translated one.
- Fixed a Galician gender-agreement error in the welcome email.
- Fixed uneven margins around the event cover image in the booking preview.

## [2.10.0] - 2026-09-20

### Added

- Request validation (`zod`) across every API route — bodies, query parameters, and the
  password-reset route param are now schema-checked, rejecting malformed input before it
  reaches the service layer instead of relying on ad hoc truthiness checks.

### Fixed

- `/api/auth/login` no longer reveals whether an email is registered — a non-existent
  account and a wrong password now return the same generic response.
- The AES key used to encrypt config secrets (e.g. the SMTP password) is no longer the
  same value as the session-signing secret; it's now a dedicated key, with an automatic
  one-time migration for any value already encrypted under the old key.
- The generic DB helpers (`dbGetOne`, `dbSaveData`, etc.) now reject any table name outside
  the app's own tables, as a defense-in-depth boundary check.
- `index.js` and `db/dbController.js` no longer load the same `.env` file independently.

### Removed

- The `npm test` script and `@types/jest` devDependency — `jest` was never actually
  installed and no test files exist in the repo, so the script only ever failed.

## [2.9.0] - 2026-09-19

### Added

- `GET /api/auth/me` endpoint, returning the session's current user (or 401), so the
  client can reconcile its auth state against the server on boot.

### Fixed

- Client auth state (`authStore.isAuthenticated`) no longer trusts `localStorage` alone —
  it's now reconciled against the server session via `/api/auth/me` on app boot, closing a
  gap where a valid server session with empty/cleared local storage got incorrectly bounced
  to the login page (and vice versa, via a split-brain fix in the 401 response interceptor).
- Added accessible names to several interactive elements that screen readers announced as
  a bare "button": the navbar user-menu trigger, the settings page's toggle switches, and
  role-select cards on the homepage (removed a mismatched `aria-label` that didn't include
  the card's full visible text).
- Fixed several non-native clickable elements (`div`/`span` with a click handler) missing
  keyboard support and ARIA roles, across `DsPill`, `DataTable` rows, calendar day/event
  cells, and image-preview triggers on the events/booking/settings forms.
- Fixed a skipped heading level (`h2` → `h4`) on the settings page.
- Content-Security-Policy now allows the Google Fonts stylesheet/font domains, and the
  page's inline theme-detection script was moved to an external file so it no longer needs
  a CSP exception.
- Fixed a console error thrown on nearly every page load: `mainStore`'s locale-change
  subscriber read `mutation.events.key`, which Pinia only populates for `patch object`
  mutations — never for the direct `.value =` assignments this store actually uses.
- Increased `--text-600`'s contrast in light mode (`#6c757d` → `#666e76`) to meet WCAG AA
  (previously 4.45:1, just under the 4.5:1 threshold; dark mode was already compliant).

## [2.8.3] - 2026-09-17

### Security

- Bumped `sharp` to 0.35.4, fixing two libheif vulnerabilities (GHSA-g89c-p67h-r497,
  GHSA-2jg2-4ch7-h545).
- Bumped `mysql2` to 3.24.4 and added a `mysql2` override so the copy nested
  under `express-mysql-session` also picks it up, fixing an auth-plugin
  downgrade that could leak plaintext credentials (GHSA-3f6p-5ww8-9rcr) and an
  unbounded zlib inflate decompression-bomb DoS (GHSA-rgwj-5xj2-c3m3).
- Bumped `multer` to 2.4.0, fixing four denial-of-service issues (file
  descriptor leak on aborted uploads, crafted multipart field names, oversized
  array indexes, and a file-size-limit bypass via async `fileFilter`).
- Bumped `qs` (transitive, via `body-parser`/`express`) to 6.16.0, fixing an
  array-limit bypass and a DoS via attacker-controlled `isBuffer`.
- `client/`: bumped `js-yaml`, `baseline-browser-mapping`, `browserslist`, and
  `postcss-selector-parser` (all transitive dev-tooling dependencies), fixing a
  CPU-exhaustion issue in YAML merge keys, a process-termination DoS, an
  unbounded-memory/prototype-write issue, and an AST-recursion DoS.

### Changed

- Refreshed remaining outdated dependencies to their latest compatible
  versions, including major bumps verified to need no code changes:
  `kysely`, `concurrently` (root); `pinia`, `vue-router`, `globals`, `eslint`
  (with `@eslint/js`), `eslint-plugin-vue`, and a staged `vite` 6→7 bump
  (`@vitejs/plugin-vue`, `vite-plugin-vue-devtools` alongside it) (`client/`).
- Migrated from the deprecated `lucide-vue-next` to `@lucide/vue` (same API,
  import path only).
- Removed the unused `uuid` dependency from `client/`.

## [2.8.2] - 2026-09-17

### Changed

- Email icon PNGs are now generated lazily on first use and cached on disk
  (`emails/generate-icons.mjs` exports `ensureIcon`/`ensureBrandIcon`, called from
  `utils/mailer.js`), instead of as an explicit Docker build step. Removes the need for the
  build step entirely; the Dockerfile now just ensures `/app/emails/assets` is writable by
  the runtime user, same as it already does for `/app/logs`.

## [2.8.1] - 2026-09-17

### Fixed

- Generated email icon PNGs (`emails/assets/`) were committed to the repo; they're build
  output from `npm run email:icons`, not hand-authored, so they're now gitignored instead.
  Regenerate them locally with `npm run email:icons` after installing; the Docker build now
  runs that step automatically. Moved `lucide-static` from `devDependencies` to
  `dependencies` so it's present when the production image installs with `--production`.

## [2.8.0] - 2026-09-17

### Added

- Password-reset emails are now real HTML matching the app's design system (K2D/Lexend fonts,
  brand colors), built from a shared base template (`emails/base.html`) and per-locale
  translation files (`emails/locales/{en,es,gl}/passwordReset.json`) instead of a hardcoded
  plain-text string. `userCreated`/`accountChanged` are unaffected for now.
- Email icons are PNGs generated from Lucide (`npm run email:icons`, backed by the new
  `lucide-static` dependency) and sent as inline attachments, since Gmail and Outlook don't
  render inline SVG or `data:` image URIs.

## [2.7.6] - 2026-09-09

### Fixed

- Sidebar labels and version text popped in/out instantly when collapsing/expanding instead of
  transitioning, and the rail's width animated in two independently-timed pieces; now the text
  fades and the whole rail resizes as one unit.
- Booking form: removed a redundant "Basic information" header duplicating the panel's own title,
  and repositioned the event cover thumbnail below the event row instead of floating between
  InfoRows.
- Booking preview showed "Date and time" for recurring bookings, which only have a date range, no
  time; added a date-only label used when the booking repeats.
- `DsModal`'s backdrop used `bg-background-950/85` to dim the page, but `background-950` is
  intentionally inverted to a near-white value in dark mode (so surfaces stay consistent), which
  washed the backdrop out to white instead of dimming it. Switched to a fixed `bg-black/70` scrim.
- `DsModal` had no working open/close animation — it referenced a `ds-modal-in` CSS animation that
  was never defined anywhere, so it silently did nothing, and there was no exit animation at all.
  Added a real fade for the backdrop and a fade+scale for the panel on both open and close.
- Backend dev server (`nodemon`) had no watch scope, so it restarted on every change anywhere in
  the repo, including client-side files (e.g. locale JSON edits) — any API request landing during
  that restart window failed with a connection reset/500. Scoped nodemon to ignore `client/**` and
  `data/**`.

## [2.7.5] - 2026-09-09

### Fixed

- `HomeView`'s "next upcoming event" metric was recomputed every time the calendar's browsed month
  changed, picking the earliest event in whatever window happened to be loaded instead of the true
  next event relative to today. Now only recomputed while the loaded month is the current one.
- `es`/`gl` sidebar translations were missing the `events` key, showing the raw i18n key instead of
  the translated label.

## [2.7.4] - 2026-09-08

### Fixed

- `HomeView`'s day-list dates and `ScreenView`'s kiosk clock used `Intl`'s `weekday`/`month: "long"`
  formatting with the `gl` locale, which browsers silently fall back to Spanish for since Galician
  isn't reliably in their ICU data. Both now build the date string from the app's own
  `weekdays`/`months` translations instead of relying on `Intl`. Also replaced a hardcoded `"es"`
  locale on `HomeView`'s "next booking" date with the reactive locale.
- `HomeView` crashed with a "Failed to resolve component: Calendar1" warning — the icon was used in
  the template but never imported.
- Switching language from the navbar picker silently did nothing: it set `i18n.global.locale`
  directly and synchronously, racing ahead of the store's message-loading logic and landing on a
  locale with no messages loaded (falling back to `gl`). Now awaits `ensureLocaleLoaded` before
  flipping the locale, matching the pattern already used by the profile settings language picker.

## [2.7.3] - 2026-09-08

### Fixed

- `LoginView` showed no error feedback at all while typing an invalid email (e.g. `admin@`) — the
  previous fix made `:valid` live but left `:error` tied to state that was never set outside of a
  submit attempt, since blur validation can't reach `TextField`'s inner input. Replaced with
  `touched`/`submitted` flags driving both `emailError` and `passwordError` computeds live, and
  simplified `handleLogin` to check validity directly instead of re-running mutation-based
  validator functions.

## [2.7.2] - 2026-09-08

### Fixed

- `TextField`'s built-in password reveal toggle (added in the previous release) was reimplemented
  as an easy-to-miss external button below the field in 4 forms instead of being wired into the
  input; consolidated back into `TextField` itself, and the 4 views' now-redundant `showPassword`
  refs and manual toggle buttons removed.
- `LoginView`'s email field showed a green "valid" check for any non-empty value (e.g. `admin@`):
  the `:valid` prop depended on `errors.email`, which only got set on blur, and blur events never
  reached `TextField`'s inner `<input>` (single-root component, no forwarding) once the manual
  toggle was removed. Fixed by computing validity directly from the email regex on every
  keystroke instead of from stale error state — same class of bug the last release's `DsPagination`
  fix caught, audited for and confirmed absent everywhere else (`SpacesFormView`,
  `CategoriesFormView`, `EventsFormView`, `UserFormView`, `UserConfigView`, `SettingsView` all
  compute `:valid` from a direct value check backed by a live `watch()`, not from error state).
- `SelectMenu` had no `disabled` prop at all — `:disabled="isAdminAccount"` on `UserFormView`'s
  role picker and the event/space lock-during-edit bindings on `BookingFormView` silently did
  nothing. Added the prop, wired to Headless UI's `Listbox` `disabled`.
- `TextField` is a single-root (`<label>`) component with default attribute inheritance, so
  `autocomplete="new-password"` (used on 6 password fields across 4 views) landed on the label
  instead of the `<input>`, doing nothing. Added `inheritAttrs: false` and explicit `v-bind="$attrs"`
  on the input so any non-prop attribute reaches the right element. Also wired the existing
  `required` prop (previously used only for the label's `*` decoration) onto the native input for
  native browser form-validation semantics.

## [2.7.1] - 2026-09-08

### Fixed

- The `text-heading`/`text-title`/`text-body`/`text-label`/`text-muted` semantic text tokens were
  declared as CSS custom properties but never added to `tailwind.config.js`'s `text` color
  palette, so `text-text-*` utility classes (used ~33 times across `DsCard`, `PageHeader`,
  `InfoRow`, `TextField`, and others) compiled to no CSS at all — text fell back to inherited/
  default color, most visible as unreadable text and card borders blending into the page in dark
  mode. Fixed by adding the 5 names to the `text` color group.

## [2.7.0] - 2026-09-08

### Added

- `app-window` and `globe` icons added to the shared registry.

### Changed

- `HomeView.vue` and `SettingsView.vue` rebuilt on the new design system components
  (`PageHeader`/`MetricCard`/`DsCard`/`IconButton`/`InfoRow`/`TextField`/`DsToggle`/`DsButton`),
  completing the pass over all 13 Dash views.
- `LoginView.vue`, `ForgotPasswordView.vue`, and `ResetPasswordView.vue` rebuilt on
  `DsCard`/`TextField`/`DsButton`/`DsPill`, completing the pass over all 3 Auth views.
- `Info/ScreenView.vue`: converted ~40 Tailwind v4 arbitrary CSS-var classes
  (`bg-(--background-200)`) to the equivalent mapped theme classes (`bg-background-200`) for
  consistency with the rest of the app.

### Fixed

- `DsPagination` had hardcoded English text ("Page X of Y") and no ARIA labels on its prev/next
  buttons, silently dropping i18n support introduced by the design-system component library.
  Verified with `node check.js`: 0 missing i18n keys across en/es/gl both before and after.

### Removed

- `views/Others/Template.vue`, a dead scaffold referencing an undefined `FullCalendar` component
  with zero references anywhere in the codebase.

## [2.6.4] - 2026-09-08

### Added

- `upload-cloud`, `map`, `palette`, `undo-2`, and `timer` icons added to the shared registry.

### Changed

- `SpacesFormView.vue`, `CategoriesFormView.vue`, `EventsFormView.vue`, and `BookingFormView.vue`
  rebuilt on `PageHeader`/`DsCard`/`InfoRow`/`TextField`/`SelectMenu`/`DsButton`/`DsModal`,
  completing the pass over all 6 Dash form views. The multi-select category-spaces picker and the
  recurrence day/time pickers in `BookingFormView` kept their existing Headless UI / native-input
  logic (no design-system primitive covers multi-select or date/time inputs yet) but were restyled
  onto the new tokens.

## [2.6.3] - 2026-09-08

### Added

- `DsButton` gained a `state` prop (`default`/`processing`/`success`/`error`) covering the
  4-state submit-button pattern shared by every Dash form view, plus several icons to the shared
  registry (`loader-2`, `shield-check`, `shield-alert`, `info`, `save`, `palette`, `undo-2`).

### Changed

- `UserFormView.vue` and `UserConfigView.vue` rebuilt on `PageHeader`/`DsCard`/`InfoRow`/
  `TextField`/`SelectMenu`/`DsButton`, replacing their hand-rolled preview panels, Headless UI
  `Listbox` usage, and inline validation-icon markup.

## [2.6.2] - 2026-09-08

### Changed

- `CategoriesTableView.vue`, `SpacesTableView.vue`, and `EventsTableView.vue` rebuilt on the new
  design system components (`PageHeader`/`MetricCard`/`DsCard`/`FilterBar`/`DataTable`/`DsPill`/
  `DsPagination`), completing the pass over all five Dash table views started in 2.6.1.

## [2.6.1] - 2026-09-08

### Changed

- `SideBar.vue`, `Toasts.vue`, `Modals.vue` ported onto the new design system components
  (`resolveIcon`, `DsToast`, `DsModal`/`InfoRow`). `Modals.vue`'s inline SVG icons and duplicated
  `bookingDetails` layout replaced with `InfoRow`; toast auto-dismiss timing moved from
  `toastStore` into the UI so the exit animation plays before removal.
- `UserTableView.vue` and `BookingsTableView.vue` rebuilt on `PageHeader`/`MetricCard`/`DsCard`/
  `FilterBar`/`DataTable`/`DsPill`/`DsPagination`, removing the per-view hand-rolled table,
  sort-icon render function, and pagination markup.

## [2.6.0] - 2026-09-08

### Added

- New admin design system tokens: `warning` color ramp, semantic alias layer (`--surface-*`,
  `--border-*`, `--text-heading/title/body/label/muted`), radii/shadow/motion CSS variables, and
  K2D/Lexend/Google Sans Code font loading.
- New shared Vue component library under `client/src/components/{core,forms,navigation,data,feedback}/`:
  `DsButton`, `IconButton`, `DsCard`, `MetricCard`, `DsPill`, `StatusDot`, `DsSkeleton`,
  `EntityIcon`, `MorphIcon`, `TextField`, `SelectMenu`, `DsToggle`, `SearchField`, `DropdownMenu`,
  `DsPagination`, `DataTable`, `FilterBar`, `InfoRow`, `PageHeader`, `EmptyState`, `DsModal`,
  `DsToast`, plus a shared `icons.js` Lucide icon registry.

### Changed

- `NavBar.vue`'s locale and user dropdown menus now use the new `DropdownMenu` component.

## [2.5.1] - 2026-09-06

### Fixed

- Saving the SMTP password from the admin Settings page threw a `TypeError` and never saved: a
  Pinia setup-store gotcha (`configStore.configs` is already unwrapped when accessed from outside
  the store, so `.configs.value` was reaching for `.value` on the unwrapped object).
- The Settings page's "Current settings" preview panel was missing the SMTP username and secure
  connection fields.

### Changed

- Clarified the "Secure connection (TLS)" hint text: it's only for port 465 (implicit TLS) and
  should stay off for port 587, where STARTTLS is negotiated automatically.
- Dropped the SMTP password and from-address cards from the "Current settings" preview (password
  is write-only and shouldn't be summarized there; from-address was redundant with the edit form).

[2.5.1]: https://github.com/AlexDeveloperUwU/liberteis/releases/tag/v2.5.1

## [2.5.0] - 2026-09-04

### Added

- Self-service password reset: a "Forgot your password?" link on the login page leads to
  `/auth/forgotPassword`, which emails a single-use, one-hour reset link (via the mailer added in
  2.4.0) to `/auth/resetPassword/:token`. A successful reset invalidates every other active session
  on the account and requires logging in again.
- "Log out other sessions" option (on by default) when changing a password from the profile page or
  the admin user form, using the same session-invalidation mechanism as the reset flow.

[2.5.0]: https://github.com/AlexDeveloperUwU/liberteis/releases/tag/v2.5.0

## [2.4.0] - 2026-09-04

### Added

- Transactional mailer infrastructure: a generic SMTP mailer (`nodemailer`) with a
  `{{token}}`-based templating engine and ready-to-use user-creation, password-reset,
  and account-change email templates in `en`/`es`/`gl`. Provider is swapped by editing
  the SMTP settings, no code changes needed. Not yet wired into any app flow.
- Mail settings (SMTP host:port, secure connection, username, password, from address)
  in the admin Settings page, alongside the existing app name/domain/favicon settings.
  The SMTP username and password are hidden from non-admins and never returned by the
  API once saved; the password is encrypted at rest.

[2.4.0]: https://github.com/AlexDeveloperUwU/liberteis/releases/tag/v2.4.0

## [2.3.0] - 2026-08-29

### Added

- Accessibility labels: `aria-label`s on the navbar sidebar-toggle button and the three calendar
  toolbar buttons (previous month, next month, toggle view), with the new
  `toggleSidebar` / `previousMonth` / `nextMonth` / `toggleView` translations in `en`/`es`/`gl`.
- `robots.txt` and an `llms.txt` describing the site for crawlers and LLMs.
- `<meta name="description">` in `index.html`.

### Changed

- "Enable weekends" is now the last setting in the admin settings form and its live preview card.
- Removed the unused `izitoast` dependency.
- Replaced the logo asset with a lighter version.

### Fixed

- The user theme is persisted again. The v2.2.0 `updateUser` field whitelist dropped `theme`, so
  theme changes were never saved to the database and the preferences selector kept showing the
  stale value. `theme` is now in the whitelist (the column already existed).
- Non-admin users can update their own profile again (name, email, language, theme, password),
  a capability unintentionally removed when `PUT /api/users` was made admin-only in v2.2.0.
  Users may still only edit themselves and cannot change their own role; updating other users
  still requires an admin.

[2.3.0]: https://github.com/AlexDeveloperUwU/liberteis/releases/tag/v2.3.0

## [2.2.1] - 2026-08-26

### Security

- Bumped `axios`, `brace-expansion`, `form-data`, `js-yaml`, `nanoid`, `postcss`, `sharp`, and
  `shell-quote` to patched versions, resolving 20 open Dependabot alerts (9 axios CVEs including
  prototype pollution and proxy/`maxBodyLength` bypasses, a `sharp`/libvips vulnerability chain,
  and DoS/path-traversal issues in the remaining packages).

## [2.2.0] - 2026-08-26

### Added

- Backend authorization middleware (`requireAuth`, `requireRole`) mirroring the frontend's
  `normalUser < managerUser < adminUser` hierarchy, plus a `forbidden` error and a
  `tooManyRequests` (429) error, translated in `en`/`es`/`gl`.
- Fixed-window rate limiting (10 attempts / 15 min per IP) on `POST /api/auth/login`.
- Content-Security-Policy header via `helmet.contentSecurityPolicy`.

### Changed

- **Users**: create/update/toggle now require an admin session; listing/count/`emailCheck`
  require manager or admin. `updateUser` whitelists editable fields (`name`, `email`, `type`,
  `lang`) instead of writing the raw request body, closing a role/privilege-escalation path.
- **Bookings/Events**: all write endpoints now require an authenticated session. A `normalUser`
  may only modify their own bookings/events; managers and admins may modify any. Ownership
  fields (`bookedBy`, `createdBy`) are set server-side and can no longer be spoofed via the
  request body. Fixed a bug where the ownership check read a non-existent `req._reqUser.role`
  field instead of `.type`, which had silently disabled it.
- **Categories/Spaces**: write endpoints now require a manager or admin session.
- Session is regenerated on login to prevent session fixation.
- Request body size capped at 1 MB.

### Fixed

- Logout now clears the correct session cookie name (`session_cookie`, previously
  `session_id`).
- `deleteEventImage` now refuses to delete files outside the uploads directory.
- Password comparison uses a constant-time check instead of `===`.
- `AES-256-CBC` (unauthenticated) replaced with `AES-256-GCM` in the unused `encryptData`/
  `decryptData` helpers.
- The generated session/encryption secret key file is now written with `0600` permissions.

[2.2.0]: https://github.com/AlexDeveloperUwU/liberteis/releases/tag/v2.2.0

## [2.1.0] - 2026-08-26

### Added

- **Admin settings view** (`/dash/settings`, admin-only) for editing app-wide configuration
  (`appName`, `domain`, `enableWeekends`) in the existing dashboard style, with a live preview
  card and dirty-check gated saving.
- **Customizable favicon**: a new `favicon` config key lets admins set the browser-tab icon by
  URL; it is applied at app boot and updates live when changed. Falls back to the bundled icon
  when empty.
- Sidebar entry and route for the settings view, gated to `adminUser`.
- New locale files (`pages/dash/settings.json`) for `en`, `es`, and `gl`.

### Changed

- Config write endpoints (`POST`/`PUT`/`DELETE /api/config`) now require an authenticated admin
  session via a new `requireAdmin` middleware; `GET /api/config` remains public. The middleware
  returns `401` when there is no session and `403` when the user is authenticated but not an admin.
- The frontend now logs out and redirects to login on a `401` response (via a global axios
  interceptor), so a stale/expired backend session no longer leaves the UI in a falsely
  logged-in state.

### Fixed

- Config create/update/delete no longer return the raw database result (which contained a
  `BigInt`), fixing a `500 "Do not know how to serialize a BigInt"` error on config writes.

[2.1.0]: https://github.com/AlexDeveloperUwU/liberteis/releases/tag/v2.1.0
