import React, { useState } from "react";
import { KeyRound, CheckCircle2, AlertCircle, Loader2, Eye, EyeOff, Cpu, Save, Monitor, RefreshCw, Server } from "lucide-react";
import { useDeviceTelemetry } from "../services/deviceTelemetry";
import {
  DEFAULT_SETTINGS,
  isTauriRuntime,
  loadSettings,
  saveSettings,
  testAiConnection,
  testCompanionServer,
  updateNativeMediaExtractor,
} from "../services/runtimeBridge";
import { StudioSettings } from "../types/studio";

export const SettingsView: React.FC = () => {
  const telemetry = useDeviceTelemetry();
  const [settings, setSettings] = useState<StudioSettings>(() => loadSettings());
  const [showKey, setShowKey] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingServer, setTestingServer] = useState(false);
  const [serverTestResult, setServerTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [updatingDownloader, setUpdatingDownloader] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveSettings(settings);
    setSavedNotice("Settings saved locally.");
    setTimeout(() => setSavedNotice(null), 2500);
  };

  const handleTest = async () => {
    await saveSettings(settings);
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testAiConnection();
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : "Connection test failed.",
      });
    } finally {
      setTesting(false);
    }
  };

  const handleUpdateDownloader = async () => {
    setUpdatingDownloader(true);
    setUpdateNotice(null);
    try {
      const res = await updateNativeMediaExtractor();
      setUpdateNotice(
        res.updated
          ? `Downloader updated${res.version ? ` (${res.version})` : ""}.`
          : `Downloader is already up to date${res.version ? ` (${res.version})` : ""}.`
      );
    } catch (err) {
      setUpdateNotice(err instanceof Error ? err.message : "Could not update downloader right now.");
    } finally {
      setUpdatingDownloader(false);
    }
  };

  const handleTestServer = async () => {
    await saveSettings(settings);
    setTestingServer(true);
    setServerTestResult(null);
    try {
      const res = await testCompanionServer(settings.companionServerUrl);
      setServerTestResult(res);
    } catch (err) {
      setServerTestResult({
        ok: false,
        message: err instanceof Error ? err.message : "Companion server check failed.",
      });
    } finally {
      setTestingServer(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-3xl w-full mx-auto space-y-6">
      <div className="border-b border-[#2A2E35] pb-4">
        <h1 className="font-display text-2xl font-bold text-[#F2F0EB]">Settings, Device & AI Key</h1>
        <p className="text-sm text-[#8E939E] mt-1">
          Configure your Gemini API key manually, review export defaults, and inspect full hardware details of the device
          running Atelier Frame.
        </p>
      </div>

      {/* Full Host Device & Hardware Inspector */}
      <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F2F0EB]">
            <Monitor className="w-4 h-4 text-[#E85D2A]" />
            Device &amp; Hardware Details
          </div>
          <span className="font-mono-tabular text-xs text-[#8E939E]">
            {telemetry?.connectionLabel || "Checking..."}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <div className="text-[#8E939E]">Operating System</div>
            <div className="text-[#F2F0EB] font-medium mt-1">
              {telemetry ? `${telemetry.osName} (${telemetry.arch})` : "Detecting..."}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <div className="text-[#8E939E]">Device Form Factor</div>
            <div className="text-[#F2F0EB] font-medium mt-1">
              {telemetry
                ? `${telemetry.deviceType} · ${telemetry.touchPoints > 0 ? `${telemetry.touchPoints} Touch Pts` : "Pointer"}`
                : "Detecting..."}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <div className="text-[#8E939E]">CPU Logical Cores</div>
            <div className="font-mono-tabular text-[#F2F0EB] font-medium mt-1">
              {telemetry ? `${telemetry.cpuCores} Threads` : "—"}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <div className="text-[#8E939E]">Device Memory (RAM)</div>
            <div className="font-mono-tabular text-[#F2F0EB] font-medium mt-1">{telemetry?.ramLabel || "—"}</div>
          </div>

          <div className="p-3 rounded-lg bg-[#111214] border border-[#2A2E35] sm:col-span-2">
            <div className="text-[#8E939E]">GPU / Graphics Renderer</div>
            <div className="text-[#F2F0EB] font-medium mt-1 truncate" title={telemetry?.gpuRenderer}>
              {telemetry?.gpuRenderer || "Detecting..."}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <div className="text-[#8E939E]">Screen Resolution</div>
            <div className="font-mono-tabular text-[#F2F0EB] font-medium mt-1">
              {telemetry ? `${telemetry.screenResolution} (${telemetry.pixelRatio}x DPR)` : "—"}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <div className="text-[#8E939E]">Active Viewport</div>
            <div className="font-mono-tabular text-[#F2F0EB] font-medium mt-1">
              {telemetry?.viewportSize || "—"}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <div className="text-[#8E939E]">System Locale</div>
            <div className="font-mono-tabular text-[#F2F0EB] font-medium mt-1">{telemetry?.language || "—"}</div>
          </div>
        </div>

        {/* Friendly App & Media Capabilities Row */}
        <div className="pt-2 border-t border-[#2A2E35] grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <div className="text-[#8E939E] flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-[#E85D2A]" />
              App Mode
            </div>
            <div className="text-[#F2F0EB] font-medium mt-1">{telemetry?.runtimeLabel || "Detecting..."}</div>
          </div>
          <div className="p-3 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <div className="text-[#8E939E]">Video Processing</div>
            <div className="text-[#F2F0EB] font-medium mt-1">
              {telemetry?.hasFfmpeg ? "Hardware & Device Export Ready" : "Standard & Cloud Export Ready"}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <div className="text-[#8E939E]">Social Media Downloader</div>
            <div className="text-[#F2F0EB] font-medium mt-1">
              {telemetry?.hasYtdlp ? "Direct Device Downloader" : "Cloud Media Service"}
            </div>
          </div>
        </div>

        {isTauriRuntime() && (
          <div className="pt-2 border-t border-[#2A2E35] flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[#8E939E]">
              Keep the built-in social media downloader compatible with the latest site updates.
              {updateNotice && <span className="ml-2 text-[#2E9E66] font-medium">{updateNotice}</span>}
            </div>
            <button
              type="button"
              disabled={updatingDownloader}
              onClick={() => void handleUpdateDownloader()}
              className="min-h-[40px] px-3.5 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              {updatingDownloader ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-[#E85D2A]" />
              )}
              Update Downloader
            </button>
          </div>
        )}
      </section>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Manual AI API Key Configuration */}
        <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#202328] border border-[#2A2E35] flex items-center justify-center text-[#E85D2A] shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#F2F0EB]">Gemini API Key (Manual Entry)</h2>
              <p className="text-xs text-[#8E939E] mt-0.5 leading-relaxed">
                Saved privately on this device. Your key is kept local and never shared with external services.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="gemini-key-input" className="block text-xs font-medium text-[#F2F0EB]">
              API Key
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  id="gemini-key-input"
                  type={showKey ? "text" : "password"}
                  value={settings.geminiApiKey}
                  onChange={(e) => setSettings((s) => ({ ...s, geminiApiKey: e.target.value }))}
                  placeholder="AIza..."
                  className="w-full min-h-[44px] pl-3 pr-10 rounded-lg bg-[#111214] border border-[#2A2E35] font-mono-tabular text-sm text-[#F2F0EB] placeholder-[#8E939E]/50 focus:outline-none focus:border-[#E85D2A]"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  aria-label={showKey ? "Hide API key" : "Show API key"}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-[#8E939E] hover:text-[#F2F0EB]"
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button
                type="button"
                onClick={() => void handleTest()}
                disabled={testing}
                className="min-h-[44px] px-4 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] whitespace-nowrap flex items-center gap-2"
              >
                {testing && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />}
                Test Key
              </button>
            </div>
          </div>

          {testResult && (
            <div
              className={`rounded-lg p-3 border text-xs flex items-start gap-2 ${
                testResult.ok
                  ? "border-[#2E9E66]/40 bg-[#2E9E66]/10 text-[#F2F0EB]"
                  : "border-[#DC3E3E]/40 bg-[#DC3E3E]/10 text-[#F2F0EB]"
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-[#2E9E66] shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#DC3E3E] shrink-0 mt-0.5" />
              )}
              <span>{testResult.message}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#F2F0EB]">Studio Assistant & OCR Model</label>
              <select
                value={settings.preferredTextModel}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    preferredTextModel: e.target.value as StudioSettings["preferredTextModel"],
                  }))
                }
                className="w-full min-h-[44px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-sm text-[#F2F0EB] focus:outline-none focus:border-[#E85D2A]"
              >
                <option value="gemini-4-hydrogen">gemini-4-hydrogen (Fast Studio Assistant)</option>
                <option value="gemini-4-neon">gemini-4-neon (Deep Reasoning)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#F2F0EB]">AI Photo HD & Cutout Model</label>
              <select
                value={settings.preferredImageModel}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    preferredImageModel: e.target.value as StudioSettings["preferredImageModel"],
                  }))
                }
                className="w-full min-h-[44px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-sm text-[#F2F0EB] focus:outline-none focus:border-[#E85D2A]"
              >
                <option value="gemini-3.1-flash-lite-image">gemini-3.1-flash-lite-image (Fast Image Edit)</option>
                <option value="gemini-nano-banana-2.1">gemini-nano-banana-2.1 (2K/4K Studio Edit)</option>
              </select>
            </div>
          </div>
        </section>

        {/* Optional Remote Companion Server URL */}
        <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#202328] border border-[#2A2E35] flex items-center justify-center text-[#E85D2A] shrink-0">
              <Server className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#F2F0EB]">Companion Server URL (Optional)</h2>
              <p className="text-xs text-[#8E939E] mt-0.5 leading-relaxed">
                Optional server address for mobile APK fallback downloading and remote AI routing (e.g. your PC or cloud
                server URL). Leave empty to use built-in device tools directly.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="companion-server-input" className="block text-xs font-medium text-[#F2F0EB]">
              Server Base URL
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="companion-server-input"
                type="url"
                value={settings.companionServerUrl || ""}
                onChange={(e) => setSettings((s) => ({ ...s, companionServerUrl: e.target.value }))}
                placeholder="https://your-server.example or http://192.168.1.10:3000"
                className="flex-1 min-h-[44px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] font-mono-tabular text-sm text-[#F2F0EB] placeholder-[#8E939E]/50 focus:outline-none focus:border-[#E85D2A]"
              />
              <button
                type="button"
                onClick={() => void handleTestServer()}
                disabled={testingServer}
                className="min-h-[44px] px-4 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] whitespace-nowrap flex items-center justify-center gap-2 shrink-0"
              >
                {testingServer && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />}
                Test Server
              </button>
            </div>
          </div>

          {serverTestResult && (
            <div
              className={`rounded-lg p-3 border text-xs flex items-start gap-2 ${
                serverTestResult.ok
                  ? "border-[#2E9E66]/40 bg-[#2E9E66]/10 text-[#F2F0EB]"
                  : "border-[#DC3E3E]/40 bg-[#DC3E3E]/10 text-[#F2F0EB]"
              }`}
            >
              {serverTestResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-[#2E9E66] shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#DC3E3E] shrink-0 mt-0.5" />
              )}
              <span>{serverTestResult.message}</span>
            </div>
          )}
        </section>

        {/* Export Defaults */}
        <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#F2F0EB]">Default Export Preferences</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#F2F0EB]">Default Image Format</label>
              <select
                value={settings.defaultImageFormat}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    defaultImageFormat: e.target.value as StudioSettings["defaultImageFormat"],
                  }))
                }
                className="w-full min-h-[44px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-sm text-[#F2F0EB]"
              >
                <option value="png">PNG (Lossless)</option>
                <option value="webp">WebP (Compact)</option>
                <option value="jpeg">JPEG (Universal)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#F2F0EB]">Default Quality</span>
                <span className="font-mono-tabular text-[#8E939E]">{settings.defaultQuality}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={100}
                value={settings.defaultQuality}
                onChange={(e) => setSettings((s) => ({ ...s, defaultQuality: Number(e.target.value) }))}
                className="w-full accent-[#E85D2A] h-11"
              />
            </div>
          </div>
        </section>

        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setSettings({ ...DEFAULT_SETTINGS })}
            className="min-h-[44px] px-4 rounded-lg border border-[#2A2E35] text-xs font-medium text-[#8E939E] hover:text-[#F2F0EB]"
          >
            Reset Defaults
          </button>

          <div className="flex items-center gap-3">
            {savedNotice && <span className="text-xs text-[#2E9E66]">{savedNotice}</span>}
            <button
              type="submit"
              className="min-h-[44px] px-5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-sm font-semibold flex items-center gap-2"
            >
              <Save className="w-4 h-4" />
              Save Settings
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
