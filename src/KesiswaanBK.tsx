import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useAutoDismissMessage } from "./hooks/useAutoDismissMessage";
import * as XLSX from "xlsx";
import "./KesiswaanBK.css";
import AttendanceAlertsPanel from "./features/kesiswaan-bk/components/AttendanceAlertsPanel";
import ConfirmModal from "./features/kesiswaan-bk/components/ConfirmModal";
import CounselorAssignmentsPanel from "./features/kesiswaan-bk/components/CounselorAssignmentsPanel";
import DataTable from "./features/kesiswaan-bk/components/DataTable";
import SectionForm from "./features/kesiswaan-bk/components/SectionForm";
import StatsHeader from "./features/kesiswaan-bk/components/StatsHeader";
import StudentProfileDrawer from "./features/kesiswaan-bk/components/StudentProfileDrawer";
import CounselingWorkflowPanel, { type CounselingWorkspaceTab } from "./features/kesiswaan-bk/components/CounselingWorkflowPanel";
import TeacherBkWorkspace, { type TeacherWorkspaceTab } from "./features/kesiswaan-bk/components/TeacherBkWorkspace";
import { SchoolLetterheadPicker } from "./components/shared/SchoolLetterheadPicker";
import { getSchoolLetterhead, type LetterheadSlot } from "./services/masterDataService";
import { SECTION_BY_KEY, SECTION_CONFIGS } from "./features/kesiswaan-bk/constants";
import {
  deleteSectionRecord,
  exportSectionCsv,
  loadAttendanceAlerts,
  loadCounselorAssignments,
  loadSectionRows,
  loadSchoolHeader,
  loadStudentsAndYears,
  loadAllSectionRows,
  loadSummaryStats,
  invalidateStudentsAndYearsCache,
  markAttendanceAlertRead,
  saveCounselorAssignment,
  saveSectionRecord,
} from "./features/kesiswaan-bk/services/kesiswaanBkService";
import { loadStudentServiceSummary } from "./features/kesiswaan-bk/services/bkWorkflowService";
import { countPendingTeacherReferrals } from "./features/kesiswaan-bk/services/teacherBkService";
import type {
  AcademicYearOption,
  AssignmentStudent,
  AttendanceBkAlert,
  ClassOption,
  CounselorOption,
  KbRow,
  QueryFilters,
  SectionFormValue,
  SectionKey,
  StudentOption,
  SummaryStats,
  StudentServiceSummary,
  SchoolHeader,
  UserRole,
  ViewMode,
} from "./features/kesiswaan-bk/types";
import type { SchoolUser } from "./context/school-context";

type PrintOrientation = "portrait" | "landscape";

function printWithOrientation(orientation: PrintOrientation) {
  document.getElementById("kb-print-page-style")?.remove();
  const style = document.createElement("style");
  style.id = "kb-print-page-style";
  style.media = "print";
  style.textContent = `@page { size: A4 ${orientation}; margin: 12mm; }`;
  document.head.append(style);

  const cleanup = () => {
    style.remove();
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup, { once: true });
  window.print();
}

const EMPTY_FILTERS: QueryFilters = {
  search: "",
  academicYearId: "",
  semester: "",
  classId: "",
  dateFrom: "",
  dateTo: "",
};

const EMPTY_STATS: SummaryStats = {
  unreadAlerts: null,
  activeCases: null,
  permitsToday: null,
  achievements: null,
};

