import * as dbc from "./dbController.js";
import * as ds from "../utils/dataSecurity.js";
import * as id from "../utils/idGen.js";
import * as configService from "./configService.js";
import * as mailer from "../utils/mailer.js";
import { logger } from "../utils/logger.js";
import ErrorManager from "../errors/errorManager.js";

/**
 * Password reset token lifetime, in milliseconds (1 hour).
 */
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

/**
 * Magic-link login token lifetime, in milliseconds (15 minutes).
 */
const MAGIC_LINK_TTL_MS = 15 * 60 * 1000;

/**
 * Returns the acting user's name for an account-change email, or `undefined` when they're
 * editing their own account (a self-edit notification doesn't need to name the actor).
 * @param {{id: string, name: string}} [actor] - The user making the change.
 * @param {string} targetId - The ID of the account being changed.
 * @returns {string|undefined}
 */
function changedByName(actor, targetId) {
  return actor && actor.id !== targetId ? actor.name : undefined;
}

/**
 * Adds a user to the database.
 * @param {Object} user - Object representing the user.
 * @returns {Promise<Object>} Operation result.
 */
export async function addUser(user) {
  if (!user) {
    return ErrorManager.returnError("invalidParameters");
  }

  const allowedTypes = ["normalUser", "managerUser", "adminUser"];
  if (!allowedTypes.includes(user.type)) {
    user.type = "normalUser";
  }
  const allowedLangs = ["es", "en", "gl"];
  if (!allowedLangs.includes(user.lang)) {
    user.lang = "gl";
  }
  user.id = await id.generateId("user");
  user.hashedPassword = ds.encryptPass(user.password);
  const tempPassword = user.password;
  delete user.password;
  user.lastLogin = undefined;
  user.deleted = false;

  try {
    await dbc.dbSaveData("users", user);
    if (user.createdBy !== "System") {
      await mailer.sendUserCreatedEmail(user, tempPassword);
    }
    return ErrorManager.returnSuccess(201, "User created successfully", { code: 201 });
  } catch (error) {
    if (error.message && error.message.includes("Duplicate entry") && error.message.includes("for key 'users.email'")) {
      logger.error(`Duplicate email error: ${error.message}`);
      return ErrorManager.returnError("emailAlreadyExists");
    } else {
      logger.error(`Error adding user to the database: ${error.message}`);
      return ErrorManager.returnError("userSaveError");
    }
  }
}

/**
 * Updates a user in the database.
 * @param {string} id - User ID.
 * @param {Object} user - Object with updated user data.
 * @param {{email: string, name: string, lang?: string}} [notifyUser] - The pre-fetched target
 *   user to notify by email; when omitted, no notification is sent (used by callers that already
 *   loaded the user, e.g. `routes/api/usersApi.js`, to avoid a second lookup here).
 * @param {{id: string, name: string}} [actor] - The user making this change. When it's an admin
 *   editing someone else, their name is included in the notification email; a self-edit stays quiet.
 * @returns {Promise<Object>} Operation result.
 */
