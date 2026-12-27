// What a row's verdict is called, and which is worst: the one ranking the
// toolbar badge and the window's band both go by, and the one line each
// row is summed up in. No DOM, so the worker, the pages and the tests
// share it.

import type { Row, TransactionVerdict, VerdictWord } from './model.ts';
import type { Explanation, Verdict } from './types.ts';
import { spoken, t } from './words.ts';

/**
 * From least to most serious. Blocked ranks above error: both stop the
 * request, and "blocked" is what SignLens found rather than what it could
 * not find out, so it is what a mixed request shows.
 */
const ORDER: readonly VerdictWord[] = ['message', 'ok', 'warning', 'error', 'blocked'];

/** The engine's verdicts in the window's words. */
const WORDS: Readonly<Record<Verdict, TransactionVerdict>> = { ok: 'ok', warn: 'warning', block: 'blocked' };

/** The window's word for the engine's verdict on `explanation`. */
export function verdictOf(explanation: Explanation): TransactionVerdict {
    return WORDS[explanation.verdict];
}

/** The worse of two verdicts. */
export function worse(a: VerdictWord, b: VerdictWord): VerdictWord {
    return ORDER.indexOf(b) > ORDER.indexOf(a) ? b : a;
}

/** A verdict as the tag the window and the popup show, in the interface's language. */
export function verdictText(word: VerdictWord): string {
    return t('verdict-word', { verdict: word });
}

/** The verdict word a row shows. */
export function rowVerdictWord(row: Row): VerdictWord {
    switch (row.kind) {
        case 'explained':
            return row.verdict;
        case 'failed':
            return 'error';
        case 'message':
        case 'consent':
            return 'message';
        case 'address':
            return 'warning';
    }
}

/** The worst verdict among rows: what the band and the badge show. Nothing explained at all is nothing known: an error, never a pass. */
export function worstVerdict(list: readonly Row[]): VerdictWord {
    return list.length === 0 ? 'error' : list.map(rowVerdictWord).reduce(worse, 'message');
}

/** Whether a row has a finding as serious as High: one whose verdict is a warning, the same as for lesser ones, but which nobody should pass on unread. */
export function hasHigh(list: readonly Row[]): boolean {
    return list.some(
        (row) => row.kind === 'explained' && row.findings.some(({ severity }) => severity === 'high' || severity === 'critical'),
    );
}

/** A row in one line: what the band and a history row lead with. */
export function summaryOf(row: Row): string {
    switch (row.kind) {
        case 'explained':
            return row.summary.text;
        case 'failed': {
            // In the interface's words where SignLens has them; else as the page was told.
            const error = row.said ? spoken(row.said) : row.error;
            // A line leads with a capital, whatever the failure's own words.
            return row.scope === 'transaction' ? t('verdict-not-explained', { error }) : error.charAt(0).toUpperCase() + error.slice(1);
        }
        case 'message':
            return t('verdict-message');
        case 'consent':
            return t('verdict-consent', { address: row.address });
        case 'address':
            return t('verdict-address', { addresses: row.claimed.join(t('verdict-list-separator')) });
    }
}
