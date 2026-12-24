import { Router } from "express";
import bookingsApi from "./api/bookingsApi.js";
import categoriesApi from "./api/categoriesApi.js";
import configApi from "./api/configApi.js";
import eventsApi from "./api/eventsApi.js";
import spacesApi from "./api/spacesApi.js";
import usersApi from "./api/usersApi.js";
import authApi from "./api/authApi.js";
import utilsApi from "./api/utilsApi.js";
import * as dbc from "../db/dbController.js";
import { logger } from "../utils/logger.js";
import { compressJson } from "../utils/compressJson.js";
import ErrorManager from "../errors/errorManager.js";

/**
 * Main router for all API routes.
 * @type {import('express').Router}
 */
const apiRouter = Router();
export default apiRouter;

/**
 * Middleware to extract user information from session
 */
const userMiddleware = async (req, res, next) => {
  try {
    if (req.session && req.session.userId) {
      const userResult = await dbc.dbGetOne("users", req.session.userId);
      if (userResult.length > 0) {
        const user = userResult[0];
        if ((req.session.sessionVersion ?? 0) === (user.sessionVersion ?? 0)) {
          req._reqUser = user;
        } else {
          await new Promise((resolve) => {
            req.session.destroy((err) => {
              if (err) logger.error(`Error destroying stale session: ${err.message}`);
              resolve();
            });
          });
        }
      }
    }
  } catch (error) {
    logger.error(`Error in user middleware: ${error.message}`);
  }
  next();
};

apiRouter.use(compressJson);
apiRouter.use(userMiddleware);

/**
 * @name /api/bookings
 * @description Routes for managing bookings.
 * @see {@link bookingsApi}
 */
apiRouter.use("/bookings", bookingsApi);

/**
 * @name /api/categories
 * @description Routes for managing categories.
 * @see {@link categoriesApi}
 */
apiRouter.use("/categories", categoriesApi);

/**
 * @name /api/config
 * @description Routes for managing configuration.
 * @see {@link configApi}
 */
apiRouter.use("/config", configApi);

/**
 * @name /api/events
 * @description Routes for managing events.
 * @see {@link eventsApi}
 */
apiRouter.use("/events", eventsApi);

/**
 * @name /api/spaces
 * @description Routes for managing spaces.
 * @see {@link spacesApi}
 */
apiRouter.use("/spaces", spacesApi);

/**
 * @name /api/users
 * @description Routes for managing users.
 * @see {@link usersApi}
 */
apiRouter.use("/users", usersApi);

/**
 * @name /api/auth
 * @description Routes for managing authentication.
 * @see {@link authApi}
 */
apiRouter.use("/auth", authApi);

/**
 * @name /api/utils
 * @description Routes for utility functions.
 * @see {@link utilsApi}
 */
apiRouter.use("/utils", utilsApi);

/**
 * Responds with the standard JSON 404 for unknown API routes instead of falling through to the SPA's index.html.
 */
apiRouter.use((req, res) => {
  const response = ErrorManager.returnError("routeNotFound");
  res.status(response.code).json(response);
});

/**
 * Turns errors thrown by middleware (malformed JSON, multer's upload filter and size limit) into the standard JSON
 * error shape instead of Express's default HTML error page. Mounted on the app after the API router.
 * @type {import('express').ErrorRequestHandler}
 */
export const apiErrorHandler = (err, req, res, next) => {
  logger.error(`Unhandled API error on ${req.method} ${req.originalUrl}: ${err.message}`);
  const clientError =
    err.name === "MulterError" ||
    err.type === "entity.parse.failed" ||
    err.status === 400 ||
    err.message === "Solo se permiten archivos de imagen";
  const response = ErrorManager.returnError(clientError ? "invalidParameters" : "unknownError");
  res.status(response.code).json(response);
};
