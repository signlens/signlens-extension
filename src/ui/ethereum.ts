// The choice to explain Ethereum requests, as the settings and the setup
// page both offer it, and Firefox's question that goes with it: whether
// the site a sign-in is asked on may be sent, to be checked against the
// site the message names (shared/consent.ts). Firefox asks only from a
// click, so the question is put from the click that turns Ethereum on,
// and, while it stands unanswered or refused with Ethereum on, from a
// button of its own.

import { askForSite, siteAllowed } from '../shared/consent.ts';
import { DEFAULTS, settings } from '../shared/settings.ts';
import { local, onChange } from '../shared/store.ts';

/**
 * Keeps `box` as the setting is, wherever it changes, and `ask`, inside
 * `field`, offered while Ethereum is on and the site may not be sent.
 * `save` writes the box's change; the settings' form, which saves each
 * of its fields as it changes, passes none.
 */
export async function ethereumChoice(
    box: HTMLInputElement,
    field: HTMLElement,
    ask: HTMLButtonElement,
    save: ((on: boolean) => void) | null = (on) => void local.set({ evm: on }).catch(() => {}),
): Promise<void> {
    const show = async (): Promise<void> => {
        const allowed = await siteAllowed();
        field.hidden = !box.checked || allowed;
    };
    box.checked = (await settings()).evm;
    await show();
    box.addEventListener('click', () => {
        // Before anything is awaited: Firefox asks only within the click.
        const answered = box.checked ? askForSite() : Promise.resolve();
        save?.(box.checked);
        void answered.then(show);
    });
    ask.addEventListener('click', () => void askForSite().then(show));
    onChange('local', (changes) => {
        if (!('evm' in changes)) return;
        // Taken out of storage, the setting is its default again.
        box.checked = changes.evm === undefined ? DEFAULTS.evm : changes.evm === true;
        void show();
    });
}
