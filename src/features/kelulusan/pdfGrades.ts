export type GraduationPdfTextItem = {
  text: string;
  x: number;
  y: number;
  width: number;
};

export type GraduationPdfGrade = {
  subject: string;
  score: number;
};

export type GraduationPdfStudent = {
  nisn: string;
  nis: string;
  student_name: string;
  grades: GraduationPdfGrade[];
  errors: string[];
};

type PdfLine = {
  y: number;
  items: GraduationPdfTextItem[];
};

type PdfCell = {
  text: string;
  x: number;
  right: number;
};

type PdfColumn = "nisn" | "nis" | "name" | "subject" | "score" | "other";

type PdfHeader = {
  cells: PdfCell[];
  columns: PdfColumn[];
  subjectIndexes: number[];
  mode: "long" | "wide";
};

const excludedSubjectHeaders = new Set([
  "no",
  "nomor",
  "kelas",
  "rombel",
  "program",
  "keterangan",
  "catatan",
  "total",
  "ratarata",
  "semester",
  "tahunajaran",
]);

function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("id-ID")
    .replace(/[^a-z0-9]/g, "");
}

function recognizeColumn(value: string): PdfColumn {
  const normalized = normalizeText(value);
  if (normalized === "nisn" || normalized === "nomorinduknasional") return "nisn";
  if (normalized === "nis" || normalized === "nomorinduksiswa") return "nis";
  if (normalized.startsWith("nama") || normalized.includes("namasiswa") || normalized.includes("namapeserta")) return "name";
  if (normalized === "mapel" || normalized.startsWith("matapelajaran") || normalized === "subject") return "subject";
  if (normalized === "skor" || normalized === "score" || normalized.startsWith("nilai")) return "score";
  return "other";
}

function makeLines(items: GraduationPdfTextItem[]): PdfLine[] {
  const ordered = [...items]
    .filter((item) => item.text.trim())
    .sort((left, right) => left.y - right.y || left.x - right.x);
  const lines: PdfLine[] = [];

  for (const item of ordered) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.y - item.y) <= 3) {
      line.items.push(item);
      line.y = (line.y * (line.items.length - 1) + item.y) / line.items.length;
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }

  return lines;
}

function makeCells(line: PdfLine): PdfCell[] {
  const ordered = [...line.items].sort((left, right) => left.x - right.x);
  const heights = ordered.map((item) => Math.abs(item.width) / Math.max(item.text.length, 1)).filter(Boolean);
  const gapLimit = Math.max(5, Math.min(14, (heights.sort((a, b) => a - b)[Math.floor(heights.length / 2)] ?? 8) * 1.1));
  const cells: PdfCell[] = [];

  for (const item of ordered) {
    const text = item.text.trim();
    if (!text) continue;
    const right = item.x + Math.max(item.width, 0);
    const current = cells[cells.length - 1];
    if (current && item.x - current.right <= gapLimit) {
      current.text = `${current.text} ${text}`.replace(/\s+/g, " ").trim();
      current.right = Math.max(current.right, right);
    } else {
      cells.push({ text, x: item.x, right });
    }
  }

  return cells;
}

function isExcludedHeader(value: string) {
  return excludedSubjectHeaders.has(normalizeText(value));
}

function findHeader(line: PdfLine): PdfHeader | null {
  const cells = makeCells(line);
  const columns = cells.map((cell) => recognizeColumn(cell.text));
  const hasIdentity = columns.some((column) => column === "nisn" || column === "nis" || column === "name");
  if (!hasIdentity) return null;

  const subjectIndex = columns.indexOf("subject");
  const scoreIndex = columns.indexOf("score");
  if (subjectIndex >= 0 && scoreIndex >= 0) {
    return { cells, columns, subjectIndexes: [], mode: "long" };
  }

  const firstIdentityIndex = columns.findIndex((column) => column === "nisn" || column === "nis" || column === "name");
  const subjectIndexes = cells
    .map((cell, index) => ({ cell, index }))
    .filter(({ cell, index }) => index > firstIdentityIndex
      && columns[index] === "other"
      && !isExcludedHeader(cell.text))
    .map(({ index }) => index);
  return subjectIndexes.length ? { cells, columns, subjectIndexes, mode: "wide" } : null;
}

function valuesByColumn(line: PdfLine, header: PdfHeader) {
  const values = header.cells.map(() => "");
  const boundaries = header.cells.slice(0, -1).map((cell, index) => (cell.x + header.cells[index + 1].x) / 2);

  for (const item of line.items) {
    let index = 0;
    while (index < boundaries.length && item.x >= boundaries[index]) index += 1;
    values[index] = `${values[index]} ${item.text}`.replace(/\s+/g, " ").trim();
  }

  return values;
}

