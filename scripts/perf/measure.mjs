/**
 * Repeatable performance measurements against a throwaway MySQL database.
 *
 *   node scripts/perf/measure.mjs seed   --env perf.env --size normal|large
 *   node scripts/perf/measure.mjs server --env perf.env [--app <checkout>]
 *   node scripts/perf/measure.mjs api    --env perf.env [--app <checkout>] [--only <regex>]
 *   node scripts/perf/measure.mjs pages  --env perf.env [--app <checkout>] [--only <regex>] [--modes fast,slow]
 *   node scripts/perf/measure.mjs ui     --env perf.env [--app <checkout>] [--only <regex>]
 *   node scripts/perf/measure.mjs soak   --env perf.env [--app <checkout>] [--only <regex>]
 *
 * Every command prints one JSON object. `--app` is the checkout to measure (default: this one), so an old and a new
 * version can be alternated with the same script; it needs `node_modules`, the built client in `views/` and
 * `data/secrets/adminaccount.key`. `--env` is a file with MYSQL_HOST, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE and
 * MYSQL_ROOT_PASSWORD; the database name must start with "liberteis-perf" because `seed` drops and recreates it.
 * `pages`, `ui` and `soak` need Playwright (not a dependency of this project) resolvable through NODE_PATH.
 *
 * The server runs with NODE_ENV=production and the seeded database has mail disabled, so no email is ever sent.
 */
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { parseArgs, parseEnv } from "node:util";
import mysql from "mysql2/promise";
import sharp from "sharp";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "../..");
const { positionals, values: opt } = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: "string" },
    app: { type: "string", default: ROOT },
    size: { type: "string", default: "normal" },
    only: { type: "string", default: "." },
    modes: { type: "string", default: "fast,slow" },
    port: { type: "string", default: "4100" },
  },
});
const APP = path.resolve(opt.app);
const PORT = Number(opt.port);
const BASE = `http://localhost:${PORT}`;
const only = new RegExp(opt.only);
const env = parseEnv(fs.readFileSync(opt.env, "utf8"));
const DB = env.MYSQL_DATABASE;
if (!DB?.startsWith("liberteis-perf")) throw new Error(`Refusing to touch database "${DB}"`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (n) => Math.round(n * 10) / 10;
const quantile = (list, q) =>
  round([...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))]);
const connect = (database = DB) =>
  mysql.createConnection({
    host: env.MYSQL_HOST,
    user: "root",
    password: env.MYSQL_ROOT_PASSWORD,
    database,
    timezone: "Z",
    dateStrings: true,
    allowPublicKeyRetrieval: true,
  });

// ---------------------------------------------------------------- server

/** express-session only sends its Secure cookie over TLS, so the preload flags the plain-HTTP sockets as encrypted. */
const PRELOAD = `data:text/javascript,${encodeURIComponent(
  `import http from "node:http"; const create = http.createServer;
   http.createServer = (...args) => create(...args).on("connection", (socket) => { socket.encrypted = true; });
   (await import("node:module")).syncBuiltinESMExports();`,
)}`;

async function startServer() {
  const started = performance.now();
  const child = spawn(process.execPath, ["--import", PRELOAD, "index.js"], {
    cwd: APP,
    stdio: "ignore",
    env: { ...process.env, NODE_ENV: "production", PORT, DOTENV_CONFIG_PATH: path.resolve(opt.env) },
  });
  process.on("exit", () => child.kill());
  for (;;) {
    const ok = await fetch(`${BASE}/api/config`).then((r) => r.ok, () => false); // prettier-ignore
    if (ok) break;
    if (child.exitCode !== null || performance.now() - started > 60000) throw new Error("Server did not start");
    await sleep(5);
  }
  const startupMs = round(performance.now() - started);
  const status = () => fs.readFileSync(`/proc/${child.pid}/status`, "utf8");
  return {
    startupMs,
    rssMb: () => round(Number(/VmRSS:\s+(\d+)/.exec(status())[1]) / 1024),
    threads: () => Number(/Threads:\s+(\d+)/.exec(status())[1]),
    stop: () => new Promise((resolve) => child.once("exit", resolve).kill()),
  };
}

// ---------------------------------------------------------------- seed

const SIZES = {
  normal: { users: 60, spaces: 8, categories: 6, events: 120, bookings: 2500 },
  large: { users: 600, spaces: 80, categories: 60, events: 1200, bookings: 25000 },
};
const PASSWORD = "PerfPass123!";
const ROLES = { normal: "UPN01", manager: "UPM01", admin: "UPA01" };

