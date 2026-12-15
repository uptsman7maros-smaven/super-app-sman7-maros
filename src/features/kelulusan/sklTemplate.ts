import { formatBirthInfo, formatIndonesianDate } from "./formatters";
import type { GraduationCampaign, GraduationRecord, GraduationPortal } from "./types";

type SklRenderContext = {
  campaign?: Pick<GraduationCampaign, "headmaster_name" | "headmaster_nip" | "skl_fields_schema"> | null;
  school?: Partial<Pick<NonNullable<GraduationPortal["school"]>, "school_name" | "npsn" | "principal_name" | "principal_nip">> | null;
  student?: Pick<NonNullable<GraduationPortal["student"]>, "birth_date"> | null;
};

const ALLOWED_TAGS = new Set([
  "article", "b", "blockquote", "br", "caption", "div", "em", "h1", "h2", "h3", "h4", "h5", "h6",
  "hr", "i", "img", "li", "ol", "p", "section", "small", "span", "strong", "sub", "sup", "table",
  "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul",
]);
const ALLOWED_STYLE_PROPERTIES = new Set([
  "background-color", "border", "border-bottom", "border-collapse", "border-color", "border-radius",
  "border-style", "border-width", "color", "font-family", "font-size", "font-style", "font-weight",
  "line-height", "margin", "margin-bottom", "margin-top", "padding", "padding-bottom", "padding-left",
  "padding-right", "padding-top", "text-align", "text-decoration", "vertical-align", "white-space", "width",
]);

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHtml(value: string) {
  if (typeof DOMParser === "undefined") return escapeHtml(value);
  const parsed = new DOMParser().parseFromString(value, "text/html");
  const sanitizeNode = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.textContent);
    if (!(node instanceof Element)) return "";
    const tag = node.tagName.toLocaleLowerCase("en-US");
    if (["script", "style", "iframe", "object", "embed", "form", "input", "button"].includes(tag)) return "";
    const children = [...node.childNodes].map(sanitizeNode).join("");
    if (!ALLOWED_TAGS.has(tag)) return children;
    const attributes: string[] = [];
    for (const attribute of [...node.attributes]) {
      const name = attribute.name.toLocaleLowerCase("en-US");
      const content = attribute.value.trim();
      if (name === "style") {
        const styles = content.split(";").flatMap((rule) => {
          const separator = rule.indexOf(":");
          if (separator < 0) return [];
          const property = rule.slice(0, separator).trim().toLocaleLowerCase("en-US");
          const styleValue = rule.slice(separator + 1).trim();
          if (!ALLOWED_STYLE_PROPERTIES.has(property)
            || /(?:url\s*\(|expression\s*\(|javascript\s*:|vbscript\s*:|@import|-moz-binding|behavior\s*:)/i.test(styleValue)) {
            return [];
          }
          return [`${property}:${styleValue}`];
        }).join(";");
        if (styles) attributes.push(`style="${escapeHtml(styles)}"`);
      } else if (["colspan", "rowspan", "scope", "width", "height", "alt"].includes(name)) {
        attributes.push(`${name}="${escapeHtml(content)}"`);
      } else if (name === "src" && /^(https?:\/\/|\/(?!\/)|data:image\/(?:png|jpeg|gif|webp);base64,)/i.test(content)) {
        attributes.push(`src="${escapeHtml(content)}"`);
      }
    }
    const attributeText = attributes.length ? ` ${attributes.join(" ")}` : "";
    return ["br", "hr", "img"].includes(tag)
      ? `<${tag}${attributeText}>`
      : `<${tag}${attributeText}>${children}</${tag}>`;
  };
  return [...parsed.body.childNodes].map(sanitizeNode).join("");
}

