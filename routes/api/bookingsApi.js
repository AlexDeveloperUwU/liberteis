import { Router } from "express";
import * as bookings from "../../db/bookingsService.js";
import ErrorManager from "../../errors/errorManager.js";
import { logger } from "../../utils/logger.js";
import { requireAuth } from "../middleware/requireAdmin.js";
import {
  createBookingSchema,
  updateBookingSchema,
  idQuerySchema,
  scopeQuerySchema,
  eventIdQuerySchema,
  userIdQuerySchema,
  optionalUserIdQuerySchema,
  optionalIdQuerySchema,
  parseBody,
  parseQuery,
} from "./schemas.js";

/**
 * Express router for bookings related endpoints.
 * @type {import('express').Router}
 */
const api = Router();
export default api;

/**
 * Whether the current user may modify the given booking.
 * Managers and admins may modify any booking; a normal user only their own.
 * @param {object} req - Express request object (must have req._reqUser).
 * @param {string} id - Booking ID.
 * @returns {Promise<boolean>}
 */
async function canModifyBooking(req, id) {
  const type = req._reqUser?.type;
  if (type === "managerUser" || type === "adminUser") return true;
  const result = await bookings.getBooking(id, true);
  return result.success && result.data.bookedBy === req._reqUser?.id;
}

/**
 * @name POST /api/bookings
 * @description Creates a new booking (single or recurring)
 * @param {object} req - Express request object.
 * @param {object} req.body - Booking data to add.
 * @param {object} res - Express response object.
 * @returns {object} JSON with status code and result message.
 */
api.post("/", requireAuth, async (req, res) => {
  try {
    const parsedBooking = parseBody(createBookingSchema, req.body);
    if (!parsedBooking) {
      logger.error("Invalid booking data - missing required fields");
      return res.status(400).json(ErrorManager.returnError("invalidParameters"));
    }

    const type = req._reqUser.type;
    if ((type !== "managerUser" && type !== "adminUser") || !parsedBooking.bookedBy) {
      parsedBooking.bookedBy = req._reqUser.id;
    }

    logger.info(`Creating booking for event: ${parsedBooking.eventId} by user: ${parsedBooking.bookedBy}`);
    const result = await bookings.addBooking(parsedBooking);
    return res.status(result.code).json(result);
  } catch (error) {
    logger.error(`Error in /api/bookings/ [POST]: ${error.message}`);
    const errorResponse = ErrorManager.handleError(error);
    return res.status(errorResponse.code).json(errorResponse);
  }
});

/**
 * @name PUT /api/bookings/
 * @description Updates an existing booking by ID.
 * @param {object} req - Express request object.
 * @param {object} req.query - The query parameters.
 * @param {string} req.query.id - The ID of the booking to update.
 * @param {string} [req.query.scope='single'] - Scope of update ('single' or 'group').
 * @param {object} req.body - The booking data to update.
 * @param {object} res - Express response object.
 * @returns {object} JSON with status code and update result.
 */
api.put("/", requireAuth, async (req, res) => {
  try {
    const query = parseQuery(idQuerySchema.merge(scopeQuerySchema), req.query);
    if (!query) {
      return res.status(400).json(ErrorManager.returnError("invalidParameters"));
    }
    const { id, scope } = query;

    if (!(await canModifyBooking(req, id))) {
      return res.status(403).json(ErrorManager.returnError("forbidden"));
    }

    const parsedBooking = parseBody(updateBookingSchema, req.body);
    if (!parsedBooking) {
      return res.status(400).json(ErrorManager.returnError("invalidParameters"));
    }
    delete parsedBooking.bookedBy;

    logger.info(`Updating booking with ID: ${id} Scope: ${scope}`);
    const result = await bookings.updateBooking(id, parsedBooking, scope);
    return res.status(result.code).json(result);
  } catch (error) {
    logger.error(`Error in /api/bookings/ [PUT]: ${error.message}`);
    const errorResponse = ErrorManager.handleError(error);
    return res.status(errorResponse.code).json(errorResponse);
  }
});

/**
 * @name PATCH /api/bookings/toggle
 * @description Toggles the active status of a booking by ID.
 * @param {object} req - Express request object.
 * @param {object} req.query - The query parameters.
 * @param {string} req.query.id - The ID of the booking to toggle.
 * @param {string} [req.query.scope='single'] - Scope ('single' or 'group').
 * @param {object} res - Express response object.
 * @returns {object} JSON with status code and toggle result.
 */
