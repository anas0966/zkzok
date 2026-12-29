/**
 * The window the admin opens to connect a store's WhatsApp number (P5-10, part 2, ADR-0033).
 * Meta's Embedded Signup needs its JavaScript SDK; it runs in this page only, under its own
 * policy, so the admin's policy never admits a third-party script. With the simulator the page
 * stands in for Meta. Either way the result (Meta's code, the account and the number) goes to
 * the admin on a same-origin `BroadcastChannel`, with the admin's random `state`: Meta's window
 * needs `same-origin-allow-popups`, which cuts the opener link to the admin (`same-origin`).
 * @module notifications
 */
import { randomBytes } from 'node:crypto';
import { createTranslator, getTextDirection, type SupportedLocale } from '@zkzok/i18n';
import { encodeHtmlEntities } from '../mail/index.ts';
import ar from './whatsapp-signup-messages/ar.json' with { type: 'json' };
import en from './whatsapp-signup-messages/en.json' with { type: 'json' };
import { generateSimulatedMetaId } from './simulated-meta-graph.ts';
import type { WhatsappSetup } from './whatsapp-connector.ts';

/** The channel the page answers on; the admin listens on it. */
export const WHATSAPP_SIGNUP_CHANNEL = 'zkzok.whatsappSignup';

/** Meta's SDK, the only script the real page loads from elsewhere. */
const META_SDK_URL = 'https://connect.facebook.net/en_US/sdk.js';

/** The page's texts, per language. */
const SIGNUP_CATALOGS = { ar, en } as const;

/** What the page needs. */
export interface WhatsappSignupPageOptions {
  /** Meta's app (public values), or the simulator. */
  readonly signup: NonNullable<WhatsappSetup['signup']>;
  /** Graph's version for the SDK. */
  readonly apiVersion: string;
  /** The admin's random value, echoed with the result. */
  readonly state: string;
  readonly locale: SupportedLocale;
}

/** The page and the policy it must be served with. */
export interface WhatsappSignupPage {
  readonly html: string;
  readonly contentSecurityPolicy: string;
  /** `same-origin-allow-popups`: Meta's window must reach this page (Meta's requirement). */
  readonly crossOriginOpenerPolicy: string;
}

/**
 * Writes a value into a page's JSON block: `<` is escaped, so no text closes the script.
 *
 * @param value - The value.
 * @returns The JSON.
 */
