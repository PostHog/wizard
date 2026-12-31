import { unzipSync, type Unzipped } from 'fflate';

export const MAX_EXPANDED_BYTES = 64 * 1024 * 1024;
export const MAX_ENTRIES = 4096;

export function unzipBounded(zip: Uint8Array): Unzipped {
  let expanded = 0;
  let entries = 0;
  return unzipSync(zip, {
    filter: (entry) => {
      expanded += Math.max(entry.size, entry.originalSize);
      if (expanded > MAX_EXPANDED_BYTES) {
        throw new Error(`archive expands past ${MAX_EXPANDED_BYTES} bytes`);
      }
      if (++entries > MAX_ENTRIES) {
        throw new Error(`archive holds more than ${MAX_ENTRIES} entries`);
      }
      if (entry.name.includes(':')) {
        throw new Error('archive entry names a file stream');
      }
      return true;
    },
  });
}
