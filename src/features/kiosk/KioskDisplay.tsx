import { useCallback, useEffect, useState } from "react";
import { Maximize2, Minimize2, RefreshCw, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "../../lib/supabase";
import { useSchoolContext } from "../../context/useSchoolContext";
import { formatWitaDate, formatWitaTime, serverClockOffset, syncedNow, WITA_TIMEZONE } from "../../utils/witaTime";
import "./KioskDisplay.css";

type StaffQrState = {
  staff_qr_mode: "automatic" | "manual";
  arrival_start: string;
  arrival_end: string;
  departure_start: string;
  departure_end: string;
  arrival_manual_enabled: boolean;
  departure_manual_enabled: boolean;
  arrival_token: string | null;
  departure_token: string | null;
  server_now: string;
};

type Announcement = { id: string; title: string; body: string; published_at: string };
type ActiveQr = { label: string; token: string; start: string; end: string } | null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseQrState(value: unknown): StaffQrState | null {
  const row = Array.isArray(value) ? value[0] : value;
  if (!isRecord(row)
    || (row.staff_qr_mode !== "automatic" && row.staff_qr_mode !== "manual")
    || typeof row.arrival_start !== "string"
    || typeof row.arrival_end !== "string"
    || typeof row.departure_start !== "string"
    || typeof row.departure_end !== "string"
    || typeof row.arrival_manual_enabled !== "boolean"
    || typeof row.departure_manual_enabled !== "boolean"
    || !(row.arrival_token === null || typeof row.arrival_token === "string")
    || !(row.departure_token === null || typeof row.departure_token === "string")
    || typeof row.server_now !== "string") return null;
  return row as StaffQrState;
}

function activeQr(state: StaffQrState | null, now: Date): ActiveQr {
  if (!state) return null;
  const time = formatWitaTime(now).slice(0, 5);
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: WITA_TIMEZONE,
    weekday: "short",
  }).format(now);
  const isWeekday = ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(weekday);
  if (!isWeekday) return null;
  const manualMode = state.staff_qr_mode === "manual";
  const arrivalStart = state.arrival_start.slice(0, 5);
  const arrivalEnd = state.arrival_end.slice(0, 5);
  const departureStart = state.departure_start.slice(0, 5);
  const departureEnd = state.departure_end.slice(0, 5);
  const inArrivalWindow = time >= arrivalStart && time < arrivalEnd;
  const inDepartureWindow = time >= departureStart && time < departureEnd;
  const arrivalEnabled = manualMode ? state.arrival_manual_enabled : inArrivalWindow;
  const departureEnabled = manualMode ? state.departure_manual_enabled : inDepartureWindow;
  if (state.arrival_token && arrivalEnabled && inArrivalWindow) {
    return { label: "QR Kedatangan Guru & Tendik", token: state.arrival_token, start: arrivalStart, end: arrivalEnd };
  }
  if (state.departure_token && departureEnabled && inDepartureWindow) {
    return { label: "QR Kepulangan Guru & Tendik", token: state.departure_token, start: departureStart, end: departureEnd };
  }
  if (manualMode && state.arrival_manual_enabled && state.arrival_token) {
    return { label: "QR Kedatangan Guru & Tendik", token: state.arrival_token, start: arrivalStart, end: arrivalEnd };
  }
  if (manualMode && state.departure_manual_enabled && state.departure_token) {
    return { label: "QR Kepulangan Guru & Tendik", token: state.departure_token, start: departureStart, end: departureEnd };
  }
  return null;
}

