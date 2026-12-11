// SHA-256 through the Web Crypto API, which exists in Node 20+ and in browsers.

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** @param {Uint8Array} bytes */
export async function sha256Hex(bytes) {
  return hex(await globalThis.crypto.subtle.digest('SHA-256', bytes));
}

export const sha256Text = (text) => sha256Hex(new TextEncoder().encode(text));
