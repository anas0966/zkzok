/**
 * The carrier simulator's pages (P5-08): served by this API for development and tests, only
 * with `SHIPPING_SIMULATOR`, never in production. A label is a one-page PDF, a tracking
 * number has a page, and `POST /shipping-simulator/events` (with the simulator's key) sends a
 * store's app endpoint a signed tracking update or cash remittance, as a carrier would.
 * @module api
 */
import { signWebhookBody } from '@zkzok/app-sdk/connections';
import { SHIPMENT_TRACKING_STATUSES } from '@zkzok/app-sdk/shipping';
import { encodeHtmlEntities } from '@zkzok/core/mail';
import type { FastifyInstance } from 'fastify';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/** What the simulator's pages need. */
export interface ShippingSimulatorDependencies {
  /** The key `POST /shipping-simulator/events` asks for. */
  readonly apiKey: string;
  readonly webhookSecret: string;
  /**
   * Sends a signed webhook to a store's app endpoint (`/shipping/v1/webhooks/:appId/:storeId`).
   *
   * @param appId - The shipping app.
   * @param storeId - The store.
   * @param body - The event.
   * @param signature - Its signature header.
   * @returns The endpoint's status.
   */
  readonly deliverWebhook: (
    appId: string,
    storeId: string,
    body: string,
    signature: string,
  ) => Promise<number>;
}

/** An event the simulator is asked to send. */
const SIMULATED_EVENT_REQUEST = z.object({
  appId: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/u),
  storeId: z.uuid(),
  tracking: z
    .object({ shipmentRef: z.string().min(1).max(100), status: z.enum(SHIPMENT_TRACKING_STATUSES) })
    .optional(),
  remittance: z
    .object({
      currency: z.string().length(3),
      shipments: z
        .array(
          z.object({ shipmentRef: z.string().min(1).max(100), amount: z.number().int().min(0) }),
        )
        .min(1)
        .max(500),
    })
    .optional(),
});

/**
 * Builds a label: the smallest valid one-page PDF, with the shipment's reference on it.
 *
 * @param reference - The shipment's reference.
 * @returns The PDF's bytes.
 */
function buildLabelPdf(reference: string): Buffer {
  const text = `(Simulated label ${reference.replace(/[()\\]/gu, '')}) Tj`;
  const stream = `BT /F1 18 Tf 40 760 Td ${text} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${String(stream.length)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

/**
 * Tells whether a request carries the simulator's key, in constant time.
 *
 * @param header - The `authorization` header.
 * @param apiKey - The key.
 * @returns True when it is `Bearer <key>`.
 */
function hasSimulatorKey(header: string | undefined, apiKey: string): boolean {
  const sent = Buffer.from(header ?? '');
  const expected = Buffer.from(`Bearer ${apiKey}`);
  return sent.length === expected.length && timingSafeEqual(sent, expected);
}

/**
 * Registers the carrier simulator's pages: labels, tracking pages and the event endpoint.
 *
 * @param app - The Fastify instance.
 * @param deps - Its key, webhook secret and delivery.
 * @returns Nothing; the routes are added to `app`.
 * @see createSimulatedShippingRegistry - the carrier these pages belong to.
 */
export function registerShippingSimulatorRoutes(
  app: FastifyInstance,
  deps: ShippingSimulatorDependencies,
): void {
  app.get('/shipping-simulator/labels/:file', async (request, reply) => {
    const { file } = request.params as { file: string };
    const reference = /^(shp_sim_[a-f0-9]{32})\.pdf$/u.exec(file)?.[1];
    if (!reference) return reply.code(404).send({ error: { code: 'not_found' } });
    return reply.type('application/pdf').send(buildLabelPdf(reference));
  });
  app.get('/shipping-simulator/track/:number', async (request, reply) => {
    const { number } = request.params as { number: string };
    if (!/^SIM\d{1,12}$/u.test(number))
      return reply.code(404).send({ error: { code: 'not_found' } });
    return reply
      .type('text/html; charset=utf-8')
      .send(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tracking ${encodeHtmlEntities(number)}</title></head><body><h1>Shipment ${encodeHtmlEntities(number)}</h1><p>Simulated carrier tracking.</p></body></html>`,
      );
  });
  app.post('/shipping-simulator/events', async (request, reply) => {
    if (!hasSimulatorKey(request.headers.authorization, deps.apiKey)) {
      return reply.code(401).send({ error: { code: 'unauthorized' } });
    }
    const parsed = SIMULATED_EVENT_REQUEST.safeParse(request.body);
    if (!parsed.success || (!parsed.data.tracking && !parsed.data.remittance)) {
      return reply.code(400).send({ error: { code: 'invalid_event' } });
    }
    const { appId, storeId, tracking, remittance } = parsed.data;
    const now = new Date().toISOString();
    const body = JSON.stringify({
      id: `evt_sim_${randomUUID().replaceAll('-', '')}`,
      type: tracking ? `shipment.${tracking.status}` : 'remittance.paid',
      ...(tracking ? { tracking: { ...tracking, occurredAt: now } } : {}),
      ...(remittance
        ? {
            remittance: {
              batchRef: `RMT-${randomUUID().slice(0, 8).toUpperCase()}`,
              amount: remittance.shipments.reduce((sum, shipment) => sum + shipment.amount, 0),
              currency: remittance.currency,
              remittedAt: now,
              shipments: remittance.shipments,
            },
          }
        : {}),
    });
    const status = await deps.deliverWebhook(
      appId,
      storeId,
      body,
      signWebhookBody(deps.webhookSecret, body),
    );
    return reply.send({ delivered: status === 200, status });
  });
}