async function seed() {
  const size = SIZES[opt.size];
  const root = await connect(null);
  await root.query(`DROP DATABASE IF EXISTS \`${DB}\``);
  await root.query(`CREATE DATABASE \`${DB}\``);
  await root.query(`GRANT ALL ON \`${DB}\`.* TO ?@'%'`, [env.MYSQL_USER]);
  await root.end();
  const server = await startServer(); // creates the tables
  await sleep(1500);
  await server.stop();

  let state = 42;
  const rnd = (n) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((state / 0x7fffffff) * n) % n;
  };
  const pick = (list) => list[rnd(list.length)];
  const used = new Set();
  const newId = (letter) => {
    const chars = () => [65 + rnd(26), 65 + rnd(26), 48 + rnd(10), 48 + rnd(10)].map((c) => String.fromCharCode(c));
    for (;;) {
      const id = letter + chars().sort(() => rnd(3) - 1).join(""); // prettier-ignore
      if (!used.has(id) && used.add(id)) return id;
    }
  };
  const words =
    "lectura taller poesía ciencia debate club cómic teatro música historia galego robótica cine autor charla exposición".split(
      " ",
    );
  const text = (n) => Array.from({ length: n }, () => pick(words)).join(" ");
  const salt = "perf";
  const hash = `${salt}:${crypto.pbkdf2Sync(PASSWORD, salt, 100000, 64, "sha512").toString("hex")}`;
  const now = new Date();
  const deleted = () => rnd(10) === 0;

  const users = Object.entries(ROLES).map(([role, id]) => [id, `Perf ${role}`, `${role}@perf.local`, hash, `${role}User`, "System", now, now, "gl", "light", false, 0]); // prettier-ignore
  while (users.length < size.users) {
    const id = newId("U");
    users.push([id, `${pick(words)} ${text(2)}`, `${id.toLowerCase()}@perf.local`, hash, rnd(10) ? "normalUser" : "managerUser", ROLES.admin, now, now, "gl", "system", deleted(), 0]); // prettier-ignore
  }
  const userIds = users.map((u) => u[0]);
  const staff = [ROLES.manager, ROLES.admin, ...users.filter((u) => u[4] === "managerUser").map((u) => u[0])];
  const spaces = Array.from({ length: size.spaces }, (_, i) => [newId("S"), `Sala ${i + 1} ${pick(words)}`, `Planta ${rnd(4)}`, text(8), pick(staff), i > 5 && deleted()]); // prettier-ignore
  const categories = Array.from({ length: size.categories }, (_, i) => {
    const ids = new Set([0, 1, 2].map((n) => spaces[(i * 3 + n) % spaces.length][0]));
    return [newId("C"), `Categoría ${i + 1} ${pick(words)}`, JSON.stringify([...ids]), pick(staff), i > 4 && deleted()];
  });

  const uploads = path.join(APP, "data/uploads");
  fs.mkdirSync(uploads, { recursive: true });
  const template = path.join(ROOT, "scripts/mock-assets/mock-template.png");
  for (let i = 0; i < 12; i++) {
    const image = sharp(template)
      .resize(1080, 1920)
      .modulate({ hue: i * 30 })
      .avif({ quality: 75, effort: 1 });
    await image.toFile(path.join(uploads, `perf-${i}.avif`));
  }
  const events = Array.from({ length: size.events }, (_, i) => [newId("E"), `${text(2)} ${i + 1}`, text(12), pick([30, 45, 60, 90]), `/uploads/perf-${i % 12}.avif`, categories[i % categories.length][0], rnd(8) ? pick(userIds) : ROLES.normal, i > 20 && deleted()]); // prettier-ignore
  const spacesOf = new Map(categories.map((c) => [c[0], JSON.parse(c[2])]));

  // Weekday slots 08:00-18:00 UTC, 18 months back to 6 months ahead; one booking per space and slot, 40% recurring.
  const taken = new Set();
  const bookings = [];
  const midnight = new Date(now).setUTCHours(0, 0, 0, 0);
  const add = (event, space, by, day, hour, groupId) => {
    const date = new Date(midnight + day * 86400000 + hour * 3600000);
    if ([0, 6].includes(date.getUTCDay()) || taken.has(`${space}${+date}`) || taken.has(`${space}${date - 3600000}`))
      return;
    taken.add(`${space}${+date}`);
    bookings.push([newId("B"), event[0], space, date, by, now, rnd(3) ? text(6) : null, "active", deleted(), groupId]);
  };
  while (bookings.length < size.bookings) {
    const event = pick(events);
    const space = pick(spacesOf.get(event[5]));
    const [by, day, hour] = [rnd(25) ? pick(userIds) : ROLES.normal, rnd(730) - 548, 8 + 2 * rnd(5)];
    if (rnd(15)) add(event, space, by, day, hour, null);
    else
      for (let w = 0, group = `perf-${bookings.length}`; w < 12; w++) add(event, space, by, day + w * 7, hour, group);
  }

  const db = await connect();
  const insert = async (table, columns, rows) => {
    for (let i = 0; i < rows.length; i += 1000)
      await db.query(`INSERT INTO ${table} (${columns}) VALUES ?`, [rows.slice(i, i + 1000)]);
  };
  await db.query("SET time_zone = '+00:00'");
  await insert("users", "id,name,email,hashedPassword,type,createdBy,createdDate,lastLogin,lang,theme,deleted,sessionVersion", users); // prettier-ignore
  await insert("spaces", "id,name,location,info,createdBy,deleted", spaces);
  await insert("categories", "id,name,spaces,createdBy,deleted", categories);
  await insert("events", "id,title,info,duration,coverUrl,category,createdBy,deleted", events);
  await insert("bookings", "id,eventId,space,bookingDate,bookedBy,bookedDate,info,status,deleted,groupId", bookings);
  await db.query("ANALYZE TABLE users, spaces, categories, events, bookings");
  await db.end();
  return Object.fromEntries(Object.entries({ users, spaces, categories, events, bookings }).map(([k, v]) => [k, v.length])); // prettier-ignore
}

