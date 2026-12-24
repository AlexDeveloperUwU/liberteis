import { brotliCompress, constants, gzip } from "zlib";
import { logger } from "./logger.js";

const MIN_BYTES = 2048;
const CHUNK_SIZE = 64 * 1024;

// A balance between slow networks (fewer bytes) and fast ones (less waiting for the server).
const ENCODERS = {
  br: (content, done) =>
    brotliCompress(content, { chunkSize: CHUNK_SIZE, params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }, done),
  gzip: (content, done) => gzip(content, { chunkSize: CHUNK_SIZE, level: constants.Z_BEST_SPEED }, done),
};

/**
 * Sends JSON responses compressed when the browser accepts it. Status, ETag and the rest of the headers stay as
 * Express would set them.
 * @type {import("express").RequestHandler}
 */
export const compressJson = (req, res, next) => {
  const send = res.send;

  res.send = function (body) {
    const isJson = typeof body === "string" && /^application\/json/.test(res.get("Content-Type"));
    if (!isJson || body.length < MIN_BYTES) return send.call(res, body);

    res.vary("Accept-Encoding");
    const encoding = Object.keys(ENCODERS).find((name) => req.acceptsEncodings(name));
    if (!encoding) return send.call(res, body);

    const content = Buffer.from(body);
    res.set("ETag", req.app.get("etag fn")(content));
    if (req.fresh) return send.call(res, body);

    ENCODERS[encoding](content, (error, compressed) => {
      if (error) {
        logger.error(`Error compressing a response: ${error.message}`);
        return send.call(res, body);
      }
      res.type("json");
      res.set("Content-Encoding", encoding);
      send.call(res, compressed);
    });
    return res;
  };

  next();
};
