import { useCallback, useEffect, useMemo, useState } from "react";
import { useAutoDismissMessage } from "../../hooks/useAutoDismissMessage";
import { Download, FileSpreadsheet, Plus, RefreshCw, Save, Trash2, Upload } from "lucide-react";
import * as XLSX from "xlsx";
import type { SchoolUser } from "../../context/school-context";
import { cleanupGraduatedStudents } from "../../lib/manageUsers";
import { supabase } from "../../lib/supabase";
import { SchoolLetterheadPicker, SchoolLetterheadPreview, type LetterheadSlot } from "../../components/shared/SchoolLetterheadPicker";
import { getSchoolLetterhead, type SchoolSettings } from "../../services/masterDataService";
import { dateTimeLocalToWita, formatIndonesianDate, toDateTimeLocal } from "./formatters";
import { parseGraduationPdfPages, type GraduationPdfStudent, type GraduationPdfTextItem } from "./pdfGrades";
import { renderGraduationTemplate } from "./sklTemplate";
import type { GraduationCampaign, GraduationRecord, GraduationStatus } from "./types";
import "./kelulusan.css";

type AcademicYear = { id: string; name: string; is_active: boolean };
type GraduationClassProgram = {
  class_id: string;
  class_name: string;
  graduation_program_name: string;
  assigned_subjects: string[];
};
type SchoolOfficer = { principal_name: string | null; principal_nip: string | null };
type CampaignDraft = Omit<GraduationCampaign, "id"> & { id?: string };
type ImportPreview = { recordId: string; nisn: string; values: Partial<GraduationRecord>; errors: string[] };
type GeneratedSklNumber = {
  record_id: string;
  student_name: string;
  class_name: string;
  nisn: string;
  skl_number: string;
  skl_issue_date: string;
};
type PdfGradeMatch = {
  record: GraduationRecord;
  student: GraduationPdfStudent | null;
  matchedBy: "NISN" | "NIS" | "Nama" | null;
  error: string;
};
type PdfGradePreview = {
  className: string;
  rows: PdfGradeMatch[];
  unmatched: GraduationPdfStudent[];
};

const blankCampaign = (academicYearId: string, schoolYearLabel: string, officer?: SchoolOfficer): CampaignDraft => ({
  academic_year_id: academicYearId,
  title: "Pengumuman Kelulusan Kelas XII",
  school_year_label: schoolYearLabel,
  release_at: new Date().toISOString(),
  is_published: false,
  sk_number: "",
  sk_date: null,
  skl_number_prefix: "",
  headmaster_name: officer?.principal_name ?? "",
  headmaster_nip: officer?.principal_nip ?? "",
  headmaster_message: "",
  conduct_notice: "",
  allow_skl_download: true,
  tte_enabled: false,
  tte_code: "",
  skl_template_html: `<h1>SURAT KETERANGAN LULUS</h1>
<p>Nomor: {{nomor_skl}}</p>
<p>Yang bertanda tangan di bawah ini menerangkan bahwa:</p>
<table><tbody>
<tr><td>Nama</td><td>{{nama_siswa}}</td></tr>
<tr><td>Tempat, tanggal lahir</td><td>{{tempat_tanggal_lahir}}</td></tr>
<tr><td>NIS / NISN</td><td>{{nis}} / {{nisn}}</td></tr>
<tr><td>NPSN</td><td>{{npsn}}</td></tr>
<tr><td>Peminatan</td><td>{{peminatan}}</td></tr>
</tbody></table>
{{tabel_nilai}}
<p>Rata-rata: {{average_score}}</p>
<p>Maros, {{tanggal_terbit}}</p>
<p>Mengetahui,</p>
<p>Kepala Sekolah</p>
<p><br><br>{{nama_kepala_sekolah}}</p>
<p>NIP. {{nip_kepala_sekolah}}</p>`,
  skl_letterhead_slot: "1",
  skl_paper_size: "F4",
  skl_fields_schema: [
    { name: "student_name", label: "Nama siswa", source: "auto" },
    { name: "birth_info", label: "Tempat/tanggal lahir", source: "auto" },
    { name: "nis", label: "Nomor Induk Siswa", source: "auto" },
    { name: "nisn", label: "NISN", source: "auto" },
    { name: "npsn", label: "NPSN", source: "auto" },
    { name: "program_name", label: "Peminatan", source: "auto" },
    { name: "grades_table", label: "Tabel nilai", source: "auto" },
  ],
});

function isGraduationStatus(value: string): value is GraduationStatus {
  return value === "LULUS" || value === "TIDAK_LULUS" || value === "DITUNDA";
}

function isGrade(value: unknown): value is GraduationRecord["grades_json"][number] {
  return isObject(value)
    && typeof value.subject === "string"
    && (value.score === null || typeof value.score === "number" || typeof value.score === "string")
    && (value.group === undefined || typeof value.group === "string")
    && (value.notes === undefined || typeof value.notes === "string");
}

function csvOrExcelValue(value: unknown) {
  return value === null || value === undefined ? "" : String(value).trim();
}

function normalizeStudentKey(value: string) {
  return value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("id-ID").replace(/[^a-z0-9]/g, "");
}

function findPdfStudentMatch(student: GraduationPdfStudent, classRecords: GraduationRecord[]) {
  const identifiers = [
    { type: "NISN" as const, value: student.nisn, field: (record: GraduationRecord) => record.nisn },
    { type: "NIS" as const, value: student.nis, field: (record: GraduationRecord) => record.nis ?? "" },
    { type: "Nama" as const, value: student.student_name, field: (record: GraduationRecord) => record.student_name },
  ];

  for (const identifier of identifiers) {
    const key = normalizeStudentKey(identifier.value);
    if (!key) continue;
    const matches = classRecords.filter((record) => normalizeStudentKey(identifier.field(record)) === key);
    if (matches.length === 1) return { record: matches[0], matchedBy: identifier.type, ambiguous: false };
    if (matches.length > 1) return { record: null, matchedBy: identifier.type, ambiguous: true };
  }
  return { record: null, matchedBy: null, ambiguous: false };
}