function parseScore(value: string): number | null {
  const normalized = value.trim().replace(/\s/g, "").replace(/%$/, "").replace(",", ".");
  if (!normalized || normalized === "—" || normalized === "-") return null;
  const match = normalized.match(/^(\d+(?:\.\d+)?)(?:\/100)?$/);
  if (!match) return null;
  const score = Number(match[1]);
  return Number.isFinite(score) && score >= 0 && score <= 100 ? score : null;
}

function studentKey(student: Pick<GraduationPdfStudent, "nisn" | "nis" | "student_name">) {
  return student.nisn.trim()
    ? `nisn:${normalizeText(student.nisn)}`
    : student.nis.trim()
      ? `nis:${normalizeText(student.nis)}`
      : student.student_name.trim()
        ? `name:${normalizeText(student.student_name)}`
        : "";
}

function appendGrade(
  student: GraduationPdfStudent,
  subject: string,
  rawScore: string,
) {
  const cleanedSubject = subject.trim();
  if (!cleanedSubject) return;
  const score = parseScore(rawScore);
  if (score === null) {
    student.errors.push(`Nilai untuk ${cleanedSubject} tidak terbaca sebagai angka 0–100.`);
    return;
  }

  const duplicate = student.grades.some((grade) => normalizeText(grade.subject) === normalizeText(cleanedSubject));
  if (duplicate) {
    student.errors.push(`Mata pelajaran ${cleanedSubject} tercantum lebih dari satu kali.`);
    return;
  }
  student.grades.push({ subject: cleanedSubject, score });
}

export function parseGraduationPdfPages(pages: GraduationPdfTextItem[][]) {
  const textItemCount = pages.reduce((count, page) => count + page.filter((item) => item.text.trim()).length, 0);
  const students = new Map<string, GraduationPdfStudent>();
  let activeHeader: PdfHeader | null = null;
  let carriedIdentity: Pick<GraduationPdfStudent, "nisn" | "nis" | "student_name"> = {
    nisn: "",
    nis: "",
    student_name: "",
  };
  let foundTable = false;

  for (const page of pages) {
    const lines = makeLines(page);
    const headerLineIndex = lines.findIndex((line) => findHeader(line));
    if (headerLineIndex >= 0) {
      activeHeader = findHeader(lines[headerLineIndex]);
      foundTable = true;
    }
    if (!activeHeader) continue;

    const firstDataLine = headerLineIndex >= 0 ? headerLineIndex + 1 : 0;
    for (let lineIndex = firstDataLine; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex];
      const repeatedHeader = findHeader(line);
      if (repeatedHeader) {
        activeHeader = repeatedHeader;
        continue;
      }

      const values = valuesByColumn(line, activeHeader);
      const identity = { nisn: "", nis: "", student_name: "" };
      activeHeader.columns.forEach((column, index) => {
        const value = values[index]?.trim() ?? "";
        if (column === "nisn" && value) identity.nisn = value;
        if (column === "nis" && value) identity.nis = value;
        if (column === "name" && value) identity.student_name = value;
      });

      const hasIdentity = Boolean(identity.nisn || identity.nis || identity.student_name);
      const effectiveIdentity = hasIdentity
        ? {
          nisn: identity.nisn || carriedIdentity.nisn,
          nis: identity.nis || carriedIdentity.nis,
          student_name: identity.student_name || carriedIdentity.student_name,
        }
        : activeHeader.mode === "long" ? carriedIdentity : identity;

      if (hasIdentity) carriedIdentity = effectiveIdentity;
      const key = studentKey(effectiveIdentity);
      if (!key) continue;

      if (activeHeader.mode === "long") {
        const subjectIndex = activeHeader.columns.indexOf("subject");
        const scoreIndex = activeHeader.columns.indexOf("score");
        const subject = values[subjectIndex]?.trim() ?? "";
        const rawScore = values[scoreIndex]?.trim() ?? "";
        if (!subject && !rawScore) continue;
        const student = students.get(key) ?? { ...effectiveIdentity, grades: [], errors: [] };
        if (!subject) student.errors.push("Nama mata pelajaran tidak terbaca.");
        else appendGrade(student, subject, rawScore);
        students.set(key, student);
        continue;
      }

      const student = students.get(key) ?? { ...effectiveIdentity, grades: [], errors: [] };
      for (const subjectIndex of activeHeader.subjectIndexes) {
        const rawScore = values[subjectIndex]?.trim() ?? "";
        if (rawScore) appendGrade(student, activeHeader.cells[subjectIndex].text, rawScore);
      }
      if (!student.grades.length && !student.errors.length) continue;
      students.set(key, student);
    }
  }

  return {
    textItemCount,
    foundTable,
    students: [...students.values()],
  };
}
