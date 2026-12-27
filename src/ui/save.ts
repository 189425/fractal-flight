/** Offers a file for download. */
export function download(content: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(content);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** 2026-12-27-1504, for file names. */
export function timestamp(at = new Date()): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}`;
}

/**
 * Puts a picture on the clipboard, or saves it as a file where the browser
 * won't have that. Takes a promise because browsers only allow this right after
 * a key press or a tap, which is before the picture is finished.
 */
export async function keepPicture(picture: Promise<Blob>): Promise<'copied' | 'saved'> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture })]);
    return 'copied';
  } catch {
    download(await picture, `fractal-flight-${timestamp()}.png`);
    return 'saved';
  }
}
