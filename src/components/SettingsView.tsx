import React, { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  Monitor,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { STUDIO_TOOLS } from "../data/samples";
import { useDeviceTelemetry } from "../services/deviceTelemetry";
import {
  AppPermissionsStatus,
  checkAppPermissions,
  DEFAULT_SETTINGS,
  hydrateSettingsFromNative,
  isTauriRuntime,
  loadSettings,
  requestAppPermissions,
  saveSettings,
  testAiConnection,
  testCompanionServer,
  updateNativeMediaExtractor,
} from "../services/runtimeBridge";
import { SettingsSectionId, StudioSettings } from "../types/studio";
import { getToolIcon } from "./StudioShell";

interface SettingsViewProps {
  activeSection?: SettingsSectionId | null;
  onSelectSection?: (section: SettingsSectionId | null) => void;
}

const APP_VERSION = "3.0.0";
const APP_CREATOR = "Atelier Frame Studio";
const APP_PACKAGE_ID = "com.atelierframe.studio";

const SECTION_HEADER_META: Record<SettingsSectionId, { title: string; subtitle: string }> = {
  system: {
    title: "Sistem & Perangkat",
    subtitle: "Spesifikasi perangkat keras, kemampuan pemrosesan media, pembaruan pengunduh, dan izin perangkat.",
  },
  ai: {
    title: "AI & Server Pendamping",
    subtitle: "Atur kode API penyedia AI agar AI berjalan langsung di APK maupun Web, serta server pendamping opsional.",
  },
  export: {
    title: "Preferensi Ekspor",
    subtitle: "Tentukan format gambar dan tingkat kualitas bawaan saat menyimpan hasil karya.",
  },
  about: {
    title: "Tentang Aplikasi",
    subtitle: "Informasi versi, pengembang, dan ringkasan seluruh alat studio di Atelier Frame.",
  },
};

export const SettingsView: React.FC<SettingsViewProps> = ({ activeSection, onSelectSection }) => {
  const prefersReducedMotion = useReducedMotion();
  const telemetry = useDeviceTelemetry();
  const [uncontrolledSection, setUncontrolledSection] = useState<SettingsSectionId | null>(null);
  const currentSection = activeSection !== undefined ? activeSection : uncontrolledSection;
  const setSection = (next: SettingsSectionId | null) => {
    if (onSelectSection) {
      onSelectSection(next);
    } else {
      setUncontrolledSection(next);
    }
  };

  const [settings, setSettings] = useState<StudioSettings>(() => loadSettings());
  const [showKey, setShowKey] = useState(false);
  const [aiSavedNotice, setAiSavedNotice] = useState<string | null>(null);
  const [exportSavedNotice, setExportSavedNotice] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingServer, setTestingServer] = useState(false);
  const [serverTestResult, setServerTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [updatingDownloader, setUpdatingDownloader] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);
  const [permStatus, setPermStatus] = useState<AppPermissionsStatus | null>(null);
  const [requestingPerm, setRequestingPerm] = useState(false);

  useEffect(() => {
    void hydrateSettingsFromNative().then((hydrated) => {
      setSettings(hydrated);
    });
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

  const handleSaveAiAndServer = async (e: React.FormEvent) => {
    e.preventDefault();
    const latest = loadSettings();
    const merged: StudioSettings = {
      ...latest,
      geminiApiKey: settings.geminiApiKey,
      preferredTextModel: settings.preferredTextModel,
      preferredImageModel: settings.preferredImageModel,
      companionServerUrl: settings.companionServerUrl,
    };
    await saveSettings(merged);
    setSettings(merged);
    setAiSavedNotice("Pengaturan AI & server disimpan.");
    window.setTimeout(() => setAiSavedNotice(null), 2500);
  };

  const handleSaveExport = async (e: React.FormEvent) => {
    e.preventDefault();
    const latest = loadSettings();
    const merged: StudioSettings = {
      ...latest,
      defaultImageFormat: settings.defaultImageFormat,
      defaultQuality: settings.defaultQuality,
    };
    await saveSettings(merged);
    setSettings(merged);
    setExportSavedNotice("Preferensi ekspor disimpan.");
    window.setTimeout(() => setExportSavedNotice(null), 2500);
  };

  const handleTest = async () => {
    const latest = loadSettings();
    await saveSettings({
      ...latest,
      geminiApiKey: settings.geminiApiKey,
      preferredTextModel: settings.preferredTextModel,
      preferredImageModel: settings.preferredImageModel,
      companionServerUrl: settings.companionServerUrl,
    });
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
    const latest = loadSettings();
    await saveSettings({
      ...latest,
      geminiApiKey: settings.geminiApiKey,
      preferredTextModel: settings.preferredTextModel,
      preferredImageModel: settings.preferredImageModel,
      companionServerUrl: settings.companionServerUrl,
    });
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

  const systemMenuSummary = permStatus?.isAndroid
    ? `${telemetry?.osName || "Android"} · ${permStatus.allGranted ? "Semua izin aktif" : "Izin perlu diperiksa"}`
    : telemetry
      ? `${telemetry.osName} (${telemetry.arch}) · Perangkat & pembaruan`
      : "Detail perangkat, izin akses, dan pembaruan";

  const hasApiKey = settings.geminiApiKey.trim().length > 8;
  const hasCompanionUrl = Boolean(settings.companionServerUrl?.trim());
  const inNativeRuntime = isTauriRuntime();

  const aiMenuSummary = inNativeRuntime
    ? [
        hasApiKey ? "Kode API perangkat aktif" : "Kode API belum diisi",
        hasCompanionUrl ? "Server pendamping aktif" : "Mode APK mandiri",
      ].join(" · ")
    : [
        hasApiKey ? "Kode API kustom aktif" : "Server AI bawaan aktif",
        hasCompanionUrl ? "Server pendamping aktif" : "Mode Web Studio",
      ].join(" · ");

  const aiModeTitle = inNativeRuntime
    ? hasCompanionUrl
      ? "Mode APK dengan Server Pendamping"
      : "Mode APK Android Mandiri"
    : "Mode Web Studio";

  const aiModeDetail = inNativeRuntime
    ? hasCompanionUrl
      ? hasApiKey
        ? "Mengutamakan server pendamping dengan cadangan otomatis kode API perangkat."
        : "Terhubung melalui alamat server pendamping Anda."
      : hasApiKey
        ? "Terhubung langsung ke penyedia AI menggunakan kode API perangkat · tanpa server PC."
        : "Isi kode API penyedia AI di bawah agar seluruh fitur AI aktif langsung di APK."
    : hasApiKey
      ? "Menggunakan kode API kustom Anda melalui server aplikasi."
      : "Menggunakan layanan AI bawaan server aplikasi secara otomatis.";

  const exportMenuSummary = `${settings.defaultImageFormat.toUpperCase()} · Kualitas ${settings.defaultQuality}%`;

  const menuItems: Array<{
    id: SettingsSectionId;
    title: string;
    summary: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: "system",
      title: "Sistem & Perangkat",
      summary: systemMenuSummary,
      icon: Monitor,
    },
    {
      id: "ai",
      title: "AI & Server Pendamping",
      summary: aiMenuSummary,
      icon: KeyRound,
    },
    {
      id: "export",
      title: "Preferensi Ekspor",
      summary: exportMenuSummary,
      icon: SlidersHorizontal,
    },
    {
      id: "about",
      title: "Tentang Aplikasi",
      summary: `Atelier Frame · Versi ${APP_VERSION}`,
      icon: Info,
    },
  ];

  const transitionConfig = {
    duration: prefersReducedMotion ? 0.06 : 0.16,
    ease: [0.22, 1, 0.36, 1] as const,
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-3xl w-full mx-auto pb-8">
      <AnimatePresence mode="wait" initial={false}>
        {currentSection === null ? (
          <motion.div
            key="settings-menu"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={transitionConfig}
            className="space-y-6"
          >
            <div className="border-b border-[#2A2E35] pb-4">
              <h1 className="font-display text-2xl font-bold text-[#F2F0EB]">Pengaturan</h1>
              <p className="text-sm text-[#8E939E] mt-1">
                Pilih kategori pengaturan atau informasi aplikasi di bawah ini.
              </p>
            </div>

            <nav
              aria-label="Daftar menu pengaturan"
              className="rounded-xl border border-[#2A2E35] bg-[#181A1E] divide-y divide-[#2A2E35] overflow-hidden"
            >
              {menuItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className="w-full min-h-[68px] px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-[#202328]/70 active:bg-[#202328] transition-colors focus-visible:outline-none focus-visible:bg-[#202328]"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-[#202328] border border-[#2A2E35] flex items-center justify-center text-[#E85D2A] shrink-0">
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm sm:text-[15px] font-semibold text-[#F2F0EB] truncate">
                          {item.title}
                        </div>
                        <div className="text-xs text-[#8E939E] mt-0.5 truncate font-mono-tabular">
                          {item.summary}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#8E939E] shrink-0" />
                  </button>
                );
              })}
            </nav>
          </motion.div>
        ) : (
          <motion.div
            key={`settings-${currentSection}`}
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={transitionConfig}
            className="space-y-6"
          >
            <div className="border-b border-[#2A2E35] pb-4 space-y-2">
              <button
                type="button"
                onClick={() => setSection(null)}
                className="hidden lg:inline-flex items-center gap-1.5 min-h-[40px] px-2.5 -ml-2.5 rounded-lg text-xs font-medium text-[#8E939E] hover:text-[#F2F0EB] hover:bg-[#181A1E] transition-colors whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4 text-[#E85D2A]" />
                Kembali ke Pengaturan
              </button>
              <div>
                <h1 className="font-display text-xl sm:text-2xl font-bold text-[#F2F0EB]">
                  {SECTION_HEADER_META[currentSection].title}
                </h1>
                <p className="text-xs sm:text-sm text-[#8E939E] mt-1">
                  {SECTION_HEADER_META[currentSection].subtitle}
                </p>
              </div>
            </div>

            {currentSection === "system" && (
              <div className="space-y-6">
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
                      <div className="font-mono-tabular text-[#F2F0EB] font-medium mt-1">
                        {telemetry?.ramLabel || "—"}
                      </div>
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
                      <div className="font-mono-tabular text-[#F2F0EB] font-medium mt-1">
                        {telemetry?.language || "—"}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#2A2E35] overflow-hidden grid grid-cols-1 sm:grid-cols-3 gap-px bg-[#2A2E35] text-xs">
                    <div className="p-3 bg-[#14161A]">
                      <div className="text-[#8E939E] flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5 text-[#E85D2A]" />
                        Mode Aplikasi
                      </div>
                      <div className="text-[#F2F0EB] font-medium mt-1">
                        {telemetry?.runtimeLabel || "Mendeteksi..."}
                      </div>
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
                </section>

                {isTauriRuntime() && (
                  <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <h2 className="text-sm font-semibold text-[#F2F0EB]">Pembaruan Pengunduh Media</h2>
                      <p className="text-xs text-[#8E939E] leading-relaxed">
                        Perbarui modul pengunduh bawaan agar tetap kompatibel dengan pembaruan situs terbaru.
                      </p>
                      {updateNotice && (
                        <div className="text-xs text-[#2E9E66] font-medium pt-0.5">{updateNotice}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={updatingDownloader}
                      onClick={() => void handleUpdateDownloader()}
                      className="min-h-[44px] px-4 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      {updatingDownloader ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5 text-[#E85D2A]" />
                      )}
                      Perbarui Pengunduh
                    </button>
                  </section>
                )}

                {permStatus?.isAndroid && (
                  <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1 text-xs">
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#F2F0EB]">
                        <ShieldCheck className="w-4 h-4 text-[#E85D2A]" />
                        Izin Perangkat Android
                      </div>
                      <div className="text-[#8E939E]">
                        Galeri &amp; Penyimpanan:{" "}
                        <span
                          className={
                            permStatus.storageGranted ? "text-[#2E9E66] font-medium" : "text-[#E85D2A] font-medium"
                          }
                        >
                          {permStatus.storageGranted ? "Diizinkan" : "Belum Diizinkan"}
                        </span>
                        {" · "}
                        Notifikasi:{" "}
                        <span
                          className={
                            permStatus.notificationsGranted
                              ? "text-[#2E9E66] font-medium"
                              : "text-[#E85D2A] font-medium"
                          }
                        >
                          {permStatus.notificationsGranted ? "Diizinkan" : "Belum Diizinkan"}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={requestingPerm}
                      onClick={() => void handleRequestPermissions()}
                      className="min-h-[44px] px-4 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      {requestingPerm ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-[#E85D2A]" />
                      )}
                      {permStatus.allGranted ? "Periksa Ulang Izin" : "Izinkan Akses"}
                    </button>
                  </section>
                )}
              </div>
            )}

            {currentSection === "ai" && (
              <form onSubmit={handleSaveAiAndServer} className="space-y-6">
                <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4 sm:p-5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#F2F0EB]">{aiModeTitle}</span>
                    <span
                      className={`text-xs font-medium ${
                        !inNativeRuntime || hasApiKey || hasCompanionUrl ? "text-[#2E9E66]" : "text-[#E85D2A]"
                      }`}
                    >
                      {!inNativeRuntime || hasApiKey || hasCompanionUrl ? "Siap digunakan" : "Perlu kode API"}
                    </span>
                  </div>
                  <p className="text-xs text-[#8E939E] leading-relaxed">{aiModeDetail}</p>
                </section>

                <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-lg bg-[#202328] border border-[#2A2E35] flex items-center justify-center text-[#E85D2A] shrink-0">
                      <KeyRound className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-semibold text-[#F2F0EB]">
                        {inNativeRuntime ? "Kode API Penyedia AI (Gemini)" : "Kode API Penyedia AI (Opsional)"}
                      </h2>
                      <p className="text-xs text-[#8E939E] mt-0.5 leading-relaxed">
                        {inNativeRuntime
                          ? "Dipakai langsung dari APK Android untuk Restorasi Foto HD, Potong Latar AI, Stiker AI, dan OCR tanpa memerlukan server PC."
                          : "Opsional di browser Web karena server aplikasi sudah menyediakan akses bawaan, atau isi kode API Anda sendiri."}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label htmlFor="gemini-key-input" className="block text-xs font-medium text-[#F2F0EB]">
                      Kode API Gemini
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="relative flex-1">
                        <input
                          id="gemini-key-input"
                          type={showKey ? "text" : "password"}
                          value={settings.geminiApiKey}
                          onChange={(e) => setSettings((s) => ({ ...s, geminiApiKey: e.target.value }))}
                          placeholder="AIza..."
                          autoComplete="off"
                          spellCheck={false}
                          className="w-full min-h-[44px] pl-3 pr-11 rounded-lg bg-[#111214] border border-[#2A2E35] font-mono-tabular text-sm text-[#F2F0EB] placeholder-[#8E939E]/50 focus:outline-none focus:border-[#E85D2A]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowKey((v) => !v)}
                          aria-label={showKey ? "Sembunyikan kode API" : "Tampilkan kode API"}
                          className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#8E939E] hover:text-[#F2F0EB]"
                        >
                          {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleTest()}
                        disabled={testing}
                        className="min-h-[44px] px-4 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] whitespace-nowrap flex items-center justify-center gap-2 shrink-0"
                      >
                        {testing && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />}
                        Uji Koneksi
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
                        <option value="gemini-4-hydrogen">Gemini 4 Hydrogen (Cepat)</option>
                        <option value="gemini-4-neon">Gemini 4 Neon (Detail Mendalam)</option>
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-[#F2F0EB]">
                        Model Foto HD &amp; Potong Latar
                      </label>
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
                        <option value="gemini-3.1-flash-lite-image">Nano Banana Lite (Cepat)</option>
                        <option value="gemini-nano-banana-2.1">Nano Banana 2.1 (Kualitas Studio)</option>
                      </select>
                    </div>
                  </div>
                </section>

                <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-lg bg-[#202328] border border-[#2A2E35] flex items-center justify-center text-[#E85D2A] shrink-0">
                      <Server className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-semibold text-[#F2F0EB]">
                        Server Pendamping (Opsional)
                      </h2>
                      <p className="text-xs text-[#8E939E] mt-0.5 leading-relaxed">
                        Tidak wajib untuk fitur AI jika kode API sudah diisi. Berguna untuk unduhan video cadangan atau
                        berbagi server dari PC / cloud Anda.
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

                <div className="flex items-center justify-end gap-3">
                  {aiSavedNotice && <span className="text-xs text-[#2E9E66] font-medium">{aiSavedNotice}</span>}
                  <button
                    type="submit"
                    className="min-h-[44px] px-5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-sm font-semibold flex items-center gap-2 whitespace-nowrap"
                  >
                    <Save className="w-4 h-4" />
                    Simpan Pengaturan
                  </button>
                </div>
              </form>
            )}

            {currentSection === "export" && (
              <form onSubmit={handleSaveExport} className="space-y-6">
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
                        className="w-full min-h-[44px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-sm text-[#F2F0EB] focus:outline-none focus:border-[#E85D2A]"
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
                    onClick={() =>
                      setSettings((s) => ({
                        ...s,
                        defaultImageFormat: DEFAULT_SETTINGS.defaultImageFormat,
                        defaultQuality: DEFAULT_SETTINGS.defaultQuality,
                      }))
                    }
                    className="min-h-[44px] px-4 rounded-lg border border-[#2A2E35] text-xs font-medium text-[#8E939E] hover:text-[#F2F0EB] whitespace-nowrap"
                  >
                    Reset Bawaan
                  </button>

                  <div className="flex items-center gap-3">
                    {exportSavedNotice && (
                      <span className="text-xs text-[#2E9E66] font-medium">{exportSavedNotice}</span>
                    )}
                    <button
                      type="submit"
                      className="min-h-[44px] px-5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-sm font-semibold flex items-center gap-2 whitespace-nowrap"
                    >
                      <Save className="w-4 h-4" />
                      Simpan Preferensi
                    </button>
                  </div>
                </div>
              </form>
            )}

            {currentSection === "about" && (
              <div className="space-y-6">
                {/* Identity & Summary Card */}
                <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-5 sm:p-6 space-y-4">
                  <div className="flex items-center gap-4">
                    <div className="w-16 h-16 rounded-2xl border border-[#2A2E35] bg-[#14161A] flex items-center justify-center shrink-0">
                      <svg width="46" height="46" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <defs>
                          <linearGradient
                            id="atelier-about-grad"
                            x1="12"
                            y1="12"
                            x2="52"
                            y2="52"
                            gradientUnits="userSpaceOnUse"
                          >
                            <stop offset="0%" stopColor="#45C4B0" />
                            <stop offset="50%" stopColor="#85C17E" />
                            <stop offset="100%" stopColor="#D8B44A" />
                          </linearGradient>
                        </defs>
                        <rect
                          x="12"
                          y="12"
                          width="40"
                          height="40"
                          rx="9.5"
                          stroke="url(#atelier-about-grad)"
                          strokeWidth="4"
                        />
                        <circle cx="32" cy="32" r="9.2" stroke="url(#atelier-about-grad)" strokeWidth="3.6" />
                        <circle cx="32" cy="32" r="3.6" fill="#FFFFFF" />
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <h2 className="font-display text-xl font-bold text-[#F2F0EB]">Atelier Frame</h2>
                      <div className="text-xs text-[#8E939E] mt-1 font-mono-tabular">
                        Versi {APP_VERSION} · Desktop &amp; Android
                      </div>
                    </div>
                  </div>
                  <p className="text-sm text-[#8E939E] leading-relaxed">
                    Atelier Frame adalah ruang kerja kreatif untuk mengolah foto, video, stiker WhatsApp, dokumen PDF,
                    hingga mengunduh video sosial secara cepat langsung dari perangkat desktop maupun ponsel Android Anda.
                  </p>
                </section>

                {/* Creator & App Metadata */}
                <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] divide-y divide-[#2A2E35] overflow-hidden text-sm">
                  <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                    <span className="text-[#8E939E]">Dibuat oleh</span>
                    <span className="font-medium text-[#F2F0EB] text-right">{APP_CREATOR}</span>
                  </div>
                  <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                    <span className="text-[#8E939E]">Versi Aplikasi</span>
                    <span className="font-mono-tabular font-medium text-[#F2F0EB] text-right">{APP_VERSION}</span>
                  </div>
                  <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                    <span className="text-[#8E939E]">Mode Berjalan</span>
                    <span className="font-medium text-[#F2F0EB] text-right truncate">
                      {telemetry?.runtimeLabel || "Studio Desktop & Mobile"}
                    </span>
                  </div>
                  <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                    <span className="text-[#8E939E]">Identitas Paket</span>
                    <span className="font-mono-tabular text-xs text-[#F2F0EB] text-right truncate">
                      {APP_PACKAGE_ID}
                    </span>
                  </div>
                </section>

                {/* Core Features Grid */}
                <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-semibold text-[#F2F0EB]">Fitur Utama</h2>
                    <span className="font-mono-tabular text-xs text-[#8E939E]">
                      {STUDIO_TOOLS.length} Alat Studio
                    </span>
                  </div>
                  <div className="rounded-lg border border-[#2A2E35] overflow-hidden grid grid-cols-1 sm:grid-cols-2 gap-px bg-[#2A2E35]">
                    {STUDIO_TOOLS.map((tool) => {
                      const Icon = getToolIcon(tool.id);
                      return (
                        <div key={tool.id} className="p-3.5 bg-[#14161A] flex items-start gap-3">
                          <Icon className="w-4 h-4 text-[#E85D2A] shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#F2F0EB]">{tool.name}</div>
                            <div className="text-[11px] text-[#8E939E] mt-0.5 leading-relaxed">{tool.shortDesc}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
