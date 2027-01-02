/**
 * The site's only script (P5-13): refreshes the plan prices, and shows why a sales form came
 * back unsent. Everything else works without JavaScript.
 * @module site
 */
import { showFormError } from '../lib/form-errors.ts';
import { refreshPlanPrices } from '../lib/plan-prices.ts';

showFormError(document, location.search);
void refreshPlanPrices(document);
