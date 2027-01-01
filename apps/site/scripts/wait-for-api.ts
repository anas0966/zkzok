/**
 * Waits up to a minute for the API to answer (P5-13): the site's build reads the plans from
 * it, and the e2e run starts both at once.
 * @module site
 */
import { readSiteConfig } from '../src/lib/site-config.ts';

const { apiUrl } = readSiteConfig(process.env);
for (let attempt = 0; attempt < 60; attempt += 1) {
  const ready = await fetch(`${apiUrl}/health/live`).then(
    (response) => response.ok,
    () => false,
  );
  if (ready) process.exit(0);
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
throw new Error(`The API at ${apiUrl} did not answer within a minute.`);
