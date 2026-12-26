// The settings and their defaults, shared by the worker, the popup and
// the window; the content script asks the worker for the part the page
// needs.

import { base58Decode as decodeAddress } from './base58.ts';
import { evmAddress } from './evm-address.ts';
import type { Mode } from './model.ts';
import { inTurn, local } from './store.ts';
import type { Contact } from './types.ts';
import { followLanguage } from './words.ts';

export interface Settings {
    /** 'passthrough': explain every request, then hand it to the wallet you sign with. 'watch': connect as `address`, explain, and refuse. */
    mode: Mode;
    address: string;
    /** Name of the wallet to pass requests to; empty until one is chosen: a connect to a page with several then asks which (requests.ts), and a page that reconnects by itself gets the first found. */
    upstream: string;
    /** The SignLens API that computes the explanations (beta). Later the engine runs inside the extension and this goes. */
    apiUrl: string;
    rpcUrl: string;
    /** "Show the explanation and ask first": wait for a decision before refusing a request or passing it on. Off, in pass-through mode, a request SignLens would refuse (blocked, or an error) still waits for one; in watch mode none does (`gate.mustAsk`). */
    askFirst: boolean;
    /** The address book, one `Name = address` per line. */
    contacts: string;
    /**
     * Your own addresses, one per line, Solana's and Ethereum's alike: in
     * pass-through mode the only ones SignLens calls "you". An address a
     * page names as yours that is not here is asked about first
     * (requests.ts).
     */
    myAddresses: string;
    /** Look up tokens the snapshot does not list: decimals from the RPC's mint accounts, symbols from the token list, passed to the engine as claims. */
    lookupTokens: boolean;
    tokenApiUrl: string;
    /** Simulate the transaction over the RPC and hold the balance changes against the explanation, as a claim. */
    simulate: boolean;
    /** Read over the RPC the accounts an explanation names (a multisig proposal's stored transaction, a DAO proposal's options), and ask again with them, as claims. */
    lookupAccounts: boolean;
    /** Show the instructions and the details under the effects rather than behind one toggle: the reader's last choice, not a setting. */
    showInstructions: boolean;
    /** The language of the interface and of the explanations, one the interface is worded in; empty for the browser's languages (words.ts). */
    language: string;
    /**
     * Stand before an Ethereum wallet too: SignLens announces itself
     * as a wallet to Ethereum dapps, explains what is to be signed, and
     * passes requests to the wallet `evmUpstream` stands for.
     */
    evm: boolean;
    /** Name of the Ethereum wallet to pass requests to, as it announces itself (MetaMask, Rabby); empty until one is chosen: then the namesake of `upstream`, else the page's only one, else the reader is asked which, and never the first found. Apart from `upstream`: the two need not be one wallet. */
    evmUpstream: string;
    /** The RPC asked what an Ethereum request does not say and an explanation needs: which code a proxy points to and a diamond runs (proxies.ts, diamonds.ts), and the tokens and the holder of a liquidity position it names by number (positions.ts). Asked from the worker, never through the page. */
    ethereumRpcUrl: string;
    /** The same, for Base. */
    baseRpcUrl: string;
}

export const DEFAULTS: Readonly<Settings> = Object.freeze({
    mode: 'passthrough',
    address: '',
    upstream: '',
    apiUrl: 'https://api.signlens.dev',
    rpcUrl: 'https://solana-rpc.publicnode.com',
    askFirst: true,
    contacts: '',
    myAddresses: '',
    lookupTokens: true,
    tokenApiUrl: 'https://lite-api.jup.ag/tokens/v2/search',
    simulate: true,
    lookupAccounts: true,
    showInstructions: false,
    language: '',
    evm: true,
    evmUpstream: '',
    ethereumRpcUrl: 'https://ethereum-rpc.publicnode.com',
    baseRpcUrl: 'https://base-rpc.publicnode.com',
});

/** The endpoints a user can point the extension at. */
export const ENDPOINTS = ['apiUrl', 'rpcUrl', 'tokenApiUrl', 'ethereumRpcUrl', 'baseRpcUrl'] as const;