api.patch("/toggle", requireAuth, async (req, res) => {
  try {
    const query = parseQuery(idQuerySchema.merge(scopeQuerySchema), req.query);
    if (!query) {
      return res.status(400).json(ErrorManager.returnError("invalidParameters"));
    }
    const { id, scope } = query;

    if (!(await canModifyBooking(req, id))) {
      return res.status(403).json(ErrorManager.returnError("forbidden"));
    }

    logger.info(`Toggling booking with ID: ${id} Scope: ${scope}`);
    const result = await bookings.changeBookingStatus(id, scope);
    return res.status(result.code).json(result);
  } catch (error) {
    logger.error(`Error in /api/bookings/toggle [PATCH]: ${error.message}`);
    const errorResponse = ErrorManager.handleError(error);
    return res.status(errorResponse.code).json(errorResponse);
  }
});

/**
 * @name DELETE /api/bookings/
 * @description Deletes a booking by ID.
 * @param {object} req - Express request object.
 * @param {object} req.query - The query parameters.
 * @param {string} req.query.id - The ID of the booking to delete.
 * @param {string} [req.query.scope='single'] - Scope ('single' or 'group').
 * @param {object} res - Express response object.
 * @returns {object} JSON with status code and result.
 */
api.delete("/", requireAuth, async (req, res) => {
  try {
    const query = parseQuery(idQuerySchema.merge(scopeQuerySchema), req.query);
    if (!query) {
      return res.status(400).json(ErrorManager.returnError("invalidParameters"));
    }
    const { id, scope } = query;

    if (!(await canModifyBooking(req, id))) {
      return res.status(403).json(ErrorManager.returnError("forbidden"));
    }

    logger.info(`Deleting booking with ID: ${id} Scope: ${scope}`);
    const result = await bookings.deleteBooking(id, scope);
    return res.status(result.code).json(result);
  } catch (error) {
    logger.error(`Error in /api/bookings/ [DELETE]: ${error.message}`);
    const errorResponse = ErrorManager.handleError(error);
    return res.status(errorResponse.code).json(errorResponse);
  }
});

/**
 * @name GET /api/bookings/count
 * @description Retrieves the count of bookings for a given user and type.
 * @param {string} req.query.userId - The ID of the user whose bookings are being counted.
 * @param {string} req.query.type - The type of bookings to count.
 * @param {object} res - Express response object.
 * @returns {object} JSON object containing the bookings count.
 */
api.get("/count", async (req, res) => {
  try {
    const query = parseQuery(optionalUserIdQuerySchema, req.query);
    if (!query) {
      return res.status(400).json(ErrorManager.returnError("invalidParameters"));
    }
    const userId = req._reqUser?.type === "normalUser" ? req._reqUser.id : query.userId;
    const { type } = req.query;
    const result = await bookings.getBookingsCount(userId, type);
    return res.status(result.code).json(result);
  } catch (error) {
    logger.error(`Error in /api/bookings/count: ${error.message}`);
    const errorResponse = ErrorManager.handleError(error);
    return res.status(errorResponse.code).json(errorResponse);
  }
});

/**
 * @name GET /api/bookings/dashboard
 * @description Gets bookings for a date range together with their event, space, user and
 * category display data, plus the booking metrics summary, in a single request.
 * @param {object} req - Express request object.
 * @param {object} req.query - Query parameters.
 * @param {string} [req.query.startMonth] - Start month filter (MM/YY).
 * @param {string} [req.query.endMonth] - End month filter (MM/YY).
 * @param {string} [req.query.startDate] - Start date filter (ISO).
 * @param {string} [req.query.endDate] - End date filter (ISO).
 * @param {('all'|'active'|'inactive')} [req.query.status='active'] - Status to filter bookings.
 * @param {object} res - Express response object.
 * @returns {object} JSON with status code and { bookings, metrics } or error message.
 */
api.get("/dashboard", async (req, res) => {
  try {
    const { startMonth, endMonth, startDate, endDate, status } = req.query;
    const userRole = req._reqUser?.type;
    const userId = req._reqUser?.id;

    const filterUserId = userRole === "normalUser" ? userId : null;
    if ([startDate, endDate].some((d) => d && Number.isNaN(new Date(d).getTime()))) {
      return res.status(400).json(ErrorManager.returnError("invalidParameters"));
    }
    const filters = {};
    if (startMonth) filters.startMonth = startMonth;
    if (endMonth) filters.endMonth = endMonth;
    if (req.query.timeZone) filters.timeZone = String(req.query.timeZone);
    if (startDate) filters.startDate = startDate;
    if (endDate) filters.endDate = endDate;

    const result = await bookings.getBookingsJoined(status || "active", filterUserId, filters);
    return res.status(result.code).json(result);
  } catch (error) {
    logger.error(`Error in /api/bookings/dashboard [GET]: ${error.message}`);
    const errorResponse = ErrorManager.handleError(error);
    return res.status(errorResponse.code).json(errorResponse);
  }
});

