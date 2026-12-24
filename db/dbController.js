import { Kysely, MysqlDialect, sql } from "kysely";
import mysql from "mysql2";
import path from "path";
import { logger } from "../utils/logger.js";
import fs from "fs/promises";
import { readFileSync } from "fs";
import { parseEnv } from "util";

const __dirname = path.resolve();

const envPath = process.env.DOTENV_CONFIG_PATH || path.resolve(__dirname, "./data/secrets/dbcreds.env");
// Values from the file (used for the DB pool). Also exported into process.env without overriding variables that are
// already set, which is what index.js (session store) relies on.
const envConfig = parseEnv(readFileSync(envPath, "utf8"));
process.loadEnvFile(envPath);

/**
 * MySQL database connection configuration.
 */
/**
 * Tables created by `dbCreateTables()` below. The generic helpers use this
 * to reject any table name that isn't one of the app's own tables.
 */
const VALID_TABLES = new Set([
  "config",
  "users",
  "passwordresets",
  "magiclinks",
  "spaces",
  "categories",
  "events",
  "bookings",
  "mailqueue",
]);

function assertValidTable(table) {
  if (!VALID_TABLES.has(table)) {
    throw new Error(`Invalid table name: ${table}`);
  }
}

const dbPool = mysql.createPool({
  host: envConfig.MYSQL_HOST,
  user: envConfig.MYSQL_USER,
  password: envConfig.MYSQL_PASSWORD,
  database: envConfig.MYSQL_DATABASE,
  timezone: "Z",
  allowPublicKeyRetrieval: true,

  /**
   * Maps tinyint(1) to boolean.
   * @param {Object} field - Database field.
   * @param {Function} next - Function to continue processing.
   * @returns {boolean|*} - Returns a boolean if the field is tinyint(1), otherwise continues.
   */
  typeCast(field, next) {
    if (field.type === "TINY" && field.length === 1) {
      return field.string() === "1";
    }
    return next();
  },
});

/**
 * Event triggered when a connection is established with the database.
 */
dbPool.on("connection", (connection) => {
  connection.query("SET time_zone = '+00:00'");
  logger.info(`Connection established with the database`);
});

/**
 * Event triggered when an error occurs in the connection pool.
 * @param {Error} err - Error occurred.
 */
dbPool.on("error", (err) => {
  if (err instanceof AggregateError) {
    logger.error(`AggregateError in database connection: ${err.errors}`);
  } else {
    logger.error(`Database connection error: ${err.message || err}`);
  }
});

/**
 * Kysely instance configured to use the MySQL connection pool.
 */
const db = new Kysely({
  dialect: new MysqlDialect({
    pool: dbPool,
  }),
});

/**
 * Creates the required database tables if they don't exist.
 * @async
 */
