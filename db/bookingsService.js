import * as dbc from "./dbController.js";
import * as id from "../utils/idGen.js";
import { logger } from "../utils/logger.js";
import ErrorManager from "../errors/errorManager.js";
import crypto from "crypto";

let bookingLock = Promise.resolve();

/**
 * Serializes booking writes so the availability check and the insert can't interleave across concurrent requests.
 * ponytail: in-process only; use a DB-level lock if the app ever runs as more than one instance.
 * @param {() => Promise<object>} task - The booking operation to run.
 * @returns {Promise<object>} The task's result.
 */
function withBookingLock(task) {
  const run = bookingLock.then(task, task);
  bookingLock = run.catch(() => {});
  return run;
}

/**
 * Parses a booking date into a UTC instant. Strings with an offset or `Z` are taken as sent; strings without one
 * ("2027-03-10 10:00:00", "2027-03-10") are taken as UTC. Clients should send `Date.toISOString()`.
 * @param {string} value - The raw date.
 * @returns {Date|null} The instant, or null when the date is invalid or outside the DATETIME range.
 */
function normalizeBookingDate(value) {
  const raw = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value;
  const hasOffset = /(Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const date = new Date(hasOffset ? raw : `${raw.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 1970 || date.getUTCFullYear() > 9999) return null;
  return date;
}

const zoneFormatters = new Map();
const MAX_ZONE_FORMATTERS = 50;

/**
 * Gets the formatter used to find a timezone's offset. Creating one is slow, and a recurring booking needs it for
 * every date.
 * @param {string} timeZone - IANA timezone name.
 * @returns {Intl.DateTimeFormat}
 * @throws {RangeError} If the timezone isn't valid.
 */
function getZoneFormatter(timeZone) {
  let formatter = zoneFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    // The names come from requests, so the cache is kept small.
    if (zoneFormatters.size >= MAX_ZONE_FORMATTERS) zoneFormatters.clear();
    zoneFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * Whether `timeZone` is a valid IANA timezone name.
 * @param {string} timeZone
 * @returns {boolean}
 */
function isValidTimeZone(timeZone) {
  try {
    getZoneFormatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/**
 * Converts a wall-clock time in an IANA timezone to the UTC instant it denotes (DST-aware).
 * @param {number} year
 * @param {number} month - 0-based.
 * @param {number} day
 * @param {number} hours
 * @param {number} minutes
 * @param {string} timeZone - IANA timezone name.
 * @returns {Date}
 */
function zonedTimeToUtc(year, month, day, hours, minutes, timeZone) {
  const formatter = getZoneFormatter(timeZone);
  const offsetAt = (ts) => {
    const p = Object.fromEntries(formatter.formatToParts(ts).map((part) => [part.type, Number(part.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ts;
  };
  const wall = Date.UTC(year, month, day, hours, minutes);
  return new Date(wall - offsetAt(wall - offsetAt(wall)));
}

/**
 * Adds a booking to the database.
 * Supports single booking and recurring bookings.
 * @param {object} booking - The booking object to add.
 * @returns {Promise<object>} The result of the operation or an error message.
 */
export const addBooking = (booking) => withBookingLock(() => addBookingUnlocked(booking));

async function addBookingUnlocked(booking) {
  if (!booking) {
    return ErrorManager.returnError("invalidParameters");
  }

  const spaceValidation = await validateSpaceForEvent(booking.eventId, booking.space);
  if (!spaceValidation.success) {
    return spaceValidation;
  }
  booking.eventId = spaceValidation.data.eventId;

  let bookingsToSave = [];
  let groupId = null;

  if (booking.recurrence) {
    if (!booking.recurrence.startDate || !booking.recurrence.endDate) {
      return ErrorManager.returnError("invalidParameters", "Recurrence missing start or end date");
    }

    groupId = crypto.randomUUID();
    const timeZone = booking.recurrence.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const dateParts = (value) => /^(\d{4})-(\d{2})-(\d{2})/.exec(value)?.slice(1).map(Number);
    const start = dateParts(booking.recurrence.startDate);
    const end = dateParts(booking.recurrence.endDate);
    if (!isValidTimeZone(timeZone) || !start || !end) {
      return ErrorManager.returnError("invalidParameters", "Invalid recurrence dates or timezone");
    }
    const startDay = Date.UTC(start[0], start[1] - 1, start[2]);
    const endDay = Date.UTC(end[0], end[1] - 1, end[2]);
    const daysConfig = booking.recurrence.days || [];

    if (!(endDay - startDay <= 366 * 24 * 60 * 60 * 1000)) {
      return ErrorManager.returnError("invalidParameters", "Recurrence range too long or invalid");
    }

    for (let dayMs = startDay; dayMs <= endDay; dayMs += 24 * 60 * 60 * 1000) {
      const day = new Date(dayMs);
      const dayConfig = daysConfig.find((d) => parseInt(d.day) === day.getUTCDay());

      if (dayConfig && dayConfig.time) {
        const [hours, minutes] = dayConfig.time.split(":").map(Number);
        const newBooking = {
          eventId: booking.eventId,
          space: booking.space,
          info: booking.info,
          bookedBy: booking.bookedBy,
          bookingDate: zonedTimeToUtc(
            day.getUTCFullYear(),
            day.getUTCMonth(),
            day.getUTCDate(),
            hours,
            minutes,
            timeZone,
          ),
          deleted: false,
          groupId: groupId,
        };
        bookingsToSave.push(newBooking);
      }
    }

    if (bookingsToSave.length === 0) {
      return ErrorManager.returnError("invalidParameters", "No bookings generated from recurrence pattern");
    }

    const ids = await id.generateIds("booking", bookingsToSave.length);
    bookingsToSave.forEach((newBooking, index) => {
      newBooking.id = ids[index];
    });
  } else {
    if (!booking.bookingDate) {
      return ErrorManager.returnError("invalidParameters", "Missing booking date");
    }
    const normalizedDate = normalizeBookingDate(booking.bookingDate);
    if (!normalizedDate) {
      return ErrorManager.returnError("invalidParameters", "Invalid booking date");
    }
    booking.bookingDate = normalizedDate;
    booking.id = await id.generateId("booking");
    booking.deleted = false;
    bookingsToSave.push(booking);
  }

  if (bookingsToSave.some((b) => new Date(b.bookingDate) < new Date())) {
    return ErrorManager.returnError("bookingInPast");
  }

  const availability = await checkSlotsAvailability(
    bookingsToSave.map(({ space, bookingDate, eventId }) => ({ space, bookingDate, eventId })),
  );
  if (!availability.success) {
    return availability;
  }

  try {
    await dbc.dbSaveData("bookings", bookingsToSave);
    return ErrorManager.returnSuccess(201, "Booking(s) created successfully", {
      code: 201,
      count: bookingsToSave.length,
    });
  } catch (error) {
    logger.error(`Error saving booking to the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Updates a booking in the database.
 * Can update a single booking or a group of bookings (metadata only).
 * @param {string} id - The ID of the booking to update.
 * @param {object} booking - The updated booking object.
 * @param {string} [scope='single'] - 'single' or 'group'.
 * @returns {Promise<object>} The result of the operation or an error message.
 */
export const updateBooking = (id, booking, scope = "single") =>
  withBookingLock(() => updateBookingUnlocked(id, booking, scope));

async function updateBookingUnlocked(id, booking, scope) {
  if (!id || !booking) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const existingBookingResult = await getBooking(id, true);
    if (!existingBookingResult.success) {
      return ErrorManager.returnError("bookingNotFound");
    }
    const existingBooking = existingBookingResult.data;

    if (booking.bookingDate) {
      booking.bookingDate = normalizeBookingDate(booking.bookingDate);
      if (!booking.bookingDate) {
        return ErrorManager.returnError("invalidParameters", "Invalid booking date");
      }
      const movedDate = new Date(booking.bookingDate).getTime() !== new Date(existingBooking.bookingDate).getTime();
      if (movedDate && new Date(booking.bookingDate) < new Date()) {
        return ErrorManager.returnError("bookingInPast");
      }
    }

    const eventId = booking.eventId || existingBooking.eventId;
    const space = booking.space || existingBooking.space;

    if (booking.eventId || booking.space) {
      const spaceValidation = await validateSpaceForEvent(eventId, space);
      if (!spaceValidation.success) {
        return spaceValidation;
      }
      if (booking.eventId) booking.eventId = spaceValidation.data.eventId;
    }

    if (scope === "group" && existingBooking.groupId) {
      const fieldsToUpdate = {};
      if (booking.eventId) fieldsToUpdate.eventId = booking.eventId;
      if (booking.space) fieldsToUpdate.space = booking.space;
      if (booking.info !== undefined) fieldsToUpdate.info = booking.info;
      if (booking.bookedBy) fieldsToUpdate.bookedBy = booking.bookedBy;

      if (Object.keys(fieldsToUpdate).length === 0) {
        return ErrorManager.returnSuccess(200, "No fields to update");
      }

      if (booking.space || booking.eventId) {
        const groupBookings = await dbc.dbGetWhere("bookings", [
          { field: "groupId", operator: "=", value: existingBooking.groupId },
          { field: "deleted", operator: "=", value: false },
        ]);

        const availability = await checkSlotsAvailability(
          groupBookings.map(({ id, bookingDate }) => ({ space, bookingDate, eventId, excludeBookingId: id })),
        );
        if (!availability.success) {
          return availability;
        }
      }

      await dbc.dbUpdateWhere(
        "bookings",
        [{ field: "groupId", operator: "=", value: existingBooking.groupId }],
        fieldsToUpdate,
      );
      return ErrorManager.returnSuccess(200, "Booking group updated successfully", { code: 200 });
    } else {
      if (booking.bookingDate || booking.space || booking.eventId) {
        const bookingDate = booking.bookingDate || existingBooking.bookingDate;
        const availability = await checkSpaceAvailability(space, bookingDate, eventId, existingBooking.id);
        if (!availability.success) {
          return availability;
        }
      }

      await dbc.dbUpdateData("bookings", id, booking);
      return ErrorManager.returnSuccess(200, "Booking updated successfully", { code: 200 });
    }
  } catch (error) {
    logger.error(`Error updating booking in the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Toggles the status of a booking (enabled/disabled).
 * @param {string} id - The ID of the booking to change status.
 * @param {string} [scope='single'] - 'single' or 'group'.
 * @returns {Promise<object>} The result of the operation or an error message.
 */
export const changeBookingStatus = (id, scope = "single") =>
  withBookingLock(() => changeBookingStatusUnlocked(id, scope));

async function changeBookingStatusUnlocked(id, scope) {
  if (!id) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const existingBookingResult = await getBooking(id, true);
    if (!existingBookingResult.success) {
      return ErrorManager.returnError("bookingNotFound");
    }
    const existingBooking = existingBookingResult.data;
    const newStatus = !existingBooking.deleted;
    const isGroup = scope === "group" && existingBooking.groupId;

    if (!newStatus) {
      const toRestore = isGroup
        ? await dbc.dbGetWhere("bookings", [{ field: "groupId", operator: "=", value: existingBooking.groupId }])
        : [existingBooking];
      const availability = await checkSlotsAvailability(
        toRestore
          .filter((b) => b.deleted)
          .map(({ id, space, bookingDate, eventId }) => ({ space, bookingDate, eventId, excludeBookingId: id })),
      );
      if (!availability.success) {
        return availability;
      }
    }

    if (isGroup) {
      await dbc.dbUpdateWhere("bookings", [{ field: "groupId", operator: "=", value: existingBooking.groupId }], {
        deleted: newStatus,
      });
    } else {
      await dbc.dbUpdateData("bookings", id, { deleted: newStatus });
    }

    return ErrorManager.returnSuccess(200, "Booking status changed successfully", { code: 200 });
  } catch (error) {
    logger.error(`Error changing booking status in the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Deletes a booking or group of bookings permanently or logically.
 * For this app, we use logical delete (toggle status), but providing DELETE method as requested.
 * @param {string} id
 * @param {string} scope
 */
export async function deleteBooking(id, scope = "single") {
  if (!id) {
    return ErrorManager.returnError("invalidParameters");
  }
  try {
    const existingBookingResult = await getBooking(id, true);
    if (!existingBookingResult.success) {
      return ErrorManager.returnError("bookingNotFound");
    }
    const existingBooking = existingBookingResult.data;

    if (scope === "group" && existingBooking.groupId) {
      await dbc.dbUpdateWhere("bookings", [{ field: "groupId", operator: "=", value: existingBooking.groupId }], {
        deleted: true,
      });
    } else {
      await dbc.dbUpdateData("bookings", id, { deleted: true });
    }
    return ErrorManager.returnSuccess(200, "Booking deleted successfully", { code: 200 });
  } catch (error) {
    logger.error(`Error deleting booking: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Enables a booking in the database.
 * @param {string} id - The ID of the booking to enable.
 * @returns {Promise<object>} The result of the operation or an error message.
 */
export async function enableBooking(id) {
  if (!id) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    await dbc.dbUpdateData("bookings", id, { deleted: false });
    return ErrorManager.returnSuccess(200, "Booking enabled successfully", { code: 200 });
  } catch (error) {
    logger.error(`Error enabling booking in the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Disables a booking in the database.
 * @param {string} id - The ID of the booking to disable.
 * @returns {Promise<object>} The result of the operation or an error message.
 */
export async function disableBooking(id) {
  if (!id) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    await dbc.dbUpdateData("bookings", id, { deleted: true });
    return ErrorManager.returnSuccess(200, "Booking disabled successfully", { code: 200 });
  } catch (error) {
    logger.error(`Error disabling booking in the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Retrieves a booking from the database.
 * @param {string} id - The ID of the booking to retrieve.
 * @param {boolean} [includeInactive=false] - Whether to include inactive bookings.
 * @returns {Promise<object>} The booking object or an error message.
 */
export async function getBooking(id, includeInactive = false) {
  if (!id) {
    return ErrorManager.returnError("invalidParameters");
  }

  let result;

  try {
    switch (includeInactive) {
      case true:
        result = await dbc.dbGetOne("bookings", id);
        break;
      case false:
        result = await dbc.dbGetWhere("bookings", [
          { field: "id", operator: "=", value: id },
          { field: "deleted", operator: "=", value: false },
        ]);
        break;
      default:
        return ErrorManager.returnError("invalidParameters");
    }

    if (result.length === 0) {
      return ErrorManager.returnError("bookingNotFound");
    }

    return ErrorManager.returnSuccess(200, "Booking retrieved successfully", result[0]);
  } catch (error) {
    logger.error(`Error retrieving booking from the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Retrieves a booking by event ID and date.
 * @param {string} eventId - The event ID associated with the booking.
 * @param {string} bookingDate - The date of the booking.
 * @param {boolean} [includeInactive=false] - Whether to include inactive bookings.
 * @returns {Promise<object>} The booking object or an error message.
 */
export async function getBookingByEventAndDate(eventId, bookingDate, includeInactive = false) {
  if (!eventId || !bookingDate) {
    return ErrorManager.returnError("invalidParameters");
  }

  let result;

  try {
    switch (includeInactive) {
      case true:
        result = await dbc.dbGetWhere("bookings", [
          { field: "eventId", operator: "=", value: eventId },
          { field: "bookingDate", operator: "=", value: bookingDate },
        ]);
        break;
      case false:
        result = await dbc.dbGetWhere("bookings", [
          { field: "eventId", operator: "=", value: eventId },
          { field: "bookingDate", operator: "=", value: bookingDate },
          { field: "deleted", operator: "=", value: false },
        ]);
        break;
      default:
        return ErrorManager.returnError("invalidParameters");
    }

    if (result.length === 0) {
      return ErrorManager.returnError("bookingNotFound");
    }

    return ErrorManager.returnSuccess(200, "Booking retrieved successfully", result[0]);
  } catch (error) {
    logger.error(`Error retrieving booking by event and date from the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Retrieves bookings from the database based on their status and optional filters.
 * @param {string} [status="active"] - The status of bookings to retrieve ("all", "active", "inactive").
 * @param {string} [userId=null] - Optional user ID to filter bookings by specific user.
 * @param {object} [filters={}] - Optional filters: { startMonth, endMonth, startDate, endDate }
 * @returns {Promise<object[]>} An array of bookings or an error message.
 */
/**
 * Helper: builds the query conditions for bookings based on status, user and filters.
 * @param {string} status - ("all", "active", "inactive").
 * @param {string|null} userId - Optional user ID to filter by.
 * @param {object} filters - Optional filters: { startMonth, endMonth, startDate, endDate }.
 * @returns {object|null} { conditions } or null if the status is invalid.
 */
function buildBookingConditions(status, userId, filters) {
  let conditions = [];

  switch (status) {
    case "all":
      if (userId) {
        conditions = [{ field: "bookedBy", operator: "=", value: userId }];
      }
      break;
    case "active":
      conditions = [{ field: "deleted", operator: "=", value: false }];
      if (userId) {
        conditions.push({ field: "bookedBy", operator: "=", value: userId });
      }
      break;
    case "inactive":
      conditions = [{ field: "deleted", operator: "=", value: true }];
      if (userId) {
        conditions.push({ field: "bookedBy", operator: "=", value: userId });
      }
      break;
    default:
      return null;
  }

  if (filters.startDate) {
    conditions.push({ field: "bookingDate", operator: ">=", value: new Date(filters.startDate) });
  }
  if (filters.endDate) {
    conditions.push({ field: "bookingDate", operator: "<=", value: new Date(filters.endDate) });
  }

  const monthPattern = /^(0?[1-9]|1[0-2])\/\d{2}$/;
  if ([filters.startMonth, filters.endMonth].some((m) => m && !monthPattern.test(m))) {
    return null;
  }

  if (!filters.startDate && !filters.endDate && (filters.startMonth || filters.endMonth)) {
    const timeZone = filters.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!isValidTimeZone(timeZone)) {
      return null;
    }
    const monthStart = (value, monthOffset) => {
      const [month, year] = value.split("/").map(Number);
      return zonedTimeToUtc(2000 + year, month - 1 + monthOffset, 1, 0, 0, timeZone);
    };
    if (filters.startMonth) {
      conditions.push({ field: "bookingDate", operator: ">=", value: monthStart(filters.startMonth, 0) });
    }
    if (filters.endMonth) {
      conditions.push({ field: "bookingDate", operator: "<", value: monthStart(filters.endMonth, 1) });
    }
  }

  return { conditions };
}

export async function getBookings(status = "active", userId = null, filters = {}) {
  let result;

  try {
    const built = buildBookingConditions(status, userId, filters);
    if (!built) {
      return ErrorManager.returnError("invalidParameters");
    }

    result = await dbc.dbGetList("bookings", built.conditions);

    if (result.length === 0) {
      return ErrorManager.returnSuccess(200, "No bookings found", []);
    }

    return ErrorManager.returnSuccess(200, "Bookings retrieved successfully", result);
  } catch (error) {
    logger.error(`Error retrieving bookings from the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Gets bookings together with the display data of their event, space, user and category
 * in a constant number of queries (1 for bookings + 1 per related table), instead of the
 * frontend doing per-booking requests. Also includes the booking metrics summary.
 * @param {string} [status="active"] - The status of bookings to retrieve ("all", "active", "inactive").
 * @param {string|null} [userId=null] - Optional user ID to filter bookings by specific user.
 * @param {object} [filters={}] - Optional filters: { startMonth, endMonth, startDate, endDate }.
 * @returns {Promise<object>} { bookings: [...enriched], metrics: { total, done, todo } }.
 *   The metrics are intentionally unwindowed: they reflect all active bookings regardless of the
 *   startMonth/endMonth filters applied to `bookings` above, not derived from the (windowed) rows.
 */
export async function getBookingsJoined(status = "active", userId = null, filters = {}) {
  try {
    const built = buildBookingConditions(status, userId, filters);
    if (!built) {
      return ErrorManager.returnError("invalidParameters");
    }

    // The metrics count every booking, not only the ones returned, so they are counted at the same time.
    const metricsRequest = getBookingsCount(userId, null);

    const bookingRows = await dbc.dbGetList("bookings", built.conditions);

    const activeBookings = bookingRows.filter((b) => !b.deleted && b.isActive !== false);

    const eventIds = [...new Set(activeBookings.map((b) => b.eventId).filter(Boolean))];
    const spaceIds = [...new Set(activeBookings.map((b) => b.space).filter(Boolean))];
    const userIds = [...new Set(activeBookings.map((b) => b.bookedBy).filter(Boolean))];

    const byId = (rows) => new Map(rows.map((row) => [row.id, row]));
    const inQuery = (field, ids) => [{ field, operator: "in", value: ids }];

    const [eventRows, spaceRows, userRows] = await Promise.all([
      eventIds.length ? dbc.dbGetWhere("events", inQuery("id", eventIds)) : Promise.resolve([]),
      spaceIds.length ? dbc.dbGetWhere("spaces", inQuery("id", spaceIds)) : Promise.resolve([]),
      userIds.length ? dbc.dbGetWhere("users", inQuery("id", userIds)) : Promise.resolve([]),
    ]);

    const categoryIds = [...new Set(eventRows.map((e) => e.category).filter(Boolean))];
    const categoryRows = categoryIds.length ? await dbc.dbGetWhere("categories", inQuery("id", categoryIds)) : [];

    const eventsById = byId(eventRows);
    const spacesById = byId(spaceRows);
    const usersById = byId(userRows);
    const categoriesById = byId(categoryRows);

    const bookings = activeBookings.map((booking) => {
      const event = eventsById.get(booking.eventId);
      const space = spacesById.get(booking.space);
      const user = usersById.get(booking.bookedBy);
      const category = event ? categoriesById.get(event.category) : null;

      return {
        ...booking,
        eventTitle: event?.title ?? "",
        eventInfo: event?.info ?? "",
        eventCoverUrl: event?.coverUrl ?? "",
        eventDuration: event?.duration ?? null,
        spaceName: space?.name ?? "",
        bookedByName: user?.name ?? "",
        categoryName: category?.name ?? "",
      };
    });

    const metricsResult = await metricsRequest;
    const metrics = metricsResult.success ? metricsResult.data : { total: 0, done: 0, todo: 0 };

    return ErrorManager.returnSuccess(200, "Bookings with details retrieved successfully", {
      bookings,
      metrics,
    });
  } catch (error) {
    logger.error(`Error retrieving joined bookings from the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Gets bookings filtered by event ID.
 * @param {string} eventId - ID of the event to filter by.
 * @param {boolean} [includeInactive=false] - Whether to include inactive bookings.
 * @returns {Promise<object>} Found bookings or error message.
 */
export async function getBookingsByEvent(eventId, includeInactive = false) {
  if (!eventId) {
    return ErrorManager.returnError("invalidParameters");
  }

  let result;

  try {
    switch (includeInactive) {
      case true:
        result = await dbc.dbGetWhere("bookings", [{ field: "eventId", operator: "=", value: eventId }]);
        break;
      case false:
        result = await dbc.dbGetWhere("bookings", [
          { field: "eventId", operator: "=", value: eventId },
          { field: "deleted", operator: "=", value: false },
        ]);
        break;
      default:
        return ErrorManager.returnError("invalidParameters");
    }

    if (result.length === 0) {
      return ErrorManager.returnSuccess(200, "No bookings found", []);
    }

    return ErrorManager.returnSuccess(200, "Bookings retrieved successfully", result);
  } catch (error) {
    logger.error(`Error retrieving bookings by event from the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Gets bookings filtered by user ID.
 * @param {string} userId - ID of the user to filter by.
 * @param {boolean} [includeInactive=false] - Whether to include inactive bookings.
 * @returns {Promise<object>} Found bookings or error message.
 */
export async function getBookingsByUser(userId, includeInactive = false) {
  if (!userId) {
    return ErrorManager.returnError("invalidParameters");
  }

  let result;

  try {
    switch (includeInactive) {
      case true:
        result = await dbc.dbGetWhere("bookings", [{ field: "bookedBy", operator: "=", value: userId }]);
        break;
      case false:
        result = await dbc.dbGetWhere("bookings", [
          { field: "bookedBy", operator: "=", value: userId },
          { field: "deleted", operator: "=", value: false },
        ]);
        break;
      default:
        return ErrorManager.returnError("invalidParameters");
    }

    if (result.length === 0) {
      return ErrorManager.returnSuccess(200, "No bookings found", []);
    }

    return ErrorManager.returnSuccess(200, "Bookings retrieved successfully", result);
  } catch (error) {
    logger.error(`Error retrieving bookings by user from the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Gets the status of a booking from the database.
 * @param {string} id - ID of the booking to check.
 * @returns {Promise<boolean>} True if booking is deleted, false if active.
 */
export async function getBookingStatus(id) {
  if (!id) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const booking = await getBooking(id, true);
    if (booking.success === false) {
      return false;
    }
    return booking.data.deleted;
  } catch (error) {
    logger.error(`Error checking booking status in the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Checks the status of a booking.
 * @param {string} id - The ID of the booking to check.
 * @returns {Promise<boolean>} The status of the booking (true if deleted, false otherwise).
 */
export async function checkBookingStatus(id) {
  if (!id) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const result = await dbc.dbGetOne("bookings", id);
    return result[0]?.deleted || false;
  } catch (error) {
    logger.error(`Error checking booking status in the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Validates that a space belongs to the same category as the event.
 * @param {string} eventId - The ID of the event.
 * @param {string} spaceId - The ID of the space.
 * @returns {Promise<object>} Validation result.
 */
export async function validateSpaceForEvent(eventId, spaceId) {
  try {
    const eventResult = await dbc.dbGetOne("events", eventId);
    if (eventResult.length === 0) {
      return ErrorManager.returnError("eventNotFound");
    }
    const event = eventResult[0];
    if (event.deleted) {
      return ErrorManager.returnError("eventNotFound");
    }

    const spaceResult = await dbc.dbGetOne("spaces", spaceId);
    if (spaceResult.length === 0 || spaceResult[0].deleted) {
      return ErrorManager.returnError("spaceNotFound");
    }

    const categoryResult = await dbc.dbGetOne("categories", event.category);
    if (categoryResult.length === 0) {
      return ErrorManager.returnError("categoryNotFound");
    }
    const category = categoryResult[0];

    let categorySpaces;
    try {
      categorySpaces = typeof category.spaces === "string" ? JSON.parse(category.spaces) : category.spaces;
    } catch (error) {
      logger.error(`Error parsing category spaces: ${error.message}`);
      return ErrorManager.returnError("invalidCategoryData");
    }

    if (!categorySpaces || !categorySpaces.includes(spaceId)) {
      return ErrorManager.returnError("spaceNotInCategory");
    }

    return ErrorManager.returnSuccess(200, "Space validation successful", { valid: true, eventId: event.id });
  } catch (error) {
    logger.error(`Error validating space for event: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Checks if a space is available for booking at a specific date and time.
 * @param {string} spaceId - The ID of the space.
 * @param {string} bookingDate - The date and time for the booking.
 * @param {string} eventId - The ID of the event.
 * @param {string} [excludeBookingId] - ID of booking to exclude from check (for updates).
 * @returns {Promise<object>} Availability result.
 */
export async function checkSpaceAvailability(spaceId, bookingDate, eventId, excludeBookingId = null) {
  return checkSlotsAvailability([{ space: spaceId, bookingDate, eventId, excludeBookingId }]);
}

/**
 * Checks that every slot is free, reading the existing bookings of each space once for all its slots.
 * @param {{space: string, bookingDate: string|Date, eventId: string, excludeBookingId?: string}[]} slots - Slots to
 *   check. Each may exclude one existing booking (the one being updated or restored).
 * @returns {Promise<object>} Availability result: the error of the first slot that has one.
 */
async function checkSlotsAvailability(slots) {
  try {
    const dayMs = 24 * 60 * 60 * 1000;
    const durationMs = (event) => (event.duration || 30) * 60000;

    const slotEvents = new Map();
    for (const eventId of new Set(slots.map((slot) => slot.eventId))) {
      slotEvents.set(eventId, (await dbc.dbGetOne("events", eventId))[0]);
    }

    const ranges = slots.map(({ space, bookingDate, eventId, excludeBookingId }) => {
      const event = slotEvents.get(eventId);
      const start = new Date(bookingDate).getTime();
      return { space, event, start, end: event ? start + durationMs(event) : start, excludeBookingId };
    });

    const existingBySpace = new Map();
    for (const space of new Set(ranges.map((range) => range.space))) {
      const spaceRanges = ranges.filter((range) => range.space === space);
      const from = spaceRanges.reduce((min, range) => Math.min(min, range.start), Infinity) - dayMs;
      const to = spaceRanges.reduce((max, range) => Math.max(max, range.end), -Infinity);

      const existingBookings = await dbc.dbGetWhere("bookings", [
        { field: "space", operator: "=", value: space },
        { field: "deleted", operator: "=", value: false },
        // An event lasts at most 1440 minutes, so only bookings starting within a day before can overlap.
        { field: "bookingDate", operator: ">", value: new Date(from) },
        { field: "bookingDate", operator: "<", value: new Date(to) },
      ]);

      const existingEventIds = [...new Set(existingBookings.map((booking) => booking.eventId))];
      const existingEvents = existingEventIds.length
        ? await dbc.dbGetWhere("events", { field: "id", operator: "in", value: existingEventIds })
        : [];
      // MySQL ignores the case of the IDs, and bookings may have been saved with another one than their event.
      const eventsById = new Map(existingEvents.map((event) => [event.id.toLowerCase(), event]));

      existingBySpace.set(
        space,
        existingBookings
          .filter((booking) => eventsById.has(booking.eventId.toLowerCase()))
          .map((booking) => {
            const start = booking.bookingDate.getTime();
            return { id: booking.id, start, end: start + durationMs(eventsById.get(booking.eventId.toLowerCase())) };
          }),
      );
    }

    for (const { space, event, start, end, excludeBookingId } of ranges) {
      if (!event) return ErrorManager.returnError("eventNotFound");

      const overlaps = existingBySpace
        .get(space)
        .some(
          (existing) =>
            existing.id !== excludeBookingId &&
            existing.start > start - dayMs &&
            start < existing.end &&
            end > existing.start,
        );
      if (overlaps) return ErrorManager.returnError("spaceNotAvailable");
    }

    return ErrorManager.returnSuccess(200, "Space is available", { available: true });
  } catch (error) {
    logger.error(`Error checking space availability: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Gets a count or summary of bookings.
 * @param {string|null} [userId=null] - Optional user ID to filter bookings by user.
 * @param {string|null} [type=null] - Type of bookings to retrieve ("all", "done", "pending", or null for complete summary).
 * @returns {Promise<object>} A summary object containing booking counts or filtered bookings count.
 */
export async function getBookingsCount(userId = null, type = null) {
  try {
    const currentDate = new Date().toISOString();
    const baseFilters = [{ field: "deleted", operator: "=", value: false }];
    if (userId) baseFilters.push({ field: "bookedBy", operator: "=", value: userId });

    let resultData;

    switch (type) {
      case "all": {
        const { total } = await dbc.dbCount("bookings", baseFilters);
        resultData = { total };
        break;
      }
      case "done": {
        const doneFilters = [...baseFilters, { field: "bookingDate", operator: "<", value: currentDate }];
        resultData = { done: (await dbc.dbCount("bookings", doneFilters)).total };
        break;
      }
      case "pending": {
        const pendingFilters = [...baseFilters, { field: "bookingDate", operator: ">", value: currentDate }];
        resultData = { toDo: (await dbc.dbCount("bookings", pendingFilters)).total };
        break;
      }
      case null: {
        const now = new Date();
        resultData = await dbc.dbCount("bookings", baseFilters, {
          done: { field: "bookingDate", operator: "<", value: now },
          todo: { field: "bookingDate", operator: ">", value: now },
        });
        break;
      }
      default:
        return ErrorManager.returnError("invalidBookingType");
    }

    return ErrorManager.returnSuccess(200, "Bookings summary retrieved successfully", resultData);
  } catch (error) {
    logger.error(`Error retrieving bookings summary: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}
