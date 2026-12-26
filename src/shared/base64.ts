// Base64, as transactions, messages and accounts travel in.

/** The bytes of base64 `text`; an error for text that is not base64. */
export function fromBase64(text: string): Uint8Array {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

/** Base64 of `bytes`. */
export function toBase64(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
}