function messageOf(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function fieldValue(row: KbRow, key: string, kind?: string) {
  const value = row[key];
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (kind === "date") return text.slice(0, 10);
  if (kind === "time") return text.slice(0, 5);
  return text;
}

export default function KesiswaanBK({
  currentUser,
  userRole,
  module = "kesiswaan",
  canAccessKesiswaan = false,
  onOpenParentLetter,
}: {
  currentUser: SchoolUser;
  userRole: string;
  module?: "kesiswaan" | "bimbingan-konseling";
  canAccessKesiswaan?: boolean;
  onOpenParentLetter?: (student: StudentOption, context: string) => void;
}) {
  const isCounselingModule = module === "bimbingan-konseling";
  const [active, setActive] = useState<SectionKey>(() => isCounselingModule ? "Catatan BK" : "Prestasi");
  const [view, setView] = useState<ViewMode>(() =>
    isCounselingModule && (userRole || currentUser.role) === "guru_bk" ? "teacher" : "data",
  );
  const role = (userRole || currentUser.role) as UserRole;
  const [counselorStage, setCounselorStage] = useState<"queue" | "session" | "profile">("queue");
  const hasModuleAccess = isCounselingModule
    || (!["guru", "guru_bk"].includes(role) || canAccessKesiswaan);
  const [workflowTab, setWorkflowTab] = useState<CounselingWorkspaceTab>(
    () => role === "siswa" ? "Curhat ke Guru BK" : "Konsultasi BK",
  );
  const [teacherTab, setTeacherTab] = useState<TeacherWorkspaceTab>(() => role === "guru"
    ? "Rujukan & Observasi Siswa"
    : role === "siswa" ? "Apresiasi & Perilaku Positif" : "Rujukan Masuk");
  const [rplPrefillTopic, setRplPrefillTopic] = useState("");
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [academicYears, setAcademicYears] = useState<AcademicYearOption[]>([]);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [letterheadSlot, setLetterheadSlot] = useState<LetterheadSlot>("1");
  const [printOrientation, setPrintOrientation] = useState<PrintOrientation>("portrait");
  const [schoolHeader, setSchoolHeader] = useState<SchoolHeader>({
    school_name: "SMAN 7 Maros",
    npsn: "",
    letterhead: "",
    academic_year: "",
    logo_url: "",
    letterhead_2: "",
    logo_url_2: "",
    layout: "1",
    province_logo_url: "",
    school_logo_url: "",
  });
  const printSchoolHeader = useMemo(() => ({
    ...schoolHeader,
    ...getSchoolLetterhead(schoolHeader, letterheadSlot),
  }), [letterheadSlot, schoolHeader]);
  const [rows, setRows] = useState<KbRow[]>([]);
  const [count, setCount] = useState(0);
  const [filters, setFilters] = useState<QueryFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(0);
  const [form, setForm] = useState<SectionFormValue>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [rowToDelete, setRowToDelete] = useState<KbRow | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [consultationStudentId, setConsultationStudentId] = useState<string | null>(null);
  const [consultationPrefillTopic, setConsultationPrefillTopic] = useState("");
  const [stats, setStats] = useState<SummaryStats>(EMPTY_STATS);
  const [studentServiceSummaryState, setStudentServiceSummaryState] = useState<{
    key: string;
    data: StudentServiceSummary | null;
  } | null>(null);
  const [studentSummaryReload, setStudentSummaryReload] = useState(0);
  const [alerts, setAlerts] = useState<AttendanceBkAlert[]>([]);
  const [assignmentStudents, setAssignmentStudents] = useState<AssignmentStudent[]>([]);
  const [counselors, setCounselors] = useState<CounselorOption[]>([]);
  const [pendingReferralCount, setPendingReferralCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadedMasterDataKey, setLoadedMasterDataKey] = useState("");
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [assignmentsLoading, setAssignmentsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingAssignmentId, setSavingAssignmentId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [masterDataError, setMasterDataError] = useState("");
  const [notice, setNotice] = useState("");
  useAutoDismissMessage(notice, setNotice);
  const rowsRequestId = useRef(0);

  const moduleSections = SECTION_CONFIGS.filter(section => isCounselingModule
    ? ["Catatan BK", "Jadwal BK", "Rujukan BK", "Rencana Karir"].includes(section.key)
    : ["Prestasi", "Ekstrakurikuler", "Perizinan", "OSIS & Kegiatan"].includes(section.key))
    .filter(() => !isCounselingModule || ["guru_bk", "super_admin", "operator"].includes(role));
  const config = SECTION_BY_KEY[active];
  const isSensitive = config.private === true;
  const isStudentCounseling = isCounselingModule && role === "siswa";
  const canSeePrivateNotes = role === "super_admin" || role === "guru_bk";
  const canManageAssignments = role === "super_admin" || role === "operator";
  const workflowTabs: CounselingWorkspaceTab[] = !isCounselingModule
    ? []
    : role === "siswa"
    ? ["Curhat ke Guru BK", "Angket Kebutuhan Siswa", "Pengajuan Konsultasi"]
    : role === "guru_bk"
      ? [
          "Konsultasi BK",
          "Kunjungan Rumah",
          "Generator RPL",
          "Daftar Siswa Asuh",
          "Kotak Masuk Curhat",
          "Angket Kebutuhan Siswa",
        ]
      : role === "super_admin"
        ? ["Konsultasi BK", "Kunjungan Rumah", "Generator RPL", "Daftar Siswa Asuh", "Angket Kebutuhan Siswa"]
        : role === "operator"
          ? ["Generator RPL", "Daftar Siswa Asuh", "Angket Kebutuhan Siswa"]
      : [];
  const homeroomClassIds = classes
    .filter(classOption => classOption.homeroom_teacher_id === currentUser.id)
    .map(classOption => classOption.id);
  const teacherWorkspaceTabs: TeacherWorkspaceTab[] = !isCounselingModule
    ? []
    : role === "guru"
      ? [
          "Rujukan & Observasi Siswa",
          "Apresiasi & Perilaku Positif",
          ...(homeroomClassIds.length
            ? [
                "Pemantauan Kelas Perwalian",
                "Catatan Pembinaan Wali Kelas",
                "Jadwal & Kunjungan",
                "Ringkasan AKPD Kelas",
              ] as TeacherWorkspaceTab[]
            : []),
        ]
      : role === "siswa"
        ? ["Apresiasi & Perilaku Positif", "Jadwal & Tindak Lanjut Saya"]
        : role === "guru_bk" || role === "super_admin"
          ? ["Rujukan Masuk"]
          : [];
  const canSeeAlerts = role === "guru_bk" || role === "super_admin" || role === "operator";
  const canSeeSection = moduleSections.some(section => section.key === active)
    && (active !== "Rencana Karir" || canSeePrivateNotes);
  const studentById = useMemo(() => new Map(students.map(student => [student.id, student])), [students]);
  const currentStudent = students.find(student => student.profile_id === currentUser.id) ?? students[0] ?? null;
  const masterDataKey = `${currentUser.id}:${role}:${module}:${isStudentCounseling}`;
  const masterDataLoading = loadedMasterDataKey !== masterDataKey;
  const studentSummaryKey = `${currentUser.id}:${studentSummaryReload}`;
  const studentServiceSummary = studentServiceSummaryState?.key === studentSummaryKey
    ? studentServiceSummaryState.data
    : null;
  const statsFilters = useMemo(() => ({
    ...EMPTY_FILTERS,
    academicYearId: filters.academicYearId,
    semester: filters.semester,
  }), [filters.academicYearId, filters.semester]);
  const canCreateParentLetterFromDrawer = isCounselingModule
    && role === "guru"
    && Boolean(selectedStudentId && students.find(student => student.id === selectedStudentId)?.class_id
      && homeroomClassIds.includes(students.find(student => student.id === selectedStudentId)?.class_id ?? ""));

  const refreshRows = useCallback(async () => {
    const requestId = ++rowsRequestId.current;
    if (!hasModuleAccess) return;
    const sectionVisible = isCounselingModule
      ? ["guru_bk", "super_admin", "operator"].includes(role)
        && ["Catatan BK", "Jadwal BK", "Rujukan BK", "Rencana Karir"].includes(active)
        && (active !== "Rencana Karir" || canSeePrivateNotes)
      : ["Prestasi", "Ekstrakurikuler", "Perizinan", "OSIS & Kegiatan"].includes(active);
    if (!sectionVisible) {
      setRows([]);
      setCount(0);
      setLoading(false);
      return;
    }
    if (isSensitive && !canSeePrivateNotes) {
      if (requestId === rowsRequestId.current) {
        setRows([]);
        setCount(0);
      }
      return;
    }
    setLoading(true);
    try {
      const result = await loadSectionRows(config, filters, page, students);
      if (requestId === rowsRequestId.current) {
        setRows(result.rows);
        setCount(result.count);
        setError("");
      }
    } catch (loadError) {
      if (requestId === rowsRequestId.current) setError(messageOf(loadError, "Data gagal dimuat."));
    } finally {
      if (requestId === rowsRequestId.current) setLoading(false);
    }
  }, [active, canSeePrivateNotes, config, filters, hasModuleAccess, isCounselingModule, isSensitive, page, role, students]);

  const refreshAlerts = useCallback(async () => {
    setAlertsLoading(true);
    try {
      const result = await loadAttendanceAlerts();
      setAlerts(result.alerts);
      setStats(current => ({ ...current, unreadAlerts: result.unreadCount }));
      setError("");
    } catch (loadError) {
      setError(messageOf(loadError, "Peringatan absensi gagal dimuat."));
    } finally {
      setAlertsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      if (!isCounselingModule) {
        setActive("Prestasi");
        setView("data");
        setSelectedStudentId(null);
        setWorkflowTab("Konsultasi BK");
        setTeacherTab("Rujukan & Observasi Siswa");
        return;
      }
      if (role === "guru") {
        setActive("Catatan BK");
        setTeacherTab("Rujukan & Observasi Siswa");
        setView("teacher");
      } else if (role === "siswa") {
        setWorkflowTab("Curhat ke Guru BK");
        setView("workflow");
      } else {
        setActive("Catatan BK");
        setView("data");
      }
      setSelectedStudentId(null);
    }, 0);
    return () => window.clearTimeout(timerId);
  }, [isCounselingModule, role]);

  useEffect(() => {
    if (!hasModuleAccess) return;
    let activeEffect = true;
    invalidateStudentsAndYearsCache(currentUser.id);
    void loadStudentsAndYears(role, currentUser.id, module).then(result => {
      if (!activeEffect) return;
      setStudents(result.students);
      setAcademicYears(result.academicYears);
      setClasses(result.classes);
      setMasterDataError("");
      const currentYear = result.academicYears.find(year => year.is_active);
      if (currentYear) setFilters(current => current.academicYearId ? current : { ...current, academicYearId: currentYear.id });
    }).catch(loadError => {
      if (activeEffect) setMasterDataError(messageOf(loadError, "Data siswa dan tahun ajaran gagal dimuat."));
    }).finally(() => {
      if (activeEffect) setLoadedMasterDataKey(masterDataKey);
    });
    if (!isStudentCounseling) {
      void loadSchoolHeader().then(header => {
        if (activeEffect) setSchoolHeader(header);
      }).catch(loadError => {
        if (activeEffect) setError(messageOf(loadError, "Identitas sekolah gagal dimuat."));
      });
    }
    return () => { activeEffect = false; };
  }, [currentUser.id, hasModuleAccess, isStudentCounseling, masterDataKey, module, role]);

  useEffect(() => {
    if (!hasModuleAccess) return;
    const timer = window.setTimeout(() => { void refreshRows(); }, filters.search ? 280 : 0);
    return () => {
      window.clearTimeout(timer);
      rowsRequestId.current += 1;
    };
  }, [filters, hasModuleAccess, refreshRows]);

  useEffect(() => {
    if (!hasModuleAccess || isStudentCounseling || (isCounselingModule && role === "guru")) return;
    let activeEffect = true;
    void loadSummaryStats(role, statsFilters, module).then(result => {
      if (activeEffect) setStats(result);
    }).catch(statsError => {
      if (activeEffect) setError(messageOf(statsError, "Ringkasan statistik gagal dimuat."));
    });
    return () => { activeEffect = false; };
  }, [hasModuleAccess, isCounselingModule, isStudentCounseling, module, role, statsFilters]);

  useEffect(() => {
    if (!hasModuleAccess) return;
    const student = students.find(item => item.profile_id === currentUser.id) ?? students[0];
    if (!isStudentCounseling || !student) return;
    let activeEffect = true;
    void loadStudentServiceSummary().then(result => {
      if (activeEffect) setStudentServiceSummaryState({ key: studentSummaryKey, data: result });
    }).catch(summaryError => {
      if (activeEffect) setError(messageOf(summaryError, "Ringkasan layanan siswa gagal dimuat."));
    });
    return () => { activeEffect = false; };
  }, [currentUser.id, hasModuleAccess, isStudentCounseling, studentSummaryKey, students]);

  useEffect(() => {
    const integratedQueueVisible = isCounselingModule && role === "guru_bk" && counselorStage === "queue";
    if (!isCounselingModule || !hasModuleAccess || (view !== "alerts" && !integratedQueueVisible) || !canSeeAlerts) return;
    const timer = window.setTimeout(() => { void refreshAlerts(); }, 0);
    const interval = window.setInterval(() => { void refreshAlerts(); }, 5 * 60_000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [canSeeAlerts, counselorStage, hasModuleAccess, isCounselingModule, refreshAlerts, role, view]);

  useEffect(() => {
    let activeEffect = true;
    const canReadReferralQueue = isCounselingModule && ["guru_bk", "super_admin"].includes(role);
    const refreshPendingCount = async () => {
      try {
        const count = canReadReferralQueue ? await countPendingTeacherReferrals() : 0;
        if (activeEffect) setPendingReferralCount(count);
      } catch (loadError) {
        if (activeEffect) setError(messageOf(loadError, "Jumlah rujukan masuk gagal dimuat."));
      }
    };
    const timerId = window.setTimeout(() => { void refreshPendingCount(); }, 0);
    const intervalId = canReadReferralQueue
      ? window.setInterval(() => { void refreshPendingCount(); }, 60_000)
      : undefined;
    return () => {
      activeEffect = false;
      window.clearTimeout(timerId);
      if (intervalId) window.clearInterval(intervalId);
    };
  }, [isCounselingModule, role]);

  useEffect(() => {
    if (!isCounselingModule || !hasModuleAccess || view !== "assignments" || !canManageAssignments) return;
    let activeEffect = true;
    const timer = window.setTimeout(() => {
      setAssignmentsLoading(true);
      void loadCounselorAssignments().then(result => {
        if (!activeEffect) return;
        setAssignmentStudents(result.students);
        setCounselors(result.counselors);
        setError("");
      }).catch(loadError => {
        if (activeEffect) setError(messageOf(loadError, "Penugasan Guru BK gagal dimuat."));
      }).finally(() => {
        if (activeEffect) setAssignmentsLoading(false);
      });
    }, 0);
    return () => {
      activeEffect = false;
      window.clearTimeout(timer);
    };
  }, [canManageAssignments, hasModuleAccess, isCounselingModule, view]);

  function changeFilters(changes: Partial<QueryFilters>) {
    setFilters(current => ({ ...current, ...changes }));
    setPage(0);
  }

  function selectSection(section: SectionKey) {
    setConsultationStudentId(null);
    setConsultationPrefillTopic("");
    setActive(section);
    setView("data");
    setForm(section === "Catatan BK"
      ? {
          target_type: "Siswa",
          tanggal: new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Makassar" }),
          status_kasus: "Terbuka",
        }
      : {});
    setEditingId(null);
    setNotice("");
    setError("");
  }

  function selectWorkflowTab(tab: CounselingWorkspaceTab) {
    if (!isCounselingModule || !workflowTabs.includes(tab)) return;
    if (tab !== "Konsultasi BK" && tab !== "Pengajuan Konsultasi") {
      setConsultationStudentId(null);
      setConsultationPrefillTopic("");
    }
    setWorkflowTab(tab);
    setView("workflow");
    setNotice("");
    setError("");
  }

  function selectTeacherTab(tab: TeacherWorkspaceTab) {
    if (!isCounselingModule || !teacherWorkspaceTabs.includes(tab)) return;
    setTeacherTab(tab);
    setView("teacher");
    setNotice("");
    setError("");
  }

  function selectCounselorStage(stage: "queue" | "session" | "profile") {
    if (!isCounselingModule || role !== "guru_bk") return;
    setCounselorStage(stage);
    setError("");
    setNotice("");
    if (stage === "queue") {
      setTeacherTab("Rujukan Masuk");
      setView("teacher");
    } else {
      setWorkflowTab(stage === "session" ? "Konsultasi BK" : "Daftar Siswa Asuh");
      setView("workflow");
    }
  }

  function startAlertFollowUp(alert: AttendanceBkAlert, kind: "note" | "schedule") {
    const student = studentById.get(alert.student_id);
    setActive(kind === "note" ? "Catatan BK" : "Jadwal BK");
    setView("data");
    setEditingId(null);
    setForm(kind === "note"
      ? {
          student_id: alert.student_id,
          target_type: "Siswa",
          tanggal: alert.attendance_date,
          bidang_layanan: "Pribadi",
          jenis_layanan: "Konseling Individu",
          prioritas: "Pantauan",
          status_kasus: "Terbuka",
          ringkasan: `${alert.title}: ${alert.body}`,
          source_alert_id: alert.id,
        }
      : {
          student_id: alert.student_id,
          nama_guru_bk: student?.counselor_name ?? "Guru BK",
          hari_tanggal: alert.attendance_date,
          keterangan: `Tindak lanjut peringatan absensi: ${alert.body}`,
        });
  }

  function startRecordFollowUp(row: KbRow, kind: "note" | "consultation") {
    const studentId = typeof row.student_id === "string" ? row.student_id : "";
    const student = studentById.get(studentId);
    if (!student) {
      setError("Siswa pada data ini tidak lagi tersedia di Data Induk.");
      return;
    }

    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Makassar" });
    setEditingId(null);
    setError("");
    if (kind === "consultation") {
      setConsultationStudentId(student.id);
      setConsultationPrefillTopic("Konsultasi tindak lanjut layanan BK");
      setWorkflowTab("Konsultasi BK");
      setView("workflow");
      setNotice("Identitas siswa dan tindak lanjut sudah dibawa ke pengajuan konsultasi.");
      return;
    }
    setView("data");
    const sourceText = active === "Rujukan BK"
      ? `Rujukan ${String(row.referral_type ?? "BK")}: ${String(row.summary ?? "")}${row.details ? `\nDetail: ${String(row.details)}` : ""}`
      : `Tindak lanjut catatan BK: ${String(row.ringkasan ?? "")}`;
    setActive("Catatan BK");
    setForm({
      target_type: "Siswa",
      student_id: student.id,
      tanggal: today,
      bidang_layanan: "Pribadi",
      jenis_layanan: "Konseling Individu",
      ringkasan: sourceText,
      status_kasus: "Dalam Proses",
    });
    setNotice("Identitas siswa dan konteks tindak lanjut sudah dibawa ke formulir.");
  }

  function openParentLetter(student: StudentOption, context = "Undangan konsultasi Bimbingan dan Konseling.") {
    if (!onOpenParentLetter) {
      setError("Modul Persuratan belum tersedia. Buka Persuratan dari menu utama.");
      return;
    }
    setSelectedStudentId(null);
    onOpenParentLetter(student, context);
  }

  function editRow(row: KbRow) {
    const values: SectionFormValue = {};
    for (const field of config.fields) values[field.key] = fieldValue(row, field.key, field.kind);
    if (typeof row.student_id === "string") {
      const student = studentById.get(row.student_id);
      if (student) values.student_id_search = `${student.full_name} · ${student.nisn}${student.class_name ? ` · ${student.class_name}` : ""}`;
    }
    if (config.key === "Catatan BK" && typeof row.source_alert_id === "string") {
      values.source_alert_id = row.source_alert_id;
    }
    setForm(values);
    setEditingId(row.id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (config.fields.some(field => field.key === "student_id" && field.required) && !form.student_id) {
      setError("Pilih siswa dari daftar yang tersedia.");
      return;
    }
    if (config.key === "Catatan BK") {
      if (form.target_type === "Siswa" && !form.student_id) {
        setError("Pilih siswa dari Data Induk untuk sasaran individu.");
        return;
      }
      if (form.target_type === "Kelas" && !form.class_id) {
        setError("Pilih kelas dari Data Induk.");
        return;
      }
    }
    setSaving(true);
    try {
      await saveSectionRecord(config, form, students, classes, academicYears, filters.academicYearId, filters.semester, editingId);
      setNotice(editingId ? "Data berhasil diperbarui." : "Data berhasil ditambahkan.");
      setForm({});
      setEditingId(null);
      await refreshRows();
      const nextStats = await loadSummaryStats(role, filters, module);
      setStats(nextStats);
    } catch (saveError) {
      setError(messageOf(saveError, "Data gagal disimpan."));
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!rowToDelete) return;
    setDeleting(true);
    setError("");
    try {
      await deleteSectionRecord(config, rowToDelete.id);
      setRowToDelete(null);
      setNotice("Data berhasil dihapus.");
      await refreshRows();
    } catch (deleteError) {
      setError(messageOf(deleteError, "Data gagal dihapus."));
    } finally {
      setDeleting(false);
    }
  }

  async function markAlertRead(alert: AttendanceBkAlert) {
    try {
      await markAttendanceAlertRead(alert.id);
      setAlerts(current => current.map(item => item.id === alert.id ? { ...item, is_read: true } : item));
      setStats(current => ({ ...current, unreadAlerts: Math.max(0, (current.unreadAlerts ?? 1) - 1) }));
    } catch (updateError) {
      setError(messageOf(updateError, "Peringatan gagal diperbarui."));
    }
  }

  async function updateAssignment(studentId: string, counselorId: string) {
    setSavingAssignmentId(studentId);
    setError("");
    setNotice("");
    try {
      await saveCounselorAssignment(studentId, counselorId);
      invalidateStudentsAndYearsCache(currentUser.id);
      setAssignmentStudents(current => current.map(student => student.id === studentId
        ? { ...student, counselor_profile_id: counselorId || null }
        : student));
      setStudents(current => current.map(student => student.id === studentId
        ? { ...student, counselor_profile_id: counselorId || null, counselor_name: counselors.find(item => item.id === counselorId)?.name ?? null }
        : student));
      setNotice("Penanggung jawab Guru BK berhasil diperbarui.");
    } catch (saveError) {
      setError(messageOf(saveError, "Penugasan Guru BK gagal disimpan."));
    } finally {
      setSavingAssignmentId(null);
    }
  }

  async function exportCsv() {
    setError("");
    try {
      const csv = await exportSectionCsv(config, filters, students);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${config.table}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (exportError) {
      setError(messageOf(exportError, "Ekspor CSV gagal."));
    }
  }

  async function exportExcel() {
    setError("");
    try {
      const exportRows = await loadAllSectionRows(config, filters, students);
      const formatted = exportRows.map(row => Object.fromEntries(config.fields.map(field => [
        field.label,
        field.key === "student_id"
          ? students.find(student => student.id === row.student_id)?.full_name ?? String(row.nama_siswa ?? "")
          : field.key === "class_id"
            ? classes.find(classOption => classOption.id === row.class_id)?.name ?? ""
            : String(row[field.key] ?? ""),
      ])));
      const sheet = XLSX.utils.json_to_sheet(formatted);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, config.key.slice(0, 31));
      XLSX.writeFile(workbook, `${config.table}-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (exportError) {
      setError(messageOf(exportError, "Ekspor Excel gagal."));
    }
  }

  if (!hasModuleAccess) {
    return (
      <section className="kb-access-denied" role="alert">
        <h2>Akses tidak tersedia</h2>
        <p>Menu Kesiswaan hanya dapat dibuka guru yang memiliki jabatan Wakasek Kesiswaan.</p>
      </section>
    );
  }

  return (
    <main className="kb-shell">
      <div className="kb-hero">
        <div>
          <span className="kb-eyebrow">SUPER APP · SMAN 7 MAROS</span>
          <h1>{isCounselingModule ? <>Bimbingan <em>& Konseling</em></> : "Kesiswaan"}</h1>
          <p>{isCounselingModule
            ? "Kelola layanan konseling, rujukan, penjadwalan, dan tindak lanjut siswa secara terarah."
            : "Kelola prestasi, ekstrakurikuler, perizinan, dan kegiatan siswa."}</p>
        </div>
        <div className="kb-hero-icon">✦</div>
      </div>

      {isStudentCounseling ? (
        <div className="kb-stats kb-student-overview">
          <div className="kb-stat purple"><span>👤</span><div>
            <small>Nama & kelas siswa</small>
            <strong>{currentStudent?.full_name || (masterDataLoading ? "Memuat profil siswa" : "Profil belum terhubung")}</strong>
            <small>{currentStudent?.class_name ? `Kelas ${currentStudent.class_name}` : masterDataLoading ? "Sedang memuat Data Induk" : "Hubungi administrator sekolah"}</small>
            <small>Guru BK: {currentStudent?.counselor_name || "Belum ditetapkan"}</small>
          </div></div>
          <div className="kb-stat blue"><span>💬</span><div>
            <small>Curhat & konsultasi saya</small>
            <strong>{studentServiceSummary ? `${studentServiceSummary.curhatCount} curhat · ${studentServiceSummary.consultationCount} konsultasi` : "Memuat status layanan"}</strong>
            <small>{studentServiceSummary ? `${studentServiceSummary.unreadCurhatCount} curhat belum dibaca · ${studentServiceSummary.pendingConsultationCount} konsultasi menunggu` : "Status layanan pribadi"}</small>
          </div></div>
          <div className="kb-stat orange"><span>📝</span><div>
            <small>Angket kebutuhan saya</small>
            <strong>{studentServiceSummary ? `${studentServiceSummary.akpdCompletedCount} angket diisi` : "Memuat status angket"}</strong>
            <small>Jawaban hanya terlihat oleh Anda dan petugas BK berwenang</small>
          </div></div>
        </div>
      ) : isCounselingModule && role === "guru" ? null : (
        <StatsHeader
          stats={stats}
          academicYearId={filters.academicYearId}
          academicYears={academicYears}
          semester={filters.semester}
          module={module}
        />
      )}
      {isStudentCounseling && !currentStudent && !masterDataLoading && !error && (
        <div className="kb-privacy" role="status">Profil siswa belum terhubung ke Data Induk. Hubungi administrator sekolah agar akun dapat ditautkan.</div>
      )}
      {masterDataError && <div className="kb-alert" role="alert">{masterDataError}</div>}
      {error && <div className="kb-alert" role="alert">{error}</div>}
      {notice && <div className="kb-success" role="status">{notice}</div>}

      <nav className="kb-tabs" aria-label={isCounselingModule ? "Bagian Bimbingan dan Konseling" : "Bagian Kesiswaan"}>
        {isCounselingModule && role === "guru_bk" ? <>
          <button type="button" className={counselorStage === "queue" ? "active" : ""} onClick={() => selectCounselorStage("queue")}>
            Antrean Kasus & Peringatan Dini{(stats.unreadAlerts ?? 0) || pendingReferralCount ? ` (${(stats.unreadAlerts ?? 0) + pendingReferralCount})` : ""}
          </button>
          <button type="button" className={counselorStage === "session" ? "active" : ""} onClick={() => selectCounselorStage("session")}>Sesi Konseling</button>
          <button type="button" className={counselorStage === "profile" ? "active" : ""} onClick={() => selectCounselorStage("profile")}>Profil & Pusat Cetak</button>
        </> : <>
        {moduleSections.filter(section => section.key !== "Rencana Karir" || canSeePrivateNotes).map(section => (
          <button
            key={section.key}
            className={view === "data" && active === section.key ? "active" : ""}
            type="button"
            onClick={() => selectSection(section.key)}
          >{section.key === "Catatan BK" ? "Agenda Harian & Catatan BK" : section.key}</button>
        ))}
        {workflowTabs.map(tab => <button
          key={tab}
          className={view === "workflow" && workflowTab === tab ? "active" : ""}
          type="button"
          onClick={() => selectWorkflowTab(tab)}
        >{tab}</button>)}
        {teacherWorkspaceTabs.map(tab => <button
          key={tab}
          className={view === "teacher" && teacherTab === tab ? "active" : ""}
          type="button"
          onClick={() => selectTeacherTab(tab)}
        >{tab === "Rujukan Masuk" && pendingReferralCount > 0 ? `${tab} (${pendingReferralCount})` : tab}</button>)}
        {isCounselingModule && canSeeAlerts && <button className={view === "alerts" ? "active" : ""} type="button" onClick={() => setView("alerts")}>
          🔔 Peringatan Absensi{stats.unreadAlerts ? ` (${stats.unreadAlerts})` : ""}
        </button>}
        {isCounselingModule && canManageAssignments && <button className={view === "assignments" ? "active" : ""} type="button" onClick={() => setView("assignments")}>👥 Penugasan Guru BK</button>}
        </>}
      </nav>

      {view === "workflow" && workflowTabs.includes(workflowTab) && (
        isStudentCounseling && masterDataLoading
          ? <section className="kb-panel"><div className="kb-empty" role="status">Memuat profil siswa dan layanan pribadi…</div></section>
          : isStudentCounseling && !currentStudent && error
            ? null
            : <CounselingWorkflowPanel
          key={workflowTab}
          tab={workflowTab}
          role={role}
          currentUser={currentUser}
          students={students}
          classes={classes}
          academicYears={academicYears}
          schoolHeader={schoolHeader}
          onPrint={() => printWithOrientation(printOrientation)}
          initialRplTopic={rplPrefillTopic}
          consultationStudentId={consultationStudentId}
          consultationPrefillTopic={consultationPrefillTopic}
          onStudentServiceChange={() => setStudentSummaryReload(value => value + 1)}
          onCreateRplFromTopic={topic => {
            setRplPrefillTopic(topic);
            setWorkflowTab("Generator RPL");
            setView("workflow");
            setNotice(`Topik RPL diisi dari angket: ${topic}`);
          }}
          />
      )}
      {view === "teacher" && isCounselingModule && teacherWorkspaceTabs.includes(teacherTab) && (
        role === "guru" && masterDataLoading
          ? <section className="kb-panel"><div className="kb-empty" role="status">Memuat daftar siswa dan kelas perwalian…</div></section>
          : <TeacherBkWorkspace
              key={teacherTab}
              tab={teacherTab}
              role={role}
              students={students}
              homeroomClassIds={homeroomClassIds}
              onOpenProfile={student => setSelectedStudentId(student.id)}
              onOpenParentLetter={onOpenParentLetter
                ? (student, context) => openParentLetter(student, context)
                : undefined}
              onPendingReferralCountChange={setPendingReferralCount}
              onScheduleConsultation={role === "guru_bk" ? (student, topic) => {
                setConsultationStudentId(student.id);
                setConsultationPrefillTopic(topic);
                selectCounselorStage("session");
              } : undefined}
            />
      )}
      {view === "teacher" && isCounselingModule && role === "guru_bk" && counselorStage === "queue" && (
        <CounselingWorkflowPanel
          key="counselor-queue-inbox"
          tab="Kotak Masuk Curhat"
          role={role}
          currentUser={currentUser}
          students={students}
          classes={classes}
          academicYears={academicYears}
          schoolHeader={schoolHeader}
          onPrint={() => printWithOrientation(printOrientation)}
          onStudentServiceChange={() => setStudentSummaryReload(value => value + 1)}
          onCreateRplFromTopic={topic => {
            setRplPrefillTopic(topic);
            selectCounselorStage("profile");
            setWorkflowTab("Generator RPL");
          }}
        />
      )}

      {view === "data" && canSeeSection && <>
        {isSensitive && <div className="kb-privacy">🔐 Agenda BK memuat informasi privat. Catatan rahasia hanya terlihat bagi Guru BK pengasuh dan Super Admin.</div>}
        {role !== "siswa" && <div className="kb-document-output-options">
          <SchoolLetterheadPicker value={letterheadSlot} onChange={setLetterheadSlot} />
          <label className="kb-print-orientation">Orientasi cetak
            <select
              value={printOrientation}
              onChange={event => setPrintOrientation(event.target.value as PrintOrientation)}
            >
              <option value="portrait">Portrait</option>
              <option value="landscape">Landscape</option>
            </select>
          </label>
          {config.key === "Catatan BK" && (
            <div className="kb-custom-letterhead-slot" aria-label="Slot Kop Khusus Catatan BK">
              <strong>Kop Khusus Catatan BK</strong>
              <span>Slot terpisah untuk konfigurasi kop BK.</span>
            </div>
          )}
        </div>}
        {isSensitive && !canSeePrivateNotes ? (
          <section className="kb-panel">
            <div className="kb-panel-heading"><div><span className="kb-eyebrow">RINGKASAN SAJA</span><h2>Status kasus BK</h2></div></div>
            <p className="kb-attendance-alert-intro">Kepala sekolah tidak dapat membuka isi catatan konseling. Ringkasan status agregat ditampilkan di kartu statistik.</p>
          </section>
        ) : <>
          <SectionForm
            config={config}
            form={form}
            students={students}
            classes={classes}
            academicYears={academicYears}
            academicYearId={filters.academicYearId}
            semester={filters.semester}
            editing={editingId !== null}
            busy={saving}
            error={error}
            onFormChange={setForm}
            onAcademicYearChange={value => changeFilters({ academicYearId: value })}
            onSemesterChange={value => changeFilters({ semester: value })}
            onSubmit={submitForm}
            onReset={() => { setForm({}); setEditingId(null); setError(""); }}
          />
          <DataTable
            config={config}
            rows={rows}
            students={students}
            classes={classes}
            academicYears={academicYears}
            filters={filters}
            count={count}
            page={page}
            loading={loading}
            onFiltersChange={changeFilters}
            onPageChange={setPage}
            onEdit={editRow}
            onDelete={setRowToDelete}
            onFollowUp={startRecordFollowUp}
            canCreateParentLetter={Boolean(onOpenParentLetter) && (role === "guru_bk" || role === "super_admin")}
            onCreateParentLetter={openParentLetter}
            onOpenProfile={student => setSelectedStudentId(student.id)}
            onExport={() => void exportCsv()}
            onExportExcel={() => void exportExcel()}
            onPrint={() => printWithOrientation(printOrientation)}
            schoolHeader={printSchoolHeader}
          />
        </>}
      </>}

      {(view === "alerts" || (isCounselingModule && role === "guru_bk" && counselorStage === "queue")) && canSeeAlerts && (
        <AttendanceAlertsPanel
          alerts={alerts}
          students={students}
          loading={alertsLoading}
          error=""
          onMarkRead={alert => void markAlertRead(alert)}
          onFollowUp={startAlertFollowUp}
          onOpenProfile={student => setSelectedStudentId(student.id)}
        />
      )}
      {view === "assignments" && canManageAssignments && (
        <CounselorAssignmentsPanel
          students={assignmentStudents}
          counselors={counselors}
          loading={assignmentsLoading}
          savingStudentId={savingAssignmentId}
          error=""
          notice=""
          onSave={(studentId, counselorId) => void updateAssignment(studentId, counselorId)}
          onOpenProfile={student => setSelectedStudentId(student.id)}
        />
      )}

      {selectedStudentId && <StudentProfileDrawer
        key={selectedStudentId}
        studentId={selectedStudentId}
        role={role}
        scope={isCounselingModule ? "bimbingan-konseling" : "kesiswaan"}
        canCreateParentLetter={canCreateParentLetterFromDrawer && Boolean(onOpenParentLetter)}
        onClose={() => setSelectedStudentId(null)}
        onCreateNote={student => {
          setSelectedStudentId(null);
          setConsultationStudentId(null);
          setConsultationPrefillTopic("");
          setActive("Catatan BK");
          setView("data");
          setEditingId(null);
          setError("");
          setNotice("Identitas siswa sudah dibawa ke Agenda Harian BK.");
          setForm({
            target_type: "Siswa",
            student_id: student.id,
            tanggal: new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Makassar" }),
            status_kasus: "Terbuka",
          });
        }}
        onScheduleConsultation={student => {
          setSelectedStudentId(null);
          setConsultationStudentId(student.id);
          setConsultationPrefillTopic("");
          selectWorkflowTab(role === "siswa" ? "Pengajuan Konsultasi" : "Konsultasi BK");
        }}
        onCreateParentLetter={student => openParentLetter(student, "Surat panggilan / pembinaan orang tua dari Wali Kelas.")}
      />}
      <ConfirmModal
        open={rowToDelete !== null}
        title="Hapus data?"
        message="Data akan dihapus dan tidak dapat dipulihkan."
        busy={deleting}
        onCancel={() => setRowToDelete(null)}
        onConfirm={() => void confirmDelete()}
      />
      <p className="kb-foot">{isCounselingModule
        ? "Bimbingan & Konseling · SMAN 7 Maros · Lindungi data pribadi siswa dan catatan konseling."
        : "Kesiswaan · SMAN 7 Maros · Kelola data siswa secara bertanggung jawab."}</p>
    </main>
  );
}