export default function AdminPortal({ currentUser }: { currentUser: SchoolUser }) {
  const canEditCampaign = ["super_admin", "operator", "kepala_tata_usaha", "kepala_sekolah"].includes(currentUser.role);
  const canEditRecords = ["super_admin", "operator", "kepala_tata_usaha"].includes(currentUser.role);
  const canPublish = ["super_admin", "kepala_sekolah"].includes(currentUser.role);
  const canCancelCampaign = ["super_admin", "operator"].includes(currentUser.role);
  const canCleanupGraduates = ["super_admin", "operator"].includes(currentUser.role);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [schoolOfficer, setSchoolOfficer] = useState<SchoolOfficer>();
  const [schoolSettings, setSchoolSettings] = useState<SchoolSettings | null>(null);
  const [yearId, setYearId] = useState("");
  const [campaign, setCampaign] = useState<GraduationCampaign | null>(null);
  const [draft, setDraft] = useState<CampaignDraft | null>(null);
  const [records, setRecords] = useState<GraduationRecord[]>([]);
  const [classFilter, setClassFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useAutoDismissMessage(notice, setNotice);
  const [filePreview, setFilePreview] = useState<ImportPreview[] | null>(null);
  const [studentPreview, setStudentPreview] = useState(false);
  const [gradeJsonDrafts, setGradeJsonDrafts] = useState<Record<string, string>>({});
  const [publishDialog, setPublishDialog] = useState<boolean | null>(null);
  const [classPrograms, setClassPrograms] = useState<GraduationClassProgram[]>([]);
  const [selectedClassId, setSelectedClassId] = useState("");
  const [classProgramDraft, setClassProgramDraft] = useState("");
  const [sklNumberPreview, setSklNumberPreview] = useState<GeneratedSklNumber[]>([]);
  const [sklNumberPreviewSaved, setSklNumberPreviewSaved] = useState(false);
  const [bulkStatus, setBulkStatus] = useState<GraduationStatus | "">("");
  const [cleanupDialog, setCleanupDialog] = useState(false);
  const [pdfGradeClass, setPdfGradeClass] = useState("");
  const [pdfGradePreview, setPdfGradePreview] = useState<PdfGradePreview | null>(null);
  const [pdfGradeLoading, setPdfGradeLoading] = useState(false);
  const [pdfGradeNotice, setPdfGradeNotice] = useState("");

  const loadYears = useCallback(async () => {
    const [yearResult, settingsResult] = await Promise.all([
      supabase.from("academic_years").select("id,name,is_active").order("start_date", { ascending: false }),
      supabase.from("school_settings").select("id,school_name,npsn,academic_year,logo_url,letterhead,logo_url_2,letterhead_2,province_logo_url,letterhead_1_government_font_size_pt,letterhead_1_department_font_size_pt,letterhead_1_school_name_font_size_pt,letterhead_1_address_font_size_pt,letterhead_2_government_font_size_pt,letterhead_2_department_font_size_pt,letterhead_2_school_name_font_size_pt,letterhead_2_address_font_size_pt,letterhead_3_government_font_size_pt,letterhead_3_department_font_size_pt,letterhead_3_school_name_font_size_pt,letterhead_3_address_font_size_pt,principal_name,principal_nip").eq("id", 1).maybeSingle(),
    ]);
    if (yearResult.error) throw yearResult.error;
    if (settingsResult.error) throw settingsResult.error;
    const availableYears = yearResult.data ?? [];
    setYears(availableYears);
    const settings = settingsResult.data as SchoolSettings | null;
    setSchoolSettings(settings);
    setSchoolOfficer(settings
      ? { principal_name: settings.principal_name ?? null, principal_nip: settings.principal_nip ?? null }
      : undefined);
    setYearId((current) => current || availableYears.find((year) => year.is_active)?.id || availableYears[0]?.id || "");
  }, []);

  const loadRecords = useCallback(async (campaignId: string) => {
    const rows: GraduationRecord[] = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error: queryError } = await supabase
        .from("graduation_records")
        .select("*")
        .eq("campaign_id", campaignId)
        .order("student_name")
        .range(offset, offset + pageSize - 1);
      if (queryError) throw queryError;
      const page = (data ?? []) as unknown as GraduationRecord[];
      rows.push(...page);
      if (page.length < pageSize) break;
    }
    setRecords(rows);
  }, []);

  const loadCampaign = useCallback(async (academicYearId: string) => {
    if (!academicYearId) {
      setCampaign(null);
      setDraft(null);
      setRecords([]);
      setSklNumberPreview([]);
      setSklNumberPreviewSaved(false);
      return;
    }
    const { data, error: queryError } = await supabase
      .from("graduation_campaigns")
      .select("*")
      .eq("academic_year_id", academicYearId)
      .maybeSingle();
    if (queryError) throw queryError;
    const found = data as unknown as GraduationCampaign | null;
    setCampaign(found);
    setDraft(found ?? null);
    setSklNumberPreview([]);
    setSklNumberPreviewSaved(false);
    if (found) await loadRecords(found.id);
    else setRecords([]);
  }, [loadRecords]);

  const loadClassPrograms = useCallback(async (academicYearId: string) => {
    const { data, error: queryError } = await supabase.rpc("get_graduation_class_programs", {
      p_academic_year_id: academicYearId,
    });
    if (queryError) throw queryError;
    if (!Array.isArray(data) || !data.every((row) => (
      isObject(row)
      && typeof row.class_id === "string"
      && typeof row.class_name === "string"
      && typeof row.graduation_program_name === "string"
      && Array.isArray(row.assigned_subjects)
      && row.assigned_subjects.every((subject) => typeof subject === "string")
    ))) {
      throw new Error("Daftar program kelas XII tidak valid.");
    }
    const rows = data as GraduationClassProgram[];
    setClassPrograms(rows);
    setSelectedClassId(rows[0]?.class_id ?? "");
    setClassProgramDraft(rows[0]?.graduation_program_name ?? "");
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(loadYears)
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Tahun ajaran gagal dimuat.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [loadYears]);

  useEffect(() => {
    if (!yearId) return;
    let active = true;
    void Promise.resolve()
      .then(() => Promise.all([loadCampaign(yearId), loadClassPrograms(yearId)]))
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Kampanye kelulusan gagal dimuat.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [loadCampaign, loadClassPrograms, yearId]);

  const selectedYear = years.find((year) => year.id === yearId);
  const classOptions = useMemo(() => [...new Set(records.map((record) => record.class_name).filter(Boolean))].sort(), [records]);
  const pdfGradeClassRecords = useMemo(
    () => records.filter((record) => record.class_name === pdfGradeClass),
    [pdfGradeClass, records],
  );
  const visibleRecords = classFilter ? records.filter((record) => record.class_name === classFilter) : records;
  const openedCount = records.filter((record) => record.viewed_at).length;
  const downloadedCount = records.filter((record) => record.skl_downloaded_at).length;
  const passedCount = records.filter((record) => record.status === "LULUS").length;
  const deferredCount = records.filter((record) => record.status === "DITUNDA").length;
  const missingSklRecords = records.filter((record) => record.status === "LULUS"
    && (!record.skl_number.trim() || !record.skl_issue_date));
  const incompleteGradeRecords = records.filter((record) => {
    const expectedSubjects = classPrograms.find((item) => item.class_name === record.class_name)?.assigned_subjects ?? [];
    const grades = record.grades_json ?? [];
    const hasScore = (subject: string) => grades.some((grade) => (
      grade.subject.trim().toLocaleLowerCase("id-ID") === subject.trim().toLocaleLowerCase("id-ID")
      && grade.score !== null
      && String(grade.score).trim() !== ""
    ));
    return expectedSubjects.length
      ? expectedSubjects.some((subject) => !hasScore(subject))
      : !grades.some((grade) => grade.score !== null && String(grade.score).trim() !== "");
  });
  const incompleteGradeRecordIds = new Set(incompleteGradeRecords.map((record) => record.id));
  const sklReadyCount = records.filter((record) => (
    record.status === "LULUS"
    && !incompleteGradeRecordIds.has(record.id)
    && Boolean(record.skl_number.trim() && record.skl_issue_date)
    && (!campaign?.tte_enabled || record.tte_status === "SUDAH_DITANDATANGANI")
  )).length;
  const selectedClassProgram = classPrograms.find((item) => item.class_id === selectedClassId);

  const updateDraft = <K extends keyof CampaignDraft>(field: K, value: CampaignDraft[K]) => {
    setDraft((current) => current ? { ...current, [field]: value } : current);
  };

  const saveClassProgram = async () => {
    if (!campaign || campaign.is_published || !canEditRecords || !selectedClassProgram) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const programName = classProgramDraft.trim();
      const { error: saveError } = await supabase.rpc("save_graduation_class_program", {
        p_class_id: selectedClassProgram.class_id,
        p_program_name: programName,
      });
      if (saveError) throw saveError;
      setClassPrograms((current) => current.map((item) => item.class_id === selectedClassProgram.class_id
        ? { ...item, graduation_program_name: programName }
        : item));
      setRecords((current) => current.map((record) => record.class_name === selectedClassProgram.class_name
        ? { ...record, program_name: programName }
        : record));
      setNotice(`Program ${selectedClassProgram.class_name} tersimpan untuk seluruh siswa pada kelas tersebut.`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Program kelas gagal disimpan.");
    } finally {
      setBusy(false);
    }
  };

  const generateSklNumbers = async (save: boolean) => {
    if (!campaign || campaign.is_published || !canEditRecords || busy) return;
    if (save && !window.confirm("Simpan nomor SKL otomatis untuk seluruh siswa berstatus LULUS? Nomor dan tanggal SKL yang ada akan diganti sesuai urutan kelas dan nama siswa.")) {
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data, error: rpcError } = await supabase.rpc("generate_graduation_skl_numbers", {
        p_campaign_id: campaign.id,
        p_save: save,
      });
      if (rpcError) throw rpcError;
      if (!Array.isArray(data) || !data.every((row) => (
        isObject(row)
        && typeof row.record_id === "string"
        && typeof row.student_name === "string"
        && typeof row.class_name === "string"
        && typeof row.nisn === "string"
        && typeof row.skl_number === "string"
        && typeof row.skl_issue_date === "string"
      ))) {
        throw new Error("Hasil generator nomor SKL tidak valid.");
      }
      const rows = data as GeneratedSklNumber[];
      setSklNumberPreview(rows);
      setSklNumberPreviewSaved(save);
      if (save) {
        await loadRecords(campaign.id);
        setNotice(`${rows.length} nomor SKL tersimpan dengan tanggal ${rows[0]?.skl_issue_date ?? "yang dipilih"}.`);
      } else {
        setNotice(`${rows.length} nomor SKL berhasil dibuat untuk pratinjau; belum ada perubahan yang disimpan.`);
      }
    } catch (generationError) {
      setError(generationError instanceof Error ? generationError.message : "Nomor SKL gagal dibuat.");
    } finally {
      setBusy(false);
    }
  };

  const createCampaign = () => {
    if (!yearId || !selectedYear) return;
    setDraft(blankCampaign(yearId, selectedYear.name, schoolOfficer));
    setCampaign(null);
  };

  const saveCampaign = async () => {
    if (!draft || !canEditCampaign) return;
    const releaseAt = new Date(draft.release_at);
    if (Number.isNaN(releaseAt.getTime())) {
      setError("Jadwal rilis WITA wajib diisi dengan tanggal dan waktu yang valid.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data, error: rpcError } = await supabase.rpc("save_graduation_campaign", {
        p_campaign_id: draft.id ?? null,
        p_academic_year_id: yearId,
        p_title: draft.title,
        p_school_year_label: draft.school_year_label,
        p_release_at: releaseAt.toISOString(),
        p_sk_number: draft.sk_number,
        p_sk_date: draft.sk_date || null,
        p_skl_number_prefix: draft.skl_number_prefix,
        p_headmaster_name: draft.headmaster_name,
        p_headmaster_nip: draft.headmaster_nip,
        p_headmaster_message: draft.headmaster_message,
        p_conduct_notice: draft.conduct_notice,
        p_allow_skl_download: draft.allow_skl_download,
        p_tte_enabled: draft.tte_enabled,
        p_tte_code: draft.tte_code,
      });
      if (rpcError) throw rpcError;
      const saved = data as unknown as GraduationCampaign;
      setCampaign(saved);
      setDraft(saved);
      setNotice("Pengaturan kampanye kelulusan tersimpan.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Pengaturan kampanye gagal disimpan.");
    } finally {
      setBusy(false);
    }
  };

  const saveSklFormat = async () => {
    if (!draft || !campaign || !canEditCampaign) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data, error: rpcError } = await supabase.rpc("save_graduation_skl_format", {
        p_campaign_id: campaign.id,
        p_template_html: draft.skl_template_html ?? "",
        p_letterhead_slot: draft.skl_letterhead_slot ?? "1",
        p_paper_size: draft.skl_paper_size ?? "F4",
        p_fields_schema: draft.skl_fields_schema ?? [],
      });
      if (rpcError) throw rpcError;
      const saved = data as unknown as GraduationCampaign;
      setCampaign(saved);
      setDraft(saved);
      setNotice("Format SKL dan pilihan kop surat tersimpan.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Format SKL gagal disimpan.");
    } finally {
      setBusy(false);
    }
  };

  const publishCampaign = async (published: boolean) => {
    if (!campaign || !canPublish) return;
    if (published && missingSklRecords.length > 0) {
      setError(`Pengumuman belum dapat diterbitkan: ${missingSklRecords.length} siswa berstatus LULUS belum memiliki nomor dan tanggal terbit SKL yang lengkap.`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { data, error: rpcError } = await supabase.rpc("publish_graduation_campaign", {
        p_campaign_id: campaign.id,
        p_is_published: published,
      });
      if (rpcError) throw rpcError;
      const saved = data as unknown as GraduationCampaign;
      setCampaign(saved);
      setDraft(saved);
      setPublishDialog(null);
      setNotice(published ? "Pengumuman resmi diterbitkan." : "Pengumuman ditarik kembali.");
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : "Status publikasi gagal diperbarui.");
    } finally {
      setBusy(false);
    }
  };

  const cancelCampaign = async () => {
    if (!campaign || !canCancelCampaign || busy) return;
    const confirmed = window.confirm(
      `Batalkan kampanye "${campaign.title}"? Kampanye akan dihapus permanen beserta seluruh data hasil dan nilai di dalamnya. Tindakan ini tidak dapat dibatalkan.`,
    );
    if (!confirmed) return;

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data, error: cancelError } = await supabase.rpc("cancel_graduation_campaign", {
        p_campaign_id: campaign.id,
      });
      if (cancelError) throw cancelError;
      if (data !== campaign.id) {
        throw new Error("Kampanye tidak terhapus. Muat ulang halaman dan periksa statusnya.");
      }
      setCampaign(null);
      setDraft(null);
      setRecords([]);
      setGradeJsonDrafts({});
      setNotice("Kampanye dibatalkan. Anda dapat membuat kampanye baru.");
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "Kampanye gagal dibatalkan.");
    } finally {
      setBusy(false);
    }
  };

  const cleanupGraduates = async () => {
    if (!campaign || !canCleanupGraduates || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const results = await cleanupGraduatedStudents(campaign.id);
      const deletedCount = results.filter((result) => result.deleted).length;
      const failed = results.filter((result) => !result.deleted);
      const unlinkedAccounts = results.filter((result) => result.deleted && !result.accountFound).length;
      setNotice(
        results.length === 0
          ? "Tidak ada data lulusan yang memenuhi syarat untuk dibersihkan."
          : `${deletedCount} data lulusan dibersihkan.${unlinkedAccounts ? ` ${unlinkedAccounts} siswa tidak memiliki akun tertaut.` : ""}`,
      );
      if (failed.length) {
        setError(`${failed.length} data gagal dibersihkan: ${failed.slice(0, 3).map((result) => result.error ?? "Kesalahan tidak diketahui.").join(" ")}`);
      }
      await loadCampaign(yearId);
    } catch (cleanupError) {
      setError(cleanupError instanceof Error ? cleanupError.message : "Pembersihan data lulusan gagal.");
    } finally {
      setCleanupDialog(false);
      setBusy(false);
    }
  };

  const synchronizeStudents = async () => {
    if (!campaign || !canEditRecords) {
      setError("Simpan kampanye sebelum menyinkronkan peserta didik.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const students: {
        id: string;
        profile_id: string | null;
        nis: string | null;
        nisn: string;
        full_name: string;
        birth_place: string | null;
        birth_date: string | null;
        class: { name: string; grade_level: number; academic_year_id: string; graduation_program_name: string } | { name: string; grade_level: number; academic_year_id: string; graduation_program_name: string }[] | null;
      }[] = [];
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const { data, error: queryError } = await supabase
          .from("students")
          .select("id,profile_id,nis,nisn,full_name,birth_place,birth_date,class:classes!students_class_id_fkey!inner(name,grade_level,academic_year_id,graduation_program_name)")
          .eq("status", "Active")
          .eq("class.grade_level", 12)
          .eq("class.academic_year_id", yearId)
          .order("full_name")
          .range(offset, offset + pageSize - 1);
        if (queryError) throw queryError;
        const page = (data ?? []) as unknown as typeof students;
        students.push(...page);
        if (page.length < pageSize) break;
      }

      const existingIds = new Set(records.map((record) => record.student_id));
      const syncRows = students.map((student) => {
            const studentClass = Array.isArray(student.class) ? student.class[0] : student.class;
            const existing = records.find((record) => record.student_id === student.id);
            return {
              campaign_id: campaign.id,
              student_id: student.id,
              user_id: student.profile_id,
              student_name: student.full_name,
              birth_info: [student.birth_place, student.birth_date ? formatIndonesianDate(student.birth_date) : ""].filter(Boolean).join(", "),
              nis: student.nis,
              nisn: student.nisn,
              class_name: studentClass?.name ?? "",
              program_name: studentClass?.graduation_program_name || existing?.program_name || "",
              status: existing?.status ?? "DITUNDA",
              skl_number: existing?.skl_number ?? "",
              skl_issue_date: existing?.skl_issue_date ?? null,
              average_score: existing?.average_score ?? null,
              grades_json: existing?.grades_json ?? [],
              counseling_note: existing?.counseling_note ?? "",
            };
          });
      const { error: syncError } = await supabase.from("graduation_records").upsert(
        syncRows,
        { onConflict: "campaign_id,student_id", ignoreDuplicates: false },
      );
      if (syncError) throw syncError;
      await loadRecords(campaign.id);
      const missingCount = students.filter((student) => !existingIds.has(student.id)).length;
      setNotice(`${students.length} siswa aktif Kelas XII tersinkron; ${missingCount} data baru ditambahkan. Nama, tempat/tanggal lahir, NIS, NISN, dan kelas diperbarui dari Data Induk.`);
    } catch (syncError) {
      setError(syncError instanceof Error ? syncError.message : "Sinkronisasi siswa Kelas XII gagal.");
    } finally {
      setBusy(false);
    }
  };

  const saveRecord = async (record: GraduationRecord) => {
    if (!canEditRecords) return;
    let grades = record.grades_json;
    if (gradeJsonDrafts[record.id] !== undefined) {
      try {
        const parsed: unknown = JSON.parse(gradeJsonDrafts[record.id]);
        if (!Array.isArray(parsed) || !parsed.every(isGrade)) {
          throw new Error("Nilai harus berupa daftar objek dengan field subject.");
        }
        grades = parsed;
      } catch (parseError) {
        setError(parseError instanceof Error ? parseError.message : "Format JSON nilai mata pelajaran tidak valid.");
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      const { data: savedRecord, error: updateError } = await supabase
        .from("graduation_records")
        .update({
          student_name: record.student_name,
          birth_info: record.birth_info,
          nis: record.nis,
          nisn: record.nisn,
          class_name: record.class_name,
          program_name: record.program_name,
          status: record.status,
          skl_number: record.skl_number,
          skl_issue_date: record.skl_issue_date || null,
          average_score: record.average_score,
          grades_json: grades,
          counseling_note: record.counseling_note,
          updated_at: new Date().toISOString(),
        })
        .eq("id", record.id)
        .select("*")
        .single();
      if (updateError) throw updateError;
      setRecords((current) => current.map((item) => item.id === record.id
        ? savedRecord as unknown as GraduationRecord
        : item));
      setGradeJsonDrafts((current) => {
        const next = { ...current };
        delete next[record.id];
        return next;
      });
      setNotice(`Data ${record.student_name} tersimpan.`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Data hasil kelulusan gagal disimpan.");
    } finally {
      setBusy(false);
    }
  };

  const updateRecord = (recordId: string, field: keyof GraduationRecord, value: unknown) => {
    setRecords((current) => current.map((record) => record.id === recordId
      ? { ...record, [field]: value }
      : record));
  };

  const applyBulkStatus = async () => {
    if (!campaign || !canEditRecords || campaign.is_published || !bulkStatus || busy) return;
    const confirmed = window.confirm(
      `Terapkan status ${bulkStatus.replace("_", " ")} kepada seluruh siswa aktif Kelas XII pada tahun ajaran ${selectedYear?.name ?? ""}? Tindakan ini tidak mengikuti filter kelas dan dapat disesuaikan kembali per siswa sebelum pengumuman diterbitkan.`,
    );
    if (!confirmed) return;

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data, error: updateError } = await supabase.rpc("set_graduation_class_xii_status", {
        p_campaign_id: campaign.id,
        p_status: bulkStatus,
      });
      if (updateError) throw updateError;
      if (typeof data !== "number") {
        throw new Error("Respons pembaruan status massal tidak valid.");
      }
      await loadRecords(campaign.id);
      setNotice(`Status ${bulkStatus.replace("_", " ")} tersimpan untuk ${data} siswa aktif Kelas XII. Anda masih dapat menyesuaikan status setiap siswa sebelum pengumuman diterbitkan.`);
    } catch (bulkError) {
      setError(bulkError instanceof Error ? bulkError.message : "Status massal gagal disimpan.");
    } finally {
      setBusy(false);
    }
  };

  const downloadTemplate = () => {
    const template = [{
      nisn: "isi_nisn",
      student_name: "Nama siswa",
      status: "LULUS",
      average_score: 0,
      skl_number: "",
      skl_issue_date: "",
      program_name: "",
      birth_info: "",
      counseling_note: "",
      grades_json: '[{"subject":"Bahasa Indonesia","score":85,"group":"Ujian Sekolah"}]',
    }];
    const worksheet = XLSX.utils.json_to_sheet(template);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Nilai Kelulusan");
    XLSX.writeFile(workbook, "template-nilai-kelulusan.xlsx");
  };

  const previewImport = async (file: File) => {
    setFilePreview(null);
    setError("");
    if (!campaign) {
      setError("Simpan kampanye sebelum mengimpor nilai.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("Ukuran file maksimal 5 MB.");
      return;
    }
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet) throw new Error("Lembar data tidak ditemukan.");
      const input = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false });
      const byNisn = new Map(records.map((record) => [record.nisn.trim(), record]));
      const seen = new Set<string>();
      const preview = input.map((row): ImportPreview => {
        const nisn = csvOrExcelValue(row.nisn);
        const target = byNisn.get(nisn);
        const errors: string[] = [];
        if (!nisn) errors.push("NISN wajib diisi.");
        if (seen.has(nisn)) errors.push("NISN duplikat di dalam file.");
        seen.add(nisn);
        if (!target) errors.push("NISN tidak ditemukan pada kampanye ini.");

        const values: Partial<GraduationRecord> = {};
        const status = csvOrExcelValue(row.status).toUpperCase();
        if (status) {
          if (isGraduationStatus(status)) values.status = status;
          else errors.push("Status harus LULUS, TIDAK_LULUS, atau DITUNDA.");
        }
        const average = csvOrExcelValue(row.average_score);
        if (average) {
          const number = Number(average.replace(",", "."));
          if (!Number.isFinite(number) || number < 0 || number > 100) errors.push("Nilai rata-rata harus 0–100.");
          else values.average_score = number;
        }
        for (const field of ["student_name", "skl_number", "skl_issue_date", "program_name", "birth_info", "counseling_note"] as const) {
          const fieldValue = csvOrExcelValue(row[field]);
          if (fieldValue) values[field] = fieldValue;
        }
        const rawGrades = csvOrExcelValue(row.grades_json);
        if (rawGrades) {
          try {
            const grades: unknown = JSON.parse(rawGrades);
            if (!Array.isArray(grades) || !grades.every(isGrade)) {
              errors.push("grades_json harus berupa daftar objek dengan field subject.");
            } else {
              values.grades_json = grades;
            }
          } catch {
            errors.push("grades_json bukan JSON yang valid.");
          }
        }
        return { recordId: target?.id ?? "", nisn, values, errors };
      });
      setFilePreview(preview);
    } catch (parseError) {
      setError(parseError instanceof Error ? parseError.message : "File gagal dibaca.");
    }
  };

  const commitImport = async () => {
    if (!campaign || !filePreview) return;
    const validRows = filePreview.filter((row) => row.errors.length === 0);
    if (!validRows.length) {
      setError("Tidak ada baris valid untuk disimpan.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const patches = validRows.map((row) => ({
        id: row.recordId,
        ...row.values,
      }));
      const { error: importError } = await supabase.rpc("import_graduation_records", {
        p_campaign_id: campaign.id,
        p_records: patches,
      });
      if (importError) throw importError;
      await loadRecords(campaign.id);
      setFilePreview(null);
      setNotice(`${validRows.length} baris nilai berhasil diimpor.`);
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : "Impor nilai gagal disimpan.");
    } finally {
      setBusy(false);
    }
  };

  const exportRecords = () => {
    const rows = records.map((record) => ({
      Kelas: record.class_name,
      Nama: record.student_name,
      NIS: record.nis ?? "",
      NISN: record.nisn,
      Program: record.program_name,
      Status: record.status,
      "Rata-rata": record.average_score ?? "",
      "Nomor SKL": record.skl_number,
      "Tanggal Terbit": record.skl_issue_date ?? "",
      "Membuka Amplop": record.viewed_at ? formatIndonesianDate(record.viewed_at) : "",
      "Mengunduh SKL": record.skl_downloaded_at ? formatIndonesianDate(record.skl_downloaded_at) : "",
    }));
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Rekap Kelulusan");
    XLSX.writeFile(workbook, "rekap-kelulusan-kelas-xii.xlsx");
  };

  const handleImportFile = (file: File | undefined) => {
    if (file) void previewImport(file);
  };

  const previewPdfGrades = async (file: File | undefined) => {
    setPdfGradePreview(null);
    setPdfGradeNotice("");
    if (!file) return;
    if (!campaign) {
      setPdfGradeNotice("Simpan kampanye kelulusan sebelum mengunggah nilai PDF.");
      return;
    }
    if (!pdfGradeClass) {
      setPdfGradeNotice("Pilih kelas XII pada kampanye sebelum mengunggah PDF.");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setPdfGradeNotice("Ukuran file PDF maksimal 20 MB.");
      return;
    }
    if (!pdfGradeClassRecords.length) {
      setPdfGradeNotice("Belum ada siswa tersinkron untuk kelas terpilih. Sinkronkan siswa Kelas XII terlebih dahulu.");
      return;
    }

    setPdfGradeLoading(true);
    setError("");
    try {
      const [pdfjsLib, pdfWorker] = await Promise.all([
        import("pdfjs-dist"),
        import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
      ]);
      pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker.default;
      const loadingTask = pdfjsLib.getDocument({ data: await file.arrayBuffer() });
      const pdfDocument = await loadingTask.promise;
      const pages: GraduationPdfTextItem[][] = [];
      for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
        const page = await pdfDocument.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const items: GraduationPdfTextItem[] = [];
        for (const item of content.items) {
          if (!("str" in item) || !item.str.trim()) continue;
          const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
          items.push({ text: item.str, x, y, width: item.width });
        }
        pages.push(items);
      }
      await loadingTask.destroy();

      const parsed = parseGraduationPdfPages(pages);
      if (!parsed.textItemCount) {
        setPdfGradeNotice("PDF tidak memiliki layer teks yang dapat dibaca. File kemungkinan berupa hasil pindai/gambar; unggah PDF dengan teks yang bisa dipilih.");
        return;
      }
      if (!parsed.foundTable || !parsed.students.length) {
        setPdfGradeNotice("Teks PDF terbaca, tetapi tabel nilai tidak dikenali. Gunakan kolom NISN/NIS/Nama Siswa dan Mata Pelajaran serta Nilai (atau nama mapel sebagai kolom).");
        return;
      }

      const matches = parsed.students.map((student) => ({
        student,
        ...findPdfStudentMatch(student, pdfGradeClassRecords),
      }));
      const byRecordId = new Map<string, typeof matches>();
      for (const match of matches) {
        if (!match.record) continue;
        const current = byRecordId.get(match.record.id) ?? [];
        current.push(match);
        byRecordId.set(match.record.id, current);
      }

      const rows = pdfGradeClassRecords.map((record): PdfGradeMatch => {
        const matched = byRecordId.get(record.id) ?? [];
        if (matched.length > 1) {
          return {
            record,
            student: matched[0].student,
            matchedBy: matched[0].matchedBy,
            error: "Lebih dari satu baris PDF cocok dengan siswa ini; periksa file sebelum menyimpan.",
          };
        }
        if (!matched.length) return { record, student: null, matchedBy: null, error: "" };
        const match = matched[0];
        return {
          record,
          student: match.student,
          matchedBy: match.matchedBy,
          error: match.ambiguous
            ? `Identitas ${match.matchedBy ?? "siswa"} cocok dengan lebih dari satu peserta.`
            : match.student.errors.join(" "),
        };
      });
      const matchedPdfStudents = new Set(matches.filter((match) => match.record).map((match) => match.student));
      const unmatched = matches
        .filter((match) => !match.record || match.ambiguous)
        .map((match) => match.student);
      const matchedRows = rows.filter((row) => row.student);
      const preview: PdfGradePreview = {
        className: pdfGradeClass,
        rows,
        unmatched: [...new Set([...unmatched, ...matches
          .filter((match) => match.record && !matchedPdfStudents.has(match.student))
          .map((match) => match.student)])],
      };
      setPdfGradePreview(preview);
      setPdfGradeNotice(`${matchedRows.filter((row) => !row.error && row.student?.grades.length).length} siswa cocok dan siap disimpan; siswa lain tetap tidak berubah.`);
    } catch (parseError) {
      setError(parseError instanceof Error ? `PDF gagal dibaca: ${parseError.message}` : "PDF gagal dibaca.");
    } finally {
      setPdfGradeLoading(false);
    }
  };

  const savePdfGrades = async () => {
    if (!campaign || !pdfGradePreview || !canEditRecords || campaign.is_published || busy) return;
    const patches = pdfGradePreview.rows
      .filter((row) => row.student && !row.error && row.student.grades.length > 0)
      .map((row) => ({ id: row.record.id, grades_json: row.student!.grades }));
    if (!patches.length) {
      setPdfGradeNotice("Tidak ada siswa yang cocok dengan nilai valid untuk disimpan.");
      return;
    }
    const confirmed = window.confirm(
      `Simpan nilai PDF untuk ${patches.length} siswa kelas ${pdfGradePreview.className}? Nilai mapel lama pada siswa yang cocok akan diganti; siswa lain tidak berubah.`,
    );
    if (!confirmed) return;

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data, error: importError } = await supabase.rpc("import_graduation_records", {
        p_campaign_id: campaign.id,
        p_records: patches,
      });
      if (importError) throw importError;
      if (data !== patches.length) {
        throw new Error(`Jumlah baris tersimpan (${data}) tidak sama dengan pratinjau (${patches.length}).`);
      }
      await loadRecords(campaign.id);
      const savedIds = new Set(patches.map((patch) => patch.id));
      setGradeJsonDrafts((current) => Object.fromEntries(
        Object.entries(current).filter(([recordId]) => !savedIds.has(recordId)),
      ));
      setNotice(`Nilai PDF tersimpan untuk ${data} siswa kelas ${pdfGradePreview.className}.`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Nilai PDF gagal disimpan.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="graduation-page graduation-admin">
      <header className="graduation-hero">
        <span className="graduation-eyebrow"><FileSpreadsheet size={15} /> PENGELOLAAN KELULUSAN</span>
        <h1>Pengumuman Kelulusan & SKL</h1>
        <p>Pengelolaan kampanye, hasil kelulusan, serta pemantauan peserta didik Kelas XII.</p>
      </header>

      {error && <div className="graduation-alert" role="alert">{error}</div>}
      {notice && <div className="graduation-notice" role="status">{notice}</div>}

      <div className="graduation-toolbar">
        <label>Tahun ajaran
          <select value={yearId} onChange={(event) => {
            setLoading(true);
            setCampaign(null);
            setDraft(null);
            setRecords([]);
            setBulkStatus("");
            setYearId(event.target.value);
          }} disabled={loading}>
            {years.map((year) => <option value={year.id} key={year.id}>{year.name}{year.is_active ? " · Aktif" : ""}</option>)}
          </select>
        </label>
        <div className="graduation-toolbar-actions">
          {!campaign && <button className="graduation-button" type="button" onClick={createCampaign} disabled={!yearId || !canEditCampaign}><Plus size={17} /> Buat Kampanye</button>}
          {campaign && canCancelCampaign && <button className="graduation-button danger" type="button" onClick={() => void cancelCampaign()} disabled={busy}><Trash2 size={17} /> Batalkan Kampanye</button>}
          {campaign?.is_published && canCleanupGraduates && passedCount > 0 && <button className="graduation-button danger" type="button" onClick={() => setCleanupDialog(true)} disabled={busy}><Trash2 size={17} /> Bersihkan Lulusan LULUS</button>}
          {campaign && canEditRecords && !campaign.is_published && <button className="graduation-button secondary" type="button" onClick={() => void synchronizeStudents()} disabled={busy}><RefreshCw size={17} /> Sinkronkan Siswa Kelas XII</button>}
          {campaign && <button className="graduation-button secondary" type="button" onClick={() => setStudentPreview(true)}><FileSpreadsheet size={17} /> Pratinjau sebagai Siswa</button>}
          {campaign && <button className="graduation-button secondary" type="button" onClick={exportRecords} disabled={!records.length}><Download size={17} /> Ekspor Rekap Excel</button>}
        </div>
      </div>

      {studentPreview && campaign && (
        <div className="graduation-preview-backdrop" role="presentation" onClick={(event) => {
          if (event.target === event.currentTarget) setStudentPreview(false);
        }}>
          <section className="graduation-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="graduation-preview-title">
            <button type="button" className="graduation-preview-close" onClick={() => setStudentPreview(false)} aria-label="Tutup pratinjau">×</button>
            <span className="graduation-eyebrow">PRATINJAU · TIDAK DITERBITKAN</span>
            <h2 id="graduation-preview-title">{draft?.title || campaign.title}</h2>
            <p>Pengumuman hanya akan terlihat oleh siswa setelah diterbitkan dan waktu rilis tercapai.</p>
            <div className="graduation-preview-student">
              <span>Contoh peserta didik</span>
              <strong>{records[0]?.student_name || "Belum ada data siswa tersinkron"}</strong>
              <small>{records[0]?.class_name || "Kelas XII"} · NISN {records[0]?.nisn || "—"}</small>
            </div>
            <div className="graduation-preview-state">
              <strong>{campaign.is_published ? "Jadwal pengumuman" : "Menunggu pengumuman resmi"}</strong>
              <span>{new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Makassar" }).format(new Date(draft?.release_at || campaign.release_at))} WITA</span>
            </div>
            {records[0] && <div className="graduation-preview-state">
              <strong>Hasil simulasi (tersimpan, bukan tampilan siswa)</strong>
              <span>{records[0].status.replace("_", " ")} · Rata-rata {records[0].average_score ?? "—"}</span>
            </div>}
            <button type="button" className="graduation-button" onClick={() => setStudentPreview(false)}>Tutup Pratinjau</button>
          </section>
        </div>
      )}

      {loading ? <div className="graduation-loading" role="status">Memuat data pengelolaan…</div> : null}
      {!loading && years.length === 0 && <div className="graduation-alert" role="status">Data tahun ajaran belum tersedia.</div>}

      {draft && canEditCampaign && (
        <section className="graduation-panel">
          <div className="graduation-panel-heading">
            <div><h2>Jadwal & Pengaturan Rilis</h2><p>{draft.school_year_label || selectedYear?.name}</p></div>
            <span className={`graduation-publish-state ${campaign?.is_published ? "published" : ""}`}>
              {campaign?.is_published ? "Terbit" : "Belum diterbitkan"}
            </span>
          </div>
          <fieldset className="graduation-form-grid" disabled={Boolean(campaign?.is_published)}>
            <label>Judul<input value={draft.title} onChange={(event) => updateDraft("title", event.target.value)} /></label>
            <label>Tahun ajaran pada dokumen<input value={draft.school_year_label} onChange={(event) => updateDraft("school_year_label", event.target.value)} /></label>
            <label>Jadwal rilis (WITA)<input type="datetime-local" value={toDateTimeLocal(draft.release_at)} onChange={(event) => updateDraft("release_at", dateTimeLocalToWita(event.target.value))} /></label>
            <label>Nomor SK Penetapan<input value={draft.sk_number} onChange={(event) => updateDraft("sk_number", event.target.value)} /></label>
            <label>Tanggal SK<input type="date" value={draft.sk_date ?? ""} onChange={(event) => updateDraft("sk_date", event.target.value || null)} /></label>
            <label>Prefix nomor SKL<input value={draft.skl_number_prefix} onChange={(event) => updateDraft("skl_number_prefix", event.target.value)} placeholder="421.3" /></label>
            <p className="graduation-field-wide graduation-help-text">
              Isi prefix, misalnya <code>421.3</code>, atau template lengkap <code>421.3/xxx/SKL/UPT.SMA.07/mm/MRS/DISDIK/2026</code>. Nomor, bulan Romawi, dan tahun diisi otomatis dari urutan siswa dan tanggal SK/rilis.
            </p>
            <label>Nama Kepala Sekolah<input value={draft.headmaster_name} onChange={(event) => updateDraft("headmaster_name", event.target.value)} /></label>
            <label>NIP Kepala Sekolah<input value={draft.headmaster_nip} onChange={(event) => updateDraft("headmaster_nip", event.target.value)} /></label>
            <label className="graduation-field-wide">Sambutan Kepala Sekolah<textarea rows={3} value={draft.headmaster_message} onChange={(event) => updateDraft("headmaster_message", event.target.value)} /></label>
            <label className="graduation-field-wide">Imbauan tertib & jadwal pengambilan berkas<textarea rows={3} value={draft.conduct_notice} onChange={(event) => updateDraft("conduct_notice", event.target.value)} /></label>
            <label className="graduation-field-wide">Kode TTE<input value={draft.tte_code} onChange={(event) => updateDraft("tte_code", event.target.value)} disabled={!canPublish} /></label>
            <label>Aktifkan TTE untuk SKL
              <select value={draft.tte_enabled ? "ya" : "tidak"} onChange={(event) => updateDraft("tte_enabled", event.target.value === "ya")} disabled={!canPublish}>
                <option value="tidak">Tidak</option>
                <option value="ya">Ya</option>
              </select>
            </label>
            <label className="graduation-checkbox"><input type="checkbox" checked={draft.allow_skl_download} onChange={(event) => updateDraft("allow_skl_download", event.target.checked)} /> Izinkan pratinjau/cetak SKL</label>
          </fieldset>
          <div className="graduation-form-actions">
            <button type="button" className="graduation-button" onClick={() => void saveCampaign()} disabled={busy || Boolean(campaign?.is_published)}><Save size={17} /> Simpan Pengaturan</button>
            {campaign && canPublish && (
              <button type="button" className={campaign.is_published ? "graduation-button danger" : "graduation-button publish"} onClick={() => setPublishDialog(!campaign.is_published)} disabled={busy}>
                {campaign.is_published ? "Tarik Pengumuman" : "Terbitkan & Kunci Pengumuman"}
              </button>
            )}
            {campaign && <span className="graduation-small-note">Rilis: {formatIndonesianDate(campaign.release_at)}</span>}
          </div>
        </section>
      )}

      {draft && canEditCampaign && campaign && (
        <section className="graduation-panel graduation-skl-format-panel">
          <div className="graduation-panel-heading">
            <div><h2>Format SKL & Kop Surat</h2><p>Gunakan token seperti <code>{"{{nama_siswa}}"}</code>; HTML, tabel, dan warna akan dipertahankan pada pratinjau/cetak.</p></div>
          </div>
          <div className="graduation-skl-format-grid">
            <SchoolLetterheadPicker
              value={(draft.skl_letterhead_slot ?? "1") as LetterheadSlot}
              onChange={(slot) => updateDraft("skl_letterhead_slot", slot)}
            />
            <label>Ukuran kertas SKL
              <select
                value={draft.skl_paper_size ?? "F4"}
                disabled={campaign.is_published}
                onChange={(event) => updateDraft("skl_paper_size", event.target.value === "A4" ? "A4" : "F4")}
              >
                <option value="F4">F4 / Folio · 215 × 330 mm</option>
                <option value="A4">A4 · 210 × 297 mm</option>
              </select>
            </label>
            <label className="graduation-field-wide">Format HTML SKL
              <textarea
                className="graduation-html-editor"
                rows={14}
                value={draft.skl_template_html ?? ""}
                onChange={(event) => updateDraft("skl_template_html", event.target.value)}
                disabled={campaign.is_published}
              />
            </label>
          </div>
          <div className="graduation-skl-fields">
            <h3>Field surat</h3>
            <p>Field otomatis sinkron dengan Data Induk atau nilai. Field manual dapat ditambahkan administrator.</p>
            {(draft.skl_fields_schema ?? []).map((field, index) => {
              const item = typeof field === "object" && field !== null ? field as Record<string, unknown> : {};
              return (
                <div className="graduation-skl-field-row" key={`${String(item.name ?? "field")}-${index}`}>
                  <input
                    aria-label={`Nama token field ${index + 1}`}
                    value={String(item.name ?? "")}
                    disabled={campaign.is_published}
                    onChange={(event) => {
                      const fields = (draft.skl_fields_schema ?? []) as Record<string, unknown>[];
                      const next = fields.map((value, fieldIndex) => fieldIndex === index
                        ? { ...value, name: event.target.value }
                        : value);
                      updateDraft("skl_fields_schema", next);
                    }}
                  />
                  <input
                    aria-label={`Label field ${index + 1}`}
                    value={String(item.label ?? "")}
                    disabled={campaign.is_published}
                    onChange={(event) => {
                      const fields = (draft.skl_fields_schema ?? []) as Record<string, unknown>[];
                      const next = fields.map((value, fieldIndex) => fieldIndex === index
                        ? { ...value, label: event.target.value }
                        : value);
                      updateDraft("skl_fields_schema", next);
                    }}
                  />
                  <select
                    aria-label={`Sumber field ${index + 1}`}
                    value={String(item.source ?? "manual")}
                    disabled={campaign.is_published}
                    onChange={(event) => {
                      const fields = (draft.skl_fields_schema ?? []) as Record<string, unknown>[];
                      const next = fields.map((value, fieldIndex) => fieldIndex === index
                        ? { ...value, source: event.target.value }
                        : value);
                      updateDraft("skl_fields_schema", next);
                    }}
                  >
                    <option value="auto">Sinkron otomatis</option>
                    <option value="manual">Diisi manual</option>
                  </select>
                  {String(item.source ?? "manual") === "manual" ? (
                    <input
                      aria-label={`Nilai manual ${String(item.label ?? item.name ?? index + 1)}`}
                      placeholder="Nilai manual"
                      value={String(item.value ?? "")}
                      disabled={campaign.is_published}
                      onChange={(event) => {
                        const fields = (draft.skl_fields_schema ?? []) as Record<string, unknown>[];
                        const next = fields.map((value, fieldIndex) => fieldIndex === index
                          ? { ...value, value: event.target.value }
                          : value);
                        updateDraft("skl_fields_schema", next);
                      }}
                    />
                  ) : <span aria-hidden="true" />}
                  <button
                    type="button"
                    className="graduation-icon-button danger"
                    aria-label={`Hapus field ${String(item.label ?? item.name ?? index + 1)}`}
                    disabled={campaign.is_published}
                    onClick={() => {
                      const fields = (draft.skl_fields_schema ?? []) as Record<string, unknown>[];
                      updateDraft("skl_fields_schema", fields.filter((_, fieldIndex) => fieldIndex !== index));
                    }}
                  ><Trash2 size={16} /></button>
                </div>
              );
            })}
            <button
              type="button"
              className="graduation-button secondary"
              disabled={campaign.is_published}
              onClick={() => {
                const fields = (draft.skl_fields_schema ?? []) as Record<string, unknown>[];
                updateDraft("skl_fields_schema", [...fields, { name: "field_baru", label: "Field baru", source: "manual", value: "" }]);
              }}
            ><Plus size={17} /> Tambah Field</button>
          </div>
          <div className="graduation-skl-token-reference">
            <h3>Token otomatis</h3>
            <p>{"{{nama_siswa}}"} · {"{{tempat_tanggal_lahir}}"} · {"{{nis}}"} · {"{{nisn}}"} · {"{{npsn}}"} · {"{{kelas}}"} · {"{{peminatan}}"} · {"{{status_kelulusan}}"} · {"{{nomor_skl}}"} · {"{{tanggal_terbit}}"} · {"{{tabel_nilai}}"} · {"{{nama_kepala_sekolah}}"} · {"{{nip_kepala_sekolah}}"}</p>
            <p>Token manual mengambil nilai yang diisi pada baris field berjenis “Diisi manual”.</p>
          </div>
          <section className="graduation-skl-live-preview" aria-label="Pratinjau langsung SKL">
            <h3>Pratinjau langsung</h3>
            {(() => {
              const sampleRecord = records[0] ?? {
                id: "preview",
                campaign_id: campaign.id,
                student_id: "preview",
                user_id: null,
                student_name: "Nama Siswa Contoh",
                birth_info: "Maros, 1 Januari 2008",
                nis: "12345",
                nisn: "0012345678",
                class_name: "XII F1",
                program_name: "Matematika dan Ilmu Pengetahuan Alam",
                status: "LULUS" as const,
                skl_number: "421.3/001/SKL/UPT.SMA.07/IV/MRS/DISDIK/2026",
                skl_issue_date: new Date().toISOString().slice(0, 10),
                average_score: 85,
                grades_json: [{ subject: "Bahasa Indonesia", score: 85 }],
                verification_token: "",
                viewed_at: null,
                skl_downloaded_at: null,
                counseling_note: "",
              };
              return (
                <div className="graduation-skl-preview-paper">
                  <SchoolLetterheadPreview
                    letterhead={getSchoolLetterhead(schoolSettings, (draft.skl_letterhead_slot ?? "1") as LetterheadSlot)}
                  />
                  <div
                    className="graduation-skl-preview-body"
                    dangerouslySetInnerHTML={{
                      __html: renderGraduationTemplate(draft.skl_template_html ?? "", {
                        campaign: draft,
                        school: schoolSettings,
                        student: null,
                      }, sampleRecord),
                    }}
                  />
                </div>
              );
            })()}
          </section>
          <div className="graduation-form-actions">
            <button type="button" className="graduation-button" onClick={() => void saveSklFormat()} disabled={busy || campaign.is_published}>
              <Save size={17} /> Simpan Format SKL
            </button>
          </div>
        </section>
      )}

      {publishDialog !== null && campaign && (
        <div className="graduation-preview-backdrop" role="presentation" onClick={(event) => {
          if (event.target === event.currentTarget && !busy) setPublishDialog(null);
        }}>
          <section className="graduation-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="graduation-publish-title">
            <span className="graduation-eyebrow">KONFIRMASI KEPALA SEKOLAH</span>
            <h2 id="graduation-publish-title">{publishDialog ? "Terbitkan pengumuman kelulusan?" : "Tarik kembali pengumuman?"}</h2>
            <p>{publishDialog
              ? "Hasil dan nilai akan tersedia bagi setiap siswa Kelas XII pada jadwal rilis. Setelah diterbitkan, data kampanye dan nilai terkunci."
              : "Siswa tidak dapat melihat hasil selama pengumuman ditarik. Kampanye dapat diperbarui dan diterbitkan kembali."}</p>
            <div className="graduation-form-actions">
              <button type="button" className="graduation-button secondary" onClick={() => setPublishDialog(null)} disabled={busy}>Batal</button>
              <button type="button" className={publishDialog ? "graduation-button publish" : "graduation-button danger"} onClick={() => void publishCampaign(publishDialog)} disabled={busy || (publishDialog && missingSklRecords.length > 0)}>
                {busy ? "Memproses…" : publishDialog
                  ? missingSklRecords.length > 0 ? "Lengkapi Data SKL Terlebih Dahulu" : "Ya, Terbitkan & Kunci"
                  : "Ya, Tarik Pengumuman"}
              </button>
            </div>
            {publishDialog && missingSklRecords.length > 0 && (
              <div className="graduation-alert" role="alert">
                {missingSklRecords.length} siswa berstatus LULUS belum memiliki nomor dan tanggal terbit SKL yang lengkap. Lengkapi kedua kolom tersebut pada tabel sebelum menerbitkan.
              </div>
            )}
            {publishDialog && incompleteGradeRecords.length > 0 && (
              <div className="graduation-alert" role="status">
                Nilai mapel belum lengkap untuk {incompleteGradeRecords.length} siswa. Ini hanya pengingat dan tidak menghalangi penerbitan; bagian nilai yang belum ada akan tetap kosong pada SKL.
              </div>
            )}
          </section>
        </div>
      )}

      {cleanupDialog && campaign && (
        <div className="graduation-preview-backdrop" role="presentation" onClick={(event) => {
          if (event.target === event.currentTarget && !busy) setCleanupDialog(false);
        }}>
          <section className="graduation-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="graduation-cleanup-title">
            <span className="graduation-eyebrow">TINDAKAN PERMANEN · ADMINISTRATOR</span>
            <h2 id="graduation-cleanup-title">Bersihkan data siswa lulusan?</h2>
            <p>Data induk siswa berstatus LULUS, riwayat relasinya, serta akun login akan dihapus. Pastikan data telah diarsipkan sesuai kebijakan sekolah.</p>
            <p>Backend hanya menjalankan tindakan ini setelah rilis resmi dan setelah semua siswa LULUS melihat hasil, atau setelah 30 hari sejak rilis.</p>
            <div className="graduation-form-actions">
              <button type="button" className="graduation-button secondary" onClick={() => setCleanupDialog(false)} disabled={busy}>Batal</button>
              <button type="button" className="graduation-button danger" onClick={() => void cleanupGraduates()} disabled={busy}>
                {busy ? "Memproses…" : "Ya, bersihkan lulusan"}
              </button>
            </div>
          </section>
        </div>
      )}

      {campaign && (
        <>
          <section className="graduation-stat-grid" aria-label="Analitik kelulusan">
            <div><span>Total peserta</span><strong>{records.length}</strong></div>
            <div><span>Lulus</span><strong>{passedCount}</strong></div>
            <div><span>Ditunda</span><strong>{deferredCount}</strong></div>
            <div><span>Membuka amplop</span><strong>{openedCount}</strong></div>
            <div><span>Mengunduh SKL</span><strong>{downloadedCount}</strong></div>
          </section>

          {canEditRecords && !campaign.is_published && (
            <section className="graduation-panel graduation-import-panel">
              <div className="graduation-panel-heading">
                <div><h2>Impor Nilai & Status</h2><p>CSV/XLSX, pratinjau validasi sebelum disimpan.</p></div>
                <button type="button" className="graduation-button secondary" onClick={downloadTemplate}><Download size={17} /> Template Excel</button>
              </div>
              <label className="graduation-file-input"><Upload size={18} /> Pilih CSV/XLSX
                <input type="file" accept=".csv,.xlsx,.xls" onChange={(event) => handleImportFile(event.target.files?.[0])} />
              </label>
              <details className="graduation-format-help">
                <summary>Format JSON nilai mata pelajaran</summary>
                <p><code>grades_json</code> harus berupa array. Setiap objek wajib memiliki <code>subject</code> (teks) dan <code>score</code> (angka, teks, atau null); <code>group</code> dan <code>notes</code> opsional.</p>
                <pre>{`[
  {"subject":"Bahasa Indonesia","score":85,"group":"Ujian Sekolah"},
  {"subject":"Matematika","score":90,"notes":"Semester akhir"}
]`}</pre>
                <p>SKL menampilkan mata pelajaran, nilai, lalu <code>group</code> atau <code>notes</code> sebagai keterangan.</p>
              </details>
              <div className="graduation-pdf-import">
                <h3>Unggah PDF Nilai per Kelas</h3>
                <p>Pilih kelas XII yang sudah terdaftar pada kampanye. PDF harus memiliki teks yang dapat dipilih; scan/gambar tanpa layer teks tidak dapat dibaca.</p>
                <p className="graduation-pdf-format">Tabel yang dikenali: <code>NISN | Nama Siswa | Mata Pelajaran | Nilai</code> (satu mapel per baris), atau kolom identitas diikuti kolom nama mapel dan nilainya.</p>
                <label>Kelas XII pada kampanye
                  <select
                    value={pdfGradeClass}
                    onChange={(event) => {
                      setPdfGradeClass(event.target.value);
                      setPdfGradePreview(null);
                      setPdfGradeNotice("");
                    }}
                    disabled={pdfGradeLoading || busy}
                  >
                    <option value="">Pilih kelas</option>
                    {classOptions.map((className) => <option key={className} value={className}>{className}</option>)}
                  </select>
                </label>
                <label className="graduation-file-input">
                  <Upload size={18} /> {pdfGradeLoading ? "Membaca PDF…" : "Unggah File PDF Nilai"}
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    disabled={pdfGradeLoading || busy || !pdfGradeClass}
                    onChange={(event) => {
                      void previewPdfGrades(event.target.files?.[0]);
                      event.currentTarget.value = "";
                    }}
                  />
                </label>
                {pdfGradeNotice && <p className="graduation-pdf-warning" role="status">{pdfGradeNotice}</p>}
                {pdfGradePreview && (
                  <div className="graduation-pdf-preview">
                    <h4>Pratinjau pembacaan · {pdfGradePreview.className}</h4>
                    <p>{pdfGradePreview.rows.filter((row) => row.student && !row.error).length} cocok · {pdfGradePreview.rows.filter((row) => !row.student || row.error).length} tidak cocok/perlu diperiksa. Baris yang tidak cocok tidak akan disimpan.</p>
                    <div className="graduation-table-scroll">
                      <table className="graduation-grade-table">
                        <thead><tr><th>Siswa kampanye</th><th>Status pencocokan</th><th>Mata pelajaran & nilai</th></tr></thead>
                        <tbody>{pdfGradePreview.rows.map((row) => (
                          <tr key={row.record.id}>
                            <td><strong>{row.record.student_name}</strong><small>{row.record.class_name} · NISN {row.record.nisn} · NIS {row.record.nis || "—"}</small></td>
                            <td className={row.student && !row.error ? "" : "graduation-import-error"}>
                              {row.student && !row.error ? `Cocok via ${row.matchedBy}` : row.error || "Tidak ditemukan dalam PDF"}
                            </td>
                            <td>{row.student?.grades.length
                              ? row.student.grades.map((grade) => `${grade.subject}: ${grade.score}`).join(" · ")
                              : "—"}</td>
                          </tr>
                        ))}</tbody>
                      </table>
                    </div>
                    {pdfGradePreview.unmatched.length > 0 && (
                      <div className="graduation-pdf-unmatched">
                        <strong>Baris PDF yang tidak cocok / ambigu</strong>
                        <ul>{pdfGradePreview.unmatched.map((student, index) => (
                          <li key={`${student.nisn}-${student.nis}-${index}`}>
                            {student.student_name || student.nisn || student.nis || "Identitas tidak terbaca"}
                            {student.errors.length ? ` — ${student.errors.join(" ")}` : ""}
                          </li>
                        ))}</ul>
                      </div>
                    )}
                    <button
                      type="button"
                      className="graduation-button"
                      onClick={() => void savePdfGrades()}
                      disabled={busy || !pdfGradePreview.rows.some((row) => row.student && !row.error && row.student.grades.length > 0)}
                    >
                      <Save size={17} /> Simpan Nilai ke Kelas Terpilih
                    </button>
                  </div>
                )}
              </div>
              {filePreview && (
                <div className="graduation-import-preview">
                  <p>{filePreview.filter((row) => !row.errors.length).length} baris siap · {filePreview.filter((row) => row.errors.length).length} baris perlu diperbaiki.</p>
                  <div className="graduation-table-scroll">
                    <table className="graduation-grade-table">
                      <thead><tr><th>NISN</th><th>Status</th><th>Validasi</th></tr></thead>
                      <tbody>{filePreview.map((row, index) => (
                        <tr key={`${row.nisn}-${index}`}>
                          <td>{row.nisn || "—"}</td>
                          <td>{row.values.status ?? "Tidak diubah"}</td>
                          <td className={row.errors.length ? "graduation-import-error" : ""}>{row.errors.join(" ") || "Siap disimpan"}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                  <button type="button" className="graduation-button" onClick={() => void commitImport()} disabled={busy || !filePreview.some((row) => !row.errors.length)}><Save size={17} /> Simpan Baris Valid</button>
                </div>
              )}
            </section>
          )}

          {canEditRecords && !campaign.is_published && (
            <>
              <section className="graduation-panel graduation-class-program-panel">
                <div className="graduation-panel-heading">
                  <div><h2>Program / Peminatan per Kelas</h2><p>Program yang dipilih diterapkan ke seluruh siswa kelas dan tersedia sebagai token <code>{"{program_name}"}</code> atau <code>{"{{peminatan}}"}</code> pada SKL.</p></div>
                </div>
                <div className="graduation-bulk-status-actions">
                  <label htmlFor="graduation-class-program-class">Kelas XII</label>
                  <select
                    id="graduation-class-program-class"
                    value={selectedClassId}
                    onChange={(event) => {
                      const nextClass = classPrograms.find((item) => item.class_id === event.target.value);
                      setSelectedClassId(event.target.value);
                      setClassProgramDraft(nextClass?.graduation_program_name ?? "");
                    }}
                    disabled={busy || !classPrograms.length}
                  >
                    <option value="">Pilih kelas</option>
                    {classPrograms.map((item) => <option value={item.class_id} key={item.class_id}>{item.class_name}</option>)}
                  </select>
                  <label htmlFor="graduation-class-program-value">Program / peminatan</label>
                  <input
                    id="graduation-class-program-value"
                    list="graduation-program-options"
                    value={classProgramDraft}
                    onChange={(event) => setClassProgramDraft(event.target.value)}
                    placeholder="Pilih atau masukkan program"
                    disabled={busy || !selectedClassId}
                  />
                  <datalist id="graduation-program-options">
                    <option value="Matematika dan Ilmu Pengetahuan Alam" />
                    <option value="Ilmu Pengetahuan Sosial" />
                  </datalist>
                  <button type="button" className="graduation-button" onClick={() => void saveClassProgram()} disabled={busy || !selectedClassId || !classProgramDraft.trim()}>
                    <Save size={17} /> Simpan Program Kelas
                  </button>
                </div>
                {selectedClassProgram && (
                  <p className="graduation-small-note">
                    {selectedClassProgram.assigned_subjects.length
                      ? `${selectedClassProgram.assigned_subjects.length} mata pelajaran ditugaskan di kelas ${selectedClassProgram.class_name}.`
                      : `Belum ada penugasan mata pelajaran tercatat untuk ${selectedClassProgram.class_name}.`}
                  </p>
                )}
              </section>

              <section className="graduation-panel graduation-skl-number-panel">
                <div className="graduation-panel-heading">
                  <div><h2>Generate Nomor SKL Otomatis</h2><p>Urutan dimulai dari XII F1, XII F2, XII F3, XII F4, lalu kelas lain; nama siswa diurutkan alfabetis.</p></div>
                </div>
                <div className="graduation-form-actions">
                  <button type="button" className="graduation-button secondary" onClick={() => void generateSklNumbers(false)} disabled={busy}>
                    <RefreshCw size={17} /> Pratinjau Nomor SKL
                  </button>
                  <button type="button" className="graduation-button" onClick={() => void generateSklNumbers(true)} disabled={busy || !sklNumberPreview.length}>
                    <Save size={17} /> Simpan Nomor SKL
                  </button>
                  {sklNumberPreview.length > 0 && <span className="graduation-small-note">{sklNumberPreviewSaved ? "Nomor sudah disimpan" : "Pratinjau belum disimpan"}</span>}
                </div>
                {sklNumberPreview.length > 0 && (
                  <div className="graduation-table-scroll">
                    <table className="graduation-grade-table">
                      <thead><tr><th>Urut</th><th>Kelas</th><th>Nama</th><th>NISN</th><th>Nomor SKL</th><th>Tanggal</th></tr></thead>
                      <tbody>{sklNumberPreview.map((row, index) => (
                        <tr key={row.record_id}>
                          <td>{String(index + 1).padStart(3, "0")}</td>
                          <td>{row.class_name}</td>
                          <td>{row.student_name}</td>
                          <td>{row.nisn}</td>
                          <td>{row.skl_number}</td>
                          <td>{formatIndonesianDate(row.skl_issue_date)}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {canEditRecords && !campaign.is_published && (
            <section className="graduation-panel graduation-bulk-status-panel">
              <div className="graduation-panel-heading">
                <div>
                  <h2>Tetapkan Status Massal Kelas XII</h2>
                  <p>Pilih LULUS atau TIDAK LULUS untuk semua siswa aktif Kelas XII pada tahun ajaran ini.</p>
                </div>
              </div>
              <div className="graduation-bulk-status-actions">
                <label htmlFor="graduation-bulk-status">Status untuk seluruh siswa Kelas XII</label>
                <select
                  id="graduation-bulk-status"
                  value={bulkStatus}
                  onChange={(event) => {
                    const selectedStatus = event.target.value;
                    setBulkStatus(isGraduationStatus(selectedStatus) ? selectedStatus : "");
                  }}
                  disabled={busy}
                >
                  <option value="">Pilih status massal</option>
                  <option value="LULUS">LULUS</option>
                  <option value="TIDAK_LULUS">TIDAK LULUS</option>
                </select>
                <button type="button" className="graduation-button" onClick={() => void applyBulkStatus()} disabled={busy || !bulkStatus}>
                  {busy ? "Memproses…" : "Terapkan ke Seluruh Kelas XII"}
                </button>
              </div>
              <p className="graduation-small-note">
                Perubahan disimpan sekaligus. Jika ada peserta Kelas XII yang belum tersinkron, seluruh pembaruan dibatalkan; status setiap siswa tetap dapat disesuaikan satu per satu sebelum diterbitkan.
                {bulkStatus === "LULUS" && " Setiap siswa LULUS wajib memiliki nomor dan tanggal terbit SKL sebelum pengumuman dapat diterbitkan."}
              </p>
            </section>
          )}

          <section className="graduation-panel">
            <div className="graduation-panel-heading">
              <div><h2>Data Kelulusan Peserta</h2><p>{records.length} siswa · status awal aman: Ditunda sampai diperbarui. Siap terbit: {sklReadyCount} siswa.</p></div>
              <label>Filter kelas
                <select value={classFilter} onChange={(event) => setClassFilter(event.target.value)}>
                  <option value="">Semua kelas</option>
                  {classOptions.map((className) => <option key={className}>{className}</option>)}
                </select>
              </label>
            </div>
            <div className="graduation-table-scroll">
              <table className="graduation-admin-table">
                <thead><tr><th>Peserta</th><th>Program</th><th>Status</th><th>Rata-rata</th><th>Nomor SKL</th><th>Kesiapan SKL / TTE</th><th>Nilai mapel (JSON)</th><th></th></tr></thead>
                <tbody>{visibleRecords.map((record) => (
                  <tr key={record.id}>
                    <td>
                      <strong>{record.student_name}</strong><small>{record.class_name} · NISN {record.nisn}</small>
                      {canEditRecords && !campaign.is_published && <details className="graduation-row-details"><summary>Edit biodata & catatan</summary>
                        <label>NIS<input value={record.nis ?? ""} onChange={(event) => updateRecord(record.id, "nis", event.target.value)} /></label>
                        <label>Tempat, tanggal lahir<input value={record.birth_info ?? ""} onChange={(event) => updateRecord(record.id, "birth_info", event.target.value)} /></label>
                        <label>Catatan konsultasi<textarea rows={2} value={record.counseling_note ?? ""} onChange={(event) => updateRecord(record.id, "counseling_note", event.target.value)} /></label>
                      </details>}
                    </td>
                    <td><input aria-label={`Program ${record.student_name}`} value={record.program_name ?? ""} onChange={(event) => updateRecord(record.id, "program_name", event.target.value)} disabled={!canEditRecords || campaign.is_published} /></td>
                    <td><select aria-label={`Status ${record.student_name}`} value={record.status} onChange={(event) => updateRecord(record.id, "status", event.target.value)} disabled={!canEditRecords || campaign.is_published}>
                      {["LULUS", "TIDAK_LULUS", "DITUNDA"].map((status) => <option key={status}>{status}</option>)}
                    </select></td>
                    <td><input aria-label={`Rata-rata ${record.student_name}`} type="number" min="0" max="100" step="0.01" value={record.average_score ?? ""} onChange={(event) => updateRecord(record.id, "average_score", event.target.value === "" ? null : Number(event.target.value))} disabled={!canEditRecords || campaign.is_published} /></td>
                    <td><input aria-label={`Nomor SKL ${record.student_name}`} value={record.skl_number ?? ""} onChange={(event) => updateRecord(record.id, "skl_number", event.target.value)} disabled={!canEditRecords || campaign.is_published} /></td>
                    <td>
                      <small>{incompleteGradeRecordIds.has(record.id) ? "Nilai mapel belum lengkap" : "Nilai mapel lengkap"}</small>
                      <small>{record.skl_number.trim() && record.skl_issue_date ? "Nomor & tanggal SKL lengkap" : "Nomor/tanggal SKL belum lengkap"}</small>
                      <small>{!campaign.tte_enabled ? "TTE tidak diaktifkan"
                        : record.tte_status === "SUDAH_DITANDATANGANI" ? "TTE ditandatangani"
                          : record.tte_status === "MENUNGGU_TTE" ? "TTE menunggu"
                            : record.tte_status === "GAGAL" ? "TTE gagal" : "TTE belum diminta"}</small>
                    </td>
                    <td><textarea aria-label={`Nilai mata pelajaran ${record.student_name}`} rows={2} value={gradeJsonDrafts[record.id] ?? JSON.stringify(record.grades_json ?? [])} onChange={(event) => setGradeJsonDrafts((current) => ({ ...current, [record.id]: event.target.value }))} disabled={!canEditRecords || campaign.is_published} /></td>
                    <td>{canEditRecords && !campaign.is_published && <button type="button" className="graduation-icon-button" title="Simpan perubahan" aria-label={`Simpan ${record.student_name}`} onClick={() => void saveRecord(record)} disabled={busy}><Save size={16} /></button>}</td>
                  </tr>
                ))}</tbody>
              </table>
              {!visibleRecords.length && <p className="graduation-empty">Belum ada data. Simpan kampanye lalu sinkronkan siswa Kelas XII.</p>}
            </div>
          </section>
        </>
      )}
    </section>
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
