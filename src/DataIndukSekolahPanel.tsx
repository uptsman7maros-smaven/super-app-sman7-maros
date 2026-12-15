import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useAutoDismissMessage } from "./hooks/useAutoDismissMessage";
import { CalendarDays, MapPin, RefreshCw, Save, School, Trash2, Upload } from "lucide-react";
import {
  deleteSchoolHoliday,
  loadDataIndukSchoolPanelData,
  saveSchoolHoliday,
  updateSchoolProfile,
} from "./services/masterDataService";
import type {
  SchoolHoliday,
  SchoolHolidayInput,
  DataIndukSchoolPanelData,
  SchoolPanelSettings,
  SchoolProfileUpdate,
  SchoolSyncSummary,
} from "./services/masterDataService";
import "./DataIndukSekolahPanel.css";

type Props = { userRole: string };
type HolidayForm = {
  holiday_date: string;
  holiday_end_date: string;
  title: string;
  category: string;
  is_non_kbm: boolean;
};
type ProfileForm = {
  principal_name: string;
  principal_nip: string;
  latitude: string;
  longitude: string;
  geofence_radius_meters: string;
};
type CalendarAgendaDraft = SchoolHolidayInput & {
  id: string;
  end_date: string;
  selected: boolean;
};

const educationCalendarMonths: Record<string, number> = {
  januari: 1,
  februari: 2,
  maret: 3,
  april: 4,
  mei: 5,
  juni: 6,
  juli: 7,
  agustus: 8,
  september: 9,
  oktober: 10,
  november: 11,
  desember: 12,
};

