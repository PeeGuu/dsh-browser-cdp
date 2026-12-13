/**
 * src/captcha.ts — human-verification (CAPTCHA) detection probe.
 *
 * The heuristics moved to `src/worker/human-check.ts` when the watch panel and the tool layer kept
 * answering the same question differently (see that file's header). This module keeps the export name
 * `browser-fetch.ts` already imports, so there is exactly ONE copy of the tables and no drift to
 * synchronise by hand.
 */
export { HUMAN_CHECK_PROBE } from './worker/human-check.ts'