export async function updateUser(id, user, notifyUser, actor) {
  if (!id || !user) {
    return ErrorManager.returnError("invalidParameters");
  }

  if (Object.keys(user).length === 1 && user.hasOwnProperty("password")) {
    return ErrorManager.returnError("passwordUpdateError");
  }

  const allowedFields = ["name", "email", "type", "lang", "theme"];
  const sanitized = {};
  for (const field of allowedFields) {
    if (user[field] !== undefined) sanitized[field] = user[field];
  }

  if (sanitized.type !== undefined && !["normalUser", "managerUser", "adminUser"].includes(sanitized.type)) {
    return ErrorManager.returnError("invalidParameters");
  }

  if (Object.keys(sanitized).length === 0) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const existing = await getUser(id, true);
    if (!existing.success) {
      return existing;
    }
    if (sanitized.type && sanitized.type !== "adminUser" && (await isLastActiveAdmin(existing.data))) {
      return ErrorManager.returnError("forbidden");
    }
    await dbc.dbUpdateData("users", id, sanitized);
    if (notifyUser) {
      const actuallyChanged = Object.entries(sanitized).some(([field, value]) => notifyUser[field] !== value);
      if (actuallyChanged) {
        const updatedUser = { ...notifyUser, ...sanitized };
        const changedBy = changedByName(actor, id);
        await mailer.sendAccountChangedEmail(updatedUser, "profile", changedBy);
        if (updatedUser.email !== notifyUser.email) {
          await mailer.sendAccountChangedEmail({ ...updatedUser, email: notifyUser.email }, "profile", changedBy);
        }
      }
    }
    return ErrorManager.returnSuccess(200, "User updated successfully", { code: 200 });
  } catch (error) {
    logger.error(`Error updating user in the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Whether the given user is the only active administrator, so removing their admin rights or disabling them
 * would leave nobody able to manage the app.
 * @param {object} user - The user row being demoted or disabled.
 * @returns {Promise<boolean>} True if no other active admin exists.
 */
async function isLastActiveAdmin(user) {
  if (user.type !== "adminUser" || user.deleted) return false;
  const admins = await dbc.dbGetWhere("users", [
    { field: "type", operator: "=", value: "adminUser" },
    { field: "deleted", operator: "=", value: false },
    { field: "id", operator: "!=", value: user.id },
  ]);
  return admins.length === 0;
}

/**
 * Checks a plain password against a user's stored hash.
 * @param {string} id - User ID.
 * @param {string} password - The password to check.
 * @returns {Promise<boolean>}
 */
export async function verifyUserPassword(id, password) {
  const [user] = await dbc.dbGetOne("users", id);
  return Boolean(user && password && ds.validatePass(password, user.hashedPassword));
}

/**
 * Whether a user is the seeded bootstrap admin, which only its own session may change.
 * @param {object} user - A user row.
 * @returns {boolean}
 */
export const isBootstrapAdmin = (user) => user.createdBy === "System" && user.name === "Administrador";

/**
 * Enables / Disables a user in the database.
 * @param {string} id - User ID.
 * @param {{id: string, name: string}} [actor] - The user making this change; see `updateUser`.
 * @returns {Promise<Object>} Operation result.
 */
export async function toggleUserStatus(id, actor) {
  if (!id) {
    return ErrorManager.returnError("invalidParameters");
  }

  if (actor && actor.id === id) {
    return ErrorManager.returnError("forbidden");
  }

  try {
    const userResult = await getUser(id, true);
    if (!userResult.success) {
      return userResult;
    }

    const user = userResult.data;
    if (isBootstrapAdmin(user)) {
      return ErrorManager.returnError("forbidden");
    }
    const newStatus = { deleted: !user.deleted };

    if (newStatus.deleted && (await isLastActiveAdmin(user))) {
      return ErrorManager.returnError("forbidden");
    }

    await dbc.dbUpdateData("users", id, newStatus);
    await mailer.sendAccountChangedEmail(user, newStatus.deleted ? "deleted" : "reactivated", changedByName(actor, id));
    return ErrorManager.returnSuccess(200, "User status updated successfully", { code: 200 });
  } catch (error) {
    logger.error(`Error toggling user status in the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Updates a user's last login.
 * @param {string} id - User ID.
 * @returns {Promise<Object>} Operation result.
 */
export async function updateUserLastLogin(id) {
  if (!id) {
    return ErrorManager.returnError("invalidParameters");
  }

  const lastLogin = new Date().toISOString().slice(0, 19).replace("T", " ");

  try {
    const result = await dbc.dbUpdateData("users", id, { lastLogin });
    return ErrorManager.returnSuccess(200, "User last login updated successfully", result);
  } catch (error) {
    logger.error(`Error updating user last login in the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Updates a user's password in the database.
 * @param {string} id - User ID.
 * @param {string} pass - New user password.
 * @param {boolean} [invalidateOtherSessions=true] - Whether to bump the user's session version,
 *   logging out every other active session.
 * @param {{id: string, name: string}} [actor] - The user making this change; see `updateUser`.
 * @returns {Promise<Object>} Operation result.
 */
export async function updateUserPassword(id, pass, invalidateOtherSessions = true, actor) {
  if (!id || !pass) {
    return ErrorManager.returnError("invalidParameters");
  }

  const updateData = { hashedPassword: ds.encryptPass(pass) };

  try {
    const userResult = await dbc.dbGetOne("users", id);
    const user = userResult[0];
    if (invalidateOtherSessions && user) {
      updateData.sessionVersion = (user.sessionVersion || 0) + 1;
    }

    await dbc.dbUpdateData("users", id, updateData);
    if (user) {
      await mailer.sendAccountChangedEmail(user, "password", changedByName(actor, id));
    }
    return ErrorManager.returnSuccess(200, "User password updated successfully", {
      sessionVersion: updateData.sessionVersion,
    });
  } catch (error) {
    logger.error(`Error updating user password in the database: ${error.message}`);
    return ErrorManager.returnError("passwordUpdateError");
  }
}

/**
 * Requests a password reset for the given email: issues a single-use, time-limited token and
 * emails a reset link. Always succeeds when the account isn't found, so the route can hide that
 * from the client (anti-enumeration) — only a genuine failure (e.g. DB error) returns an error.
 * @param {string} email - The account's email.
 * @returns {Promise<Object>} Operation result.
 */
export async function requestPasswordReset(email) {
  if (!email) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const userResult = await getUserByEmail(email);
    if (!userResult.success) {
      return userResult;
    }
    const user = userResult.data;

    const token = ds.generateResetToken();
    const tokenHash = ds.hashToken(token);
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

    await dbc.dbSaveData("passwordresets", {
      id: await id.generateId("passwordReset"),
      userId: user.id,
      tokenHash,
      expiresAt,
      used: false,
    });

    const domainResult = await configService.getConfig("domain");
    const domain = domainResult.success ? domainResult.data.value : "";
    const resetLink = `${domain}/auth/resetPassword/${token}`;

    await mailer.sendPasswordResetEmail(user, resetLink, RESET_TOKEN_TTL_MS / (60 * 60 * 1000));

    return ErrorManager.returnSuccess(200, "Password reset requested", { code: 200 });
  } catch (error) {
    logger.error(`Error requesting password reset: ${error.message}`);
    return ErrorManager.returnError("passwordResetError");
  }
}

/**
 * Validates a password reset token without consuming it.
 * @param {string} token - The raw token from the reset link.
 * @returns {Promise<Object>} Success with `{userId}`, or `resetTokenInvalid`/`resetTokenExpired`.
 */
export async function validateResetToken(token) {
  if (!token) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const tokenHash = ds.hashToken(token);
    const result = await dbc.dbGetWhere("passwordresets", { field: "tokenHash", operator: "=", value: tokenHash });
    const record = result[0];

    if (!record || record.used) {
      return ErrorManager.returnError("resetTokenInvalid");
    }
    if (new Date(record.expiresAt) < new Date()) {
      return ErrorManager.returnError("resetTokenExpired");
    }

    return ErrorManager.returnSuccess(200, "Reset token is valid", { userId: record.userId });
  } catch (error) {
    logger.error(`Error validating password reset token: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Resets a user's password using a valid reset token: sets the new password, invalidates every
 * existing session for the account, and marks all of its reset tokens used.
 * @param {string} token - The raw token from the reset link.
 * @param {string} newPassword - The new password.
 * @returns {Promise<Object>} Operation result.
 */
export async function resetPassword(token, newPassword) {
  if (!token || !newPassword) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const validation = await validateResetToken(token);
    if (!validation.success) {
      return validation;
    }
    const { userId } = validation.data;

    const passwordResult = await updateUserPassword(userId, newPassword, true);
    if (!passwordResult.success) {
      return passwordResult;
    }

    await dbc.dbUpdateWhere("passwordresets", { field: "userId", operator: "=", value: userId }, { used: true });

    return ErrorManager.returnSuccess(200, "Password reset successfully", { code: 200 });
  } catch (error) {
    logger.error(`Error resetting password: ${error.message}`);
    return ErrorManager.returnError("passwordResetError");
  }
}

/**
 * Requests a magic login link for the given email: issues a single-use, time-limited token and
 * emails a login link. Succeeds silently when the account isn't found (anti-enumeration); every
 * attempt is logged for auditing.
 * @param {string} email - The account's email.
 * @returns {Promise<Object>} Operation result.
 */
export async function requestMagicLink(email) {
  if (!email) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const userResult = await getUserByEmail(email);
    if (!userResult.success) {
      logger.warn(`Magic link requested for unknown or disabled account: ${email}`);
      return userResult;
    }
    const user = userResult.data;

    const token = ds.generateResetToken();
    await dbc.dbSaveData("magiclinks", {
      id: await id.generateId("magicLink"),
      userId: user.id,
      tokenHash: ds.hashToken(token),
      expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS),
      used: false,
    });

    const domainResult = await configService.getConfig("domain");
    const domain = domainResult.success ? domainResult.data.value : "";
    await mailer.sendMagicLinkEmail(user, `${domain}/auth/magicLogin/${token}`, MAGIC_LINK_TTL_MS / (60 * 1000));

    logger.info(`Magic link issued for user ${user.id}`);
    return ErrorManager.returnSuccess(200, "Magic link requested", { code: 200 });
  } catch (error) {
    logger.error(`Error requesting magic link: ${error.message}`);
    return ErrorManager.returnError("magicLinkError");
  }
}

/**
 * Consumes a magic-link token, marking it used. The claim is a conditional update, so two
 * concurrent requests with the same token cannot both succeed. Every attempt is logged.
 * @param {string} token - The raw token from the login link.
 * @returns {Promise<Object>} Success with the user row, or `magicLinkInvalid`/`magicLinkExpired`.
 */
export async function consumeMagicLink(token) {
  if (!token) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const tokenHash = ds.hashToken(token);
    const record = (await dbc.dbGetWhere("magiclinks", { field: "tokenHash", operator: "=", value: tokenHash }))[0];

    if (!record || record.used) {
      logger.warn(`Magic link login failed: ${record ? `token ${record.id} already used` : "unknown token"}`);
      return ErrorManager.returnError("magicLinkInvalid");
    }
    if (new Date(record.expiresAt) < new Date()) {
      logger.warn(`Magic link login failed: token ${record.id} expired`);
      return ErrorManager.returnError("magicLinkExpired");
    }

    const claim = await dbc.dbUpdateWhere(
      "magiclinks",
      [
        { field: "tokenHash", operator: "=", value: tokenHash },
        { field: "used", operator: "=", value: false },
      ],
      { used: true },
    );
    if (Number(claim[0].numUpdatedRows) !== 1) {
      logger.warn(`Magic link login failed: token ${record.id} already used`);
      return ErrorManager.returnError("magicLinkInvalid");
    }

    const userResult = await getUser(record.userId);
    if (!userResult.success) {
      logger.warn(`Magic link login failed: user ${record.userId} unavailable`);
      return ErrorManager.returnError("magicLinkInvalid");
    }

    logger.info(`Magic link login succeeded for user ${record.userId}`);
    return ErrorManager.returnSuccess(200, "Magic link is valid", userResult.data);
  } catch (error) {
    logger.error(`Error consuming magic link: ${error.message}`);
    return ErrorManager.returnError("magicLinkError");
  }
}

/**
 * Gets a user from the database.
 * @param {string} id - User ID.
 * @param {boolean} [includeInactive=false] - Whether to include inactive users.
 * @returns {Promise<Object>} Found user or error message.
 */
export async function getUser(id, includeInactive = false) {
  if (!id) {
    return ErrorManager.returnError("invalidParameters");
  }

  let result;

  try {
    switch (includeInactive) {
      case true:
        result = await dbc.dbGetOne("users", id);
        break;
      case false:
        result = await dbc.dbGetWhere("users", [
          { field: "id", operator: "=", value: id },
          { field: "deleted", operator: "=", value: false },
        ]);
        break;
      default:
        return ErrorManager.returnError("invalidParameters");
    }

    const user = Array.isArray(result) ? result[0] : result;

    if (!user) {
      return ErrorManager.returnError("userNotFound");
    }

    const { hashedPassword, ...userWithoutPassword } = user;

    return ErrorManager.returnSuccess(200, "User retrieved successfully", userWithoutPassword);
  } catch (error) {
    logger.error(`Error retrieving user from the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Gets a user by email from the database.
 * @param {string} email - User's email.
 * @param {boolean} [includeInactive=false] - Whether to include inactive users.
 * @returns {Promise<Object>} Found user or error message.
 */
export async function getUserByEmail(email, includeInactive = false) {
  if (!email) {
    return ErrorManager.returnError("invalidParameters");
  }

  let result;

  try {
    switch (includeInactive) {
      case true:
        result = await dbc.dbGetWhere("users", {
          field: "email",
          operator: "=",
          value: email,
        });
        break;
      case false:
        result = await dbc.dbGetWhere("users", [
          { field: "email", operator: "=", value: email },
          { field: "deleted", operator: "=", value: false },
        ]);
        break;
      default:
        return ErrorManager.returnError("invalidParameters");
    }

    if (result.length === 0) {
      return ErrorManager.returnError("userNotFound");
    }

    return ErrorManager.returnSuccess(200, "User retrieved successfully", result[0]);
  } catch (error) {
    logger.error(`Error retrieving user by email from the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Gets all users from the database.
 * @param {string} [status="active"] - Status of users to retrieve ("all", "active", "inactive").
 * @returns {Promise<Array>} List of found users or error message.
 */
export async function getUsers(status = "active") {
  if (!status) {
    status = "active";
  }

  let result;

  try {
    switch (status) {
      case "all":
        result = await dbc.dbGetAll("users");
        break;
      case "active":
        result = await dbc.dbGetWhere("users", {
          field: "deleted",
          operator: "=",
          value: false,
        });
        break;
      case "inactive":
        result = await dbc.dbGetWhere("users", {
          field: "deleted",
          operator: "=",
          value: true,
        });
        break;
      default:
        return ErrorManager.returnError("invalidParameters");
    }

    const usersWithoutPassword = result.map(({ hashedPassword, ...user }) => user);
    return ErrorManager.returnSuccess(200, "Users retrieved successfully", usersWithoutPassword);
  } catch (error) {
    logger.error(`Error retrieving users from the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Gets a user count summary.
 * @param {string} [type=null] - Type of users to count ("all", "active", "inactive", or null for all).
 * @returns {Promise<object>} User count summary.
 */
export async function getUsersCount(type = null) {
  try {
    let resultData;

    switch (type) {
      case "all": {
        const total = await dbc.dbGetAll("users");
        resultData = { totales: total.length };
        break;
      }
      case "active": {
        const activeFilters = [{ field: "deleted", operator: "=", value: false }];
        const activos = await dbc.dbGetWhere("users", activeFilters);
        resultData = { activos: activos.length };
        break;
      }
      case "inactive": {
        const inactiveFilters = [{ field: "deleted", operator: "=", value: true }];
        const inactivos = await dbc.dbGetWhere("users", inactiveFilters);
        resultData = { inactivos: inactivos.length };
        break;
      }
      case null: {
        const total = await dbc.dbGetAll("users");
        const activeFilters = [{ field: "deleted", operator: "=", value: false }];
        const activos = await dbc.dbGetWhere("users", activeFilters);
        const inactiveFilters = [{ field: "deleted", operator: "=", value: true }];
        const inactivos = await dbc.dbGetWhere("users", inactiveFilters);
        resultData = {
          total: total.length,
          active: activos.length,
          inactive: inactivos.length,
        };
        break;
      }
      default:
        return ErrorManager.returnError("invalidParameters");
    }

    return ErrorManager.returnSuccess(200, "Users summary retrieved successfully", resultData);
  } catch (error) {
    logger.error(`Error retrieving users summary: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Checks if an email is already registered in the database.
 * @param {string} email - Email to check.
 * @returns {Promise<Object>} Result indicating if the email exists.
 */

export async function checkUserExists(email) {
  if (!email) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const result = await dbc.dbGetWhere("users", {
      field: "email",
      operator: "=",
      value: email,
    });

    if (result.length > 0) {
      return ErrorManager.returnSuccess(200, "Email is already registered", { exists: true });
    } else {
      return ErrorManager.returnSuccess(200, "Email is available", { exists: false });
    }
  } catch (error) {
    logger.error(`Error checking email registration: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}
