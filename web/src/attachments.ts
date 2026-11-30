// Files sent with a chat message (api.md §10.2): the limits, checked before anything is sent. Pure, except
// `readAttachment`, which reads a file into base64.
import type { Attachment } from './contract';

const MB = 1024 * 1024;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export const MAX_FILES = 10;
/** E5, E11, E16 refuse a body over 32 MB (413); base64 makes a file a third bigger. */
const MAX_BODY = 32 * MB;

export function isImageType(type: string): boolean {
  return (IMAGE_TYPES as readonly string[]).includes(type);
}

/** A stored attachment's name says whether it is an image (E18 serves it by extension). */
export function isImageName(name: string): boolean {
  return /\.(png|jpe?g|gif|webp)$/i.test(name);
}

/** api.md §10.2: images 5 MB, everything else (PDF included) 10 MB. */
export function limitFor(type: string): number {
  return isImageType(type) ? 5 * MB : 10 * MB;
}

export function formatSize(bytes: number): string {
  return bytes < MB ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / MB).toFixed(1)} MB`;
}

export interface FileInfo { name: string; size: number; type: string }

/** Why `file` cannot go with the files already attached, in plain words; null if it can. */
export function refusal(file: FileInfo, have: readonly FileInfo[]): string | null {
  if (have.length >= MAX_FILES) return `At most ${MAX_FILES} files per message: ${file.name} was not added.`;
  const limit = limitFor(file.type);
  if (file.size > limit) {
    const what = isImageType(file.type) ? 'An image' : 'A file';
    return `${file.name} is ${formatSize(file.size)}. ${what} can be at most ${formatSize(limit)}.`;
  }
  const total = [...have, file].reduce((sum, f) => sum + f.size, 0);
  if ((total * 4) / 3 > MAX_BODY - MB) return `${file.name} was not added: together the files would be over 32 MB. Send it with the next message.`;
  return null;
}

/** A file as E5, E11 and E16 send it: base64, its type (or `application/octet-stream` when the browser names none). */
export function readAttachment(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error(`Could not read ${file.name}.`));
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      resolve({ name: file.name, type: file.type || 'application/octet-stream', data: url.slice(url.indexOf(',') + 1) });
    };
    reader.readAsDataURL(file);
  });
}