export default function KioskDisplay({ onExit }: { onExit: () => void }) {
  const { schoolSettings } = useSchoolContext();
  const [qrState, setQrState] = useState<StaffQrState | null>(null);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [now, setNow] = useState(() => new Date());
  const [serverOffset, setServerOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [fullscreen, setFullscreen] = useState(false);

  const load = useCallback(async () => {
    setError("");
    const [qrResult, announcementResult] = await Promise.all([
      supabase.rpc("get_staff_attendance_qr_state_weekday"),
      supabase.from("school_announcements")
        .select("id,title,body,published_at")
        .eq("is_published", true)
        .order("published_at", { ascending: false })
        .limit(6),
    ]);
    const failures: string[] = [];
    if (qrResult.error) failures.push(`QR kehadiran: ${qrResult.error.message}`);
    else {
      const parsed = parseQrState(qrResult.data);
      if (parsed) {
        setQrState(parsed);
        const offset = serverClockOffset(parsed.server_now);
        setServerOffset(offset);
        setNow(syncedNow(offset));
      }
      else failures.push("Data QR kehadiran tidak sesuai format.");
    }
    if (announcementResult.error) failures.push(`Pengumuman: ${announcementResult.error.message}`);
    else setAnnouncements(announcementResult.data ?? []);
    setError(failures.join(" "));
    setLoading(false);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    const refreshTimer = window.setInterval(() => void load(), 60_000);
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onExit();
    };
    window.addEventListener("keydown", handleEscape);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(refreshTimer);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [load, onExit]);

  useEffect(() => {
    const clockTimer = window.setInterval(() => setNow(syncedNow(serverOffset)), 1_000);
    return () => window.clearInterval(clockTimer);
  }, [serverOffset]);

  const qr = activeQr(qrState, now);
  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setFullscreen(true);
      } else {
        await document.exitFullscreen();
        setFullscreen(false);
      }
    } catch (fullscreenError) {
      setError(fullscreenError instanceof Error ? fullscreenError.message : "Mode layar penuh gagal dibuka.");
    }
  };

  return (
    <main className="kiosk-display">
      <header className="kiosk-header">
        <div>
          <span>DISPLAY LOBI · WITA</span>
          <h1>{schoolSettings?.school_name?.trim() || "Layanan Sekolah"}</h1>
          <time dateTime={now.toISOString()}>{formatWitaDate(now)} · {formatWitaTime(now)} WITA</time>
        </div>
        <div className="kiosk-actions">
          <button type="button" onClick={() => void load()} disabled={loading} aria-label="Muat ulang display">
            <RefreshCw size={17} /> Muat ulang
          </button>
          <button type="button" onClick={() => void toggleFullscreen()} aria-label={fullscreen ? "Keluar layar penuh" : "Layar penuh"}>
            {fullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
          </button>
          <button type="button" onClick={onExit} aria-label="Tutup display"><X size={18} /></button>
        </div>
      </header>
      {error && <p className="kiosk-error" role="alert">{error}</p>}
      <div className="kiosk-content">
        <section className="kiosk-qr-panel" aria-label="QR kehadiran Guru dan Tendik">
          <span className="kiosk-eyebrow">ABSENSI GURU & TENDIK</span>
          {loading ? <p role="status">Memuat QR kehadiran...</p> : qr ? (
            <>
              <h2>{qr.label}</h2>
              <p>Aktif {qr.start}–{qr.end} WITA</p>
              <div className="kiosk-qr">
                <QRCodeSVG value={`SMAN7ABSENSI|${qr.token}`} size={280} level="M" includeMargin />
              </div>
              <small>{qrState?.staff_qr_mode === "automatic"
                ? "QR berubah otomatis mengikuti jadwal WITA."
                : "QR ditampilkan sesuai pengaktifan manual administrator."}</small>
            </>
          ) : (
            <div className="kiosk-qr-idle">
              <h2>QR belum aktif</h2>
              <p>QR kedatangan atau kepulangan akan tampil pada jadwal hari kerja yang ditetapkan.</p>
            </div>
          )}
        </section>
        <section className="kiosk-announcements" aria-label="Pengumuman resmi sekolah">
          <span className="kiosk-eyebrow">INFORMASI RESMI</span>
          <h2>Pengumuman Sekolah</h2>
          {announcements.length ? announcements.map((announcement) => (
            <article key={announcement.id}>
              <h3>{announcement.title}</h3>
              <p>{announcement.body}</p>
              <small>{new Date(announcement.published_at).toLocaleDateString("id-ID", {
                dateStyle: "long", timeZone: WITA_TIMEZONE,
              })}</small>
            </article>
          )) : <p>Belum ada pengumuman resmi yang ditayangkan.</p>}
        </section>
      </div>
    </main>
  );
}