// ---------------------------------------------------------------- api

const agent = new http.Agent({ keepAlive: true, maxSockets: 20 });
let ip = 0;

/** Sends one request like a browser would (compression accepted) and times it until the last byte. */
function send(method, url, { cookie, body, type = "application/json" } = {}) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const headers = {
      "accept-encoding": "gzip, deflate, br",
      "x-forwarded-for": `10.0.${(ip >> 8) & 255}.${ip++ & 255}`,
    };
    if (cookie) headers.cookie = cookie;
    if (body) Object.assign(headers, { "content-type": type, "content-length": Buffer.byteLength(body) });
    const req = http.request(BASE + url, { method, headers, agent }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({
          ms: performance.now() - started,
          status: res.statusCode,
          headers: res.headers,
          bytes: raw.length,
          raw,
        });
      });
    });
    req.on("error", reject).end(body);
  });
}

async function login(role) {
  const body = JSON.stringify({ email: `${role}@perf.local`, password: PASSWORD });
  const res = await send("POST", "/api/auth/login", { body });
  return res.headers["set-cookie"][0].split(";")[0];
}

async function api() {
  const db = await connect();
  const one = async (sql) => Object.values((await db.query(sql))[0][0])[0];
  const event = await one("SELECT id FROM events WHERE createdBy = 'UPN01' AND deleted = 0 ORDER BY id LIMIT 1");
  const category = await one(`SELECT category FROM events WHERE id = '${event}'`);
  const space = await one(`SELECT spaces->>'$[0]' FROM categories WHERE id = '${category}'`);
  const booking = await one("SELECT id FROM bookings WHERE bookedBy = 'UPN01' AND deleted = 0 AND bookingDate > NOW() ORDER BY id LIMIT 1"); // prettier-ignore
  const group = await one("SELECT MIN(id) FROM bookings WHERE groupId = (SELECT MAX(groupId) FROM bookings WHERE deleted = 0 AND bookingDate > NOW())"); // prettier-ignore
  await db.query("UPDATE spaces SET deleted = 0 WHERE id = ?", [space]);

  const month = (n) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + n, 1)).toISOString().replace(/^20(\d\d)-(\d\d).*/, "$2/$1"); // prettier-ignore
  const iso = (days) => encodeURIComponent(new Date(Date.now() + days * 86400000).toISOString());
  const window = `startMonth=${month(-1)}&endMonth=${month(1)}&timeZone=Europe/Madrid`;
  const year = new Date().getUTCFullYear() + 3;
  const days = [1, 2, 3, 4, 5].map((day) => ({ day, time: "07:00" }));
  let n = 0;
  const unique = () => `Perf ${++n}`;
  const slot = () => new Date(Date.UTC(year, 0, 1, n++ * 2)).toISOString();
  const boundary = "perf-boundary";
  const form = (fields, file) =>
    Buffer.concat([
      ...Object.entries(fields).map(([k, v]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)), // prettier-ignore
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`), // prettier-ignore
      file,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
  const image = fs.readFileSync(path.join(ROOT, "scripts/mock-assets/mock-template.png"));
  const uploadsBefore = new Set(fs.readdirSync(path.join(APP, "data/uploads")));

  // [role, method, url, body factory, content type]
  const reads = [
    ["anon", "/api/bookings"],
    ["anon", "/api/bookings/dashboard"],
    ["anon", `/api/bookings/dashboard?startDate=${iso(0)}&endDate=${iso(7)}`],
    ["anon", "/api/bookings/count"],
    ["anon", "/api/config"],
    ["anon", "/api/auth/me"],
    ["anon", "/api/utils/version"],
    ["anon", "/"],
    ["admin", "/theme-init.js"],
    ["admin", "/dash/home"],
    ...["normal", "manager", "admin"].flatMap((role) =>
      [
        "/api/auth/me",
        `/api/bookings/dashboard?${window}`,
        "/api/bookings",
        "/api/bookings?status=all",
        "/api/bookings?status=inactive",
        `/api/bookings?${window}`,
        `/api/bookings?id=${booking}`,
        "/api/bookings/count",
        "/api/bookings/count?type=done",
        `/api/bookings/event?eventId=${event}`,
        `/api/bookings/user?userId=${ROLES.normal}`,
        "/api/events",
        "/api/events?status=all",
        `/api/events?id=${event}`,
        "/api/events/count",
        `/api/events/category?categoryId=${category}`,
        "/api/categories",
        `/api/categories?id=${category}`,
        "/api/categories/count",
        "/api/spaces",
        `/api/spaces?id=${space}`,
        "/api/spaces/count",
        `/api/users?id=${ROLES.normal}`,
        "/api/config",
        "/api/config?key=appName",
      ].map((url) => [role, url]),
    ),
    ...["manager", "admin"].flatMap((role) =>
      ["/api/users", "/api/users?status=all", "/api/users/count", "/api/users/emailCheck?email=a@perf.local"].map(
        (url) => [role, url],
      ),
    ),
  ].map(([role, url]) => [role, "GET", url]);
  const json = (make) => () => JSON.stringify(make());
  const bookingBody = () => ({ eventId: event, space, info: "perf" });
  const writes = [
    ["normal", "POST", "/api/bookings", json(() => ({ ...bookingBody(), bookingDate: slot() }))],
    ["normal", "POST", "/api/bookings#recurring", json(() => ({ ...bookingBody(), recurrence: { startDate: `${year + ++n}-01-01`, endDate: `${year + n}-12-31`, timeZone: "Europe/Madrid", days } }))], // prettier-ignore
    ["normal", "PUT", `/api/bookings?id=${booking}`, json(() => ({ info: unique() }))],
    ["normal", "PATCH", `/api/bookings/toggle?id=${booking}`],
    ["manager", "PUT", `/api/bookings?id=${group}&scope=group`, json(() => ({ info: unique() }))],
    ["manager", "PATCH", `/api/bookings/toggle?id=${group}&scope=group`],
    ["normal", "DELETE", `/api/bookings?id=${booking}`],
    ["normal", "POST", "/api/events", () => form({ title: unique(), info: "perf", category }, image), `multipart/form-data; boundary=${boundary}`], // prettier-ignore
    ["normal", "PUT", `/api/events?id=${event}`, json(() => ({ duration: 30 + (n++ % 2) }))],
    ["normal", "PATCH", `/api/events/toggle?id=${event}`],
    ["manager", "POST", "/api/categories", json(() => ({ name: unique(), spaces: [space] }))],
    ["manager", "PUT", `/api/categories?id=${category}`, json(() => ({ spaces: [space] }))],
    ["manager", "PATCH", `/api/categories/toggle?id=${category}`],
    ["manager", "POST", "/api/spaces", json(() => ({ name: unique(), location: "perf", info: "" }))],
    ["manager", "PUT", `/api/spaces?id=${space}`, json(() => ({ info: unique() }))],
    ["manager", "PATCH", `/api/spaces/toggle?id=${space}`],
    [
      "admin",
      "POST",
      "/api/users",
      json(() => ({ name: "Perf new", email: `new${++n}@perf.local`, type: "normalUser" })),
    ],
    ["admin", "PUT", `/api/users?id=${ROLES.normal}`, json(() => ({ lang: "gl" }))],
    ["admin", "PATCH", "/api/users/toggle?id=UPX01"],
    ["admin", "POST", "/api/config", json(() => ({ key: unique(), value: "x" }))],
    ["admin", "PUT", "/api/config", json(() => ({ key: "enableWeekends", value: "false" }))],
    ["admin", "DELETE", "/api/config?key=Perf"],
    ["anon", "POST", "/api/auth/login", json(() => ({ email: "normal@perf.local", password: PASSWORD }))],
    ["anon", "POST", "/api/auth/forgotPassword", json(() => ({ email: "normal@perf.local" }))],
    ["anon", "POST", "/api/auth/magicLink", json(() => ({ email: "normal@perf.local" }))],
    ["anon", "GET", "/api/auth/resetPassword/unknown"],
    ["anon", "POST", "/api/auth/resetPassword", json(() => ({ token: "unknown", password: PASSWORD }))],
    ["anon", "POST", "/api/auth/magicLogin", json(() => ({ token: "unknown" }))],
    ["anon", "POST", "/api/auth/logout"],
  ];

  // Everything the writes touch is restored from this copy afterwards.
  const tables = ["users", "spaces", "categories", "events", "bookings", "config"];
  await db.query("INSERT IGNORE INTO users SELECT 'UPX01','Perf toggle','toggle@perf.local',hashedPassword,'normalUser','UPA01',createdDate,lastLogin,'gl','light',0,0 FROM users WHERE id='UPN01'"); // prettier-ignore
  const backup = Object.fromEntries(await Promise.all(tables.map(async (t) => [t, (await db.query(`SELECT * FROM ${t}`))[0]]))); // prettier-ignore

  const server = await startServer();
  const cookies = { anon: undefined };
  for (const role of Object.keys(ROLES)) cookies[role] = await login(role);
  const digest = `FROM performance_schema.events_statements_summary_by_digest WHERE SCHEMA_NAME = '${DB}' AND DIGEST_TEXT NOT LIKE '%performance_schema%'`; // prettier-ignore
  const results = {};
  try {
    for (const [role, method, url, make, type] of [...reads, ...writes]) {
      const name = `${role} ${method} ${url.replace(/(id|Id)=\w+/g, "$1=…").replace(/(start|end)(Month|Date)=[^&]+/g, "$1$2=…")}`; // prettier-ignore
      if (!only.test(name)) continue;
      const call = () => send(method, url.replace(/#.*/, ""), { cookie: cookies[role], body: make?.(), type });
      const first = await call();
      await call();
      await db.query("TRUNCATE performance_schema.events_statements_summary_by_digest");
      const times = [];
      const isWrite = writes.some((w) => w[2] === url && w[1] === method);
      const [min, max, budget] = isWrite ? [6, 10, 3000] : [15, 60, 1500];
      for (
        const start = performance.now();
        times.length < min || (times.length < max && performance.now() - start < budget);
      )
        // prettier-ignore
        times.push((await call()).ms);
      const [[stats]] = await db.query(`SELECT SUM(COUNT_STAR) q, SUM(SUM_ROWS_EXAMINED) r ${digest}`);
      const result = {
        status: first.status,
        p50: quantile(times, 0.5),
        p95: quantile(times, 0.95),
        bytes: first.bytes,
      };
      result.queries = round(Number(stats.q ?? 0) / times.length);
      result.rowsExamined = Math.round(Number(stats.r ?? 0) / times.length);
      if (!isWrite) {
        const parallel = [];
        const total = result.p50 > 100 ? 40 : 100;
        const start = performance.now();
        await Promise.all(Array.from({ length: 20 }, async () => { while (parallel.length < total) { parallel.push(0); const { ms } = await call(); parallel[parallel.indexOf(0)] = ms; } })); // prettier-ignore
        result.load20 = { p50: quantile(parallel, 0.5), p95: quantile(parallel, 0.95), rps: round((parallel.length / (performance.now() - start)) * 1000) }; // prettier-ignore
      }
      results[name] = result;
    }
    if (only.test("during logins")) {
      // How long other users wait while several people sign in at once.
      const times = [];
      let signingIn = true;
      const email = JSON.stringify({ email: "manager@perf.local", password: PASSWORD });
      const logins = Array.from({ length: 5 }, async () => {
        for (let i = 0; i < 5; i++) await send("POST", "/api/auth/login", { body: email, type: "application/json" });
      });
      Promise.all(logins).then(() => (signingIn = false));
      while (signingIn) times.push((await send("GET", "/api/auth/me", { cookie: cookies.normal })).ms);
      results["during logins GET /api/auth/me"] = { p50: quantile(times, 0.5), p95: quantile(times, 0.95) };
    }
    results.server = { startupMs: server.startupMs, rssAfterLoadMb: server.rssMb() };
  } finally {
    await server.stop();
    await db.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const table of ["passwordresets", "magiclinks", ...tables]) await db.query(`DELETE FROM ${table}`);
    for (const table of tables) {
      const rows = backup[table].map((row) =>
        Object.values(row).map((v) => (Array.isArray(v) ? JSON.stringify(v) : v)),
      );
      const columns = Object.keys(backup[table][0]);
      for (let i = 0; i < rows.length; i += 1000)
        await db.query(`INSERT INTO ${table} (${columns}) VALUES ?`, [rows.slice(i, i + 1000)]);
    }
    await db.end();
    for (const file of fs.readdirSync(path.join(APP, "data/uploads")))
      if (!uploadsBefore.has(file)) fs.unlinkSync(path.join(APP, "data/uploads", file));
  }
  return results;
}

// ---------------------------------------------------------------- browser

/** Serves the Google Fonts files from a local copy (downloaded once), so results don't depend on the internet. */
async function startFontServer() {
  const dir = path.join(os.tmpdir(), "liberteis-perf-fonts");
  const key = path.join(dir, "key.pem");
  const cert = path.join(dir, "cert.pem");
  if (!fs.existsSync(cert)) {
    fs.mkdirSync(dir, { recursive: true });
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "365", "-subj", "/CN=fonts"], { stdio: "ignore" }); // prettier-ignore
  }
  /** Returns the local copy of a file, which is downloaded the first time. */
  const load = (url) => {
    const file = path.join(dir, crypto.createHash("sha1").update(url).digest("hex"));
    if (!fs.existsSync(file)) {
      const ua =
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
      fs.writeFileSync(file, execFileSync("curl", ["-sSf", "--compressed", "-A", ua, url], { maxBuffer: 1e8 }));
    }
    return fs.readFileSync(file);
  };
  // Only the stylesheet of the page and the fonts in it are served: no address to download comes from a request.
  const html = fs.readFileSync(path.join(APP, "views/index.html"), "utf8");
  const cssUrl = html.match(/https:\/\/fonts\.googleapis\.com\/css2[^"]+/)[0].replaceAll("&amp;", "&");
  const fontUrls = load(cssUrl).toString().match(/https:\/\/fonts\.gstatic\.com\/[^)]+/g); // prettier-ignore
  const known = new Map([cssUrl, ...fontUrls].map((url) => [url, url]));
  const handler = (req, res) => {
    const url = known.get(`https://${req.headers.host}${req.url}`);
    if (!url) return res.writeHead(404).end();
    const css = url === cssUrl;
    const gzip = css ? { "content-encoding": "gzip" } : {};
    res.writeHead(200, { "content-type": css ? "text/css" : "font/woff2", "access-control-allow-origin": "*", "cache-control": css ? "private, max-age=86400" : "public, max-age=31536000", ...gzip }); // prettier-ignore
    res.end(css ? require("node:zlib").gzipSync(load(url)) : load(url));
  };
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

async function withBrowser(run) {
  const { chromium } = require("playwright");
  const fonts = await startFontServer();
  const target = `127.0.0.1:${fonts.address().port}`;
  const server = await startServer();
  const cookies = {};
  for (const role of Object.keys(ROLES)) cookies[role] = (await login(role)).split(/=(.*)/s);
  // Through a proxy the browser would skip the local fonts and get them from the internet.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/proxy/i.test(name)));
  const browser = await chromium.launch({
    env,
    args: ["--no-proxy-server", `--host-resolver-rules=MAP fonts.googleapis.com:443 ${target},MAP fonts.gstatic.com:443 ${target}`, "--js-flags=--expose-gc", "--enable-precise-memory-info"], // prettier-ignore
  });
  try {
    return await run(async (role) => {
      const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        viewport: { width: 1280, height: 900 },
        timezoneId: "Europe/Madrid",
      });
      if (cookies[role]) await context.addCookies([{ name: cookies[role][0], value: cookies[role][1], url: BASE, secure: true, httpOnly: true }]); // prettier-ignore
      await context.addInitScript(() => {
        const perf = (window.__perf = { mutated: 0, longTasks: [], lcp: 0 });
        new MutationObserver((list) => {
          if (list.some((m) => document.body?.contains(m.target))) perf.mutated = performance.now();
        }).observe(document, { childList: true, subtree: true, characterData: true });
        new PerformanceObserver((l) => l.getEntries().forEach((e) => perf.longTasks.push(e.duration))).observe({ type: "longtask", buffered: true }); // prettier-ignore
        new PerformanceObserver((l) => l.getEntries().forEach((e) => (perf.lcp = e.startTime))).observe({ type: "largest-contentful-paint", buffered: true }); // prettier-ignore
      });
      const page = await context.newPage();
      page.setDefaultTimeout(300000);
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.enable");
      const net = { requests: 0, bytes: 0, pending: new Set(), idleSince: performance.now() };
      cdp.on("Network.requestWillBeSent", (e) => { if (/^http/.test(e.request.url)) { if (!net.pending.has(e.requestId)) net.requests++; net.pending.add(e.requestId); } }); // prettier-ignore
      const done = (e) => { net.bytes += e.encodedDataLength ?? 0; net.pending.delete(e.requestId); net.idleSince = performance.now(); }; // prettier-ignore
      cdp.on("Network.loadingFinished", done);
      cdp.on("Network.loadingFailed", done);
      /** Resolves once the network and the DOM have been quiet for 400 ms. */
      const settle = async () => {
        for (;;) {
          await sleep(50);
          const quiet = await page.evaluate(() => performance.now() - window.__perf.mutated).catch(() => 0);
          if (!net.pending.size && performance.now() - net.idleSince > 400 && quiet > 400) return;
        }
      };
      return { context, page, cdp, net, settle };
    });
  } finally {
    await browser.close();
    await server.stop();
    fonts.closeAllConnections();
    fonts.close();
  }
}

