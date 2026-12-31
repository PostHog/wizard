import { unzipSync, type Unzipped } from 'fflate';

export const MAX_EXPANDED_BYTES = 64 * 1024 * 1024;
export const MAX_ENTRIES = 4096;

export function unzipBounded(zip: Uint8Array): Unzipped {
  let expanded = 0;
  let entries = 0;
  const folders = new Set<string>();
  const refuseCount = () => {
    if (entries + folders.size > MAX_ENTRIES) {
      throw new Error(`archive holds more than ${MAX_ENTRIES} entries`);
    }
  };
  return unzipSync(zip, {
    filter: (entry) => {
      expanded += Math.max(entry.size, entry.originalSize);
      if (expanded > MAX_EXPANDED_BYTES) {
        throw new Error(`archive expands past ${MAX_EXPANDED_BYTES} bytes`);
      }
      entries += 1;
      refuseCount();
      if (entry.name.includes(':')) {
        throw new Error('archive entry names a file stream');
      }
      let folder = '';
      for (const segment of entry.name.split(/[\\/]/).slice(0, -1)) {
        folder += `${segment}/`;
        folders.add(folder);
        refuseCount();
      }
      return true;
    },
  });
}
