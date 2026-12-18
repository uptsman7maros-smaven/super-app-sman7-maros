import { useCallback, useEffect, useState } from "react";
import { CalendarDays, LibraryBig, PackageCheck, RefreshCw, ShieldCheck } from "lucide-react";
import type { SchoolUser } from "../../context/school-context";
import { supabase } from "../../lib/supabase";
import "./ParentPortal.css";

type ClassScheduleItem = {
  weekday: number;
  start_time: string;
  end_time: string;
  subject: string;
  room: string;
};

type SchoolAnnouncement = {
  title: string;
  body: string;
  published_at: string;
};

type ParentStudentSummary = {
  student_id: string;
  student_name: string;
  class_name: string | null;
  attendance_today: string | null;
  class_schedule: ClassScheduleItem[];
  graduation_status: string | null;
  skl_request_status: string | null;
  library_open_loans: number;
  inventory_open_loans: number;
  announcements: SchoolAnnouncement[];
};

const weekdays = ["", "Senin", "Selasa", "Rabu", "Kamis", "Jumat"];

function isScheduleItem(value: unknown): value is ClassScheduleItem {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.weekday === "number"
    && typeof row.start_time === "string"
    && typeof row.end_time === "string"
    && typeof row.subject === "string"
    && typeof row.room === "string";
}

function parseSummaries(value: unknown): ParentStudentSummary[] {
  if (!Array.isArray(value)) throw new Error("Ringkasan portal orang tua tidak valid.");
  return value.map((item) => {
    if (!item || typeof item !== "object") throw new Error("Data siswa tertaut tidak valid.");
    const row = item as Record<string, unknown>;
    const announcements = Array.isArray(row.announcements)
      ? row.announcements.filter((announcement): announcement is SchoolAnnouncement =>
        Boolean(
          announcement
          && typeof announcement === "object"
          && typeof (announcement as Record<string, unknown>).title === "string"
          && typeof (announcement as Record<string, unknown>).body === "string"
          && typeof (announcement as Record<string, unknown>).published_at === "string",
        ),
      )
      : null;
    if (
      typeof row.student_id !== "string"
      || typeof row.student_name !== "string"
      || !(row.class_name === null || typeof row.class_name === "string")
      || !(row.attendance_today === null || typeof row.attendance_today === "string")
      || !Array.isArray(row.class_schedule)
      || !row.class_schedule.every(isScheduleItem)
      || !(row.graduation_status === null || typeof row.graduation_status === "string")
      || !(row.skl_request_status === null || typeof row.skl_request_status === "string")
      || typeof row.library_open_loans !== "number"
      || typeof row.inventory_open_loans !== "number"
      || !announcements
    ) {
      throw new Error("Data portal orang tua tidak sesuai format.");
    }
    return { ...row, announcements } as ParentStudentSummary;
  });
}

export default function ParentPortal({ currentUser }: { currentUser: SchoolUser }) {
  const [students, setStudents] = useState<ParentStudentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data, error: queryError } = await supabase.rpc("get_parent_portal_summary");
      if (queryError) throw queryError;
      setStudents(parseSummaries(data));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Ringkasan orang tua gagal dimuat.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const signOut = async () => {
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) setError(`Keluar gagal: ${signOutError.message}`);
  };

  return (
    <main className="parent-portal">
      <header className="parent-portal-header">
        <div>
          <span>SUPER APP · SMAN 7 MAROS</span>
          <h1>Portal Orang Tua</h1>
          <p>Informasi sekolah untuk siswa yang telah ditautkan oleh administrator.</p>
        </div>
        <div className="parent-portal-actions">
          <span>{currentUser.full_name || currentUser.username}</span>
          <button type="button" onClick={() => void load()} disabled={loading} aria-label="Muat ulang portal">
            <RefreshCw size={16} /> {loading ? "Memuat..." : "Muat ulang"}
          </button>
          <button type="button" onClick={() => void signOut()}>Keluar</button>
        </div>
      </header>
      {error && <p className="parent-portal-error" role="alert">{error}</p>}
      {loading ? <p className="parent-portal-empty" role="status">Memuat informasi anak...</p> : students.length === 0 ? (
        <p className="parent-portal-empty">Belum ada siswa yang ditautkan ke akun ini. Hubungi administrator sekolah.</p>
      ) : (
        <div className="parent-portal-grid">
          {students.map((student) => (
            <article className="parent-student-card" key={student.student_id}>
              <header>
                <div><small>SISWA TERTAUT</small><h2>{student.student_name}</h2><p>{student.class_name || "Kelas belum ditentukan"}</p></div>
                <ShieldCheck aria-hidden="true" />
              </header>
              <section className="parent-summary-grid">
                <div><span>Kehadiran hari ini</span><strong>{student.attendance_today || "Belum tercatat"}</strong></div>
                <div><span>Status kelulusan</span><strong>{student.graduation_status || "Belum diumumkan"}</strong></div>
                <div><span>Antrean TTE SKL</span><strong>{student.skl_request_status || "Tidak ada pengajuan"}</strong></div>
                <div><span>Pinjaman perpustakaan aktif</span><strong>{student.library_open_loans}</strong></div>
                <div><span>Tanggungan inventaris aktif</span><strong>{student.inventory_open_loans}</strong></div>
              </section>
              <section className="parent-schedule">
                <h3><CalendarDays size={17} /> Jadwal kelas</h3>
                {student.class_schedule.length === 0 ? <p>Jadwal kelas belum tersedia.</p> : student.class_schedule.map((schedule, index) => (
                  <div key={`${schedule.weekday}-${schedule.start_time}-${schedule.subject}-${index}`}>
                    <strong>{weekdays[schedule.weekday] || "Hari sekolah"} · {schedule.start_time}–{schedule.end_time}</strong>
                    <span>{schedule.subject}{schedule.room ? ` · ${schedule.room}` : ""}</span>
                  </div>
                ))}
              </section>
              <section className="parent-schedule">
                <h3>Pengumuman resmi sekolah</h3>
                {student.announcements.length === 0 ? <p>Belum ada pengumuman yang ditujukan kepada keluarga.</p> : student.announcements.map((announcement, index) => (
                  <div key={`${announcement.published_at}-${index}`}>
                    <strong>{announcement.title}</strong>
                    <span>{announcement.body}</span>
                  </div>
                ))}
              </section>
              <footer><LibraryBig size={16} /><PackageCheck size={16} /> Data ditampilkan sesuai hak akses orang tua.</footer>
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