/** The settings as stored, with the defaults where nothing is stored. */
export async function settings(): Promise<Settings> {
    return { ...DEFAULTS, ...(await local.get(...(Object.keys(DEFAULTS) as (keyof Settings)[]))) };
}

/**
 * Follows the language chosen in the settings (words.ts): a page, before it
 * words itself, and the worker, as it starts. Settings that cannot be read
 * leave the browser's languages to choose.
 */
export async function followChosenLanguage(): Promise<void> {
    const { language } = await local.get('language').catch(() => ({ language: '' }));
    followLanguage(typeof language === 'string' ? language : '');
}

/** The 32 bytes `text` is the base58 of, as a plain array (it travels to the page as JSON), or `null`. */
export function addressBytes(text: unknown): number[] | null {
    const bytes = decodeAddress(text);
    return bytes ? Array.from(bytes) : null;
}

/** The most contacts the API takes with a request: each costs it work. */
export const MAX_CONTACTS = 64;
/** The most of your addresses the API takes with a request, of the request's chain. */
export const MAX_OWN_KEYS = 8;

/** A line of the address book: the contact it holds, if it is one, and whether a request carries it. */
export interface ContactLine {
    /** Its number in the text, from 1. */
    line: number;
    /** The line as it is kept. */
    text: string;
    /** The name and the address, an Ethereum one in lowercase; `null` for a line that is not `Name = address`. */
    contact: Contact | null;
    ethereum: boolean;
    /** Whether a request on its chain carries it: a contact among the first {@link MAX_CONTACTS} of its chain. */
    used: boolean;
}

/** The lines of the address book that are not empty, read. */
export function contactLines(text: string): ContactLine[] {
    const taken = { ethereum: 0, solana: 0 };
    return text.split('\n').flatMap((line, i): ContactLine[] => {
        if (line.trim() === '') return [];
        const match = /^(.+?)\s*=\s*([0-9A-Za-z]+)$/.exec(line.trim());
        const name = match?.[1]?.trim();
        const found = kept(match?.[2] ?? '');
        const read = { line: i + 1, text: line };
        if (!name || !found) return [{ ...read, contact: null, ethereum: false, used: false }];
        const chain = found.ethereum ? 'ethereum' : 'solana';
        taken[chain] += 1;
        return [{ ...read, contact: { name, address: found.address }, ethereum: found.ethereum, used: taken[chain] <= MAX_CONTACTS }];
    });
}

/**
 * The address book as the engine takes it, by chain, since a request
 * carries only its own chain's: the first {@link MAX_CONTACTS} contacts of
 * each, an Ethereum address in lowercase.
 */
export function parseContacts(text: string): { contacts: Contact[]; ethereum: Contact[] } {
    const used = contactLines(text).filter((line) => line.used);
    const of = (ethereum: boolean) => used.flatMap((line) => (line.contact && line.ethereum === ethereum ? [line.contact] : []));
    return { contacts: of(false), ethereum: of(true) };
}

/** Adds `more` to the address book, in turn with any other write that reads first; an address already in it takes its new name where it is. */
export function addContacts(more: readonly Contact[]): Promise<void> {
    return inTurn(async () => {
        const { contacts = '' } = await local.get('contacts');
        const lines = contacts.split('\n').filter((line) => line.trim() !== '');
        for (const { name, address } of more) {
            const held = kept(address)?.address;
            const at = lines.findIndex((line) => contactLines(line)[0]?.contact?.address === held);
            const written = `${name} = ${address}`;
            if (at < 0) lines.push(written);
            else lines[at] = written;
        }
        await local.set({ contacts: lines.join('\n') });
    });
}

/** Takes the first line that is `text` out of the address book, in turn with any other write that reads first; the others stay as they are. */
export function removeContact(text: string): Promise<void> {
    return inTurn(async () => {
        const { contacts = '' } = await local.get('contacts');
        const lines = contacts.split('\n');
        const at = lines.indexOf(text);
        if (at < 0) return;
        lines.splice(at, 1);
        await local.set({ contacts: lines.join('\n') });
    });
}

