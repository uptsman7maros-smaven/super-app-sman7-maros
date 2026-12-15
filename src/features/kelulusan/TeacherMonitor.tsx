import { useCallback, useEffect, useState } from "react";
import { CalendarClock, CheckCircle2, GraduationCap, RefreshCw, Search, Users } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { countdownParts } from "./formatters";
import "./kelulusan.css";

type GraduationMonitorRecord = {
  student_name: string;
  nisn: string;
  class_name: string;
  program_name: string;
  status: "LULUS" | "TIDAK_LULUS" | "DITUNDA";
  average_score: number | null;
  skl_number: string;
};

type GraduationMonitor = {
  eligible: boolean;
  class_name: string | null;
  class_names: string[];
  campaign_title: string | null;
  release_at: string | null;
  is_published: boolean;
  is_released: boolean;
  server_now: string;
  records: GraduationMonitorRecord[];
  message: string;
};

type GradeAssignment = { assignment_id: string; subject: string; class_id: string; class_name: string };
type GradeRecord = { record_id: string; student_id: string; student_name: string; nisn: string; nis: string | null; class_name: string; status: string; grades_json: { subject: string; score: number | string | null; notes?: string }[] };
type TeacherContext = {
  eligible: boolean;
  role: "guru" | "wali_kelas";
  assignments: GradeAssignment[];
  classes: { id: string; name: string; student_count: number }[];
  records: GradeRecord[];
};

function isMonitorRecord(value: unknown): value is GraduationMonitorRecord {
  return typeof value === "object"
    && value !== null
    && "student_name" in value
    && typeof value.student_name === "string"
    && "nisn" in value
    && typeof value.nisn === "string"
    && "class_name" in value
    && typeof value.class_name === "string"
    && "program_name" in value
    && typeof value.program_name === "string"
    && "status" in value
    && (value.status === "LULUS" || value.status === "TIDAK_LULUS" || value.status === "DITUNDA")
    && "average_score" in value
    && (value.average_score === null || typeof value.average_score === "number")
    && "skl_number" in value
    && typeof value.skl_number === "string";
}

function isGraduationMonitor(value: unknown): value is GraduationMonitor {
  return typeof value === "object"
    && value !== null
    && "eligible" in value
    && typeof value.eligible === "boolean"
    && "class_name" in value
    && (value.class_name === null || typeof value.class_name === "string")
    && "class_names" in value
    && Array.isArray(value.class_names)
    && value.class_names.every((className) => typeof className === "string")
    && "campaign_title" in value
    && (value.campaign_title === null || typeof value.campaign_title === "string")
    && "release_at" in value
    && (value.release_at === null || typeof value.release_at === "string")
    && "is_published" in value
    && typeof value.is_published === "boolean"
    && "is_released" in value
    && typeof value.is_released === "boolean"
    && "server_now" in value
    && typeof value.server_now === "string"
    && !Number.isNaN(Date.parse(value.server_now))
    && "records" in value
    && Array.isArray(value.records)
    && value.records.every(isMonitorRecord)
    && "message" in value
    && typeof value.message === "string";
}

function releasedAtLabel(releaseAt: string | null) {
  if (!releaseAt) return null;
  const parsed = new Date(releaseAt);
  if (Number.isNaN(parsed.getTime())) return null;
  return `${new Intl.DateTimeFormat("id-ID", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Asia/Makassar",
  }).format(parsed)} WITA`;
}

function formatCountdown(milliseconds: number) {
  const { days, hours, minutes, seconds } = countdownParts(milliseconds);
  return [
    `${days} hari`,
    `${String(hours).padStart(2, "0")} jam`,
    `${String(minutes).padStart(2, "0")} menit`,
    `${String(seconds).padStart(2, "0")} detik`,
  ].join(" · ");
}

