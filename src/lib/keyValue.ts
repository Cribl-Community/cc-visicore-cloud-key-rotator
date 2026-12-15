// How Cribl reads the Access key and Secret key fields of an S3 Destination or S3 Collector that uses
// Manual authentication. From its documentation: the value "can be a constant or a JavaScript expression.
// Enclose values that contain special characters (like /) or JavaScript expressions in single
// quotes or backticks." An AWS secret key nearly always contains `/` or `+`. Which types have such
// fields is recorded with the types, in credentials.ts; every other type takes a key as it stands.

const QUOTES = ["'", '"', '`'];
/** A constant that needs no quotes: letters, digits and underscores only. */
const PLAIN = /^\w*$/;
/** Signs that an unquoted value is a JavaScript expression, not a constant typed without quotes. */
const EXPRESSION_SIGNS = /['"`(){}$]|\bC\.\w/;

/** What a key field holds: the key itself, or an expression that produces it when Cribl runs. */
export type StoredKey = { kind: 'constant'; value: string } | { kind: 'expression' };

/** Reads `text` as one quoted string from end to end. `undefined` when it is not quoted that way. */
function readQuoted(text: string, quote: string): StoredKey | undefined {
  if (text.length < 2 || !text.startsWith(quote) || !text.endsWith(quote)) return undefined;
  const body = text.slice(1, -1);
  let value = '';
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    if (char === '\\') {
      const next = body[i + 1];
      // A key needs no escape other than a quote or a backslash. Anything else is left to Cribl.
      if (next === undefined || !`\\'"\``.includes(next)) return { kind: 'expression' };
      value += next;
      i += 1;
    } else if (char === quote || (quote === '`' && char === '$' && body[i + 1] === '{')) {
      // More than one string, e.g. 'a' + 'b', or a template placeholder: computed, not a constant.
      return { kind: 'expression' };
    } else {
      value += char;
    }
  }
  return { kind: 'constant', value };
}

/** Reads a key field as stored in Cribl. A constant comes back without its quotes. */
export function readStoredKey(stored: string): StoredKey {
  const text = stored.trim();
  for (const quote of QUOTES) {
    const read = readQuoted(text, quote);
    if (read) return read;
  }
  return EXPRESSION_SIGNS.test(text) ? { kind: 'expression' } : { kind: 'constant', value: text };
}

/**
 * Writes a key the way Cribl wants a constant in a key field: as it stands when it is only letters,
 * digits and underscores, otherwise as a single-quoted string.
 */
export function toStoredKey(key: string): string {
  return PLAIN.test(key) ? key : `'${key.replace(/[\\']/g, '\\$&')}'`;
}

/**
 * The key a user typed. Quotes typed around it, the way Cribl's own fields want them, are dropped,
 * so the key is not quoted twice when it is saved.
 */
export function enteredKey(typed: string): string {
  const text = typed.trim();
  for (const quote of QUOTES) {
    const read = readQuoted(text, quote);
    if (read?.kind === 'constant') return read.value;
  }
  return text;
}