const emptyHoliday: HolidayForm = {
  holiday_date: new Date().toISOString().slice(0, 10),
  holiday_end_date: "",
  title: "",
  category: "Sekolah",
  is_non_kbm: true,
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function profileFormFrom(settings: SchoolPanelSettings | null): ProfileForm {
  return {
    principal_name: settings?.principal_name ?? "",
    principal_nip: settings?.principal_nip ?? "",
    latitude: settings?.latitude === null || settings?.latitude === undefined ? "" : String(settings.latitude),
    longitude: settings?.longitude === null || settings?.longitude === undefined ? "" : String(settings.longitude),
    geofence_radius_meters: String(settings?.geofence_radius_meters ?? 150),
  };
}

function Metric({ label, value, detail }: { label: string; value: number | null; detail?: string | null }) {
  return (
    <article className="di-school-metric">
      <span>{label}</span>
      <strong>{value === null ? "Tidak tersedia" : value.toLocaleString("id-ID")}</strong>
      {detail && <small>{detail}</small>}
    </article>
  );
}

function dateLabel(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function dateRangeLabel(start: string, end: string) {
  if (!end || start === end) return dateLabel(start);
  const startDate = new Date(`${start}T00:00:00`);
  const endDate = new Date(`${end}T00:00:00`);
  if (
    startDate.getFullYear() === endDate.getFullYear()
    && startDate.getMonth() === endDate.getMonth()
  ) {
    const monthAndYear = endDate.toLocaleDateString("id-ID", { month: "long", year: "numeric" });
    return `${startDate.getDate()}–${endDate.getDate()} ${monthAndYear}`;
  }
  return `${dateLabel(start)} – ${dateLabel(end)}`;
}

function calendarYearForMonth(academicYear: string, month: number) {
  const years = [...academicYear.matchAll(/20\d{2}/g)].map((match) => Number(match[0]));
  if (years.length > 1) return month <= 6 ? years[1] : years[0];
  if (years.length === 1) {
    return academicYear.includes("/") && month <= 6 ? years[0] + 1 : years[0];
  }
  return new Date().getFullYear();
}

function dateFromParts(day: number, month: number, year: number) {
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    !Number.isInteger(day)
    || !Number.isInteger(month)
    || !Number.isInteger(year)
    || parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return parsed.toISOString().slice(0, 10);
}

function parseEducationCalendarLines(lines: string[], academicYear: string): CalendarAgendaDraft[] {
  const monthNames = Object.keys(educationCalendarMonths).join("|");
  const rangePattern = new RegExp(
    `\\b(\\d{1,2})\\s*(?:-|–|—|s\\s*\\/\\s*d|sampai\\s+dengan)\\s*(\\d{1,2})\\s+(${monthNames})(?:\\s+(20\\d{2}))?\\b`,
    "gi",
  );
  const datePattern = /\b(?:(\d{1,2})[./-](\d{1,2})[./-](20\d{2})|(20\d{2})-(\d{1,2})-(\d{1,2})|(\d{1,2})\s+(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+(20\d{2}))\b/gi;
  const drafts: CalendarAgendaDraft[] = [];
  const seen = new Set<string>();

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) continue;

    rangePattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    const ranges: Array<{ index: number; length: number }> = [];
    while ((match = rangePattern.exec(line)) !== null) {
      const startDay = Number(match[1]);
      const endDay = Number(match[2]);
      const month = educationCalendarMonths[match[3].toLocaleLowerCase("id-ID")];
      const year = Number(match[4] ?? calendarYearForMonth(academicYear, month));
      const startDate = dateFromParts(startDay, month, year);
      const endDate = dateFromParts(endDay, month, year);
      ranges.push({ index: match.index, length: match[0].length });
      if (!startDate || !endDate || endDate < startDate) continue;

      const title = [line.slice(0, match.index), line.slice(match.index + match[0].length)]
        .map((part) => part.trim())
        .filter(Boolean)
        .join(" ")
        .replace(/^[\s:·–—-]+|[\s:·–—-]+$/g, "")
        .trim();
      if (title.length < 3) continue;

      const key = `${startDate}\u0000${endDate}\u0000${title.toLocaleLowerCase("id-ID")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      drafts.push({
        id: `${startDate}-${endDate}-${drafts.length}`,
        holiday_date: startDate,
        end_date: endDate,
        title: title.slice(0, 160),
        category: "Kalender Pendidikan",
        is_non_kbm: true,
        selected: true,
      });
    }

    const lineWithoutRanges = ranges.reduceRight(
      (value, range) => `${value.slice(0, range.index)} ${value.slice(range.index + range.length)}`,
      line,
    );
    datePattern.lastIndex = 0;
    while ((match = datePattern.exec(lineWithoutRanges)) !== null) {
      const day = Number(match[1] ?? match[6] ?? match[7]);
      const month = Number(match[2] ?? match[5] ?? educationCalendarMonths[match[8]?.toLocaleLowerCase("id-ID") ?? ""]);
      const year = Number(match[3] ?? match[4] ?? match[9]);
      const holidayDate = dateFromParts(day, month, year);
      if (!holidayDate) continue;
      const before = lineWithoutRanges.slice(0, match.index).trim();
      const after = lineWithoutRanges.slice(match.index + match[0].length).trim();
      const title = [before, after]
        .filter(Boolean)
        .join(" ")
        .replace(/^[\s:·–—-]+|[\s:·–—-]+$/g, "")
        .trim();
      if (title.length < 3) continue;

      const key = `${holidayDate}\u0000${title.toLocaleLowerCase("id-ID")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      drafts.push({
        id: `${holidayDate}-${drafts.length}`,
        holiday_date: holidayDate,
        end_date: holidayDate,
        title: title.slice(0, 160),
        category: "Kalender Pendidikan",
        is_non_kbm: true,
        selected: true,
      });
    }
  }

  return drafts;
}

function calendarDatesBetween(start: string, end: string) {
  const startDate = new Date(`${start}T00:00:00Z`);
  const endDate = new Date(`${end || start}T00:00:00Z`);
  const duration = endDate.getTime() - startDate.getTime();
  if (!Number.isFinite(duration) || duration < 0 || duration > 366 * 24 * 60 * 60 * 1000) {
    throw new Error("Rentang tanggal harus valid dan tidak boleh lebih dari satu tahun.");
  }

  const dates: string[] = [];
  for (let timestamp = startDate.getTime(); timestamp <= endDate.getTime(); timestamp += 24 * 60 * 60 * 1000) {
    dates.push(new Date(timestamp).toISOString().slice(0, 10));
  }
  return dates;
}

let cachedSchoolPanelData: DataIndukSchoolPanelData | null = null;

export default function DataIndukSekolahPanel({ userRole }: Props) {
  const canManage = userRole === "super_admin" || userRole === "operator";
  const [settings, setSettings] = useState<SchoolPanelSettings | null>(() => cachedSchoolPanelData?.settings ?? null);
  const [summary, setSummary] = useState<SchoolSyncSummary | null>(() => cachedSchoolPanelData?.summary ?? null);
  const [holidays, setHolidays] = useState<SchoolHoliday[]>(() => cachedSchoolPanelData?.holidays ?? []);
  const [profileForm, setProfileForm] = useState<ProfileForm>(() => profileFormFrom(cachedSchoolPanelData?.settings ?? null));
  const [holidayForm, setHolidayForm] = useState<HolidayForm>(emptyHoliday);
  const [editingHolidayId, setEditingHolidayId] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => cachedSchoolPanelData === null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingHoliday, setSavingHoliday] = useState(false);
  const [error, setError] = useState("");
  const [settingsError, setSettingsError] = useState(() => cachedSchoolPanelData?.settingsError ?? null);
  const [holidaysError, setHolidaysError] = useState(() => cachedSchoolPanelData?.holidaysError ?? null);
  const [loadErrors, setLoadErrors] = useState(() => cachedSchoolPanelData?.loadErrors ?? []);
  const [notice, setNotice] = useState("");
  useAutoDismissMessage(notice, setNotice);
  const [calendarPdfLoading, setCalendarPdfLoading] = useState(false);
  const [calendarPdfSaving, setCalendarPdfSaving] = useState(false);
  const [calendarPdfError, setCalendarPdfError] = useState("");
  const [calendarPdfDrafts, setCalendarPdfDrafts] = useState<CalendarAgendaDraft[]>([]);
  const loadControllerRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    setLoading(true);
    setError("");
    try {
      const data = await loadDataIndukSchoolPanelData(controller.signal);
      if (controller.signal.aborted) return;
      cachedSchoolPanelData = data;
      setSettings(data.settings);
      setSummary(data.summary);
      setHolidays(data.holidays);
      setProfileForm(profileFormFrom(data.settings));
      setSettingsError(data.settingsError);
      setHolidaysError(data.holidaysError);
      setLoadErrors(data.loadErrors);
    } catch (loadError) {
      if (!controller.signal.aborted) {
        setError(`Gagal memuat Sekolah & Sinkron: ${errorMessage(loadError)}`);
      }
    } finally {
      if (loadControllerRef.current === controller) {
        loadControllerRef.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (cachedSchoolPanelData) return;
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => {
      window.clearTimeout(timer);
      loadControllerRef.current?.abort();
      loadControllerRef.current = null;
    };
  }, [refresh]);

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canManage || !settings) return;
    setError("");
    setNotice("");

    const latitude = profileForm.latitude.trim() ? Number(profileForm.latitude) : null;
    const longitude = profileForm.longitude.trim() ? Number(profileForm.longitude) : null;
    const radius = Number(profileForm.geofence_radius_meters);
    if ((latitude === null) !== (longitude === null)) {
      setError("Isi koordinat lintang dan bujur bersamaan, atau kosongkan keduanya.");
      return;
    }
    if (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) {
      setError("Lintang harus berupa angka antara -90 dan 90.");
      return;
    }
    if (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) {
      setError("Bujur harus berupa angka antara -180 dan 180.");
      return;
    }
    if (!Number.isInteger(radius) || radius <= 0) {
      setError("Radius geofence harus berupa bilangan bulat lebih besar dari 0 meter.");
      return;
    }

    const payload: SchoolProfileUpdate = {
      principal_name: profileForm.principal_name.trim() || null,
      principal_nip: profileForm.principal_nip.trim() || null,
      latitude,
      longitude,
      geofence_radius_meters: radius,
    };
    setSavingProfile(true);
    try {
      await updateSchoolProfile(settings.id, payload);
      await refresh();
      setNotice("Profil kepala sekolah dan lokasi geofence berhasil disimpan.");
    } catch (saveError) {
      setError(`Profil sekolah gagal disimpan: ${errorMessage(saveError)}`);
    } finally {
      setSavingProfile(false);
    }
  };

  const saveHoliday = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canManage) return;
    setError("");
    setNotice("");
    const payload: SchoolHolidayInput = {
      holiday_date: holidayForm.holiday_date,
      title: holidayForm.title.trim(),
      category: holidayForm.category.trim() || "Sekolah",
      is_non_kbm: holidayForm.is_non_kbm,
    };
    let dates: string[];
    try {
      dates = calendarDatesBetween(holidayForm.holiday_date, holidayForm.holiday_end_date);
    } catch (rangeError) {
      setError(errorMessage(rangeError));
      return;
    }

    const existingKeys = new Set(holidays
      .filter((holiday) => holiday.id !== editingHolidayId)
      .map((holiday) => `${holiday.holiday_date}\u0000${holiday.title.trim().toLocaleLowerCase("id-ID")}`));
    const duplicateDate = dates.find((date) =>
      existingKeys.has(`${date}\u0000${payload.title.toLocaleLowerCase("id-ID")}`),
    );
    if (duplicateDate) {
      setError(`Agenda "${payload.title}" sudah terdaftar pada ${dateLabel(duplicateDate)}.`);
      return;
    }

    setSavingHoliday(true);
    try {
      if (editingHolidayId) {
        await saveSchoolHoliday({ ...payload, holiday_date: dates[0] }, editingHolidayId);
        await Promise.all(dates.slice(1).map((holidayDate) =>
          saveSchoolHoliday({ ...payload, holiday_date: holidayDate }),
        ));
      } else {
        await Promise.all(dates.map((holidayDate) =>
          saveSchoolHoliday({ ...payload, holiday_date: holidayDate }),
        ));
      }
      setHolidayForm(emptyHoliday);
      setEditingHolidayId(null);
      await refresh();
      setNotice(editingHolidayId
        ? "Agenda libur berhasil diperbarui."
        : `${dates.length} tanggal agenda berhasil ditambahkan ke Kalender Libur & Agenda Non-KBM.`);
    } catch (saveError) {
      setError(`Agenda libur gagal disimpan: ${errorMessage(saveError)}`);
    } finally {
      setSavingHoliday(false);
    }
  };

  const editHoliday = (holiday: SchoolHoliday) => {
    setEditingHolidayId(holiday.id);
    setHolidayForm({
      holiday_date: holiday.holiday_date,
      holiday_end_date: "",
      title: holiday.title,
      category: holiday.category,
      is_non_kbm: holiday.is_non_kbm,
    });
  };

  const removeHoliday = async (holiday: SchoolHoliday) => {
    if (!canManage || !window.confirm(`Hapus agenda "${holiday.title}"?`)) return;
    setError("");
    setNotice("");
    try {
      await deleteSchoolHoliday(holiday.id);
      await refresh();
      setNotice("Agenda libur berhasil dihapus.");
    } catch (deleteError) {
      setError(`Agenda libur gagal dihapus: ${errorMessage(deleteError)}`);
    }
  };

  const readEducationCalendarPdf = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !canManage) return;

    setCalendarPdfError("");
    setNotice("");
    setCalendarPdfDrafts([]);
    if (!file.name.toLocaleLowerCase("en-US").endsWith(".pdf")) {
      setCalendarPdfError("Pilih berkas PDF Kalender Pendidikan.");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setCalendarPdfError("Ukuran PDF maksimal 20 MB.");
      return;
    }

    setCalendarPdfLoading(true);
    try {
      const [pdfjsLib, pdfWorker] = await Promise.all([
        import("pdfjs-dist"),
        import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
      ]);
      pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker.default;
      const pdfDocument = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      const lines: string[] = [];
      for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
        const page = await pdfDocument.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const grouped = new Map<number, { y: number; items: Array<{ x: number; text: string }> }>();
        for (const item of content.items) {
          if (!("str" in item) || !item.str.trim()) continue;
          const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
          const lineKey = Math.round(y / 3);
          const group: { y: number; items: Array<{ x: number; text: string }> } =
            grouped.get(lineKey) ?? { y, items: [] };
          group.items.push({ x, text: item.str });
          grouped.set(lineKey, group);
        }
        lines.push(...[...grouped.values()]
          .sort((a, b) => a.y - b.y)
          .map((line) => line.items.sort((a, b) => a.x - b.x).map((item) => item.text).join(" ")));
      }

      const drafts = parseEducationCalendarLines(lines, settings?.academic_year ?? "");
      if (drafts.length === 0) {
        throw new Error("Tanggal dan keterangan agenda tidak ditemukan. Pastikan PDF berisi teks yang dapat dipilih, bukan hasil pindai gambar.");
      }
      setCalendarPdfDrafts(drafts);
    } catch (parseError) {
      setCalendarPdfError(`PDF Kalender Pendidikan gagal dibaca: ${errorMessage(parseError)}`);
    } finally {
      setCalendarPdfLoading(false);
    }
  };

  const saveCalendarPdfDrafts = async () => {
    if (!canManage) return;
    setCalendarPdfError("");
    setNotice("");
    const selectedDrafts = calendarPdfDrafts.filter((draft) => draft.selected);
    if (selectedDrafts.length === 0) {
      setCalendarPdfError("Centang minimal satu agenda dari pratinjau.");
      return;
    }
    if (selectedDrafts.some((draft) =>
      !/^\d{4}-\d{2}-\d{2}$/.test(draft.holiday_date) || !draft.title.trim(),
    )) {
      setCalendarPdfError("Lengkapi tanggal dan keterangan pada semua agenda yang dipilih.");
      return;
    }

    setCalendarPdfSaving(true);
    try {
      const existingKeys = new Set(holidays.map((holiday) =>
        `${holiday.holiday_date}\u0000${holiday.title.trim().toLocaleLowerCase("id-ID")}`,
      ));
      const results: Array<{ id: string; error: string }> = [];
      for (const draft of selectedDrafts) {
        const title = draft.title.trim();
        const payload = {
          title,
          category: draft.category.trim() || "Kalender Pendidikan",
          is_non_kbm: draft.is_non_kbm,
        };
        try {
          const dates = calendarDatesBetween(draft.holiday_date, draft.end_date);
          const duplicate = dates.find((date) =>
            existingKeys.has(`${date}\u0000${title.toLocaleLowerCase("id-ID")}`),
          );
          if (duplicate) {
            results.push({ id: draft.id, error: `Agenda sudah terdaftar pada ${dateLabel(duplicate)}.` });
            continue;
          }

          dates.forEach((date) => existingKeys.add(`${date}\u0000${title.toLocaleLowerCase("id-ID")}`));
          await Promise.all(dates.map((holidayDate) =>
            saveSchoolHoliday({ ...payload, holiday_date: holidayDate }),
          ));
          results.push({ id: draft.id, error: "" });
        } catch (saveError) {
          results.push({ id: draft.id, error: errorMessage(saveError) });
        }
      }
      const savedIds = new Set(results.filter((result) => !result.error).map((result) => result.id));
      const failures = results.filter((result) => result.error);
      if (savedIds.size > 0) {
        setCalendarPdfDrafts((current) => current.filter((draft) => !savedIds.has(draft.id)));
        await refresh();
        setNotice(`${savedIds.size} agenda berhasil ditambahkan ke Kalender Libur & Agenda Non-KBM.`);
      }
      if (failures.length > 0) {
        setCalendarPdfError(failures.map((result) => {
          const draft = selectedDrafts.find((item) => item.id === result.id);
          return `${draft?.holiday_date ?? ""} ${draft?.title ?? ""}: ${result.error}`;
        }).join("\n"));
      }
    } catch (saveError) {
      setCalendarPdfError(`Agenda Kalender Pendidikan gagal disimpan: ${errorMessage(saveError)}`);
    } finally {
      setCalendarPdfSaving(false);
    }
  };

  return (
    <div className="di-school-panel">
      <div className="di-school-toolbar">
        <p>Profil sekolah, kalender non-KBM, dan keterhubungan data lintas modul.</p>
        <button type="button" className="di-school-button di-school-button-secondary" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={15} aria-hidden="true" />
          {loading ? "Memuat..." : "Segarkan"}
        </button>
      </div>

      {error && <div className="di-school-alert is-error" role="alert">{error}</div>}
      {notice && <div className="di-school-alert is-success" role="status">{notice}</div>}
      {loadErrors.length > 0 && (
        <div className="di-school-alert is-error" role="status">
          Sebagian data tidak dapat dimuat:
          <ul>{loadErrors.map((loadError) => <li key={loadError}>{loadError}</li>)}</ul>
        </div>
      )}

      <section className="di-school-section" aria-labelledby="di-school-sync-title">
        <div className="di-school-section-heading">
          <div className="di-school-section-icon"><RefreshCw size={18} aria-hidden="true" /></div>
          <div>
            <h4 id="di-school-sync-title">Monitor Sinkronisasi Satu Data</h4>
            <p>Ringkasan keterhubungan Data Induk, Akademik, dan Inventaris.</p>
          </div>
        </div>
        {loading && !summary ? (
          <p className="di-school-empty" role="status">Memuat ringkasan sinkronisasi...</p>
        ) : summary ? (
          <div className="di-school-sync-groups">
            <div className="di-school-sync-group">
              <h5>Data Induk</h5>
              <div className="di-school-metric-grid">
                <Metric label="Siswa" value={summary.students} />
                <Metric label="Guru & tendik" value={summary.teachers} />
                <Metric label="Kelas" value={summary.classes} />
              </div>
            </div>
            <div className="di-school-sync-group">
              <h5>Akademik</h5>
              <div className="di-school-metric-grid">
                <Metric label="Agenda / data" value={summary.academicRecords} />
                <Metric label="Penugasan mapel" value={summary.teacherSubjectAssignments} />
              </div>
            </div>
            <div className="di-school-sync-group">
              <h5>Inventaris</h5>
              <div className="di-school-metric-grid">
                <Metric label="Ruangan" value={summary.rooms} detail={`${summary.roomsLinkedToClasses ?? "Tidak tersedia"} tertaut ke kelas`} />
                <Metric label="Aset" value={summary.assets} detail={`${summary.assetsLinkedToPlaces ?? "Tidak tersedia"} tertaut ke ruangan`} />
                <Metric label="Peminjaman" value={summary.loans} />
              </div>
            </div>
          </div>
        ) : (
          <p className="di-school-empty">Ringkasan belum tersedia. Periksa pesan kesalahan di atas.</p>
        )}
      </section>

      <section className="di-school-section" aria-labelledby="di-school-profile-title">
        <div className="di-school-section-heading">
          <div className="di-school-section-icon"><School size={18} aria-hidden="true" /></div>
          <div>
            <h4 id="di-school-profile-title">Profil Sekolah & GPS Geofencing</h4>
            <p>Informasi sekolah menggunakan sumber kanonik <code>school_settings</code>.</p>
          </div>
        </div>
        {settingsError && <p className="di-school-alert is-error" role="status">{settingsError}</p>}
        {!settings ? (
          <p className="di-school-empty">{settingsError ? "Profil sekolah tidak tersedia karena query gagal." : "Baris pengaturan sekolah belum tersedia. Profil belum dapat disimpan."}</p>
        ) : (
          <form className="di-school-form" onSubmit={(event) => void saveProfile(event)}>
            <label>
              Nama sekolah
              <input value={settings.school_name} readOnly />
            </label>
            <label>
              NPSN
              <input value={settings.npsn} readOnly />
            </label>
            <label className="di-school-field-wide">
              Alamat
              <textarea value={settings.school_address ?? ""} readOnly rows={2} />
            </label>
            <label>
              Kepala sekolah
              <input value={profileForm.principal_name} onChange={(event) => setProfileForm({ ...profileForm, principal_name: event.target.value })} readOnly={!canManage} />
            </label>
            <label>
              NIP kepala sekolah
              <input value={profileForm.principal_nip} onChange={(event) => setProfileForm({ ...profileForm, principal_nip: event.target.value })} readOnly={!canManage} />
            </label>
            <label>
              Lintang (latitude)
              <input type="number" step="any" min="-90" max="90" value={profileForm.latitude} onChange={(event) => setProfileForm({ ...profileForm, latitude: event.target.value })} readOnly={!canManage} />
            </label>
            <label>
              Bujur (longitude)
              <input type="number" step="any" min="-180" max="180" value={profileForm.longitude} onChange={(event) => setProfileForm({ ...profileForm, longitude: event.target.value })} readOnly={!canManage} />
            </label>
            <label>
              Radius geofence (meter)
              <input type="number" min="1" step="1" value={profileForm.geofence_radius_meters} onChange={(event) => setProfileForm({ ...profileForm, geofence_radius_meters: event.target.value })} readOnly={!canManage} />
            </label>
            {canManage && (
              <div className="di-school-form-actions di-school-field-wide">
                <button className="di-school-button di-school-button-primary" type="submit" disabled={savingProfile || loading}>
                  <Save size={15} aria-hidden="true" />
                  {savingProfile ? "Menyimpan..." : "Simpan profil & GPS"}
                </button>
              </div>
            )}
          </form>
        )}
        {!canManage && <p className="di-school-hint"><MapPin size={14} aria-hidden="true" /> Profil dapat dilihat; hanya Super Admin dan Operator yang dapat mengubahnya.</p>}
      </section>

      <section className="di-school-section" aria-labelledby="di-school-holidays-title">
        <div className="di-school-section-heading">
          <div className="di-school-section-icon"><CalendarDays size={18} aria-hidden="true" /></div>
          <div>
            <h4 id="di-school-holidays-title">Kalender Libur & Agenda Non-KBM</h4>
            <p>Kalender bersama untuk acuan layanan sekolah dan kegiatan belajar mengajar.</p>
          </div>
        </div>
        {holidaysError && <p className="di-school-alert is-error" role="status">{holidaysError}</p>}
        {canManage && (
          <form className="di-school-holiday-form" onSubmit={(event) => void saveHoliday(event)}>
            <label>
              Tanggal mulai
              <input type="date" required value={holidayForm.holiday_date} onChange={(event) => setHolidayForm({ ...holidayForm, holiday_date: event.target.value })} />
            </label>
            <label>
              Sampai tanggal (opsional)
              <input
                type="date"
                min={holidayForm.holiday_date}
                value={holidayForm.holiday_end_date}
                disabled={Boolean(editingHolidayId)}
                onChange={(event) => setHolidayForm({ ...holidayForm, holiday_end_date: event.target.value })}
              />
            </label>
            <label className="di-school-holiday-title">
              Nama hari libur / agenda
              <input required maxLength={160} value={holidayForm.title} onChange={(event) => setHolidayForm({ ...holidayForm, title: event.target.value })} placeholder="Contoh: Libur Hari Raya" />
            </label>
            <label>
              Kategori
              <input maxLength={80} value={holidayForm.category} onChange={(event) => setHolidayForm({ ...holidayForm, category: event.target.value })} />
            </label>
            <label className="di-school-checkbox">
              <input type="checkbox" checked={holidayForm.is_non_kbm} onChange={(event) => setHolidayForm({ ...holidayForm, is_non_kbm: event.target.checked })} />
              Non-KBM
            </label>
            <div className="di-school-form-actions">
              {editingHolidayId && (
                <button type="button" className="di-school-button di-school-button-secondary" onClick={() => { setEditingHolidayId(null); setHolidayForm(emptyHoliday); }}>
                  Batal edit
                </button>
              )}
              <button className="di-school-button di-school-button-primary" type="submit" disabled={savingHoliday}>
                <Save size={15} aria-hidden="true" />
                {savingHoliday ? "Menyimpan..." : editingHolidayId ? "Perbarui agenda" : "Tambah agenda"}
              </button>
            </div>
          </form>
        )}
        {canManage && (
          <div className="di-school-pdf-import">
            <div className="di-school-pdf-heading">
              <div>
                <h5>Impor dari PDF Kalender Pendidikan</h5>
                <p>Hasil ekstraksi tanggal dan agenda dapat diperiksa, diedit, lalu dipilih sebelum disimpan.</p>
              </div>
              <label className="di-school-button di-school-button-secondary di-school-pdf-file">
                <Upload size={15} aria-hidden="true" />
                {calendarPdfLoading ? "Membaca PDF..." : "Pilih PDF"}
                <input type="file" accept="application/pdf,.pdf" onChange={(event) => void readEducationCalendarPdf(event)} disabled={calendarPdfLoading || calendarPdfSaving} />
              </label>
            </div>
            {calendarPdfError && <p className="di-school-alert is-error" role="alert">{calendarPdfError}</p>}
            {calendarPdfLoading && <p className="di-school-empty" role="status">Mengekstrak agenda dari teks PDF...</p>}
            {calendarPdfDrafts.length > 0 && (
              <div className="di-school-pdf-preview">
                <div className="di-school-pdf-preview-heading">
                  <strong>Pratinjau {calendarPdfDrafts.length} agenda</strong>
                  <div>
                    <button type="button" className="di-school-button di-school-button-secondary" onClick={() => setCalendarPdfDrafts((current) => current.map((draft) => ({ ...draft, selected: true })))}>Pilih semua</button>
                    <button type="button" className="di-school-button di-school-button-secondary" onClick={() => setCalendarPdfDrafts((current) => current.map((draft) => ({ ...draft, selected: false })))}>Batal pilih</button>
                  </div>
                </div>
                {calendarPdfDrafts.map((draft) => (
                  <div className="di-school-pdf-row" key={draft.id}>
                    <label className="di-school-checkbox">
                      <input type="checkbox" checked={draft.selected} onChange={(event) => setCalendarPdfDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, selected: event.target.checked } : item))} />
                      Pilih
                    </label>
                    <label>Tanggal
                      <strong>{dateRangeLabel(draft.holiday_date, draft.end_date)}</strong>
                      <input type="date" aria-label="Tanggal mulai agenda" value={draft.holiday_date} onChange={(event) => setCalendarPdfDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, holiday_date: event.target.value } : item))} />
                    </label>
                    <label>Sampai tanggal
                      <input type="date" aria-label="Tanggal akhir agenda" min={draft.holiday_date} value={draft.end_date} onChange={(event) => setCalendarPdfDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, end_date: event.target.value } : item))} />
                    </label>
                    <label>Keterangan
                      <input maxLength={160} value={draft.title} onChange={(event) => setCalendarPdfDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, title: event.target.value } : item))} />
                    </label>
                    <label>Kategori
                      <input maxLength={80} value={draft.category} onChange={(event) => setCalendarPdfDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, category: event.target.value } : item))} />
                    </label>
                    <label className="di-school-checkbox">
                      <input type="checkbox" checked={draft.is_non_kbm} onChange={(event) => setCalendarPdfDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, is_non_kbm: event.target.checked } : item))} />
                      Non-KBM
                    </label>
                  </div>
                ))}
                <div className="di-school-form-actions">
                  <button type="button" className="di-school-button di-school-button-primary" onClick={() => void saveCalendarPdfDrafts()} disabled={calendarPdfSaving || calendarPdfLoading}>
                    <Save size={15} aria-hidden="true" />
                    {calendarPdfSaving ? "Menyimpan..." : "Tambah agenda terpilih"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        <div className="di-school-holiday-list">
          {holidays.length ? holidays.map((holiday) => (
            <article className="di-school-holiday-row" key={holiday.id}>
              <div className="di-school-holiday-date">{dateLabel(holiday.holiday_date)}</div>
              <div className="di-school-holiday-info">
                <strong>{holiday.title}</strong>
                <span>{holiday.category} · {holiday.is_non_kbm ? "Non-KBM" : "KBM tetap berjalan"}</span>
              </div>
              {canManage && (
                <div className="di-school-row-actions">
                  <button type="button" className="di-school-button di-school-button-secondary" onClick={() => editHoliday(holiday)}>Ubah</button>
                  <button type="button" className="di-school-icon-button" aria-label={`Hapus ${holiday.title}`} onClick={() => void removeHoliday(holiday)}>
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              )}
            </article>
          )) : (
            <p className="di-school-empty">{loading ? "Memuat kalender..." : holidaysError ? "Kalender tidak tersedia karena query gagal." : "Belum ada hari libur atau agenda non-KBM."}</p>
          )}
        </div>
        {!canManage && <p className="di-school-hint">Kalender hanya dapat diubah oleh Super Admin dan Operator.</p>}
      </section>
    </div>
  );
}
