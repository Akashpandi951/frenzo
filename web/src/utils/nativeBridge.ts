declare global {
  interface Window {
    FrenzoAndroid?: {
      setFullscreen?: (enabled: boolean) => void;
    };
    chrome?: {
      webview?: {
        postMessage?: (message: unknown) => void;
      };
    };
  }
}

/**
 * Syncs in-app game fullscreen state with Android immersive mode
 * and Windows Desktop WebView2 window fullscreen when running inside native shells.
 */
export function notifyNativeFullscreen(enabled: boolean): void {
  try {
    window.FrenzoAndroid?.setFullscreen?.(enabled);
  } catch {
    // ignore outside Android WebView
  }
  try {
    window.chrome?.webview?.postMessage?.({ type: 'frenzo:fullscreen', active: enabled });
  } catch {
    // ignore outside Windows WebView2
  }
}
