/**
 * Links shown in the "Powered by" footer of every HTML report.
 *
 * Replace these with your own Apify Store page (with your affiliate `fpr` code)
 * and your GitHub repository before publishing. Can also be overridden at
 * runtime with the PROMO_URL / REPO_URL environment variables.
 */
export const PROMO_URL =
    process.env.PROMO_URL ?? 'https://apify.com/B.Bouhacina/accessibility-regression-monitor?fpr=i6ouv';

export const REPO_URL = process.env.REPO_URL ?? 'https://github.com/Weapower/accessibility-regression-monitor';

export const ACTOR_NAME = 'Accessibility Regression Monitor';

/** Named key-value store that keeps one baseline per monitor between runs. */
export const STATE_STORE_NAME = 'a11y-regression-monitor-state';
