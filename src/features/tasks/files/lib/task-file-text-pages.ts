export const TASK_TEXT_PAGE_BYTES = 64 * 1024;

export function taskTextPageCount(size: number) {
  return Math.max(1, Math.ceil(size / TASK_TEXT_PAGE_BYTES));
}

/** Each boundary falls immediately before the UTF-8 code point containing it.
 * Reading three bytes back and one ahead keeps adjacent pages complementary,
 * even on a direct jump into a four-byte character. Pages are one-based. */
export async function readTaskTextPage(source: Pick<Blob, "size" | "slice">, page: number): Promise<string> {
  if (!Number.isSafeInteger(page) || page < 1 || page > taskTextPageCount(source.size)) throw new RangeError("Page out of range");
  const start = (page - 1) * TASK_TEXT_PAGE_BYTES;
  const end = Math.min(start + TASK_TEXT_PAGE_BYTES, source.size);
  const offset = Math.max(0, start - 3);
  const bytes = new Uint8Array(await source.slice(offset, Math.min(end + 1, source.size)).arrayBuffer());
  const boundary = (index: number) => {
    let cursor = index - offset;
    if (index < source.size) {
      const minimum = Math.max(0, cursor - 3);
      while (cursor > minimum && (bytes[cursor] & 0xc0) === 0x80) cursor--;
    }
    return cursor;
  };
  return new TextDecoder("utf-8", { ignoreBOM: page !== 1 }).decode(bytes.subarray(boundary(start), boundary(end)));
}
