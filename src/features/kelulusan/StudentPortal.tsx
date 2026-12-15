import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Award, BookOpenCheck, CalendarClock, CheckCircle2, Clock3, Download, FileText, GraduationCap, HeartHandshake, Printer, RefreshCw, ShieldCheck } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "../../lib/supabase";
import { SchoolLetterheadPreview } from "../../components/shared/SchoolLetterheadPicker";
import { getSchoolLetterhead } from "../../services/masterDataService";
import type { SchoolUser } from "../../context/school-context";
import { countdownParts, formatBirthInfo, formatDateTimeLocal, formatIndonesianDate } from "./formatters";
import { renderGraduationTemplate } from "./sklTemplate";
import type { GraduationPortal as PortalData, GraduationRecord } from "./types";
import "./kelulusan.css";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isGrade(value: unknown): value is GraduationRecord["grades_json"][number] {
  return isObject(value)
    && typeof value.subject === "string"
    && (value.score === null || typeof value.score === "number" || typeof value.score === "string")
    && (value.group === undefined || typeof value.group === "string")
    && (value.notes === undefined || typeof value.notes === "string");
}

function isGraduationRecord(value: unknown): value is GraduationRecord {
  if (!isObject(value) || !Array.isArray(value.grades_json)) return false;
  return typeof value.id === "string"
    && typeof value.campaign_id === "string"
    && typeof value.student_id === "string"
    && typeof value.student_name === "string"
    && typeof value.nisn === "string"
    && typeof value.class_name === "string"
    && typeof value.program_name === "string"
    && (value.average_score === null || typeof value.average_score === "number")
    && typeof value.status === "string"
    && ["LULUS", "TIDAK_LULUS", "DITUNDA"].includes(value.status)
    && typeof value.verification_token === "string"
    && value.grades_json.every(isGrade);
}

function isPortalCampaign(value: unknown): value is NonNullable<PortalData["campaign"]> {
  return isObject(value)
    && typeof value.id === "string"
    && typeof value.academic_year_id === "string"
    && typeof value.title === "string"
    && typeof value.release_at === "string"
    && typeof value.is_published === "boolean"
    && typeof value.sk_number === "string"
    && typeof value.skl_number_prefix === "string"
    && typeof value.headmaster_message === "string"
    && typeof value.conduct_notice === "string"
    && typeof value.allow_skl_download === "boolean"
    && typeof value.tte_enabled === "boolean"
    && typeof value.tte_code === "string";
}

function isPortalStudent(value: unknown): value is NonNullable<PortalData["student"]> {
  return isObject(value)
    && typeof value.id === "string"
    && typeof value.full_name === "string"
    && typeof value.nisn === "string"
    && typeof value.class_name === "string";
}

function isPortalSchool(value: unknown): value is NonNullable<PortalData["school"]> {
  return isObject(value)
    && typeof value.school_name === "string"
    && typeof value.npsn === "string"
    && typeof value.letterhead === "string"
    && typeof value.letterhead_2 === "string"
    && typeof value.logo_url_2 === "string"
    && typeof value.province_logo_url === "string";
}

function parsePortal(value: unknown): PortalData {
  if (!isObject(value)
    || typeof value.eligible !== "boolean"
    || typeof value.message !== "string"
    || typeof value.server_now !== "string"
    || typeof value.is_published !== "boolean"
    || typeof value.released !== "boolean"
    || (value.campaign !== null && !isPortalCampaign(value.campaign))
    || (value.student !== null && !isPortalStudent(value.student))
    || (value.school !== null && !isPortalSchool(value.school))
    || (value.record !== null && !isGraduationRecord(value.record))) {
    throw new Error("Respons portal kelulusan tidak sesuai format.");
  }
  return {
    eligible: value.eligible,
    message: value.message,
    server_now: value.server_now,
    is_published: value.is_published,
    released: value.released,
    campaign: value.campaign,
    student: value.student,
    school: value.school,
    record: value.record,
  };
}

function portalError(error: unknown) {
  return error instanceof Error ? error.message : "Data pengumuman gagal dimuat.";
}

function scorePercentage(score: number | string | null) {
  if (score === null || score === "") return null;
  const numericScore = Number(score);
  return Number.isFinite(numericScore) ? Math.min(100, Math.max(0, numericScore)) : null;
}

