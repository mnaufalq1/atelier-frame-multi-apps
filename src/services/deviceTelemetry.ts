import { useEffect, useState } from "react";
import { DeviceTelemetry } from "../types/studio";
import { getRuntimeInfo } from "./runtimeBridge";

function detectOsAndArch(): { osName: string; arch: string; deviceType: "Desktop" | "Mobile" | "Tablet" } {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const platform = typeof navigator !== "undefined" ? navigator.platform || "" : "";
  const touch = typeof navigator !== "undefined" ? navigator.maxTouchPoints || 0 : 0;

  let osName = "Unknown OS";
  if (/Windows NT 10\.0/i.test(ua)) osName = "Windows 10 / 11";
  else if (/Windows/i.test(ua)) osName = "Windows";
  else if (/Android/i.test(ua)) {
    const ver = ua.match(/Android\s([0-9.]+)/i)?.[1];
    osName = ver ? `Android ${ver}` : "Android";
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    const ver = ua.match(/OS\s([0-9_]+)/i)?.[1]?.replace(/_/g, ".");
    osName = ver ? `iOS ${ver}` : "iOS";
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    const ver = ua.match(/Mac OS X\s([0-9_]+)/i)?.[1]?.replace(/_/g, ".");
    osName = ver ? `macOS ${ver}` : "macOS";
  } else if (/Linux/i.test(ua)) {
    osName = "Linux";
  }

  let arch = "x86_64";
  if (/arm64|aarch64|Apple/i.test(ua) || (/Mac/i.test(platform) && touch > 0)) {
    arch = "ARM64";
  } else if (/arm/i.test(ua)) {
    arch = "ARM";
  } else if (/Win64|x64|x86_64|amd64/i.test(ua + " " + platform)) {
    arch = "x86_64";
  }

  let deviceType: "Desktop" | "Mobile" | "Tablet" = "Desktop";
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    deviceType = "Tablet";
  } else if (/Mobile|iPhone|Android/i.test(ua)) {
    deviceType = "Mobile";
  }

  return { osName, arch, deviceType };
}

function detectGpuRenderer(): string {
  try {
    const canvas = document.createElement("canvas");
    const gl =
      (canvas.getContext("webgl") as WebGLRenderingContext | null) ||
      (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);
    if (!gl) return "WebGL Unavailable";
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    if (dbg) {
      const raw = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
      if (typeof raw === "string" && raw.trim()) {
        // Clean verbose ANGLE wrapper for concise hardware display
        const angleMatch = raw.match(/ANGLE\s*\([^,]+,\s*([^,)]+)/i);
        return angleMatch ? angleMatch[1].trim() : raw.trim();
      }
    }
    const basic = gl.getParameter(gl.RENDERER);
    return typeof basic === "string" && basic ? basic : "Standard GPU";
  } catch {
    return "Standard GPU";
  }
}

export async function collectDeviceTelemetry(): Promise<DeviceTelemetry> {
  const { osName, arch, deviceType } = detectOsAndArch();
  const runtime = await getRuntimeInfo();
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { effectiveType?: string; downlink?: number };
    userAgentData?: {
      platform?: string;
      mobile?: boolean;
      getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string; platformVersion?: string }>;
    };
  };

  let resolvedOs = osName;
  let resolvedArch = arch;
  if (nav.userAgentData?.getHighEntropyValues) {
    try {
      const hints = await nav.userAgentData.getHighEntropyValues(["architecture", "platformVersion"]);
      if (hints.architecture) {
        resolvedArch = hints.architecture.toUpperCase() === "ARM" ? "ARM64" : hints.architecture;
      }
      if (nav.userAgentData.platform === "Windows" && hints.platformVersion) {
        const major = parseInt(hints.platformVersion.split(".")[0], 10);
        if (!Number.isNaN(major)) {
          resolvedOs = major >= 13 ? "Windows 11" : "Windows 10";
        }
      }
    } catch {
      // Ignore permission decline
    }
  }

  const cpuCores = runtime.cpuCores ?? (navigator.hardwareConcurrency || 0);
  const ramLabel = typeof nav.deviceMemory === "number" ? `~${nav.deviceMemory} GB` : "Browser Managed";
  const gpuRenderer = detectGpuRenderer();

  const conn = nav.connection;
  const connectionLabel = navigator.onLine
    ? conn?.effectiveType
      ? `Online (${conn.effectiveType.toUpperCase()})`
      : "Online"
    : "Offline";

  return {
    osName: resolvedOs,
    arch: resolvedArch,
    deviceType,
    cpuCores,
    ramLabel,
    gpuRenderer,
    screenResolution: `${window.screen.width} × ${window.screen.height}`,
    viewportSize: `${window.innerWidth} × ${window.innerHeight}`,
    pixelRatio: Number((window.devicePixelRatio || 1).toFixed(2)),
    touchPoints: navigator.maxTouchPoints || 0,
    online: navigator.onLine,
    connectionLabel,
    language: navigator.language || "en-US",
    runtimeMode: runtime.mode,
    runtimeLabel: runtime.platformLabel,
    hasFfmpeg: runtime.hasFfmpeg,
    hasYtdlp: runtime.hasYtdlp,
  };
}

export function useDeviceTelemetry(): DeviceTelemetry | null {
  const [telemetry, setTelemetry] = useState<DeviceTelemetry | null>(null);

  useEffect(() => {
    let mounted = true;
    const refresh = () => {
      void collectDeviceTelemetry().then((data) => {
        if (mounted) setTelemetry(data);
      });
    };
    refresh();
    window.addEventListener("resize", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      mounted = false;
      window.removeEventListener("resize", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, []);

  return telemetry;
}
