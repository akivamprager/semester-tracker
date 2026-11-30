// Types for the checker only (npm run check, see jsconfig.json): nothing here reaches the app.

// Everything the app looks up in the page is an HTML element (no SVG), so querySelector /
// closest results get the HTMLElement basics the code uses.
interface Element {
  readonly dataset: DOMStringMap;
  hidden: boolean;
  focus(options?: FocusOptions): void;
}

interface Window {
  /** theme.js */
  trackerTheme: { get(): string; set(pref: string): void; isDark(): boolean };
  /** Opened via the OS ("Open with"), Chromium only */
  launchQueue?: { setConsumer(cb: (params: { files: FileSystemFileHandle[] }) => void): void };
}

interface Navigator {
  /** Window Controls Overlay (installed app on desktop), Chromium only */
  windowControlsOverlay?: EventTarget & { visible: boolean; getTitlebarAreaRect(): DOMRect };
}

interface NotificationOptions {
  actions?: { action: string; title: string }[];
}
