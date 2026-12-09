/**
 * What a request log line may hold (P1-10): no query string (it can carry codes or
 * addresses), no headers (cookies, tokens) and only a masked client address.
 * @module api
 */
import { maskIpAddress } from '@zkzok/core/audit';

/** The parts of a request the serializer reads (Fastify's raw log request). */
interface LoggedRequest {
  readonly id: string;
  readonly method: string;
  readonly url?: string;
  readonly ip?: string;
}

/** The request as it appears in the log. */
export interface RequestLogEntry {
  /** Fastify's logger types require an open record. */
  readonly [field: string]: unknown;
  readonly id: string;
  readonly method: string;
  /** The path without its query string. */
  readonly path: string;
  /** Masked (`203.0.x.x`), or `null`. */
  readonly ip: string | null;
}

/**
 * Turns a request into its log entry: id, method, path and masked address.
 *
 * @param request - The request Fastify logs.
 * @returns The safe entry.
 * @see maskIpAddress - how the address is shortened.
 * @see buildServer - plugs it into the logger.
 */
export function sanitizeRequestForLog(request: LoggedRequest): RequestLogEntry {
  return {
    id: request.id,
    method: request.method,
    path: (request.url ?? '').split('?')[0] ?? '',
    ip: maskIpAddress(request.ip),
  };
}

/**
 * Turns a reply into its log entry: the status only (no headers, so no `set-cookie`).
 *
 * @param reply - The reply Fastify logs.
 * @returns The status.
 * @see sanitizeRequestForLog - the request side.
 */
export function sanitizeResponseForLog(reply: { readonly statusCode: number }): {
  statusCode: number;
} {
  return { statusCode: reply.statusCode };
}

/** Logger serializers for `buildServer`. */
export const REQUEST_LOG_SERIALIZERS = {
  req: sanitizeRequestForLog,
  res: sanitizeResponseForLog,
};
