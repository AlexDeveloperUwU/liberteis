import * as dbc from "./dbController.js";
import { logger } from "../utils/logger.js";
import ErrorManager from "../errors/errorManager.js";
import { encryptData, decryptDataWithLegacyKey } from "../utils/dataSecurity.js";

/**
 * Encrypts sensitive config values before they're persisted. Currently only
 * `mailPassword` is treated as sensitive; empty values are left as-is so
 * "not configured" stays a plain falsy check.
 * @param {string} key - The config key being written.
 * @param {any} value - The value to potentially encrypt.
 * @returns {any} The value to persist.
 */
function encryptIfSensitive(key, value) {
  if (key === "mailPassword" && value) {
    return encryptData(value);
  }
  return value;
}

/**
 * Shapes the value echoed back to the caller; the mail password is never returned.
 * @param {string} key - The config key.
 * @param {any} value - The submitted value.
 * @returns {any} The value that is safe to return.
 */
function echoValue(key, value) {
  return key === "mailPassword" && value ? "set" : value;
}

/**
 * One-time boot migration: re-encrypts `mailPassword` under the dedicated
 * encryption key instead of the session secret it used to share. Idempotent —
 * once the value is under the new key, decrypting it with the legacy key
 * fails (GCM auth tag mismatch) and this becomes a no-op on later boots.
 * @returns {Promise<void>}
 */
export async function migrateLegacyEncryptedConfig() {
  try {
    const result = await dbc.dbGetOne("config", "mailPassword");
    const stored = result[0]?.value;
    if (!stored) return;

    const plaintext = decryptDataWithLegacyKey(stored);
    await dbc.dbUpdateData("config", "mailPassword", { value: encryptData(plaintext) });
    logger.info("Migrated mailPassword config value to the dedicated encryption key");
  } catch {
    // Already migrated (not decryptable with the legacy key) or nothing to migrate.
  }
}

/**
 * Adds a configuration to the database.
 * @param {string} key - The key of the configuration.
 * @param {any} value - The value of the configuration.
 * @returns {Promise<object>} The result of the operation or an error object.
 */
export async function setConfig(key, value) {
  if (!key || value === undefined) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const stored = encryptIfSensitive(key, value);
    if (String(stored).length > 255) {
      return ErrorManager.returnError("invalidParameters");
    }
    await dbc.dbSaveData("config", { id: key, value: stored });
    return ErrorManager.returnSuccess(201, "Configuration created successfully", { key, value: echoValue(key, value) });
  } catch (error) {
    logger.error(`Error saving config to the database: ${error.message}`);
    return ErrorManager.returnError("configSaveError");
  }
}

/**
 * Updates a configuration in the database.
 * @param {string} key - The key of the configuration.
 * @param {any} value - The new value of the configuration.
 * @returns {Promise<object>} The result of the operation or an error object.
 */
export async function updateConfig(key, value) {
  if (!key || value === undefined) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const stored = encryptIfSensitive(key, value);
    if (String(stored).length > 255) {
      return ErrorManager.returnError("invalidParameters");
    }
    await dbc.dbUpdateData("config", key, { value: stored });
    return ErrorManager.returnSuccess(200, "Configuration updated successfully", {
      key,
      value: echoValue(key, value),
    });
  } catch (error) {
    logger.error(`Error updating config in the database: ${error.message}`);
    return ErrorManager.returnError("configUpdateError");
  }
}

/**
 * Deletes a configuration from the database.
 * @param {string} key - The key of the configuration to delete.
 * @returns {Promise<object>} The result of the operation or an error object.
 */
export async function deleteConfig(key) {
  if (!key) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    await dbc.dbDeleteData("config", key);
    return ErrorManager.returnSuccess(200, "Configuration deleted successfully", { key });
  } catch (error) {
    logger.error(`Error deleting config from the database: ${error.message}`);
    return ErrorManager.returnError("configDeleteError");
  }
}

/**
 * Retrieves a configuration from the database.
 * @param {string} key - The key of the configuration to retrieve.
 * @returns {Promise<object>} The configuration object or an error object.
 */
export async function getConfig(key) {
  if (!key) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const result = await dbc.dbGetOne("config", key);
    if (result.length === 0) {
      return ErrorManager.returnError("configNotFound");
    }
    return ErrorManager.returnSuccess(200, "Configuration retrieved successfully", result[0]);
  } catch (error) {
    logger.error(`Error retrieving config from the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Retrieves all configurations from the database.
 * @returns {Promise<object[]>} An array of all configuration objects.
 */
export async function getConfigs() {
  try {
    const result = await dbc.dbGetAll("config");
    if (result.length === 0) {
      return ErrorManager.returnError("configNotFound");
    }
    return ErrorManager.returnSuccess(200, "Configurations retrieved successfully", result);
  } catch (error) {
    logger.error(`Error retrieving configs from the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}

/**
 * Checks if a configuration exists in the database.
 * @param {string} key - The key of the configuration to check.
 * @returns {Promise<boolean>} True if the configuration exists, false otherwise.
 */
export async function checkConfigExistence(key) {
  if (!key) {
    return ErrorManager.returnError("invalidParameters");
  }

  try {
    const exists = await dbc.dbCheckExistence("config", key);
    return ErrorManager.returnSuccess(200, "Configuration existence checked", { exists });
  } catch (error) {
    logger.error(`Error checking config in the database: ${error.message}`);
    return ErrorManager.handleError(error);
  }
}
