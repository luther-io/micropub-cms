import { z } from "zod";

export const CONNECTION_NAME_LIMIT = 80;
export const connectionName = z
  .string()
  .trim()
  .max(CONNECTION_NAME_LIMIT)
  .refine((name) => !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(name))
  .transform((name) => name || null);

export const CONNECTION_NAME_ERROR = `Use a single line of up to ${CONNECTION_NAME_LIMIT} characters for the connection name.`;