async function pageList() {
  const db = await connect();
  const id = async (sql) => (await db.query(sql))[0][0].id;
  const event = await id("SELECT id FROM events WHERE createdBy = 'UPN01' AND deleted = 0 ORDER BY id LIMIT 1");
  const booking = await id("SELECT id FROM bookings WHERE bookedBy = 'UPN01' AND deleted = 0 ORDER BY id LIMIT 1");
  const category = await id("SELECT id FROM categories WHERE deleted = 0 ORDER BY id LIMIT 1");
  const space = await id("SELECT id FROM spaces WHERE deleted = 0 ORDER BY id LIMIT 1");
  await db.end();
  return [
    ...["/", "/auth/login", "/auth/forgotPassword", "/auth/resetPassword/x", "/auth/magicLogin/x", "/info/screen", "/error/500", "/nope"].map((url) => ["anon", url]), // prettier-ignore
    ...["/dash/home", "/dash/bookings", "/dash/events"].map((url) => ["normal", url]),
    ...["home", "bookings", "bookings/new", `bookings/edit/${booking}`, "events", "events/new", `events/edit/${event}`, "categories", "categories/new", `categories/edit/${category}`, "spaces", "spaces/new", `spaces/edit/${space}`, "users", "users/new", "users/edit/UPN01", "config", "settings"].map((url) => ["admin", `/dash/${url}`]), // prettier-ignore
  ];
}