function encodeScriptJson(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

/**
 * The page's script: it answers the admin once, then closes. `config` holds what the server
 * wrote; with the simulator, the result is already in it.
 */
const SIGNUP_SCRIPT = `
const config = JSON.parse(document.getElementById('signup-config').textContent);
const channel = new BroadcastChannel(config.channel);
const status = document.getElementById('signup-status');
function answer(result, message) {
  channel.postMessage({ state: config.state, ...result });
  status.textContent = message;
  document.querySelectorAll('button').forEach((button) => { button.disabled = true; });
  setTimeout(() => window.close(), 300);
}
if (config.simulated) {
  document.getElementById('signup-finish').addEventListener('click', () => {
    answer({ event: 'FINISH', ...config.simulated }, config.texts.done);
  });
  document.getElementById('signup-cancel').addEventListener('click', () => {
    answer({ event: 'CANCEL' }, config.texts.cancelled);
  });
} else {
  let code = null;
  let session = null;
  const finish = () => {
    if (code && session) {
      answer({ event: 'FINISH', code, wabaId: session.waba_id, phoneNumberId: session.phone_number_id }, config.texts.done);
    }
  };
  window.addEventListener('message', (event) => {
    let host = '';
    try { host = new URL(event.origin).hostname; } catch { return; }
    if (host !== 'facebook.com' && !host.endsWith('.facebook.com')) return;
    let data;
    try { data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data; } catch { return; }
    if (!data || data.type !== 'WA_EMBEDDED_SIGNUP') return;
    if (data.event === 'FINISH' && data.data && data.data.waba_id && data.data.phone_number_id) {
      session = data.data;
      finish();
    } else if (data.event === 'CANCEL') {
      answer({ event: 'CANCEL' }, config.texts.cancelled);
    } else if (data.event === 'ERROR') {
      answer({ event: 'ERROR' }, config.texts.failed);
    }
  });
  window.fbAsyncInit = () => {
    FB.init({ appId: config.appId, autoLogAppEvents: false, xfbml: false, version: config.version });
    document.getElementById('signup-start').disabled = false;
  };
  document.getElementById('signup-start').addEventListener('click', () => {
    status.textContent = config.texts.waiting;
    FB.login((response) => {
      if (response.authResponse && response.authResponse.code) {
        code = response.authResponse.code;
        finish();
      } else if (!session) {
        answer({ event: 'CANCEL' }, config.texts.cancelled);
      }
    }, { config_id: config.configId, response_type: 'code', override_default_response_type: true, extras: { setup: {} } });
  });
}
`;

/** The page's style: plain, readable in both directions. */
const SIGNUP_STYLE = `
body { font: 16px/1.5 system-ui, sans-serif; margin: 0; padding: 32px 24px; color: #111; background: #fff; }
main { max-width: 440px; margin: 0 auto; display: grid; gap: 16px; }
h1 { font-size: 20px; margin: 0; }
p { margin: 0; color: #444; }
div { display: flex; gap: 8px; flex-wrap: wrap; }
button { font: inherit; padding: 10px 16px; border-radius: 8px; border: 1px solid #1877f2; background: #1877f2; color: #fff; cursor: pointer; }
button.secondary { background: #fff; color: #1877f2; }
button:disabled { opacity: 0.5; cursor: default; }
@media (prefers-color-scheme: dark) { body { background: #111; color: #eee; } p { color: #bbb; } button.secondary { background: #111; } }
`;

/**
 * Renders the connect window: Meta's Embedded Signup with its SDK, or the simulator's stand-in.
 *
 * @param options - Meta's app or the simulator, Graph's version, the admin's state and the
 *   language.
 * @returns The page and its policy.
 * @see createWhatsappSetup - where the signup's values come from.
 */
export function renderWhatsappSignupPage(options: WhatsappSignupPageOptions): WhatsappSignupPage {
  const { signup, locale } = options;
  const t = createTranslator(locale, SIGNUP_CATALOGS[locale]);
  const nonce = randomBytes(16).toString('base64');
  const texts = {
    waiting: t('waiting'),
    cancelled: t('cancelled'),
    failed: t('failed'),
    done: t('done'),
  };
  const config = {
    channel: WHATSAPP_SIGNUP_CHANNEL,
    state: options.state,
    texts,
    ...(signup.simulated
      ? {
          simulated: {
            code: `sim_${randomBytes(16).toString('hex')}`,
            wabaId: generateSimulatedMetaId(),
            phoneNumberId: generateSimulatedMetaId(),
          },
        }
      : { appId: signup.appId, configId: signup.configId, version: options.apiVersion }),
  };
  const body = signup.simulated
    ? `<h1>${encodeHtmlEntities(t('simulated.title'))}</h1>
<p>${encodeHtmlEntities(t('simulated.intro'))}</p>
<div><button id="signup-finish" type="button">${encodeHtmlEntities(t('simulated.finish'))}</button>
<button id="signup-cancel" type="button" class="secondary">${encodeHtmlEntities(t('simulated.cancel'))}</button></div>`
    : `<h1>${encodeHtmlEntities(t('title'))}</h1>
<p>${encodeHtmlEntities(t('intro'))}</p>
<div><button id="signup-start" type="button" disabled>${encodeHtmlEntities(t('start'))}</button></div>`;
  const sdk = signup.simulated
    ? ''
    : `<script nonce="${nonce}" async defer crossorigin="anonymous" src="${META_SDK_URL}"></script>`;
  const html = `<!doctype html>
<html lang="${locale}" dir="${getTextDirection(locale)}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${encodeHtmlEntities(signup.simulated ? t('simulated.title') : t('title'))}</title>
<style nonce="${nonce}">${SIGNUP_STYLE}</style></head>
<body><main>${body}
<p id="signup-status" role="status" aria-live="polite"></p></main>
<script type="application/json" id="signup-config">${encodeScriptJson(config)}</script>
<script nonce="${nonce}">${SIGNUP_SCRIPT}</script>${sdk}
</body></html>`;
  // Meta's own hosts, only on the real page; the simulator's page loads nothing.
  const meta = signup.simulated
    ? { script: '', connect: '', frame: '', image: '' }
    : {
        script: ' https://connect.facebook.net',
        connect: ' https://*.facebook.com https://*.facebook.net',
        frame: ' https://*.facebook.com',
        image: ' https://*.facebook.com https://*.fbcdn.net',
      };
  const contentSecurityPolicy = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'${meta.script}`,
    `style-src 'nonce-${nonce}'`,
    `connect-src${meta.connect || " 'none'"}`,
    `frame-src${meta.frame || " 'none'"}`,
    `img-src${meta.image || " 'none'"}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  return { html, contentSecurityPolicy, crossOriginOpenerPolicy: 'same-origin-allow-popups' };
}
