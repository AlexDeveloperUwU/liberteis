import fs from "fs";
import path from "path";

const ENCODINGS = [
  { name: "br", extension: ".br" },
  { name: "gzip", extension: ".gz" },
];

/**
 * Serves the compressed copy that the client build leaves next to each script and style, when there is one and the
 * browser accepts it. Mount it on the assets path, right before `express.static`.
 * @param {string} directory - Folder that holds the assets.
 * @returns {import("express").RequestHandler}
 */
export const precompressed = (directory) => (req, res, next) => {
  const file = /^\/([\w.-]+\.(?:js|css))$/.exec(req.path)?.[1];
  if (!file || (req.method !== "GET" && req.method !== "HEAD")) return next();

  res.vary("Accept-Encoding");

  const accepted = ENCODINGS.filter(({ name }) => req.acceptsEncodings(name));
  const encoding = accepted.find(({ extension }) => fs.existsSync(path.join(directory, file + extension)));

  if (encoding) {
    res.type(path.extname(file));
    res.set("Content-Encoding", encoding.name);
    req.url = `/${file}${encoding.extension}`;
  }

  next();
};
