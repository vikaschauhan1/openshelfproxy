import { GnomeProxyAdapter } from "./linux/gnome-proxy.js";
import { MacProxyAdapter } from "./macos/macos-proxy.js";
import { WindowsProxyAdapter } from "./windows/windows-proxy.js";
import type { SystemProxyAdapter } from "./types.js";
import { UnsupportedAdapter } from "./unsupported.js";

/** The only place that chooses an operating-system adapter. */
export function createSystemProxyAdapter(opts: { skipDesktopCheck?: boolean } = {}): SystemProxyAdapter {
  switch (process.platform) {
    case "linux":
      return new GnomeProxyAdapter(undefined, undefined, opts.skipDesktopCheck ?? false);
    case "win32":
      return new WindowsProxyAdapter();
    case "darwin":
      return new MacProxyAdapter();
    default:
      return new UnsupportedAdapter(`System proxy changes are not available on ${process.platform} yet.`);
  }
}