/**
 * @name GET /api/bookings/event
 * @description Gets bookings filtered by event ID.
 * @param {object} req - Express request object.
 * @param {object} req.query - Query parameters.
 * @param {string} req.query.eventId - ID of the event to filter by.
 * @param {boolean} [req.query.includeInactive=false] - Whether to include inactive bookings.
 * @param {object} res - Express response object.
 * @returns {object} JSON with status code and bookings data.
 */
api.get("/event", requireAuth, async (req, res) => {
  try {
    const query = parseQuery(eventIdQuerySchema, req.query);
    if (!query) {
      return res.status(400).json(ErrorManager.returnError("invalidParameters"));
    }
    const { eventId } = query;
    const { includeInactive } = req.query;

    const include = includeInactive === "true";
    const result = await bookings.getBookingsByEvent(eventId, include);
    if (result.success && req._reqUser.type === "normalUser") {
      result.data = result.data.filter((booking) => booking.bookedBy === req._reqUser.id);
    }
    return res.status(result.code).json(result);
  } catch (error) {
    logger.error(`Error in /api/bookings/event [GET]: ${error.message}`);
    const errorResponse = ErrorManager.handleError(error);
    return res.status(errorResponse.code).json(errorResponse);
  }
});

/**
 * @name GET /api/bookings/user
 * @description Gets bookings filtered by user ID.
 * @param {object} req - Express request object.
 * @param {object} req.query - Query parameters.
 * @param {string} req.query.userId - ID of the user to filter by.
 * @param {boolean} [req.query.includeInactive=false] - Whether to include inactive bookings.
 * @param {object} res - Express response object.
 * @returns {object} JSON with status code and bookings data.
 */
api.get("/user", requireAuth, async (req, res) => {
  try {
    const query = parseQuery(userIdQuerySchema, req.query);
    if (!query) {
      return res.status(400).json(ErrorManager.returnError("invalidParameters"));
    }
    const { userId } = query;
    const { includeInactive } = req.query;

    if (req._reqUser.type === "normalUser" && userId !== req._reqUser.id) {
      return res.status(403).json(ErrorManager.returnError("accessDenied"));
    }

    const include = includeInactive === "true";
    const result = await bookings.getBookingsByUser(userId, include);
    return res.status(result.code).json(result);
  } catch (error) {
    logger.error(`Error in /api/bookings/user [GET]: ${error.message}`);
    const errorResponse = ErrorManager.handleError(error);
    return res.status(errorResponse.code).json(errorResponse);
  }
});

/**
 * @name GET /api/bookings/
 * @description Gets either a specific booking by ID or a list of bookings filtered by status
 * @param {object} req - Express request object.
 * @param {object} req.query - Query parameters.
 * @param {string} [req.query.id] - ID of the booking to retrieve.
 * @param {boolean} [req.query.includeInactive=false] - Whether to include inactive bookings.
 * @param {('all'|'active'|'inactive')} [req.query.status='active'] - Status to filter bookings.
 * @param {object} res - Express response object.
 * @returns {object} JSON with status code and booking data or error message.
 */
api.get("/", async (req, res) => {
  try {
    const query = parseQuery(optionalIdQuerySchema, req.query);
    if (!query) {
      return res.status(400).json(ErrorManager.returnError("invalidParameters"));
    }
    const { id } = query;
    const { status, includeInactive, startMonth, endMonth, startDate, endDate } = req.query;
    const userRole = req._reqUser?.type;
    const userId = req._reqUser?.id;

    if (id) {
      const include = includeInactive === "true";
      const result = await bookings.getBooking(id, include);

      if (userRole === "normalUser" && result.success && result.data.bookedBy !== userId) {
        return res.status(403).json(ErrorManager.returnError("accessDenied"));
      }

      return res.status(result.code).json(result);
    } else {
      if ([startDate, endDate].some((d) => d && Number.isNaN(new Date(d).getTime()))) {
        return res.status(400).json(ErrorManager.returnError("invalidParameters"));
      }
      const filterUserId = userRole === "normalUser" ? userId : null;
      const filters = {};
      if (startMonth) filters.startMonth = startMonth;
      if (endMonth) filters.endMonth = endMonth;
      if (req.query.timeZone) filters.timeZone = String(req.query.timeZone);
      if (req.query.timeZone) filters.timeZone = String(req.query.timeZone);
      if (startDate) filters.startDate = startDate;
      if (endDate) filters.endDate = endDate;

      const result = await bookings.getBookings(status || "active", filterUserId, filters);
      return res.status(result.code).json(result);
    }
  } catch (error) {
    logger.error(`Error in /api/bookings/ [GET]: ${error.message}`);
    const errorResponse = ErrorManager.handleError(error);
    return res.status(errorResponse.code).json(errorResponse);
  }
});