const SLOW = {
  offline: false,
  latency: 150,
  downloadThroughput: (1.6 * 1024 * 1024) / 8,
  uploadThroughput: (750 * 1024) / 8,
};

async function pages() {
  return withBrowser(async (open) => {
    const results = {};
    const list = (await pageList()).filter(([role, url]) => only.test(`${role} ${url}`));
    for (const mode of opt.modes.split(","))
      for (const [role, url] of list) {
        const { context, page, cdp, net, settle } = await open(role);
        if (mode === "slow") {
          await cdp.send("Network.emulateNetworkConditions", SLOW);
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
        }
        const visit = async (go) => {
          Object.assign(net, { requests: 0, bytes: 0 });
          await go();
          await settle();
          const data = await page.evaluate(() => ({
            ...window.__perf,
            fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0,
          }));
          return {
            ready: Math.round(data.mutated),
            fcp: Math.round(data.fcp),
            lcp: Math.round(data.lcp),
            requests: net.requests,
            kb: round(net.bytes / 1024),
            longTasks: data.longTasks.length,
            longTaskMs: Math.round(data.longTasks.reduce((a, b) => a + b, 0)),
          };
        };
        const key = `${mode} ${role} ${url.replace(/edit\/.*/, "edit")}`;
        results[key] = {
          cold: await visit(() => page.goto(BASE + url)),
          repeat: await visit(() => page.goto(BASE + url)),
        };
        await context.close();
      }
    return results;
  });
}

