// Firefox's consent for what leaves the browser beyond the request to sign:
// the site a user is on, which Mozilla counts as browsing activity, and the
// add-on's version, technical data. An add-on may send either only with the
// user's say: the Firefox build declares them as optional data
// (scripts/firefox-manifest.ts), and Firefox asks from a user's click. A
// rating carries each only once allowed, asked from the click that rates;
// an Ethereum sign-in carries the site it is asked on, to be checked
// against the site the message names, only once the site is allowed,
// asked when the user turns Ethereum on. The Firefox build needs Firefox
// 140, the first to ask. The Chrome build declares nothing: its store
// listing says what is sent, and both always go.

import { local } from './store.ts';

/** Mozilla's name for the site a user was on. */
export const SITE_DATA = 'browsingActivity';
/** Mozilla's name for the add-on's version, among other technical data. */
export const VERSION_DATA = 'technicalAndInteraction';

interface DataCollection {
    browser_specific_settings?: { gecko?: { data_collection_permissions?: { optional?: unknown } } };
}

/** Whether this build asks before a rating carries the site and the version: Firefox's, whose manifest lists them as optional data. */
export function asksBeforeRating(manifest: unknown = globalThis.chrome?.runtime?.getManifest?.()): boolean {
    const optional = (manifest as DataCollection | undefined)?.browser_specific_settings?.gecko?.data_collection_permissions?.optional;
    return Array.isArray(optional) && optional.includes(SITE_DATA) && optional.includes(VERSION_DATA);
}

/** Whether the site a user is on may leave the browser: always where nothing is asked, and in Firefox once the user allowed it. */
export async function siteAllowed(): Promise<boolean> {
    return (await ratingAllowed()).site;
}

/**
 * Asks Firefox whether the site a user is on may go with an Ethereum
 * sign-in, so that it is checked against the site the message names.
 * Called from the click that turns Ethereum on, before anything is awaited;
 * nothing where nothing is asked, or the site is allowed already. A refusal
 * changes nothing else: a sign-in is then explained with its site unchecked.
 */
export function askForSite(): Promise<unknown> {
    if (!asksBeforeRating()) return Promise.resolve();
    const request = chrome.permissions.request as unknown as (permissions: { data_collection: string[] }) => Promise<boolean>;
    return request({ data_collection: [SITE_DATA] }).catch(() => false);
}

/** What a rating may carry: both always where nothing is asked, and in Firefox each once the user allowed it. */
export async function ratingAllowed(): Promise<{ site: boolean; version: boolean }> {
    if (!asksBeforeRating()) return { site: true, version: true };
    try {
        const granted = (await chrome.permissions.getAll()) as { data_collection?: unknown };
        const given = Array.isArray(granted.data_collection) ? granted.data_collection : [];
        return { site: given.includes(SITE_DATA), version: given.includes(VERSION_DATA) };
    } catch {
        return { site: false, version: false };
    }
}

/**
 * Asks Firefox whether ratings may carry the site and the version, in one
 * question, and resolves once the user has answered; at once where nothing
 * is asked, or it was asked before, since Firefox's add-on manager changes
 * the answer from then on. Called from the click that rates, before
 * anything is awaited: Firefox asks only from a user's action.
 */
export function askBeforeRating(askedBefore: boolean): Promise<unknown> {
    if (askedBefore || !asksBeforeRating()) return Promise.resolve();
    const request = chrome.permissions.request as unknown as (permissions: { data_collection: string[] }) => Promise<boolean>;
    const answered = request({ data_collection: [SITE_DATA, VERSION_DATA] }).catch(() => false);
    local.set({ ratingAsked: true }).catch(() => {});
    return answered;
}
