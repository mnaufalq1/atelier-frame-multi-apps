import React, { useEffect, useState } from "react";
import { KeyRound, CheckCircle2, AlertCircle, Loader2, Eye, EyeOff, Cpu, Save, Monitor, RefreshCw, Server, ShieldCheck } from "lucide-react";
import { useDeviceTelemetry } from "../services/deviceTelemetry";
import {
  AppPermissionsStatus,
  checkAppPermissions,
  DEFAULT_SETTINGS,
  isTauriRuntime,
  loadSettings,
  requestAppPermissions,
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
  const [permStatus, setPermStatus] = useState<AppPermissionsStatus | null>(null);
  const [requestingPerm, setRequestingPerm] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    void checkAppPermissions().then(setPermStatus);
  }, []);

  const handleRequestPermissions = async () => {
    setRequestingPerm(true);
    try {
      const next = await requestAppPermissions();
      setPermStatus(next);
      window.setTimeout(() => {
        void checkAppPermissions().then(setPermStatus);
      }, 900);
    } finally {
      setRequestingPerm(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveSettings(settings);
    setSavedNotice("Pengaturan disimpan di perangkat.");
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
        message: err instanceof Error ? err.message : "Pengujian koneksi gagal.",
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
          ? `Pengunduh diperbarui${res.version ? ` (${res.version})` : ""}.`
          : `Pengunduh sudah versi terbaru${res.version ? ` (${res.version})` : ""}.`
      );
    } catch (err) {
      setUpdateNotice(err instanceof Error ? err.message : "Gagal memperbarui pengunduh saat ini.");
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
        message: err instanceof Error ? err.message : "Pemeriksaan server pendamping gagal.",
      });
    } finally {
      setTestingServer(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-3xl w-full mx-auto space-y-6 pb-8">
      <div className="border-b border-[#2A2E35] pb-4">
        <h1 className="font-display text-2xl font-bold text-[#F2F0EB]">Pengaturan &amp; Info Perangkat</h1>
        <p className="text-sm text-[#8E939E] mt-1">
          Atur kunci API Gemini opsional, preferensi ekspor bawaan, izin perangkat, dan detail spesifikasi perangkat keras.
        </p>
      </div>

      {/* Full Host Device & Hardware Inspector */}
      <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F2F0EB]">
            <Monitor className="w-4 h-4 text-[#E85D2A]" />
            Detail Perangkat &amp; Perangkat Keras
          </div>
          <span className="font-mono-tabular text-xs text-[#8E939E]">
            {telemetry?.connectionLabel || "Memeriksa..."}
          </span>
        </div>

        <div className="rounded-lg border border-[#2A2E35] overflow-hidden grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-[#2A2E35] text-xs">
          <div className="p-3 bg-[#14161A]">
            <div className="text-[#8E939E]">Sistem Operasi</div>
            <div className="text-[#F2F0EB] font-medium mt-1">
              {telemetry ? `${telemetry.osName} (${telemetry.arch})` : "Mendeteksi..."}
            </div>
          </div>

          <div className="p-3 bg-[#14161A]">
            <div className="text-[#8E939E]">Jenis Perangkat</div>
            <div className="text-[#F2F0EB] font-medium mt-1">
              {telemetry
                ? `${telemetry.deviceType} · ${telemetry.touchPoints > 0 ? `${telemetry.touchPoints} Titik Sentuh` : "Pointer"}`
                : "Mendeteksi..."}
            </div>
          </div>

          <div className="p-3 bg-[#14161A]">
            <div className="text-[#8E939E]">Inti CPU</div>
            <div className="font-mono-tabular text-[#F2F0EB] font-medium mt-1">
              {telemetry ? `${telemetry.cpuCores} Thread` : "—"}
            </div>
          </div>

          <div className="p-3 bg-[#14161A]">
            <div className="text-[#8E939E]">Memori Perangkat (RAM)</div>
            <div className="font-mono-tabular text-[#F2F0EB] font-medium mt-1">{telemetry?.ramLabel || "—"}</div>
          </div>

          <div className="p-3 bg-[#14161A] sm:col-span-2">
            <div className="text-[#8E939E]">GPU / Perender Grafis</div>
            <div className="text-[#F2F0EB] font-medium mt-1 truncate" title={telemetry?.gpuRenderer}>
              {telemetry?.gpuRenderer || "Mendeteksi..."}
            </div>
          </div>

          <div className="p-3 bg-[#14161A]">
            <div className="text-[#8E939E]">Resolusi Layar</div>
            <div className="font-mono-tabular text-[#F2F0EB] font-medium mt-1">
              {telemetry ? `${telemetry.screenResolution} (${telemetry.pixelRatio}x DPR)` : "—"}
            </div>
          </div>

          <div className="p-3 bg-[#14161A]">
            <div className="text-[#8E939E]">Viewport Aktif</div>
            <div className="font-mono-tabular text-[#F2F0EB] font-medium mt-1">
              {telemetry?.viewportSize || "—"}
            </div>
          </div>

          <div className="p-3 bg-[#14161A]">
            <div className="text-[#8E939E]">Bahasa Sistem</div>
            <div className="font-mono-tabular text-[#F2F0EB] font-medium mt-1">{telemetry?.language || "—"}</div>
          </div>
        </div>

        {/* Friendly App & Media Capabilities Row */}
        <div className="rounded-lg border border-[#2A2E35] overflow-hidden grid grid-cols-1 sm:grid-cols-3 gap-px bg-[#2A2E35] text-xs">
          <div className="p-3 bg-[#14161A]">
            <div className="text-[#8E939E] flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-[#E85D2A]" />
              Mode Aplikasi
            </div>
            <div className="text-[#F2F0EB] font-medium mt-1">{telemetry?.runtimeLabel || "Mendeteksi..."}</div>
          </div>
          <div className="p-3 bg-[#14161A]">
            <div className="text-[#8E939E]">Pemrosesan Video</div>
            <div className="text-[#F2F0EB] font-medium mt-1">
              {telemetry?.hasFfmpeg ? "Ekspor Perangkat Keras Siap" : "Ekspor Standar & Browser Siap"}
            </div>
          </div>
          <div className="p-3 bg-[#14161A]">
            <div className="text-[#8E939E]">Pengunduh Media</div>
            <div className="text-[#F2F0EB] font-medium mt-1">
              {telemetry?.hasYtdlp ? "Pengunduh Langsung Perangkat" : "Layanan Server Media"}
            </div>
          </div>
        </div>

        {isTauriRuntime() && (
          <div className="pt-2 border-t border-[#2A2E35] flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[#8E939E]">
              Perbarui modul pengunduh bawaan agar tetap kompatibel dengan pembaruan situs terbaru.
              {updateNotice && <span className="ml-2 text-[#2E9E66] font-medium">{updateNotice}</span>}
            </div>
            <button
              type="button"
              disabled={updatingDownloader}
              onClick={() => void handleUpdateDownloader()}
              className="min-h-[44px] px-3.5 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              {updatingDownloader ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-[#E85D2A]" />
              )}
              Perbarui Pengunduh
            </button>
          </div>
        )}

        {permStatus?.isAndroid && (
          <div className="pt-3 border-t border-[#2A2E35] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[#F2F0EB]">
                <ShieldCheck className="w-4 h-4 text-[#E85D2A]" />
                Izin Perangkat (Penyimpanan, Galeri &amp; Notifikasi)
              </div>
              <div className="text-[#8E939E]">
                Galeri &amp; Penyimpanan:{" "}
                <span className={permStatus.storageGranted ? "text-[#2E9E66] font-medium" : "text-[#E85D2A] font-medium"}>
                  {permStatus.storageGranted ? "Diizinkan" : "Belum Diizinkan"}
                </span>
                {" · "}
                Notifikasi:{" "}
                <span className={permStatus.notificationsGranted ? "text-[#2E9E66] font-medium" : "text-[#E85D2A] font-medium"}>
                  {permStatus.notificationsGranted ? "Diizinkan" : "Belum Diizinkan"}
                </span>
              </div>
            </div>
            <button
              type="button"
              disabled={requestingPerm}
              onClick={() => void handleRequestPermissions()}
              className="min-h-[44px] px-3.5 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {requestingPerm ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-[#E85D2A]" />
              )}
              {permStatus.allGranted ? "Periksa Ulang Izin" : "Izinkan Akses"}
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
              <h2 className="text-base font-semibold text-[#F2F0EB]">Kunci API Gemini (Opsional)</h2>
              <p className="text-xs text-[#8E939E] mt-0.5 leading-relaxed">
                Disimpan secara lokal hanya di perangkat Anda untuk fitur peningkatan foto &amp; OCR cerdas.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="gemini-key-input" className="block text-xs font-medium text-[#F2F0EB]">
              Kunci API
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
                  aria-label={showKey ? "Sembunyikan kunci API" : "Tampilkan kunci API"}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-[#8E939E] hover:text-[#F2F0EB]"
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button
                type="button"
                onClick={() => void handleTest()}
                disabled={testing}
                className="min-h-[44px] px-4 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] whitespace-nowrap flex items-center gap-2 shrink-0"
              >
                {testing && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />}
                Uji Kunci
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
              <label className="block text-xs font-medium text-[#F2F0EB]">Model Teks &amp; OCR</label>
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
                <option value="gemini-4-hydrogen">gemini-4-hydrogen (Cepat)</option>
                <option value="gemini-4-neon">gemini-4-neon (Detail Mendalam)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#F2F0EB]">Model Foto HD &amp; Potong Latar</label>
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
                <option value="gemini-3.1-flash-lite-image">gemini-3.1-flash-lite-image (Cepat)</option>
                <option value="gemini-nano-banana-2.1">gemini-nano-banana-2.1 (Kualitas Studio)</option>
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
              <h2 className="text-base font-semibold text-[#F2F0EB]">Alamat Server Pendamping (Opsional)</h2>
              <p className="text-xs text-[#8E939E] mt-0.5 leading-relaxed">
                Alamat server opsional untuk unduhan cadangan di APK mobile (misalnya URL PC atau server cloud Anda).
                Kosongkan untuk langsung menggunakan alat bawaan perangkat.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="companion-server-input" className="block text-xs font-medium text-[#F2F0EB]">
              URL Server
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="companion-server-input"
                type="url"
                value={settings.companionServerUrl || ""}
                onChange={(e) => setSettings((s) => ({ ...s, companionServerUrl: e.target.value }))}
                placeholder="https://server-anda.contoh atau http://192.168.1.10:3000"
                className="flex-1 min-h-[44px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] font-mono-tabular text-sm text-[#F2F0EB] placeholder-[#8E939E]/50 focus:outline-none focus:border-[#E85D2A]"
              />
              <button
                type="button"
                onClick={() => void handleTestServer()}
                disabled={testingServer}
                className="min-h-[44px] px-4 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] whitespace-nowrap flex items-center justify-center gap-2 shrink-0"
              >
                {testingServer && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />}
                Uji Server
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
          <h2 className="text-base font-semibold text-[#F2F0EB]">Preferensi Ekspor Bawaan</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#F2F0EB]">Format Gambar Bawaan</label>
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
                <option value="png">PNG (Tanpa Kompresi)</option>
                <option value="webp">WebP (Ringkas)</option>
                <option value="jpeg">JPEG (Universal)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#F2F0EB]">Kualitas Bawaan</span>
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
            className="min-h-[44px] px-4 rounded-lg border border-[#2A2E35] text-xs font-medium text-[#8E939E] hover:text-[#F2F0EB] whitespace-nowrap"
          >
            Reset Bawaan
          </button>

          <div className="flex items-center gap-3">
            {savedNotice && <span className="text-xs text-[#2E9E66]">{savedNotice}</span>}
            <button
              type="submit"
              className="min-h-[44px] px-5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-sm font-semibold flex items-center gap-2 whitespace-nowrap"
            >
              <Save className="w-4 h-4" />
              Simpan Pengaturan
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