/** Time from a user action until the DOM and the network settle, with 4x CPU throttling. */
async function ui() {
  return withBrowser(async (open) => {
    const results = {};
    const steps = [
      [
        "home next month",
        "/dash/home",
        (p) => p.locator("button[aria-label]:has(svg.lucide-chevron-right)").first().click(),
      ],
      ["home list view", "/dash/home", (p) => p.locator("button[aria-label]:has(svg.lucide-list)").first().click()],
      ["home open booking", "/dash/home", (p) => p.locator("[data-booking-id]").first().click()],
      ["bookings search", "/dash/bookings", (p) => p.locator("main input").first().fill("poesía")],
      ["bookings type search", "/dash/bookings", (p) => p.locator("main input").first().pressSequentially("poesía 12", { delay: 60 })], // prettier-ignore
      ["bookings sort", "/dash/bookings", (p) => p.locator("thead button").nth(1).click()],
      ["bookings sort by user", "/dash/bookings", (p) => p.locator("thead button").nth(4).click()],
      ["bookings next page", "/dash/bookings", (p) => p.locator("nav button, main button:has(svg.lucide-chevron-right)").last().click()], // prettier-ignore
      ["bookings filter all", "/dash/bookings", async (p) => { await p.locator("main button[aria-haspopup=listbox]").click(); await p.locator("[role=option]").nth(2).click(); }], // prettier-ignore
      ["events filter all", "/dash/events", async (p) => { await p.locator("main button[aria-haspopup=listbox]").click(); await p.locator("[role=option]").nth(2).click(); }], // prettier-ignore
      ["events search", "/dash/events", (p) => p.locator("main input").first().fill("poesía")],
      ["events sort by creator", "/dash/events", (p) => p.locator("thead button").nth(5).click()],
      ["events sort by category", "/dash/events", (p) => p.locator("thead button").nth(4).click()],
      ["users search", "/dash/users", (p) => p.locator("main input").first().fill("perf")],
      ["users sort", "/dash/users", (p) => p.locator("thead button").nth(1).click()],
      [
        "booking form open events",
        "/dash/bookings/new",
        (p) => p.locator("main button[aria-haspopup=listbox]").first().click(),
      ],
      ["booking form pick event", "/dash/bookings/new", async (p) => { await p.locator("main button[aria-haspopup=listbox]").first().click(); await p.locator("[role=option]").nth(3).click(); }], // prettier-ignore
      ["change language", "/dash/home", async (p) => { await p.locator("nav button, header button").filter({ hasText: "GL" }).first().click(); await p.getByText("English").click(); }], // prettier-ignore
      ["navigate to events", "/dash/home", (p) => p.locator("aside a[href='/dash/events'], a[href='/dash/events']").first().click()], // prettier-ignore
      ["navigate to bookings", "/dash/home", (p) => p.locator("a[href='/dash/bookings']").first().click()],
    ];
    // The steps that wait for the server are also measured on a slow network.
    const slowSteps = steps
      .filter(([name]) => /next month|filter all|pick event|navigate/.test(name))
      .map(([name, url, act]) => [`slow ${name}`, url, act, SLOW]);
    for (const [name, url, act, network] of [...steps, ...slowSteps]) {
      if (!only.test(name)) continue;
      const { context, page, cdp, net, settle } = await open("admin");
      await page.goto(BASE + url);
      await settle();
      if (network) await cdp.send("Network.emulateNetworkConditions", network);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      Object.assign(net, { requests: 0, bytes: 0 });
      const start = await page.evaluate(() => {
        window.__perf.longTasks = [];
        return performance.now();
      });
      await act(page);
      await settle();
      const data = await page.evaluate(() => window.__perf);
      results[name] = {
        done: Math.round(data.mutated - start),
        requests: net.requests,
        kb: round(net.bytes / 1024),
        longTaskMs: Math.round(data.longTasks.reduce((a, b) => a + b, 0)),
      };
      if (name === "change language") {
        const db = await connect();
        await db.query("UPDATE users SET lang = 'gl'");
        await db.end();
      }
      await context.close();
    }
    return results;
  });
}

