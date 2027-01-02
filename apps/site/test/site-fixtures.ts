// The plans and picture the site's tests build pages with (P5-13): the seeded plans' prices
// and limits (basic, pro, advanced).
import type { SitePlan } from '../src/lib/site-plans.ts';

export const BASIC: SitePlan = {
  id: 'basic',
  monthlyCents: 2900,
  yearlyCents: 27_840,
  trialDays: 14,
  staffSeats: 1,
  locations: 2,
};

export const PRO: SitePlan = {
  id: 'pro',
  monthlyCents: 7900,
  yearlyCents: 75_840,
  trialDays: 14,
  staffSeats: 15,
  locations: 5,
};

export const ADVANCED: SitePlan = {
  id: 'advanced',
  monthlyCents: 29_900,
  yearlyCents: 287_040,
  trialDays: 14,
  staffSeats: null,
  locations: 10,
};

export const PLANS = [BASIC, PRO, ADVANCED];

export const PICTURE = {
  sources: [{ type: 'image/avif', srcSet: '/_astro/hero.avif 1280w' }],
  src: '/_astro/hero.png',
  width: 1280,
  height: 922,
};