export function renderGraduationTemplate(
  templateHtml: string,
  context: SklRenderContext,
  record: GraduationRecord,
) {
  if (!templateHtml.trim()) return "";
  const grades = record.grades_json ?? [];
  const filledGrades = grades.filter((grade) => {
    const score = typeof grade.score === "number"
      ? grade.score
      : typeof grade.score === "string" ? Number(String(grade.score).replace(",", ".").trim()) : Number.NaN;
    return Number.isFinite(score);
  });
  const calculatedAverage = filledGrades.length
    ? filledGrades.reduce((total, grade) => {
        const score = typeof grade.score === "number"
          ? grade.score
          : Number(String(grade.score).replace(",", ".").trim());
        return total + score;
      }, 0) / filledGrades.length
    : null;
  const averageLabel = calculatedAverage === null
    ? "—"
    : calculatedAverage.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const scoreFor = (...subjects: string[]) => {
    const grade = grades.find((item) => subjects.some((subject) => (
      item.subject.trim().toLocaleLowerCase("id-ID") === subject.trim().toLocaleLowerCase("id-ID")
    )));
    return grade?.score ?? "—";
  };
  const gradesTable = `<table><thead><tr><th>Mata Pelajaran</th><th>Nilai</th><th>Keterangan</th></tr></thead><tbody>${
    grades.map((grade) => `<tr><td>${escapeHtml(grade.subject)}</td><td>${escapeHtml(grade.score ?? "—")}</td><td>${escapeHtml(grade.group || grade.notes || "—")}</td></tr>`).join("")
  }</tbody></table>`;
  const birthInfo = record.birth_info || formatBirthInfo(context.student?.birth_date ?? null);
  const values: Record<string, unknown> = {
    student_name: record.student_name,
    nama_siswa: record.student_name,
    birth_info: birthInfo,
    tempat_tanggal_lahir: birthInfo,
    nis: record.nis || "—",
    nisn: record.nisn,
    npsn: context.school?.npsn || "—",
    school_name: context.school?.school_name || "UPT SMA NEGERI 7 MAROS",
    satuan_pendidikan: context.school?.school_name || "UPT SMA NEGERI 7 MAROS",
    program_name: record.program_name || "—",
    peminatan: record.program_name || "—",
    class_name: record.class_name || "—",
    kelas: record.class_name || "—",
    skl_number: record.skl_number || "—",
    nomor_skl: record.skl_number || "—",
    skl_issue_date: formatIndonesianDate(record.skl_issue_date),
    tanggal_terbit: formatIndonesianDate(record.skl_issue_date),
    average_score: averageLabel,
    rata_rata_nilai: averageLabel,
    status_kelulusan: record.status === "LULUS" ? "LULUS" : record.status === "TIDAK_LULUS" ? "TIDAK LULUS" : "DITUNDA",
    nama_kepala_sekolah: context.campaign?.headmaster_name || context.school?.principal_name || "—",
    nip_kepala_sekolah: context.campaign?.headmaster_nip || context.school?.principal_nip || "—",
    nilai_pai: scoreFor("Pendidikan Agama Islam dan Budi Pekerti", "PAI"),
    nilai_pancasila: scoreFor("Pendidikan Pancasila", "PPKn"),
    nilai_bahasa_indonesia: scoreFor("Bahasa Indonesia"),
    nilai_matematika: scoreFor("Matematika"),
    nilai_ipa: scoreFor("Ilmu Pengetahuan Alam", "IPA"),
    nilai_ips: scoreFor("Ilmu Pengetahuan Sosial", "IPS"),
    nilai_bahasa_inggris: scoreFor("Bahasa Inggris"),
    nilai_pjok: scoreFor("Pendidikan Jasmani, Olahraga dan Kesehatan", "PJOK"),
    nilai_informatika_umum: scoreFor("Informatika"),
    nilai_seni_budaya: scoreFor("Seni dan Budaya", "Seni Budaya"),
    nilai_sejarah: scoreFor("Sejarah"),
    grades_table: gradesTable,
    tabel_nilai: gradesTable,
  };
  const optionalSubjectNames = new Set([
    "Fisika",
    "Kimia",
    "Biologi",
    "Prakarya dan Kewirausahaan",
    "Matematika Tingkat Lanjut",
    "Geografi",
    "Sosiologi",
    "Ekonomi",
    "Bahasa Indonesia Tingkat Lanjut",
    "Sejarah Tingkat Lanjut",
  ]);
  const optionalGrades = grades
    .filter((grade) => optionalSubjectNames.has(grade.subject))
    .sort((left, right) => left.subject.localeCompare(right.subject, "id-ID"));
  optionalGrades.slice(0, 5).forEach((grade, index) => {
    values[`mapel_pilihan_${index + 1}`] = grade.subject;
    values[`nilai_pilihan_${index + 1}`] = grade.score ?? "—";
  });
  for (let index = optionalGrades.length; index < 5; index += 1) {
    values[`mapel_pilihan_${index + 1}`] = "—";
    values[`nilai_pilihan_${index + 1}`] = "—";
  }
  for (const field of context.campaign?.skl_fields_schema ?? []) {
    if (typeof field !== "object" || field === null) continue;
    const item = field as Record<string, unknown>;
    if (item.source === "manual" && typeof item.name === "string" && /^[a-zA-Z0-9_]+$/.test(item.name)) {
      values[item.name] = item.value ?? "—";
    }
  }
  const safeTemplate = sanitizeHtml(templateHtml);
  return safeTemplate.replace(/\{\{([a-zA-Z0-9_]+)\}\}|\{([a-zA-Z0-9_]+)\}/g, (_match, doubleKey: string | undefined, singleKey: string | undefined) => {
    const key = doubleKey ?? singleKey ?? "";
    return key === "grades_table" || key === "tabel_nilai"
      ? gradesTable
      : escapeHtml(values[key] ?? "—");
  });
}