export default function TeacherMonitor() {
  const [monitor, setMonitor] = useState<GraduationMonitor | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [serverOffset, setServerOffset] = useState(0);
  const [teacherContext, setTeacherContext] = useState<TeacherContext | null>(null);
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, string>>({});
  const [savingGrade, setSavingGrade] = useState("");
  const [studentSearch, setStudentSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("Semua");
  const [gradeSearch, setGradeSearch] = useState("");
  const [selectedGradeClass, setSelectedGradeClass] = useState("");
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.innerWidth <= 420);

  useEffect(() => {
    const updateViewport = () => setIsMobile(window.innerWidth <= 420);
    window.addEventListener("resize", updateViewport);
    return () => window.removeEventListener("resize", updateViewport);
  }, []);

  const loadMonitor = useCallback(async () => {
    setError("");
    setLoading(true);
    try {
      const [monitorResult, contextResult] = await Promise.all([
        supabase.rpc("get_my_graduation_monitor"),
        supabase.rpc("get_my_graduation_teacher_context"),
      ]);
      if (monitorResult.error) throw monitorResult.error;
      if (contextResult.error) throw contextResult.error;
      if (!isGraduationMonitor(monitorResult.data)) {
        throw new Error("Respons pantauan kelulusan tidak valid.");
      }
      setMonitor(monitorResult.data);
      setServerOffset(Date.parse(monitorResult.data.server_now) - Date.now());
      if (contextResult.data && typeof contextResult.data === "object") {
        const context = contextResult.data as Partial<TeacherContext>;
        if (Array.isArray(context.assignments) && Array.isArray(context.records) && Array.isArray(context.classes)) {
          const nextContext = context as TeacherContext;
          setTeacherContext(nextContext);
          setSelectedGradeClass((current) =>
            current && nextContext.assignments.some((assignment) => assignment.class_name === current)
              ? current
              : nextContext.assignments[0]?.class_name ?? "",
          );
        }
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Pantauan kelulusan gagal dimuat.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(loadMonitor);
  }, [loadMonitor]);

  useEffect(() => {
    if (!monitor?.is_published || monitor.is_released || !monitor.release_at) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [monitor?.is_published, monitor?.is_released, monitor?.release_at]);

  const releaseLabel = releasedAtLabel(monitor?.release_at ?? null);
  const releaseTimestamp = monitor?.release_at ? Date.parse(monitor.release_at) : Number.NaN;
  const remainingMilliseconds = Number.isNaN(releaseTimestamp)
    ? null
    : releaseTimestamp - (now + serverOffset);
  const visibleRecords = (monitor?.records ?? []).filter((record) => {
    const matchesSearch = `${record.student_name} ${record.nisn} ${record.class_name}`.toLocaleLowerCase("id-ID").includes(studentSearch.toLocaleLowerCase("id-ID"));
    const matchesStatus = statusFilter === "Semua" || record.status === statusFilter;
    return matchesSearch && matchesStatus;
  });
  const homeroomRecords = (teacherContext?.records ?? []).filter((record) =>
    (monitor?.class_names ?? []).includes(record.class_name),
  );
  const classRecordCount = (monitor?.class_names ?? []).reduce((total, className) => {
    const classInfo = teacherContext?.classes.find((item) => item.name === className);
    return total + (classInfo?.student_count ?? homeroomRecords.filter((record) => record.class_name === className).length);
  }, 0);
  const lulusCount = homeroomRecords.filter((record) => record.status === "LULUS").length;
  const tidakLulusCount = homeroomRecords.filter((record) => record.status === "TIDAK_LULUS").length;
  const pendingCount = homeroomRecords.filter((record) => record.status === "DITUNDA").length;
  const isHomeroomTeacher = (monitor?.class_names.length ?? 0) > 0;
  const saveTeacherGrade = async (recordId: string, subject: string) => {
    const key = `${recordId}:${subject}`;
    const raw = gradeDrafts[key] ?? "";
    if (raw.trim() === "") {
      setError("Nilai wajib diisi untuk mata pelajaran ini.");
      return;
    }
    const score = Number(raw.replace(",", "."));
    if (!Number.isFinite(score) || score < 0 || score > 100) {
      setError("Nilai harus berupa angka dari 0 sampai 100.");
      return;
    }
    setSavingGrade(key);
    setError("");
    try {
      const { error: saveError } = await supabase.rpc("save_graduation_teacher_grade", {
        p_record_id: recordId,
        p_subject: subject,
        p_score: score,
        p_notes: "",
      });
      if (saveError) throw saveError;
      await loadMonitor();
      setGradeDrafts((current) => ({ ...current, [key]: "" }));
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Nilai gagal disimpan.");
    } finally {
      setSavingGrade("");
    }
  };
  const isTeacherRole = teacherContext?.role === "guru";
  const heroEyebrow = isTeacherRole
    ? isHomeroomTeacher ? "RUANG GURU & WALI KELAS XII" : "RUANG GURU MATA PELAJARAN"
    : "PANTAUAN WALI KELAS XII";
  const heroTitle = isTeacherRole
    ? isHomeroomTeacher ? "Nilai SKL & Pantauan Kelas XII" : "Nilai SKL & Kelulusan"
    : "Pengumuman Kelulusan";
  const heroDescription = isTeacherRole
    ? isHomeroomTeacher
      ? "Kelola nilai mata pelajaran yang ditugaskan sekaligus pantau ringkasan kelas binaan."
      : "Kelola nilai mata pelajaran yang ditugaskan dan sinkronkan langsung ke SKL siswa."
    : "Informasi jadwal dan ringkasan kelas binaan. Hasil siswa hanya ditampilkan setelah waktu rilis resmi.";
  const isModernTeacherView = isTeacherRole || isHomeroomTeacher;
  const assignedSubjectCount = isTeacherRole
    ? new Set((teacherContext?.assignments ?? []).map((assignment) => assignment.subject)).size
    : 0;
  const assignedClassCount = isTeacherRole
    ? new Set((teacherContext?.assignments ?? []).map((assignment) => assignment.class_name)).size
    : 0;
  const assignedStudentCount = isTeacherRole
    ? new Set((teacherContext?.records ?? []).map((record) => record.record_id)).size
    : 0;

  return (
    <section className={`graduation-page graduation-teacher-page${isModernTeacherView ? " graduation-mapel-teacher" : ""}`}>
      <header
        className="graduation-hero graduation-teacher-hero"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "24px",
          flexDirection: isMobile ? "column" : "row",
          background: "linear-gradient(125deg, #263b82 0%, #5b4fc7 52%, #1888a5 100%)",
          boxShadow: "0 18px 42px rgba(38, 59, 130, .22)",
          border: "1px solid rgba(255,255,255,.18)",
          animation: "graduation-teacher-enter .55s ease-out both",
        }}
      >
        <div className="graduation-teacher-hero-copy">
          <span className="graduation-eyebrow" style={{ color: "#eef4ff", textShadow: "0 1px 2px rgba(15,23,42,.18)" }}>
            <GraduationCap size={15} /> {heroEyebrow}
          </span>
          <h1 style={{ color: "#ffffff", textShadow: "0 2px 10px rgba(15,23,42,.22)" }}>{heroTitle}</h1>
          <p style={{ color: "#eef4ff", lineHeight: 1.65 }}>{heroDescription}</p>
        </div>
        {isTeacherRole && (
          <div
            className="graduation-teacher-hero-stats"
            aria-label="Ringkasan penugasan guru"
            style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(70px, 1fr))", gap: "8px", width: isMobile ? "100%" : "260px" }}
          >
            <div style={{ display: "grid", gap: "3px", padding: "12px 10px", border: "1px solid rgba(255,255,255,.28)", borderRadius: "14px", background: "rgba(255,255,255,.16)", textAlign: "center", boxShadow: "inset 0 1px 0 rgba(255,255,255,.12)" }}><strong style={{ color: "#ffffff", fontSize: "22px" }}>{assignedSubjectCount}</strong><span style={{ color: "#eef4ff", fontSize: "10px", fontWeight: 800 }}>Mapel</span></div>
            <div style={{ display: "grid", gap: "3px", padding: "12px 10px", border: "1px solid rgba(255,255,255,.28)", borderRadius: "14px", background: "rgba(255,255,255,.16)", textAlign: "center", boxShadow: "inset 0 1px 0 rgba(255,255,255,.12)" }}><strong style={{ color: "#ffffff", fontSize: "22px" }}>{assignedClassCount}</strong><span style={{ color: "#eef4ff", fontSize: "10px", fontWeight: 800 }}>Kelas</span></div>
            <div style={{ display: "grid", gap: "3px", padding: "12px 10px", border: "1px solid rgba(255,255,255,.28)", borderRadius: "14px", background: "rgba(255,255,255,.16)", textAlign: "center", boxShadow: "inset 0 1px 0 rgba(255,255,255,.12)" }}><strong style={{ color: "#ffffff", fontSize: "22px" }}>{assignedStudentCount}</strong><span style={{ color: "#eef4ff", fontSize: "10px", fontWeight: 800 }}>Siswa</span></div>
          </div>
        )}
      </header>

      <div
        className="graduation-panel graduation-teacher-panel"
        style={{ border: "1px solid #e8edf5", background: "linear-gradient(180deg, #f8fbff 0%, #ffffff 100%)", boxShadow: "0 12px 34px rgba(38,59,130,.08)", animation: "graduation-teacher-enter .45s ease-out .08s both" }}
      >
        <div className="graduation-panel-heading">
          <div>
            <h2 style={{ color: "#1f2f4a" }}>{isTeacherRole ? "Workspace Nilai Guru" : "Pantauan Kelas XII"}</h2>
            <p style={{ color: "#64748b" }}>{isTeacherRole
              ? "Input nilai hanya tersedia untuk mapel dan kelas yang ditugaskan kepada akun Anda."
              : "Akses baca terbatas sesuai penugasan wali kelas pada tahun ajaran aktif."}</p>
          </div>
          <button type="button" className="graduation-button secondary" onClick={() => void loadMonitor()} disabled={loading}>
            <RefreshCw size={17} /> Muat ulang
          </button>
        </div>

        {loading && <div className="graduation-loading" role="status">Memuat pantauan kelas…</div>}
        {!loading && error && <div className="graduation-alert" role="alert">{error}</div>}
        {!loading && !error && monitor && (
          <>
            {(!isTeacherRole || isHomeroomTeacher) && (
              <div
                className="graduation-teacher-summary"
                style={{ border: "1px solid #dbe5f2", borderRadius: "16px", background: "linear-gradient(135deg,#ffffff,#f1f7fb)", boxShadow: "0 8px 22px rgba(38,59,130,.05)", animation: "graduation-teacher-enter .45s ease-out .12s both" }}
              >
                <div className="graduation-teacher-summary-heading">
                  <span>Status pengumuman</span>
                  <strong className={`graduation-publish-state ${monitor.is_published ? "published" : ""}`}>
                    {!monitor.is_published ? "Belum diterbitkan" : monitor.is_released ? "Sudah dibuka" : "Terbit · menunggu jadwal"}
                  </strong>
                </div>
                <h3>{monitor.campaign_title ?? "Pengumuman Kelulusan Kelas XII"}</h3>
                <p>{monitor.message}</p>
              </div>
            )}

            {isHomeroomTeacher && monitor.eligible && (
              <section className="graduation-homeroom-dashboard" aria-label="Ringkasan wali kelas" style={{ display: "grid", gap: "12px" }}>
                <div className="graduation-homeroom-cards" style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : monitor.is_released ? "repeat(4, minmax(0,1fr))" : "minmax(0,1fr)", gap: "12px" }}>
                  <article style={{ display: "grid", gap: "7px", padding: "16px", border: "1px solid #d7e3f1", borderRadius: "16px", background: "#ffffff", boxShadow: "0 8px 22px rgba(38,59,130,.07)", animation: "graduation-teacher-enter .45s ease-out .16s both" }}><span style={{ color: "#64748b" }}><Users size={17} /> Total siswa</span><strong style={{ color: "#1e3a5f" }}>{classRecordCount}</strong><small style={{ color: "#64748b" }}>{monitor.class_names.join(", ") || "Kelas XII"}</small></article>
                  {monitor.is_released ? (
                    <>
                      <article style={{ display: "grid", gap: "7px", padding: "16px", border: "1px solid #bfe3d2", borderRadius: "16px", background: "#effaf5", boxShadow: "0 8px 22px rgba(38,130,100,.07)", animation: "graduation-teacher-enter .45s ease-out .20s both" }}><span style={{ color: "#176b4e" }}><CheckCircle2 size={17} /> Lulus</span><strong style={{ color: "#087346" }}>{lulusCount}</strong><small style={{ color: "#64748b" }}>Status kelulusan resmi</small></article>
                      <article style={{ display: "grid", gap: "7px", padding: "16px", border: "1px solid #ead9a5", borderRadius: "16px", background: "#fffaf0", boxShadow: "0 8px 22px rgba(136,98,26,.07)", animation: "graduation-teacher-enter .45s ease-out .24s both" }}><span style={{ color: "#7a5a16" }}>Belum ditentukan</span><strong style={{ color: "#7a5a16" }}>{pendingCount}</strong><small style={{ color: "#64748b" }}>Menunggu penetapan</small></article>
                      <article style={{ display: "grid", gap: "7px", padding: "16px", border: "1px solid #edc9cf", borderRadius: "16px", background: "#fff4f5", boxShadow: "0 8px 22px rgba(162,61,72,.07)", animation: "graduation-teacher-enter .45s ease-out .28s both" }}><span style={{ color: "#9a3b46" }}>Tidak lulus</span><strong style={{ color: "#9a3b46" }}>{tidakLulusCount}</strong><small style={{ color: "#64748b" }}>Status resmi</small></article>
                    </>
                  ) : (
                    <p className="graduation-small-note">Status hasil dan nilai siswa tidak ditampilkan sebelum jadwal rilis resmi.</p>
                  )}
                </div>
              </section>
            )}

            {isTeacherRole && teacherContext.assignments.length > 0 && (
              <section
                className="graduation-teacher-grades"
                aria-label="Input nilai guru mapel"
                style={{ display: "grid", gap: "12px", padding: "16px", border: "1px solid #e4e7f3", borderRadius: "18px", background: "linear-gradient(180deg,#f9faff,#ffffff)", animation: "graduation-teacher-enter .50s ease-out .16s both" }}
              >
                <div className="graduation-teacher-grade-heading">
                  <div>
                    <span>Penugasan aktif</span>
                    <h3>Nilai Mata Pelajaran per Kelas</h3>
                  </div>
                  <span className="graduation-teacher-grade-pill">{assignedClassCount} kelas</span>
                </div>
                <div
                  className="graduation-grade-workspace-toolbar"
                  style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", padding: "10px", border: "1px solid #e5eaf3", borderRadius: "14px", background: "#ffffff" }}
                >
                  <label style={{ display: "flex", alignItems: "center", gap: "8px", flex: "1 1 220px", minWidth: "0", padding: "9px 12px", border: "1px solid #dfe7f1", borderRadius: "11px", color: "#64748b", background: "#f9fbfe" }}>
                    <Search size={16} />
                    <input
                      value={gradeSearch}
                      onChange={(event) => setGradeSearch(event.target.value)}
                      placeholder="Cari nama siswa atau NISN"
                      style={{ width: "100%", border: "0", outline: "0", background: "transparent", color: "#1f2f4a", font: "inherit" }}
                    />
                  </label>
                  <select
                    value={selectedGradeClass}
                    onChange={(event) => setSelectedGradeClass(event.target.value)}
                    style={{ minWidth: "150px", padding: "10px 12px", border: "1px solid #dfe7f1", borderRadius: "11px", background: "#ffffff", color: "#1f2f4a", font: "inherit", fontWeight: 700 }}
                  >
                    {[...new Set(teacherContext.assignments.map((assignment) => assignment.class_name))].map((className) => (
                      <option value={className} key={className}>{className}</option>
                    ))}
                  </select>
                </div>
                {[...new Set(teacherContext.assignments.map((assignment) => assignment.class_name))].map((className) => {
                  if (selectedGradeClass && className !== selectedGradeClass) return null;
                  const classAssignments = teacherContext.assignments.filter((assignment) => assignment.class_name === className);
                  const classRecords = teacherContext.records
                    .filter((record) => record.class_name === className)
                    .filter((record) => `${record.student_name} ${record.nisn}`.toLocaleLowerCase("id-ID").includes(gradeSearch.toLocaleLowerCase("id-ID")));
                  return (
                    <article className="graduation-teacher-grade-class" key={className} style={{ display: "grid", gap: "12px", padding: "14px", border: "1px solid #e1e5f0", borderRadius: "16px", background: "#fff", boxShadow: "0 10px 24px rgba(58,55,120,.07)", animation: "graduation-teacher-enter .45s ease-out .20s both", transition: "transform .18s ease, box-shadow .18s ease" }}>
                      <div className="graduation-teacher-grade-class-heading" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 12px", borderRadius: "12px", background: "linear-gradient(135deg,#f2f0ff,#edf8fb)" }}>
                        <div><span>Kelas</span><strong>{className}</strong></div>
                        <span>{classRecords.length} siswa · {classAssignments.length} mapel</span>
                      </div>
                      {classAssignments.map((assignment) => (
                        <div className="graduation-teacher-subject-panel" key={assignment.assignment_id}>
                          <div className="graduation-teacher-subject-title">
                            <span>Mata pelajaran</span>
                            <strong>{assignment.subject}</strong>
                          </div>
                          <div className="graduation-teacher-grade-table">
                            {classRecords.map((record) => {
                              const current = record.grades_json.find((grade) => grade.subject.toLocaleLowerCase("id-ID") === assignment.subject.toLocaleLowerCase("id-ID"));
                              const key = `${record.record_id}:${assignment.subject}`;
                              return (
                                <div
                                  className="graduation-teacher-grade-row"
                                  key={`${assignment.assignment_id}-${record.record_id}`}
                                  style={{
                                    display: "grid",
                                    gridTemplateColumns: isMobile ? "minmax(0,1fr)" : "minmax(180px,1.4fr) 100px 115px 92px",
                                    alignItems: "center",
                                    gap: "10px",
                                    padding: "10px",
                                    border: "1px solid #e9edf5",
                                    borderRadius: "12px",
                                    background: "#fff",
                                  }}
                                >
                                  <div className="graduation-teacher-student">
                                    <strong>{record.student_name}</strong>
                                    <small>NISN {record.nisn}</small>
                                  </div>
                                  <div className="graduation-teacher-current-score">
                                    <span>Nilai saat ini</span>
                                    <strong>{current?.score ?? "—"}</strong>
                                  </div>
                                  <label>
                                    <span>Nilai baru</span>
                                    <input
                                      type="number"
                                      min="0"
                                      max="100"
                                      step="0.01"
                                      aria-label={`Nilai ${assignment.subject} untuk ${record.student_name}`}
                                      value={gradeDrafts[key] ?? ""}
                                      onChange={(event) => setGradeDrafts((current) => ({ ...current, [key]: event.target.value }))}
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    className="graduation-button secondary"
                                    disabled={savingGrade === key}
                                    onClick={() => void saveTeacherGrade(record.record_id, assignment.subject)}
                                  >{savingGrade === key ? "Menyimpan…" : "Simpan"}</button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </article>
                  );
                })}
              </section>
            )}
            {isTeacherRole && teacherContext.assignments.length === 0 && (
              <section
                aria-label="Penugasan guru belum tersedia"
                style={{
                  display: "grid",
                  placeItems: "center",
                  gap: "8px",
                  minHeight: "220px",
                  padding: "24px",
                  border: "1px dashed #cbd8e8",
                  borderRadius: "18px",
                  background: "linear-gradient(135deg,#f8fbff,#f5f6ff)",
                  textAlign: "center",
                  animation: "graduation-teacher-enter .45s ease-out both",
                }}
              >
                <div style={{ display: "grid", width: "52px", height: "52px", placeItems: "center", borderRadius: "16px", color: "#6251d0", background: "#ece9ff" }}>
                  <GraduationCap size={24} />
                </div>
                <h3 style={{ margin: "4px 0 0", color: "#24344d" }}>Belum ada penugasan mapel</h3>
                <p style={{ maxWidth: "430px", margin: "0", color: "#64748b", lineHeight: 1.6 }}>
                  Administrator belum menugaskan kelas dan mata pelajaran kepada akun Anda.
                </p>
              </section>
            )}

            {monitor.eligible && (
              <>
                {isHomeroomTeacher && (
                  <section className="graduation-teacher-classes" aria-label="Kelas binaan">
                    <h3>Kelas binaan</h3>
                    <ul>{monitor.class_names.map((className) => <li key={className}>{className}</li>)}</ul>
                  </section>
                )}

                <section className="graduation-teacher-release" aria-label="Jadwal pengumuman">
                  <div className="graduation-countdown-icon"><CalendarClock size={21} /></div>
                  <div>
                    <span>Jadwal resmi · WITA</span>
                    <strong>{releaseLabel ?? "Jadwal belum ditentukan"}</strong>
                    {monitor.is_published && !monitor.is_released && remainingMilliseconds !== null && remainingMilliseconds > 0 && (
                      <p className="graduation-teacher-countdown" aria-live="off">
                        Waktu menuju rilis: {formatCountdown(remainingMilliseconds)}
                      </p>
                    )}
                    {monitor.is_published && !monitor.is_released && remainingMilliseconds !== null && remainingMilliseconds <= 0 && (
                      <p className="graduation-small-note">Jadwal rilis tercapai. Muat ulang untuk memeriksa status terbaru.</p>
                    )}
                  </div>
                </section>
              </>
            )}

            {monitor.eligible && monitor.is_released && monitor.records.length > 0 && (
              <section className="graduation-homeroom-results" aria-label="Daftar hasil siswa">
                <div className="graduation-homeroom-toolbar">
                  <label><Search size={16} /><input value={studentSearch} onChange={(event) => setStudentSearch(event.target.value)} placeholder="Cari nama, NISN, atau kelas" /></label>
                  <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter status kelulusan">
                    <option>Semua</option>
                    <option value="LULUS">Lulus</option>
                    <option value="TIDAK_LULUS">Tidak Lulus</option>
                    <option value="DITUNDA">Belum Ditentukan</option>
                  </select>
                </div>
                {visibleRecords.length > 0 ? (
                  <div className="graduation-homeroom-table-wrap">
                    <table className="graduation-homeroom-table">
                      <thead><tr><th>Peserta didik</th><th>Kelas</th><th>Status</th><th>Rata-rata</th><th>Nomor SKL</th></tr></thead>
                      <tbody>
                        {visibleRecords.map((record) => (
                          <tr key={record.nisn}>
                            <td><strong>{record.student_name}</strong><small>NISN {record.nisn}</small></td>
                            <td><span>{record.class_name}</span>{record.program_name && <small>{record.program_name}</small>}</td>
                            <td><span className={`graduation-status-chip ${record.status.toLocaleLowerCase("id-ID")}`}>{record.status.replace("_", " ")}</span></td>
                            <td><strong>{record.average_score ?? "—"}</strong></td>
                            <td>{record.skl_number || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="graduation-empty">Tidak ada siswa yang cocok dengan pencarian/filter.</p>
                )}
              </section>
            )}
            {monitor.eligible && monitor.is_released && monitor.records.length === 0 && (
              <p className="graduation-empty">{monitor.message}</p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
