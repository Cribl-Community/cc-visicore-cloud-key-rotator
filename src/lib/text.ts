/** "1 Destination", "3 Destinations". */
export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

const listFormat = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/** "a", "a and b", "a, b, and c". */
export function listOf(values: string[]): string {
  return listFormat.format(values);
}