function Countdown({ releaseAt, serverNow, onExpired }: {
  releaseAt: string;
  serverNow: string;
  onExpired: () => void;
}) {
  const [clientSample] = useState(() => Date.now());
  const [now, setNow] = useState(clientSample);
  const serverOffset = Date.parse(serverNow) - clientSample;
  const expiredCalled = useRef(false);
  const releaseTime = Date.parse(releaseAt);
  const remaining = releaseTime - (now + serverOffset);
  const parts = countdownParts(remaining);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (remaining <= 0 && !expiredCalled.current) {
      expiredCalled.current = true;
      onExpired();
    }
  }, [onExpired, remaining]);

  return (
    <div className="graduation-countdown" aria-label="Hitung mundur pengumuman">
      {[
        { label: "Hari", number: parts.days },
        { label: "Jam", number: parts.hours },
        { label: "Menit", number: parts.minutes },
        { label: "Detik", number: parts.seconds },
      ].map(({ label, number }) => (
        <div className="graduation-countdown-unit" key={label}>
          <strong>{String(number).padStart(2, "0")}</strong>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

function SklDocument({ portal, record, signedHtml }: { portal: PortalData; record: GraduationRecord; signedHtml?: string }) {
  const school = portal.school;
  const paperSize = portal.campaign?.skl_paper_size === "A4" ? "A4" : "F4";
  useLayoutEffect(() => {
    document.body.classList.add("graduation-skl-print-ready");
    return () => document.body.classList.remove("graduation-skl-print-ready");
  }, []);
  const customTemplate = signedHtml ? "" : renderGraduationTemplate(portal.campaign?.skl_template_html ?? "", portal, record);
  const header = getSchoolLetterhead(school ? {
    school_name: school.school_name,
    npsn: school.npsn,
    logo_url: school.logo_url ?? "",
    letterhead: school.letterhead,
    logo_url_2: school.logo_url_2,
    letterhead_2: school.letterhead_2,
    province_logo_url: school.province_logo_url,
    letterhead_1_government_font_size_pt: school.letterhead_1_government_font_size_pt,
    letterhead_1_department_font_size_pt: school.letterhead_1_department_font_size_pt,
    letterhead_1_school_name_font_size_pt: school.letterhead_1_school_name_font_size_pt,
    letterhead_1_address_font_size_pt: school.letterhead_1_address_font_size_pt,
    letterhead_2_government_font_size_pt: school.letterhead_2_government_font_size_pt,
    letterhead_2_department_font_size_pt: school.letterhead_2_department_font_size_pt,
    letterhead_2_school_name_font_size_pt: school.letterhead_2_school_name_font_size_pt,
    letterhead_2_address_font_size_pt: school.letterhead_2_address_font_size_pt,
    letterhead_3_government_font_size_pt: school.letterhead_3_government_font_size_pt,
    letterhead_3_department_font_size_pt: school.letterhead_3_department_font_size_pt,
    letterhead_3_school_name_font_size_pt: school.letterhead_3_school_name_font_size_pt,
    letterhead_3_address_font_size_pt: school.letterhead_3_address_font_size_pt,
  } : null, portal.campaign?.skl_letterhead_slot ?? "1");
  const verificationUrl = `${window.location.origin}${window.location.pathname}?verify_skl=${encodeURIComponent(record.verification_token)}`;

  return createPortal((
    <>
    <style>{`@page graduation-skl-page { size: ${paperSize === "F4" ? "215mm 330mm" : "210mm 297mm"}; margin: 0; }`}</style>
    <article
      className="graduation-skl"
      id="graduation-skl"
      data-paper-size={paperSize}
    >
      <SchoolLetterheadPreview letterhead={header} />
      <div className="graduation-skl-rule" />
      {signedHtml ? (
        <div className="graduation-skl-custom-template" dangerouslySetInnerHTML={{ __html: signedHtml }} />
      ) : customTemplate ? (
        <div className="graduation-skl-custom-template" dangerouslySetInnerHTML={{ __html: customTemplate }} />
      ) : (
      <>
      <h1>SURAT KETERANGAN LULUS</h1>
      <p className="graduation-skl-number">Nomor: {record.skl_number || "—"}</p>
      <p className="graduation-skl-intro">
        Yang bertanda tangan di bawah ini, Kepala Sekolah {header.school_name}, menerangkan bahwa:
      </p>
      <dl className="graduation-skl-identity">
        <div><dt>Nama</dt><dd>{record.student_name}</dd></div>
        <div><dt>Tempat, tanggal lahir</dt><dd>{record.birth_info || formatBirthInfo(portal.student?.birth_date ?? null)}</dd></div>
        <div><dt>NIS / NISN</dt><dd>{record.nis || "—"} / {record.nisn || "—"}</dd></div>
        <div><dt>Kelas / Program</dt><dd>{record.class_name || "—"} / {record.program_name || "—"}</dd></div>
      </dl>
      <p className="graduation-skl-result">
        Berdasarkan Surat Keputusan {portal.campaign?.sk_number || "—"} tanggal {formatIndonesianDate(portal.campaign?.sk_date)},
        yang bersangkutan dinyatakan <strong>LULUS</strong> dari satuan pendidikan.
      </p>
      {record.grades_json.length > 0 && (
        <table className="graduation-grade-table">
          <thead><tr><th>Mata Pelajaran</th><th>Nilai</th><th>Keterangan</th></tr></thead>
          <tbody>{record.grades_json.map((grade, index) => (
            <tr key={`${grade.subject}-${index}`}>
              <td>{grade.subject}</td>
              <td>{grade.score ?? "—"}</td>
              <td>{grade.group || grade.notes || "—"}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <p className="graduation-skl-average">Rata-rata: <strong>{record.average_score ?? "—"}</strong></p>
      <p className="graduation-skl-date">Maros, {formatIndonesianDate(record.skl_issue_date)}</p>
      </>
      )}
      {!signedHtml && <div className="graduation-skl-signature">
        <span>Kepala Sekolah,</span>
        <div className="graduation-skl-tte">
          <QRCodeSVG value={verificationUrl} size={78} level="M" />
          <small>Verifikasi keaslian SKL</small>
        </div>
        <strong>{school?.principal_name || portal.campaign?.headmaster_name || "Kepala Sekolah"}</strong>
        <span>NIP. {school?.principal_nip || portal.campaign?.headmaster_nip || "—"}</span>
      </div>}
    </article>
    </>
  ), document.body);
}

export default function StudentPortal({ currentUser }: { currentUser: SchoolUser }) {
  const [portal, setPortal] = useState<PortalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [tteStatus, setTteStatus] = useState<string>("BELUM_DIMINTA");
  const [tteSignedHtml, setTteSignedHtml] = useState("");
  const jitterTimer = useRef<number | null>(null);
  const loadedAfterRelease = useRef(false);

  const loadPortal = useCallback(async () => {
    try {
      const [portalResult, sklResult] = await Promise.all([
        supabase.rpc("get_my_graduation_portal"),
        supabase.rpc("get_my_graduation_skl"),
      ]);
      if (portalResult.error) throw portalResult.error;
      if (sklResult.error) throw sklResult.error;
      setError("");
      const nextPortal = parsePortal(portalResult.data);
      setTteStatus("BELUM_DIMINTA");
      setTteSignedHtml("");
      if (sklResult.data && typeof sklResult.data === "object") {
        const skl = sklResult.data as Record<string, unknown>;
        setTteStatus(typeof skl.tte_status === "string" ? skl.tte_status : "BELUM_DIMINTA");
        setTteSignedHtml(typeof skl.tte_signed_html === "string" ? skl.tte_signed_html : "");
        if (nextPortal.campaign) {
          const letterheadSlot = skl.letterhead_slot;
          nextPortal.campaign = {
            ...nextPortal.campaign,
            ...(typeof skl.template_html === "string" ? { skl_template_html: skl.template_html } : {}),
            ...(letterheadSlot === "1" || letterheadSlot === "2" || letterheadSlot === "3"
              ? { skl_letterhead_slot: letterheadSlot }
              : {}),
            ...(skl.paper_size === "A4" || skl.paper_size === "F4"
              ? { skl_paper_size: skl.paper_size }
              : {}),
            ...(Array.isArray(skl.fields_schema) ? { skl_fields_schema: skl.fields_schema } : {}),
          };
        }
        if (nextPortal.record && isObject(skl.record)) {
          const sklRecord = skl.record;
          const grades = Array.isArray(sklRecord.grades_json) && sklRecord.grades_json.every(isGrade)
            ? sklRecord.grades_json
            : null;
          nextPortal.record = {
            ...nextPortal.record,
            ...(typeof sklRecord.student_name === "string" ? { student_name: sklRecord.student_name } : {}),
            ...(typeof sklRecord.birth_info === "string" ? { birth_info: sklRecord.birth_info } : {}),
            ...(typeof sklRecord.nis === "string" || sklRecord.nis === null ? { nis: sklRecord.nis } : {}),
            ...(typeof sklRecord.nisn === "string" ? { nisn: sklRecord.nisn } : {}),
            ...(typeof sklRecord.class_name === "string" ? { class_name: sklRecord.class_name } : {}),
            ...(typeof sklRecord.program_name === "string" ? { program_name: sklRecord.program_name } : {}),
            ...(typeof sklRecord.skl_number === "string" ? { skl_number: sklRecord.skl_number } : {}),
            ...(typeof sklRecord.skl_issue_date === "string" || sklRecord.skl_issue_date === null
              ? { skl_issue_date: sklRecord.skl_issue_date }
              : {}),
            ...(typeof sklRecord.average_score === "number" || sklRecord.average_score === null
              ? { average_score: sklRecord.average_score }
              : {}),
            ...(grades ? { grades_json: grades } : {}),
            ...(typeof sklRecord.verification_token === "string"
              ? { verification_token: sklRecord.verification_token }
              : {}),
          };
          if (nextPortal.school && typeof sklRecord.npsn === "string") {
            nextPortal.school = { ...nextPortal.school, npsn: sklRecord.npsn };
          }
        }
      }
      setPortal(nextPortal);
    } catch (loadError) {
      setError(portalError(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialRequest = window.setTimeout(() => void loadPortal(), 0);
    return () => {
      window.clearTimeout(initialRequest);
      if (jitterTimer.current !== null) window.clearTimeout(jitterTimer.current);
    };
  }, [loadPortal]);

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void loadPortal();
    };
    const refreshTimer = window.setInterval(refreshWhenVisible, 15_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("focus", refreshWhenVisible);
    return () => {
      window.clearInterval(refreshTimer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("focus", refreshWhenVisible);
    };
  }, [loadPortal]);

  const onCountdownExpired = useCallback(() => {
    if (!portal?.is_published || loadedAfterRelease.current || jitterTimer.current !== null) return;
    loadedAfterRelease.current = true;
    jitterTimer.current = window.setTimeout(() => {
      jitterTimer.current = null;
      void loadPortal();
    }, Math.random() * 5_000);
  }, [loadPortal, portal?.is_published]);

  const openEnvelope = async () => {
    if (!portal?.record || busy) return;
    setBusy(true);
    try {
      const { error: rpcError } = await supabase.rpc("mark_graduation_viewed");
      if (rpcError) setError(`Amplop dibuka, tetapi pencatatan gagal: ${rpcError.message}`);
      setOpened(true);
    } catch (requestError) {
      setError(`Amplop dibuka, tetapi pencatatan gagal: ${portalError(requestError)}`);
      setOpened(true);
    } finally {
      setBusy(false);
    }
  };

  const printSkl = async () => {
    if (!portal?.record || !portal.campaign?.allow_skl_download || portal.campaign.tte_enabled || busy) return;
    setBusy(true);
    try {
      const { error: rpcError } = await supabase.rpc("mark_skl_downloaded");
      if (rpcError) setError(`SKL siap dicetak, tetapi pencatatan unduh gagal: ${rpcError.message}`);
    } catch (requestError) {
      setError(`SKL siap dicetak, tetapi pencatatan unduh gagal: ${portalError(requestError)}`);
    } finally {
      setBusy(false);
    }
    window.print();
  };

  const printSignedSkl = () => {
    if (!tteSignedHtml) return;
    window.print();
  };

  const requestTte = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { data, error: rpcError } = await supabase.rpc("request_graduation_skl_tte");
      if (rpcError) throw rpcError;
      if (data && typeof data === "object") {
        const result = data as Record<string, unknown>;
        setTteStatus(typeof result.status === "string" ? result.status : "MENUNGGU_TTE");
        setNotice(typeof result.message === "string" ? result.message : "Permintaan TTE dikirim.");
      }
      await loadPortal();
    } catch (requestError) {
      setError(portalError(requestError));
    } finally {
      setBusy(false);
    }
  };

  const campaign = portal?.campaign;
  const record = portal?.record;
  const verificationUrl = record
    ? `${window.location.origin}${window.location.pathname}?verify_skl=${encodeURIComponent(record.verification_token)}`
    : "";
  const letterhead = portal?.school ? getSchoolLetterhead({
    school_name: portal.school.school_name,
    npsn: portal.school.npsn,
    logo_url: portal.school.logo_url ?? "",
    letterhead: portal.school.letterhead,
    logo_url_2: portal.school.logo_url_2,
    letterhead_2: portal.school.letterhead_2,
    province_logo_url: portal.school.province_logo_url,
    letterhead_1_government_font_size_pt: portal.school.letterhead_1_government_font_size_pt,
    letterhead_1_department_font_size_pt: portal.school.letterhead_1_department_font_size_pt,
    letterhead_1_school_name_font_size_pt: portal.school.letterhead_1_school_name_font_size_pt,
    letterhead_1_address_font_size_pt: portal.school.letterhead_1_address_font_size_pt,
    letterhead_2_government_font_size_pt: portal.school.letterhead_2_government_font_size_pt,
    letterhead_2_department_font_size_pt: portal.school.letterhead_2_department_font_size_pt,
    letterhead_2_school_name_font_size_pt: portal.school.letterhead_2_school_name_font_size_pt,
    letterhead_2_address_font_size_pt: portal.school.letterhead_2_address_font_size_pt,
    letterhead_3_government_font_size_pt: portal.school.letterhead_3_government_font_size_pt,
    letterhead_3_department_font_size_pt: portal.school.letterhead_3_department_font_size_pt,
    letterhead_3_school_name_font_size_pt: portal.school.letterhead_3_school_name_font_size_pt,
    letterhead_3_address_font_size_pt: portal.school.letterhead_3_address_font_size_pt,
  }, campaign?.skl_letterhead_slot ?? "1") : null;

  if (loading) {
    return <section className="graduation-page"><div className="graduation-loading" role="status">Memeriksa pengumuman kelulusan…</div></section>;
  }

  if (!portal) {
    return (
      <section className="graduation-page">
        <div className="graduation-alert" role="alert">{error || "Data portal tidak tersedia."}</div>
        <button type="button" className="graduation-button" onClick={() => { setLoading(true); void loadPortal(); }}>
          <RefreshCw size={17} /> Coba lagi
        </button>
      </section>
    );
  }

  if (!portal.eligible) {
    return (
      <section className="graduation-page graduation-not-eligible">
        <div className="graduation-crest"><ShieldCheck size={30} /></div>
        <h1>Pengumuman Kelulusan</h1>
        <p>{portal.message || "Pengumuman kelulusan ini khusus untuk peserta didik Kelas XII."}</p>
      </section>
    );
  }

  return (
    <section className="graduation-page graduation-student-page">
      <header className="graduation-hero graduation-student-hero">
        <div className="graduation-student-hero-main">
          <div className="graduation-school-mark" aria-label="Logo sekolah">
            {portal.school?.logo_url
              ? <img src={portal.school.logo_url} alt="Logo SMAN 7 Maros" />
              : <ShieldCheck size={30} aria-hidden="true" />}
          </div>
          <div className="graduation-student-hero-copy">
            <span className="graduation-eyebrow"><ShieldCheck size={15} /> INFORMASI RESMI SEKOLAH</span>
            <h1>{campaign?.title || "Pengumuman Kelulusan Kelas XII"}</h1>
            <p>{letterhead?.school_name || "SMAN 7 Maros"} · Pengumuman resmi kelulusan</p>
            <div className="graduation-cohort-badges">
              <span><GraduationCap size={15} /> ANGKATAN KELAS XII</span>
              <span><CalendarClock size={14} /> TAHUN AJARAN {campaign?.school_year_label || "—"}</span>
            </div>
          </div>
        </div>
        <div className="graduation-student-card">
          <div className="graduation-student-name">
            <span>Nama peserta didik</span>
            <strong>{portal.student?.full_name || currentUser.full_name}</strong>
          </div>
          <div>
            <span>Kelas</span>
            <strong>{portal.student?.class_name || "Kelas XII"}</strong>
          </div>
          <div>
            <span>NIS / NISN</span>
            <strong>{portal.student?.nis || "—"} / {portal.student?.nisn || currentUser.nip_or_nisn}</strong>
          </div>
        </div>
      </header>

      {error && <div className="graduation-alert" role="alert">{error}</div>}
      {notice && <div className="graduation-notice" role="status">{notice}</div>}

      {!portal.released ? (
        <div className="graduation-countdown-card">
          <div className="graduation-countdown-heading">
            <div className="graduation-countdown-icon"><Clock3 size={22} /></div>
            <span className="graduation-release-badge"><CalendarClock size={14} /> JADWAL RESMI · WITA</span>
            <h2>{campaign?.is_published ? "Pengumuman dibuka pada" : "Menunggu pengumuman resmi"}</h2>
            <p>{campaign?.is_published ? formatDateTimeLocal(campaign.release_at) : "Jadwal resmi akan diinformasikan melalui sekolah."}</p>
          </div>
          {campaign?.is_published && campaign.release_at && (
            <Countdown releaseAt={campaign.release_at} serverNow={portal.server_now} onExpired={onCountdownExpired} />
          )}
          {campaign?.headmaster_message && (
            <div className="graduation-principal-message">
              <div className="graduation-principal-avatar"><Award size={20} /></div>
              <div>
                <span>Sambutan Kepala Sekolah</span>
                <blockquote>{campaign.headmaster_message}</blockquote>
                <strong>{portal.school?.principal_name || campaign.headmaster_name || "Kepala Sekolah"}</strong>
              </div>
            </div>
          )}
        </div>
      ) : record ? (
        <div className={`graduation-result-card ${opened ? "is-open" : ""}`}>
          <div className="graduation-envelope-stage" aria-hidden="true">
            <div className="graduation-envelope">
              <div className="graduation-envelope-paper"><FileText size={30} /></div>
              <div className="graduation-envelope-seal"><span>SMAN</span><strong>7</strong><span>MAROS</span></div>
            </div>
          </div>
          {!opened ? (
            <>
              <span className="graduation-envelope-label">PENGUMUMAN RESMI SEKOLAH</span>
              <h2>Surat kelulusan Anda telah siap</h2>
              <p>Silakan buka segel untuk melihat hasil resmi secara pribadi.</p>
              <button type="button" className="graduation-button" onClick={() => void openEnvelope()} disabled={busy}>
                <CheckCircle2 size={18} /> {busy ? "Membuka…" : "Buka Pengumuman Kelulusan"}
              </button>
            </>
          ) : (
            <div className={`graduation-outcome outcome-${record.status.toLocaleLowerCase("id-ID")}`}>
              {record.status === "LULUS" ? (
                <>
                  <div className="graduation-success-banner">
                    <span className="graduation-success-icon"><Award size={26} /></span>
                    <span className="graduation-success-kicker">HASIL PENETAPAN KELULUSAN</span>
                    <strong className="graduation-status">LULUS</strong>
                    <p>Selamat atas kelulusan Anda. Terus melangkah dengan semangat dan tanggung jawab.</p>
                  </div>
                  <div className="graduation-summary-grid">
                    <div className="graduation-summary-card">
                      <span>Nilai rata-rata</span>
                      <strong>{record.average_score ?? "—"}</strong>
                      <small>Nilai akhir</small>
                    </div>
                    <div className="graduation-summary-card">
                      <span>Total mata pelajaran</span>
                      <strong>{record.grades_json.length}</strong>
                      <small>Rincian nilai terlampir</small>
                    </div>
                  </div>
                  {record.grades_json.length > 0 && (
                    <div className="graduation-grades">
                      <div className="graduation-section-heading">
                        <span className="graduation-section-icon"><BookOpenCheck size={18} /></span>
                        <div><h3>Rincian Nilai Mata Pelajaran</h3><p>Ringkasan capaian akademik Anda</p></div>
                      </div>
                      <div className="graduation-grade-grid">
                        {record.grades_json.map((grade, index) => {
                          const percentage = scorePercentage(grade.score);
                          return (
                            <article className="graduation-grade-card" key={`${grade.subject}-${index}`}>
                              <div className="graduation-grade-card-heading">
                                <strong>{grade.subject}</strong>
                                <span>{grade.score ?? "—"}</span>
                              </div>
                              <div className="graduation-grade-meter" role="img" aria-label={percentage === null ? `Nilai ${grade.subject}: tidak tersedia` : `Nilai ${grade.subject}: ${percentage} dari 100`}>
                                <span style={{ width: `${percentage ?? 0}%` }} />
                              </div>
                              {(grade.group || grade.notes) && <small>{grade.group || grade.notes}</small>}
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {(campaign?.headmaster_message || campaign?.conduct_notice) && (
                    <div className="graduation-result-notices">
                      {campaign.headmaster_message && (
                        <article className="graduation-result-notice graduation-headmaster-notice">
                          <span className="graduation-notice-icon"><Award size={19} /></span>
                          <div><span>Pesan Kepala Sekolah</span><p>{campaign.headmaster_message}</p></div>
                        </article>
                      )}
                      {campaign.conduct_notice && (
                        <article className="graduation-result-notice graduation-conduct">
                          <span className="graduation-notice-icon"><HeartHandshake size={19} /></span>
                          <div><h3>Imbauan Tertib Kelulusan</h3><p>{campaign.conduct_notice}</p></div>
                        </article>
                      )}
                    </div>
                  )}
                  {!campaign?.tte_enabled && (
                    <button type="button" className="graduation-button graduation-print-button" disabled={busy || !campaign?.allow_skl_download} onClick={() => void printSkl()}>
                      {campaign?.allow_skl_download ? <><Printer size={18} /> Pratinjau & Unduh/Cetak SKL Resmi</> : <><Download size={18} /> Unduh SKL belum dibuka</>}
                    </button>
                  )}
                  {campaign?.tte_enabled && campaign.allow_skl_download && (
                    <div className="graduation-tte-actions">
                      {tteStatus === "SUDAH_DITANDATANGANI" ? (
                        <>
                          <span className="graduation-publish-state published">SUDAH DI-TTE</span>
                          {tteSignedHtml && (
                            <button
                              type="button"
                              className="graduation-button"
                              onClick={printSignedSkl}
                            >
                              <Download size={18} /> Cetak / Unduh SKL TTE (PDF)
                            </button>
                          )}
                        </>
                      ) : tteStatus === "MENUNGGU_TTE" ? (
                        <span className="graduation-publish-state">MENUNGGU TTE DI PERSURATAN</span>
                      ) : (
                        <>
                          <span className={`graduation-publish-state${tteStatus === "GAGAL" ? " failed" : ""}`}>
                            {tteStatus === "GAGAL" ? "PENGAJUAN TTE GAGAL" : "BELUM DIAJUKAN"}
                          </span>
                          <button type="button" className="graduation-button secondary" onClick={() => void requestTte()} disabled={busy}>
                            <ShieldCheck size={18} /> {busy ? "Mengirim…" : tteStatus === "GAGAL" ? "Ajukan Kembali" : "Ajukan TTE SKL"}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {campaign?.tte_enabled && !campaign.allow_skl_download && (
                    <p className="graduation-small-note">Administrator belum membuka pengunduhan atau pengajuan TTE SKL.</p>
                  )}
                  {campaign?.allow_skl_download && verificationUrl && (
                    <a className="graduation-verify-link" href={verificationUrl} target="_blank" rel="noreferrer">
                      <ShieldCheck size={16} /> Buka halaman verifikasi keaslian SKL
                    </a>
                  )}
                  {campaign?.allow_skl_download && (!campaign.tte_enabled || (tteStatus === "SUDAH_DITANDATANGANI" && tteSignedHtml)) && (
                    <SklDocument
                      portal={portal}
                      record={record}
                      signedHtml={campaign.tte_enabled ? tteSignedHtml : undefined}
                    />
                  )}
                </>
              ) : (
                <div className="graduation-counseling">
                  <span className="graduation-status">{record.status === "DITUNDA" ? "DITUNDA" : "TIDAK LULUS"}</span>
                  <h2>{record.status === "DITUNDA" ? "Hasil kelulusan ditunda" : "Anda belum dinyatakan lulus"}</h2>
                  <p>Silakan tetap tenang dan segera berkonsultasi langsung dengan Wali Kelas, Guru BK, atau Wakasek Kurikulum untuk mendapatkan arahan.</p>
                  {record.counseling_note && <blockquote><strong>Catatan pembinaan</strong>{record.counseling_note}</blockquote>}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="graduation-alert" role="status">Data pengumuman Anda belum tersedia. Silakan hubungi sekolah.</div>
      )}
      <p className="graduation-privacy-note"><HeartHandshake size={15} /> Hasil ini bersifat pribadi. Jangan membagikan tangkapan layar atau dokumen kepada pihak lain.</p>
    </section>
  );
}
