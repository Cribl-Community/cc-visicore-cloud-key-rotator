import type { DiffLine } from '../api/cribl';

// A value Cribl has encrypted, e.g. `"#42:…"`. A long one wraps, so the closing quote may be missing.
const ENCRYPTED_VALUE = /["']?#\d+:[^"'\s]+["']?/g;
// A YAML key that holds secret material, with a value on the same line.
const SECRET_KEY_VALUE = /^([+\- ]\s*(?:-\s*)?\w*(?:secretkey|password|passphrase|token|privatekey|privkey)\w*:\s*)\S.*$/i;

/** How far the text of a diff line is indented, not counting the diff sign. */
function indentOf(content: string): number {
  const body = content.slice(1);
  return body.length - body.trimStart().length;
}

/**
 * The indentation that the rest of a line's value, on the lines that follow, must exceed: that of
 * its key, or of its list dash when the list item is a bare value.
 */
function valueIndent(content: string): number {
  const body = content.slice(1);
  const afterDash = body.trimStart().replace(/^-\s+/, '');
  const hasKey = /^[^\s:]+:(\s|$)/.test(afterDash);
  return hasKey ? body.length - afterDash.length : indentOf(content);
}

/**
 * Replaces secret values in the diff of a YAML file with `[hidden]`: anything Cribl has encrypted,
 * and the value of any key whose name says it is secret. A long or multi-line value continues on
 * deeper-indented lines, which are left out. A diff is shown to say what a commit contains, so
 * these values are hidden even though Cribl stores them encrypted.
 */
export function hideSecrets(lines: DiffLine[]): DiffLine[] {
  const shown: DiffLine[] = [];
  // While set, the lines that follow are the rest of a hidden value if indented deeper than this.
  let hiddenBelow: number | undefined;
  for (const line of lines) {
    if (line.type === 'hunk') {
      hiddenBelow = undefined;
      shown.push(line);
      continue;
    }
    if (hiddenBelow !== undefined) {
      const blank = line.content.slice(1).trim() === '';
      if (blank || indentOf(line.content) > hiddenBelow) continue;
      hiddenBelow = undefined;
    }
    const content = line.content.replace(ENCRYPTED_VALUE, '[hidden]').replace(SECRET_KEY_VALUE, '$1[hidden]');
    if (content !== line.content) hiddenBelow = valueIndent(line.content);
    shown.push({ type: line.type, content });
  }
  return shown;
}