export async function dbCreateTables() {
  await db.transaction().execute(async (trx) => {
    await trx.schema
      .createTable("config")
      .ifNotExists()
      .addColumn("id", "varchar(50)", (col) => col.notNull().primaryKey())
      .addColumn("value", "varchar(255)", (col) => col.notNull())
      .execute();

    await trx.schema
      .createTable("users")
      .ifNotExists()
      .addColumn("id", "varchar(50)", (col) => col.notNull().primaryKey())
      .addColumn("name", "varchar(100)", (col) => col.notNull())
      .addColumn("email", "varchar(255)", (col) => col.unique().notNull())
      .addColumn("hashedPassword", "varchar(255)", (col) => col.notNull())
      .addColumn("type", "varchar(20)", (col) => col.defaultTo("normalUser"))
      .addColumn("createdBy", "varchar(50)", (col) => col.notNull())
      .addColumn("createdDate", "timestamp", (col) => col.defaultTo(sql`CURRENT_TIMESTAMP`))
      .addColumn("lastLogin", "timestamp")
      .addColumn("lang", "varchar(2)", (col) => col.defaultTo("gl"))
      .addColumn("theme", "varchar(10)", (col) => col.defaultTo("system"))
      .addColumn("deleted", "boolean", (col) => col.defaultTo(false).notNull())
      .addColumn("sessionVersion", "integer", (col) => col.defaultTo(0).notNull())
      .execute();

    try {
      await trx.schema
        .alterTable("users")
        .addColumn("sessionVersion", "integer", (col) => col.defaultTo(0).notNull())
        .execute();
    } catch (e) {
      /* Column might already exist */
    }

    try {
      await sql`ALTER TABLE users MODIFY theme varchar(10) DEFAULT 'system'`.execute(trx);
    } catch (e) {
      /* Column already widened */
    }

    await trx.schema
      .createTable("passwordresets")
      .ifNotExists()
      .addColumn("id", "varchar(50)", (col) => col.notNull().primaryKey())
      .addColumn("userId", "varchar(50)", (col) => col.references("users.id").notNull())
      .addColumn("tokenHash", "varchar(255)", (col) => col.notNull().unique())
      .addColumn("expiresAt", "timestamp", (col) => col.notNull())
      .addColumn("used", "boolean", (col) => col.defaultTo(false).notNull())
      .addColumn("createdAt", "timestamp", (col) => col.defaultTo(sql`CURRENT_TIMESTAMP`))
      .execute();

    await trx.schema
      .createTable("magiclinks")
      .ifNotExists()
      .addColumn("id", "varchar(50)", (col) => col.notNull().primaryKey())
      .addColumn("userId", "varchar(50)", (col) => col.references("users.id").notNull())
      .addColumn("tokenHash", "varchar(255)", (col) => col.notNull().unique())
      .addColumn("expiresAt", "timestamp", (col) => col.notNull())
      .addColumn("used", "boolean", (col) => col.defaultTo(false).notNull())
      .addColumn("createdAt", "timestamp", (col) => col.defaultTo(sql`CURRENT_TIMESTAMP`))
      .execute();

    await trx.schema
      .createTable("spaces")
      .ifNotExists()
      .addColumn("id", "varchar(50)", (col) => col.notNull().primaryKey())
      .addColumn("name", "varchar(100)", (col) => col.notNull())
      .addColumn("location", "varchar(255)", (col) => col.notNull())
      .addColumn("info", "varchar(500)")
      .addColumn("createdBy", "varchar(50)", (col) => col.references("users.id"))
      .addColumn("deleted", "boolean", (col) => col.defaultTo(false).notNull())
      .execute();

    await trx.schema
      .createTable("categories")
      .ifNotExists()
      .addColumn("id", "varchar(50)", (col) => col.notNull().primaryKey())
      .addColumn("name", "varchar(100)", (col) => col.notNull())
      .addColumn("spaces", "json")
      .addColumn("createdBy", "varchar(50)", (col) => col.references("users.id"))
      .addColumn("deleted", "boolean", (col) => col.defaultTo(false).notNull())
      .execute();

    await trx.schema
      .createTable("events")
      .ifNotExists()
      .addColumn("id", "varchar(50)", (col) => col.notNull().primaryKey())
      .addColumn("title", "varchar(200)", (col) => col.notNull())
      .addColumn("info", "varchar(500)", (col) => col.notNull())
      .addColumn("duration", "integer", (col) => col.defaultTo(30).notNull())
      .addColumn("coverUrl", "varchar(500)")
      .addColumn("category", "varchar(50)", (col) => col.references("categories.id"))
      .addColumn("createdBy", "varchar(50)", (col) => col.references("users.id"))
      .addColumn("deleted", "boolean", (col) => col.defaultTo(false).notNull())
      .execute();

    await trx.schema
      .createTable("bookings")
      .ifNotExists()
      .addColumn("id", "varchar(50)", (col) => col.notNull().primaryKey())
      .addColumn("eventId", "varchar(50)", (col) => col.references("events.id"))
      .addColumn("space", "varchar(50)", (col) => col.references("spaces.id"))
      .addColumn("bookingDate", "datetime", (col) => col.notNull())
      .addColumn("bookedBy", "varchar(50)", (col) => col.references("users.id"))
      .addColumn("bookedDate", "timestamp", (col) => col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
      .addColumn("info", "varchar(500)")
      .addColumn("status", "varchar(20)", (col) =>
        col.defaultTo("active").check(sql`status IN ('active', 'cancelled')`),
      )
      .addColumn("deleted", "boolean", (col) => col.defaultTo(false).notNull())
      .addColumn("groupId", "varchar(50)")
      .execute();

    try {
      await trx.schema.alterTable("bookings").addColumn("groupId", "varchar(50)").execute();
    } catch (e) {
      /* Column might already exist */
    }

    const configRows = await trx.selectFrom("config").selectAll().execute();

    const hasEnableWeekends = configRows.some((row) => row.id === "enableWeekends");
    const hasAppName = configRows.some((row) => row.id === "appName");
    const domain = configRows.some((row) => row.id === "domain");
    const hasFavicon = configRows.some((row) => row.id === "favicon");

    if (!hasEnableWeekends) {
      await trx.insertInto("config").values({ id: "enableWeekends", value: "false" }).execute();
    }
    if (!hasAppName) {
      await trx.insertInto("config").values({ id: "appName", value: "EvenTeis" }).execute();
    }
    if (!domain) {
      await trx.insertInto("config").values({ id: "domain", value: "http://localhost:3000" }).execute();
    }
    if (!hasFavicon) {
      await trx.insertInto("config").values({ id: "favicon", value: "" }).execute();
    }

    const hasMailHostPort = configRows.some((row) => row.id === "mailHostPort");
    const hasMailSecure = configRows.some((row) => row.id === "mailSecure");
    const hasMailUser = configRows.some((row) => row.id === "mailUser");
    const hasMailPassword = configRows.some((row) => row.id === "mailPassword");
    const hasMailFromAddress = configRows.some((row) => row.id === "mailFromAddress");

    if (!hasMailHostPort) {
      await trx.insertInto("config").values({ id: "mailHostPort", value: "" }).execute();
    }
    if (!hasMailSecure) {
      await trx.insertInto("config").values({ id: "mailSecure", value: "false" }).execute();
    }
    if (!hasMailUser) {
      await trx.insertInto("config").values({ id: "mailUser", value: "" }).execute();
    }
    if (!hasMailPassword) {
      await trx.insertInto("config").values({ id: "mailPassword", value: "" }).execute();
    }
    if (!hasMailFromAddress) {
      await trx.insertInto("config").values({ id: "mailFromAddress", value: "" }).execute();
    }

    // Explicit mail switch. Existing installs that already have SMTP fully configured keep sending mail.
    if (!configRows.some((row) => row.id === "mailEnabled")) {
      const valueOf = (id) => configRows.find((row) => row.id === id)?.value;
      const alreadyConfigured = Boolean(valueOf("mailHostPort") && valueOf("mailUser") && valueOf("mailPassword"));
      await trx
        .insertInto("config")
        .values({ id: "mailEnabled", value: alreadyConfigured ? "true" : "false" })
        .execute();
    }

    await trx.schema
      .createTable("mailqueue")
      .ifNotExists()
      .addColumn("id", "varchar(50)", (col) => col.notNull().primaryKey())
      .addColumn("payload", "text", (col) => col.notNull())
      .addColumn("attempts", "integer", (col) => col.defaultTo(0).notNull())
      .addColumn("nextAttempt", "datetime", (col) => col.notNull())
      .execute();

    if (!configRows.some((row) => row.id === "allowDuplicateNames")) {
      await trx.insertInto("config").values({ id: "allowDuplicateNames", value: "false" }).execute();
    }

    await createAdminUser();
  });

  await migrateBookingDatesToUtc();
  await createBookingIndexes();
}

/**
 * Adds the indexes used to find bookings by date and by group, in new and existing installs. It only creates the ones
 * that are missing. The app works without them, just slower, so a failure doesn't stop the startup.
 */
async function createBookingIndexes() {
  const indexes = {
    bookings_date_deleted: ["bookingDate", "deleted"],
    bookings_group: ["groupId"],
  };

  try {
    const { rows } = await sql`SELECT DISTINCT INDEX_NAME AS name FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'`.execute(db);
    const existing = new Set(rows.map((row) => row.name));

    for (const [name, columns] of Object.entries(indexes)) {
      if (existing.has(name)) continue;
      await db.schema.createIndex(name).on("bookings").columns(columns).execute();
      logger.info(`Index ${name} created`);
    }
  } catch (error) {
    logger.error(`Error creating the bookings indexes: ${error.message}`);
  }
}

/**
 * One-off migration: `bookings.bookingDate` used to be a TIMESTAMP holding the booking's wall-clock time
 * interpreted in the server's timezone. It is now a DATETIME holding the UTC instant, so it has no 2038 limit and
 * no longer depends on the server timezone. Existing rows are converted using the server's local timezone, which is
 * the one they were written in. A marker row in `config` makes the conversion run exactly once.
 */
async function migrateBookingDatesToUtc() {
  const MARKER = "bookingDatesUtc";
  if ((await db.selectFrom("config").select("id").where("id", "=", MARKER).execute()).length > 0) return;

  const { rows } = await sql`SELECT DATA_TYPE AS type FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings' AND COLUMN_NAME = 'bookingDate'`.execute(db);
  if (rows[0]?.type === "timestamp") {
    await sql`ALTER TABLE bookings MODIFY bookingDate DATETIME NOT NULL`.execute(db);
  }

  await db.transaction().execute(async (trx) => {
    const wallTimes = await trx.selectFrom("bookings").select(["id", "bookingDate"]).execute();
    for (const { id, bookingDate: w } of wallTimes) {
      const instant = new Date(
        w.getUTCFullYear(),
        w.getUTCMonth(),
        w.getUTCDate(),
        w.getUTCHours(),
        w.getUTCMinutes(),
        w.getUTCSeconds(),
      );
      await trx.updateTable("bookings").set({ bookingDate: instant }).where("id", "=", id).execute();
    }
    await trx.insertInto("config").values({ id: MARKER, value: "1" }).execute();
  });
  logger.info("Booking dates migrated to UTC");
}

/**
 * Checks if a record exists in a table.
 * @async
 * @param {string} table - Table name.
 * @param {string} id - Record ID.
 * @returns {Promise<boolean>} - Returns true if the record exists, false otherwise.
 */
export async function dbCheckExistence(table, id) {
  assertValidTable(table);
  const result = await db.selectFrom(table).select("id").where("id", "=", id).execute();
  return result.length > 0;
}

/**
 * Finds which of the given IDs already exist in a table.
 * @async
 * @param {string} table - Table name.
 * @param {string[]} ids - IDs to look for.
 * @returns {Promise<Set<string>>} - The IDs that exist.
 */
export async function dbGetExistingIds(table, ids) {
  assertValidTable(table);
  if (ids.length === 0) return new Set();
  const rows = await db.selectFrom(table).select("id").where("id", "in", ids).execute();
  return new Set(rows.map((row) => row.id));
}

/**
 * Gets a record from a table by its ID.
 * @async
 * @param {string} table - Table name.
 * @param {string} id - Record ID.
 * @returns {Promise<Object>} - Returns the found record.
 */
export async function dbGetOne(table, id) {
  assertValidTable(table);
  return await db.selectFrom(table).selectAll().where("id", "=", id).execute();
}

/**
 * Gets all records from a table, ordered by ID.
 * @async
 * @param {string} table - Table name.
 * @returns {Promise<Array>} - Returns all records from the table.
 */
export async function dbGetAll(table) {
  assertValidTable(table);
  return await db.selectFrom(table).selectAll().orderBy("id").execute();
}

/**
 * Gets records from a table that meet certain conditions, ordered by ID.
 * @async
 * @param {string} table - Table name.
 * @param {Array|Object} conditions - Conditions to filter the records.
 * @returns {Promise<Array>} - Returns the records that meet the conditions.
 */
export async function dbGetWhere(table, conditions) {
  assertValidTable(table);
  if (!Array.isArray(conditions)) {
    conditions = [conditions];
  }
  let query = db.selectFrom(table).selectAll();
  conditions.forEach((condition) => {
    query = query.where(condition.field, condition.operator, condition.value);
  });
  return await query.orderBy("id").execute();
}

const jsonDate = (column) => sql`DATE_FORMAT(${sql.ref(column)}, '%Y-%m-%dT%H:%i:%s.000Z')`.as(column);

// Columns of the lists that are sent as they are read.
const LIST_COLUMNS = {
  bookings: [
    "id",
    "eventId",
    "space",
    jsonDate("bookingDate"),
    "bookedBy",
    jsonDate("bookedDate"),
    "info",
    "status",
    "deleted",
    "groupId",
  ],
  users: [
    "id",
    "name",
    "email",
    "type",
    "createdBy",
    jsonDate("createdDate"),
    jsonDate("lastLogin"),
    "lang",
    "theme",
    "deleted",
    "sessionVersion",
  ],
};

/**
 * Gets the bookings or users that meet certain conditions, ordered by ID, with their dates already written as JSON and
 * without password hashes.
 * @async
 * @param {"bookings"|"users"} table - Table name.
 * @param {Array} [conditions] - Conditions to filter the records.
 * @returns {Promise<Array>} - Returns the records that meet the conditions.
 */
export async function dbGetList(table, conditions = []) {
  let query = db.selectFrom(table).select(LIST_COLUMNS[table]);
  conditions.forEach(({ field, operator, value }) => {
    query = query.where(field, operator, value);
  });
  return await query.orderBy("id").execute();
}

/**
 * Counts the records of a table that meet certain conditions, without reading them.
 * @async
 * @param {string} table - Table name.
 * @param {Array} [conditions] - Conditions to filter the records.
 * @param {Object<string, Object>} [groups] - Extra counts by name, each with the condition its records must also meet.
 * @returns {Promise<Object<string, number>>} - The `total` and one number per group.
 */
export async function dbCount(table, conditions = [], groups = {}) {
  assertValidTable(table);
  let query = db
    .selectFrom(table)
    .select((eb) => [
      eb.fn.countAll().as("total"),
      ...Object.entries(groups).map(([name, { field, operator, value }]) =>
        eb.fn.count(eb.case().when(field, operator, value).then(1).end()).as(name),
      ),
    ]);
  conditions.forEach((condition) => {
    query = query.where(condition.field, condition.operator, condition.value);
  });
  return (await query.execute())[0];
}

/**
 * Counts all, active and inactive (deleted) records of a table.
 * @async
 * @param {string} table - Table name.
 * @param {Array} [conditions] - Conditions to filter the records.
 * @returns {Promise<{total: number, active: number, inactive: number}>}
 */
export async function dbCountByStatus(table, conditions = []) {
  return await dbCount(table, conditions, {
    active: { field: "deleted", operator: "=", value: false },
    inactive: { field: "deleted", operator: "=", value: true },
  });
}

/**
 * Inserts data into a table.
 * @async
 * @param {string} table - Table name.
 * @param {Object} data - Data to insert.
 * @returns {Promise<Object>} - Returns the result of the insertion.
 */
export async function dbSaveData(table, data) {
  assertValidTable(table);
  return await db.transaction().execute(async (trx) => {
    return await trx.insertInto(table).values(data).execute();
  });
}

/**
 * Updates the data of a record in a table.
 * @async
 * @param {string} table - Table name.
 * @param {string} id - Record ID.
 * @param {Object} data - Data to update.
 * @returns {Promise<Object>} - Returns the result of the update.
 */
export async function dbUpdateData(table, id, data) {
  assertValidTable(table);
  if (Object.keys(data).length === 0) return [];
  return await db.transaction().execute(async (trx) => {
    return await trx.updateTable(table).set(data).where("id", "=", id).execute();
  });
}

/**
 * Updates data based on a where clause (e.g. for group updates)
 */
export async function dbUpdateWhere(table, conditions, data) {
  assertValidTable(table);
  return await db.transaction().execute(async (trx) => {
    if (!Array.isArray(conditions)) {
      conditions = [conditions];
    }
    let query = trx.updateTable(table).set(data);
    conditions.forEach((condition) => {
      query = query.where(condition.field, condition.operator, condition.value);
    });
    return await query.execute();
  });
}

/**
 * Gets the deletion status of a record in a table.
 * @async
 * @param {string} table - Table name.
 * @param {string} id - Record ID.
 * @returns {Promise<boolean>} - Returns the deletion status of the record.
 */
export async function dbGetDeletionStatus(table, id) {
  return await db.transaction().execute(async (trx) => {
    const data = await dbGetOne(table, id);
    return data[0].deleted;
  });
}

/**
 * Switches the deletion status of a record in a table.
 * @async
 * @param {string} table - Table name.
 * @param {string} id - Record ID.
 * @returns {Promise<Object>} - Returns the result of the update.
 */
export async function dbSwitchDeletionStatus(table, id) {
  return await db.transaction().execute(async (trx) => {
    const data = await dbGetOne(table, id);
    return await dbUpdateData(table, id, { deleted: !data[0].deleted });
  });
}

/**
 * Sets the deletion status of a record in a table.
 * @async
 * @param {string} table - Table name.
 * @param {string} id - Record ID.
 * @param {boolean} deletionStatus - Deletion status to set.
 * @returns {Promise<Object>} - Returns the result of the update.
 */
export async function dbSetDeleteStatus(table, id, deletionStatus) {
  return await db.transaction().execute(async (trx) => {
    return await dbUpdateData(table, id, { deleted: deletionStatus });
  });
}

/**
 * Deletes a record from a table.
 * @async
 * @param {string} table - Table name.
 * @param {string} id - Record ID.
 * @returns {Promise<Object>} - Returns the result of the deletion.
 */
export async function dbDeleteData(table, id) {
  assertValidTable(table);
  return await db.transaction().execute(async (trx) => {
    return await trx.deleteFrom(table).where("id", "=", id).execute();
  });
}

/**
 * Whether another active record already uses `value` in `column`. Always false when the admin enabled
 * `allowDuplicateNames`.
 * @async
 * @param {string} table - Table name.
 * @param {string} column - Column holding the name (e.g. "name", "title").
 * @param {string} value - The name to check.
 * @param {string|null} [excludeId] - Record to ignore (the one being edited).
 * @returns {Promise<boolean>}
 */
export async function dbNameTaken(table, column, value, excludeId = null) {
  assertValidTable(table);
  if (typeof value !== "string") return false;
  const allowed = await db.selectFrom("config").select("value").where("id", "=", "allowDuplicateNames").execute();
  if (allowed[0]?.value === "true") return false;
  let query = db.selectFrom(table).select("id").where(column, "=", value.trim()).where("deleted", "=", false);
  if (excludeId) query = query.where("id", "!=", excludeId);
  return (await query.limit(1).execute()).length > 0;
}

/**
 * Deletes all records from all tables in the database.
 * @async
 * @description This function SHOULD NOT be used in the application, only for testing with a clean database.
 */
export async function clearDb() {
  await db.transaction().execute(async (trx) => {
    await trx.deleteFrom("bookings").execute();
    await trx.deleteFrom("events").execute();
    await trx.deleteFrom("categories").execute();
    await trx.deleteFrom("spaces").execute();
    await trx.deleteFrom("passwordresets").execute();
    await trx.deleteFrom("magiclinks").execute();
    await trx.deleteFrom("users").execute();
    await trx.deleteFrom("config").execute();
  });
}

/**
 * Creates the initial admin user if it doesn't exist.
 * @async
 */
async function createAdminUser() {
  const adminEmail = "admin@lolcat.host";
  const adminExists = await dbGetWhere("users", {
    field: "email",
    operator: "=",
    value: adminEmail,
  });

  if (adminExists.length === 0) {
    try {
      const adminPassPath = path.resolve(__dirname, "./data/secrets/adminaccount.key");
      const adminPass = await fs.readFile(adminPassPath, "utf8");

      const adminUser = {
        name: "Administrador",
        email: adminEmail,
        type: "adminUser",
        password: adminPass.trim(),
        createdBy: "System",
      };

      const userService = await import("./userService.js");
      await userService.addUser(adminUser);
    } catch (error) {
      logger.error(`Error creating admin user: ${error.message}`);
    }
  }
}
