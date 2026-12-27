// The address book, as the popup's settings edit it: one row a contact,
// its name over its address in full, with Remove; and two fields that add
// one, or a list of `Name = address` lines pasted into either. Kept in the
// settings as it changes (`contacts`, one such line each, as the worker
// reads them). A line that is no contact, or is past what a request
// carries, has its row too, marked: it is not dropped unseen.

import { asWalletsWrite, evmAddress } from '../shared/evm-address.ts';
import { addContacts, addressBytes, type ContactLine, contactLines, MAX_CONTACTS, removeContact, settings } from '../shared/settings.ts';
import { onChange } from '../shared/store.ts';
import { describe, short } from '../shared/text.ts';
import type { Contact } from '../shared/types.ts';
import { t } from '../shared/words.ts';
import { element } from './render.ts';

/** `text`'s lines as contacts, when each line that is not empty is one; else nothing. */
function pasted(text: string): Contact[] {
    const lines = contactLines(text);
    return lines.every((line) => line.contact) ? lines.flatMap((line) => line.contact ?? []) : [];
}

/** The first of `text`'s lines that is no contact, when it has several: a list, which a field's one line would run together. */
function strayLine(text: string): string | undefined {
    const lines = contactLines(text);
    return lines.length > 1 ? lines.find((line) => !line.contact)?.text.trim() : undefined;
}

/** Whether `text` is an address of either kind of chain. */
function isAddress(text: string): boolean {
    return addressBytes(text) !== null || evmAddress(text) !== null;
}

/** Builds the address book in `host`. */
export function addressBook(host: HTMLElement): void {
    const rows = element('ul', 'yours-list contacts-list');
    rows.setAttribute('aria-label', t('contacts-list-label'));
    rows.hidden = true;
    const input = (placeholder: string, label: string, kind: string): HTMLInputElement => {
        const node = element('input', `yours-input ${kind}`);
        node.type = 'text';
        node.spellcheck = false;
        node.autocomplete = 'off';
        node.placeholder = placeholder;
        node.setAttribute('aria-label', label);
        node.setAttribute('aria-invalid', 'false');
        return node;
    };
    const name = input(t('contacts-name-placeholder'), t('contacts-name-label'), 'contacts-name');
    const address = input(t('contacts-address-placeholder'), t('contacts-address-label'), 'contacts-address');
    const add = element('button', 'primary yours-add', t('yours-add'));
    add.type = 'button';
    add.setAttribute('aria-label', t('contacts-add-label'));
    const adding = element('div', 'yours-field');
    adding.append(name, address, add);
    const status = element('small', 'yours-status');
    status.setAttribute('role', 'status');
    const unused = element('small', 'yours-limit note');
    host.append(rows, unused, adding, status);

    const say = (text: string, bad = false, at: HTMLInputElement | null = null) => {
        status.textContent = text;
        status.classList.toggle('bad', bad);
        for (const field of [name, address]) field.setAttribute('aria-invalid', String(field === at));
        at?.focus();
    };

    let shown = '';
    /** The rows for the lines of `text`, made anew only when they changed, so a focus in them stays. */
    const show = (text: string) => {
        if (text === shown) return;
        shown = text;
        const lines = contactLines(text);
        rows.replaceChildren(...lines.map(row));
        rows.hidden = lines.length === 0;
        unused.textContent = lines.some((line) => !line.used) ? t('contacts-unused-note', { max: MAX_CONTACTS }) : '';
    };

    const row = (line: ContactLine): HTMLElement => {
        const item = element('li', 'yours-row');
        const what = element('div', 'contact');
        const { contact } = line;
        const called = contact?.name ?? line.text;
        const head = element('strong', 'contact-name', called);
        what.append(head);
        // Spaced for the eye by the layout, and by a space for the screen reader.
        if (!line.used) what.append(' ', element('span', 'contact-unused', t('contacts-unused')));
        const written = contact ? asWalletsWrite(contact.address) : '';
        if (contact) what.append(' ', element('code', 'yours-address', written));
        const remove = element('button', 'small danger', t('yours-remove'));
        remove.type = 'button';
        remove.setAttribute('aria-label', t('contacts-remove-label', { name: called, address: short(written) }));
        remove.addEventListener('click', () => void take(line, called));
        item.append(what, ' ', remove);
        return item;
    };

    /** Takes `line` out, and gives the focus to the row after it, or to the field. */
    const take = async (line: ContactLine, called: string) => {
        const at = contactLines(shown).findIndex((each) => each.line === line.line);
        try {
            await removeContact(line.text);
        } catch (error) {
            say(t('yours-not-removed', { error: describe(error) }), true);
            return;
        }
        show((await settings()).contacts);
        say(t('contacts-removed', { name: called }));
        const left = rows.querySelectorAll('button');
        (left[Math.min(at, left.length - 1)] ?? name).focus();
    };

    /** Keeps `contacts`, a new name taking the place of the one an address had. */
    const keep = async (contacts: Contact[]) => {
        const typed = [name.value, address.value];
        try {
            await addContacts(contacts);
        } catch (error) {
            say(t('yours-not-added', { error: describe(error) }), true);
            return;
        }
        // What was typed while the contact was saved is the next one, and stays.
        if (name.value === typed[0]) name.value = '';
        if (address.value === typed[1]) address.value = '';
        show((await settings()).contacts);
        const [first] = contacts;
        say(
            contacts.length === 1 && first
                ? t('contacts-added', { name: first.name })
                : t('contacts-added-many', { count: contacts.length }),
        );
        name.focus();
    };

    /** Says that `text`, at `field`, is no address. */
    const notAddress = (text: string, field: HTMLInputElement) =>
        say(t('yours-not-address', { words: text.length > 24 ? `${text.slice(0, 24)}…` : text }), true, field);

    /** Adds what the two fields hold; what is wrong stays in its field, said so. */
    const put = async () => {
        const [called, where] = [name.value.trim(), address.value.trim()];
        // A whole `Name = address` typed in one of the fields.
        const whole = pasted(called === '' ? where : where === '' ? called : '');
        if (whole.length > 0) return keep(whole);
        if (called === '') return say(t('contacts-no-name'), true, name);
        if (where === '') return say(t('contacts-no-address'), true, address);
        if (!isAddress(where)) return notAddress(where, address);
        return keep([{ name: called, address: where }]);
    };

    add.addEventListener('click', () => void put());
    for (const field of [name, address]) {
        field.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter') return;
            // Not the form's submit: Enter here adds.
            event.preventDefault();
            void put();
        });
        field.addEventListener('input', () => {
            if (field.getAttribute('aria-invalid') === 'true') say('');
        });
        // A field takes one line: a list of them, pasted, is added as it is, or not at all. Left to the
        // browser, its lines would be joined and read as one contact, by a name made of all but the last address.
        field.addEventListener('paste', (event) => {
            const text = event.clipboardData?.getData('text') ?? '';
            const stray = strayLine(text);
            if (stray !== undefined) {
                event.preventDefault();
                if (isAddress(stray)) say(t('contacts-no-name'), true, field);
                else notAddress(stray, field);
                return;
            }
            const contacts = pasted(text);
            if (contacts.length === 0) return;
            event.preventDefault();
            void keep(contacts);
        });
    }

    onChange('local', (changes) => {
        if ('contacts' in changes) show(changes.contacts ?? '');
    });
    void settings().then(({ contacts }) => {
        show(contacts);
        // For the tests: the list holds what storage did.
        host.dataset.ready = 'true';
    });
}
