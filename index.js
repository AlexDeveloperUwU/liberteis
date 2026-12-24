import e from "express";
import path from "path";
import { fileURLToPath } from "url";
import helmet from "helmet";
import * as logs from "./utils/logger.js";
import session from "express-session";
import MySQLStoreFactory from "express-mysql-session";
import { getKey } from "./utils/secretKey.js";
import { precompressed } from "./utils/precompressed.js";

/**
 * Bootstraps and starts the Express application.
 */
async function main() {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const __filename = path.basename(fileURLToPath(import.meta.url));

  logs.logger.info(`Initializing the application`);

  const MySQLStore = MySQLStoreFactory(session);

  const { dbCreateTables } = await import("./db/dbController.js");
  const { migrateLegacyEncryptedConfig } = await import("./db/configService.js");
  const { startMailQueue } = await import("./utils/mailer.js");
  const { default: apiRouter, apiErrorHandler } = await import("./routes/api.js");

  const app = e();

  const PORT = process.env.PORT || 3000;

  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(helmet.xssFilter());
  app.use(helmet.noSniff());
  app.use(helmet.frameguard({ action: "deny" }));
  app.use(helmet.hsts({ maxAge: 63072000, includeSubDomains: true, preload: true }));
  app.use(
    helmet.contentSecurityPolicy({
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        imgSrc: ["'self'", "data:", "blob:"],
        fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
        connectSrc: ["'self'", "https://api.pwnedpasswords.com"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    }),
  );

  app.use(helmet.originAgentCluster());
  app.use(helmet.referrerPolicy({ policy: "no-referrer" }));
  app.use(logs.httpLogger);

  // Public files don't depend on the user, so they are served before the session is loaded from the database.
  // The URL of a built asset (content hash) or an uploaded image (unique name) never gets other content, so browsers
  // can keep them without asking again.
  const immutable = { immutable: true, maxAge: "1y" };
  const assets = path.join(__dirname, "views", "assets");
  app.use("/assets", precompressed(assets), e.static(assets, immutable));
  // Without this, a missing file would get the page (index.html) with status 200.
  app.use("/assets", (req, res) => res.sendStatus(404));
  app.use("/", e.static(path.join(__dirname, "views")));
  app.use("/uploads", e.static(path.join(__dirname, "data", "uploads"), immutable));

  const sessionOptions = {
    host: process.env.MYSQL_HOST,
    port: "3306",
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE,
    allowPublicKeyRetrieval: true,
    clearExpired: true,
    checkExpirationInterval: 900000,
    expiration: 604800000,
    createDatabaseTable: true,
  };

  const sessionStore = new MySQLStore(sessionOptions);

  app.use(
    session({
      key: "session_cookie",
      secret: getKey(),
      store: sessionStore,
      resave: false,
      saveUninitialized: false,
      cookie: {
        maxAge: 604800000,
        secure: process.env.NODE_ENV === "production",
        httpOnly: true,
        sameSite: "lax",
      },
      // No `proxy` option: the session then follows "trust proxy", so it knows that a request that reached the reverse
      // proxy over HTTPS is secure. With `proxy: false` the secure cookie was never sent.
    }),
  );

  app.use(e.json({ limit: "15mb" }));
  app.use(e.urlencoded({ extended: true, limit: "15mb" }));

  dbCreateTables().then(migrateLegacyEncryptedConfig).then(startMailQueue);

  app.use("/api", apiRouter);
  app.use("/api", apiErrorHandler);

  app.get("/*splat", (req, res) => {
    res.sendFile(path.join(__dirname, "views", "index.html"));
  });

  app.listen(PORT, () => {
    logs.logger.info(`Server is running on port ${PORT}`);
  });
}

main().catch((err) => {
  logs.logger.error(`Failed to start the application: ${err.message}`);
});
