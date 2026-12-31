import fs from 'fs';
import path from 'path';

export function regularFilesWithoutFollowingSymlinks(root: string): string[] {
  const files: string[] = [];
  const foldersToList = [root];
  for (let folder = foldersToList.pop(); folder; folder = foldersToList.pop()) {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const entryPath = path.join(folder, entry.name);
      if (entry.isFile()) {
        files.push(entryPath);
        continue;
      }
      if (entry.isDirectory()) foldersToList.push(entryPath);
    }
  }
  return files;
}
