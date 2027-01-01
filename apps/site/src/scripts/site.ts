/**
 * The site's only script (P5-13): refreshes the plan prices. Everything else works without
 * JavaScript.
 * @module site
 */
import { refreshPlanPrices } from '../lib/plan-prices.ts';

void refreshPlanPrices(document);
