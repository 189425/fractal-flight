/** Enters or leaves fullscreen with the whole page, so the panel comes along. */
export async function toggleFullscreen(): Promise<boolean> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    return true;
  } catch {
    return false; // refused, for example inside an embedded frame
  }
}
