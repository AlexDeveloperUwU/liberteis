import { z } from "zod";

/**
 * Request-body schemas for the routes with the most direct exposure to
 * untrusted input. Unknown fields are stripped (zod's default), so a client can never
 * set columns such as `id`, `deleted`, `status` or `groupId` through a body.
 * Lengths mirror the column sizes in db/dbController.js.
 */

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export const magicLinkRequestSchema = z.object({
  email: z.string().email(),
});

export const magicLinkConsumeSchema = z.object({
  token: z.string().min(1),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8),
});

const recurrenceSchema = z.object({
  startDate: z.string().min(1),
  endDate: z.string().min(1),
  timeZone: z.string().max(64).optional(),
  days: z
    .array(
      z.object({
        day: z.union([z.string(), z.number()]),
        time: z
          .string()
          .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/)
          .optional(),
      }),
    )
    .optional(),
});

export const createBookingSchema = z.object({
  eventId: z.string().min(1),
  space: z.string().min(1),
  bookedBy: z.string().min(1).optional(),
  info: z.string().max(500).optional(),
  bookingDate: z.string().optional(),
  recurrence: recurrenceSchema.optional(),
});

export const updateBookingSchema = z.object({
  eventId: z.string().min(1).optional(),
  space: z.string().min(1).optional(),
  info: z.string().max(500).optional(),
  bookingDate: z.string().optional(),
});

export const createEventSchema = z.object({
  title: z.string().min(1).max(200),
  info: z.string().min(1).max(500),
  category: z.string().min(1),
  duration: z.coerce.number().int().min(1).max(1440).optional(),
  createdBy: z.string().min(1).optional(),
});

export const updateEventSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  info: z.string().min(1).max(500).optional(),
  category: z.string().min(1).optional(),
  duration: z.coerce.number().int().min(1).max(1440).optional(),
});

export const idQuerySchema = z.object({ id: z.string().min(1) });

export const optionalIdQuerySchema = z.object({ id: z.string().min(1).optional() }).passthrough();

export const scopeQuerySchema = z.object({ scope: z.enum(["single", "group"]).optional() });

export const eventIdQuerySchema = z.object({ eventId: z.string().min(1) });

export const userIdQuerySchema = z.object({ userId: z.string().min(1) });

export const optionalUserIdQuerySchema = z.object({ userId: z.string().min(1).optional() }).passthrough();

export const categoryIdQuerySchema = z.object({ categoryId: z.string().min(1) });

export const keyQuerySchema = z.object({ key: z.string().min(1) });

export const optionalKeyQuerySchema = z.object({ key: z.string().min(1).optional() });

export const emailQuerySchema = z.object({ email: z.string().email() });

export const resetTokenParamSchema = z.object({ token: z.string().min(1) });

export const createCategorySchema = z.object({
  name: z.string().min(1).max(100),
  spaces: z.array(z.string()),
});

export const updateCategorySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  spaces: z.array(z.string()).optional(),
});

export const createSpaceSchema = z.object({
  name: z.string().min(1).max(100),
  location: z.string().min(1).max(255),
  info: z.string().max(500).optional(),
});

export const updateSpaceSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  location: z.string().min(1).max(255).optional(),
  info: z.string().max(500).optional(),
});

const userTypeSchema = z.enum(["normalUser", "managerUser", "adminUser"]);
const langSchema = z.enum(["en", "es", "gl"]);
const themeSchema = z.enum(["light", "dark", "system"]);

export const createUserSchema = z.object({
  name: z.string().min(1).max(100),
  email: z.string().email().max(255),
  type: userTypeSchema.optional(),
  lang: langSchema.optional(),
});

export const updateUserSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  email: z.string().email().max(255).optional(),
  type: userTypeSchema.optional(),
  lang: langSchema.optional(),
  theme: themeSchema.optional(),
  password: z.string().min(8).optional(),
  currentPassword: z.string().max(200).optional(),
  invalidateOtherSessions: z.boolean().optional(),
});

export const setConfigSchema = z.object({
  key: z.string().min(1),
  value: z.union([z.string(), z.number(), z.boolean()]).transform(String).pipe(z.string().max(255)),
});

/**
 * Parses `req.body` against `schema`, returning the parsed (and
 * type-coerced) data on success or `null` on failure.
 * @param {import('zod').ZodSchema} schema - The schema to validate against.
 * @param {object} body - The request body to validate.
 * @returns {object|null}
 */
export function parseBody(schema, body) {
  const result = schema.safeParse(body);
  return result.success ? result.data : null;
}

/**
 * Parses `req.query` (or `req.params`) against `schema`, returning the parsed
 * data on success or `null` on failure. Same contract as `parseBody`.
 * @param {import('zod').ZodSchema} schema - The schema to validate against.
 * @param {object} query - The query/params object to validate.
 * @returns {object|null}
 */
export function parseQuery(schema, query) {
  const result = schema.safeParse(query);
  return result.success ? result.data : null;
}