/**
 * Your addresses a request carries: `mine`, in order, while they are at
 * most {@link MAX_OWN_KEYS}; past that, those the page names first, since
 * they sign, then the rest of `mine` up to the limit.
 */
export function ownKeysFor(claimed: string[], mine: string[]): string[] {
    const keys = [...new Set(mine)];
    if (keys.length <= MAX_OWN_KEYS) return keys;
    const named = claimed.filter((address) => keys.includes(address));
    return [...new Set([...named, ...keys])].slice(0, MAX_OWN_KEYS);
}

/** Your addresses as the settings hold them, read. */
export interface YourAddresses {
    /** Every valid one, in the list's order, once each; an Ethereum one in lowercase. */
    addresses: string[];
    /** The Solana ones among them. */
    solana: string[];
    /** The Ethereum ones among them. */
    ethereum: string[];
    /** The line numbers of the lines that are no address. */
    bad: number[];
}

/** The address a line of your addresses, or of the address book after its name, holds, as it is kept: a Solana one as it is, an Ethereum one in lowercase; `null` for anything else. */
function kept(line: string): { address: string; ethereum: boolean } | null {
    const text = line.trim();
    if (addressBytes(text)) return { address: text, ethereum: false };
    const ethereum = evmAddress(text);
    return ethereum ? { address: ethereum, ethereum: true } : null;
}

/** Your addresses as the settings hold them: the valid lines of `text`, once each, by chain, and the line numbers of the others. */
export function parseAddresses(text: string): YourAddresses {
    const read: YourAddresses = { addresses: [], solana: [], ethereum: [], bad: [] };
    text.split('\n').forEach((line, i) => {
        if (line.trim() === '') return;
        const found = kept(line);
        if (!found) {
            read.bad.push(i + 1);
        } else if (!read.addresses.includes(found.address)) {
            read.addresses.push(found.address);
            (found.ethereum ? read.ethereum : read.solana).push(found.address);
        }
    });
    return read;
}

/** Adds `more` to your addresses in the settings, in turn with any other write that reads first. */
export function addAddresses(more: string[]): Promise<void> {
    return inTurn(async () => {
        const { myAddresses = '' } = await local.get('myAddresses');
        const held = parseAddresses(myAddresses).addresses;
        const added = parseAddresses(more.join('\n')).addresses.filter((address) => !held.includes(address));
        if (added.length > 0) await local.set({ myAddresses: [myAddresses.trimEnd(), ...added].filter(Boolean).join('\n') });
    });
}

/** Takes `address` out of your addresses in the settings, however its line writes it, in turn with any other write that reads first; the other lines stay as they are. */
export function removeAddress(address: string): Promise<void> {
    return inTurn(async () => {
        const { myAddresses = '' } = await local.get('myAddresses');
        const gone = kept(address)?.address ?? address;
        const lines = myAddresses.split('\n');
        const left = lines.filter((line) => (kept(line)?.address ?? line.trim()) !== gone);
        if (left.length < lines.length) await local.set({ myAddresses: left.join('\n') });
    });
}

/**
 * The settings the wallet in the page needs, as the worker answers a
 * `config` message. Never the watched address: every page asks for this,
 * and a site sees that address only once the user allows it (sites.ts).
 */
export function pageConfig(config: Settings): SignLensPage.Config {
    return {
        mode: config.mode,
        upstream: config.upstream,
        evm: config.evm === true,
        evmUpstream: typeof config.evmUpstream === 'string' ? config.evmUpstream : '',
    };
}

/** The address watch mode connects as, with its key as a plain array, or `null` while no valid one is set. */
export function watched(config: Pick<Settings, 'address'>): { address: string; publicKey: number[] } | null {
    const address = config.address.trim();
    const publicKey = addressBytes(address);
    return publicKey ? { address, publicKey } : null;
}