/** Heap, DOM nodes and listeners of pages kept open for a long (simulated) time or navigated back and forth. */
async function soak() {
  return withBrowser(async (open) => {
    const results = {};
    const sample = async (page, cdp) => {
      await page.evaluate(() => { for (let i = 0; i < 3; i++) globalThis.gc(); }); // prettier-ignore
      await sleep(200);
      await page.evaluate(() => globalThis.gc());
      await cdp.send("Performance.enable");
      const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
      return { heapMb: round(m.JSHeapUsedSize / 1048576), nodes: m.Nodes, listeners: m.JSEventListeners };
    };
    for (const [role, url] of [
      ["anon", "/info/screen"],
      ["admin", "/dash/home"],
      ["admin", "/dash/bookings"],
    ]) {
      // prettier-ignore
      if (!only.test(`open ${url}`)) continue;
      const { context, page, cdp, settle } = await open(role);
      await page.clock.install();
      await page.goto(BASE + url);
      await page.clock.runFor(2000);
      await sleep(1500);
      const before = await sample(page, cdp);
      // 55 minutes in 10-second steps (the public screen reloads itself after 60).
      for (let i = 0; i < 330; i++) {
        await page.clock.runFor(10000);
        if (i % 30 === 29) await sleep(150);
      }
      results[`open 55 min ${url}`] = { before, after: await sample(page, cdp) };
      await context.close();
    }
    if (only.test("navigate")) {
      const { context, page, cdp, settle } = await open("admin");
      await page.goto(`${BASE}/dash/home`);
      await settle();
      const cycle = async () => {
        for (const url of ["/dash/bookings", "/dash/events", "/dash/home"]) {
          await page.locator(`a[href='${url}']`).first().click();
          await page.waitForURL(BASE + url);
          await settle();
        }
      };
      for (let i = 0; i < 2; i++) await cycle();
      const before = await sample(page, cdp);
      for (let i = 0; i < 20; i++) await cycle();
      results["navigate 20 rounds"] = { before, after: await sample(page, cdp) };
      await context.close();
    }
    return results;
  });
}

async function server() {
  const instance = await startServer();
  await sleep(3000);
  const result = { startupMs: instance.startupMs, idleRssMb: instance.rssMb(), threads: instance.threads() };
  await instance.stop();
  return result;
}

const commands = { seed, server, api, pages, ui, soak };
const result = await commands[positionals[0]]();
console.log(JSON.stringify(result, null, 1));
process.exit(0);
