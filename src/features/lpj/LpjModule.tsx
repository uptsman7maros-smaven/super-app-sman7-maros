import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, Eye, Printer, Plus, RefreshCw, Save, Trash2, Upload, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useSchoolContext } from "../../context/useSchoolContext";
import { getSchoolLetterhead, type SchoolSettings } from "../../services/masterDataService";
import "./LpjModule.css";

type LpjUser = { id: string; role: string; full_name: string; username: string };

type AccountCode = {
  id?: string;
  code: string;
  description: string;
  component_code?: string;
  component_name?: string;
  sub_activity_code?: string;
  sub_activity_name?: string;
  snp?: string;
  source_name?: string | null;
};
type RkasItem = {
  id?: string;
  activity_name: string;
  sub_activity_name: string;
  component_code?: string;
  sub_activity_code?: string;
  program_code?: string;
  account_code: string;
  item_description: string;
  quantity: number;
  unit_name: string;
  unit_price: number;
  budget_amount: number;
  source_name?: string | null;
  kode_utama?: string;
  kegiatan_utama?: string;
  kode_sub?: string;
  sub_kegiatan?: string;
  kode_rekening?: string;
  kegiatan?: string;
  uraian?: string;
  anggaran?: number;
  volume?: number;
  satuan?: string;
  tarif_harga?: number;
  jumlah_total?: number;
};
type RkasSyncStatus = RkasItem & {
  sync_status: "Tersinkron" | "Belum Cocok";
};
const LPJ_PACKAGE_DOCUMENT_CODES = [
  "NP",
  "FTB",
  "PB",
  "PB_LAMP",
  "BAST",
  "BAST_LAMP",
  "PDB",
  "PDB_LAMP",
] as const;
type Vendor = { id?: string; name: string; tagline: string; address: string; phone: string; responsible_name: string; logo_url: string; is_active?: boolean };
type Official = { id?: string; official_role: string; full_name: string; nip: string; position: string; is_active?: boolean };
type Template = { id?: string; code: string; name: string; orientation: "portrait" | "landscape"; html_content: string; number_pattern: string; is_active: boolean; is_builtin?: boolean; letterhead_id?: string | null; letterhead_mode?: LetterheadMode };
type Letterhead = { id: string; name: string; image_url: string; storage_path: string; scope: string | null };
type LetterheadMode = "none" | "school_official" | "uploaded";
type PackageItem = { id?: string; item_description: string; quantity: number; unit_name: string; unit_price: number; line_total?: number; keterangan: string };
type LpjPackage = {
  id: string;
  year_number: number;
  fund_stage: string;
  activity_name: string;
  sub_activity_name: string;
  account_code: string;
  vendor_id: string;
  package_title: string;
  note_order_date: string;
  invoice_date: string;
  inspection_date: string;
  reception_date: string;
  distribution_date: string;
  sequence_number: number;
  np_number: string;
  ftb_number: string;
  pb_number: string;
  bast_number: string;
  pdb_number: string;
  kwt_number: string;
  rc_number: string;
  total_amount: number;
  ppn_enabled: boolean;
  ppn_rate: number;
  ppn_amount: number;
  pph_enabled: boolean;
  pph_rate: number;
  pph_amount: number;
  officials_snapshot: Record<string, unknown>;
  vendor_snapshot: Record<string, unknown>;
  letterhead_overrides?: Record<string, string>;
};

const EMPTY_ITEM: PackageItem = { item_description: "", quantity: 1, unit_name: "buah", unit_price: 0, keterangan: "" };
const SCHOOL_OFFICIAL_LETTERHEAD = "__school_official__";
const DEFAULT_SCHOOL_LETTERHEAD_ADDRESS = "Jalan Topoing Kelurahan Sabila Kecamatan Mallawa Kabupaten Maros Email:sman7mallawa@gmail.com KP. 90560";

function rupiah(value: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 2 }).format(value || 0);
}

type PdfTextItem = {
  str: string;
  transform: number[];
  fontName?: string;
};

type PdfTextLine = {
  y: number;
  items: PdfTextItem[];
};

type PdfTextPage = PdfTextLine[] & {
  horizontalRowBounds?: Array<{ topY: number; bottomY: number }>;
};

function pdfTextLines(items: readonly unknown[]): PdfTextLine[] {
  const textItems = items.filter((item): item is PdfTextItem =>
    typeof item === "object"
    && item !== null
    && "str" in item
    && "transform" in item
    && typeof (item as { str?: unknown }).str === "string"
    && Array.isArray((item as { transform?: unknown }).transform)
  );

  const sorted = [...textItems].sort((a, b) => {
    const yDiff = (b.transform[5] ?? 0) - (a.transform[5] ?? 0);
    if (Math.abs(yDiff) > 1) return yDiff;
    return (a.transform[4] ?? 0) - (b.transform[4] ?? 0);
  });
  const lines: PdfTextLine[] = [];
  for (const item of sorted) {
    const y = item.transform[5] ?? 0;
    let line = lines.find(candidate => Math.abs(candidate.y - y) <= 2.5);
    if (!line) {
      line = { y, items: [] };
      lines.push(line);
    }
    line.items.push(item);
  }
  return lines
    .map(line => ({
      y: line.y,
      items: [...line.items].sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0)),
    }))
    .sort((a, b) => b.y - a.y);
}

function normalizedPdfText(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function schoolOfficialLetterheadHtml(settings: SchoolSettings | null, provinceLogoUrl: string, schoolLogoUrl: string): string {
  const rawSchoolName = settings?.school_name?.trim().replace(/\s+/g, " ").toLocaleUpperCase("id-ID") || "";
  const schoolName = /^SMAN\s*7\s+MAROS$/.test(rawSchoolName) || /^SMA NEGERI\s*7\s+MAROS$/.test(rawSchoolName)
    ? "UPT SMA NEGERI 7 MAROS"
    : rawSchoolName || "UPT SMA NEGERI 7 MAROS";
  const schoolAddress = settings?.school_address?.trim() || DEFAULT_SCHOOL_LETTERHEAD_ADDRESS;
  return `<table class="lpj-official-letterhead"><tbody><tr><td class="lpj-official-letterhead-logo"><img src="${escapeHtml(provinceLogoUrl)}" alt="Logo Pemerintah Provinsi Sulawesi Selatan"></td><td class="lpj-official-letterhead-text"><div class="lpj-official-government">PEMERINTAH PROVINSI SULAWESI SELATAN</div><div class="lpj-official-department">DINAS PENDIDIKAN</div><div class="lpj-official-school">${escapeHtml(schoolName)}</div><div class="lpj-official-address">${escapeHtml(schoolAddress)}</div></td><td class="lpj-official-letterhead-logo"><img src="${escapeHtml(schoolLogoUrl)}" alt="Logo Sekolah"></td></tr></tbody></table><div class="lpj-official-letterhead-rule"></div>`;
}

function templateLetterheadSelection(template: Template): string | null {
  if (template.letterhead_mode === "school_official") return SCHOOL_OFFICIAL_LETTERHEAD;
  if (template.letterhead_mode === "none") return null;
  return template.letterhead_id ?? null;
}

function letterheadMarkup(
  selection: string | null,
  letterheads: Letterhead[],
  settings: SchoolSettings | null,
  options: { insideSlot?: boolean; kuitansiSlot?: boolean } = {},
): string {
  if (selection === SCHOOL_OFFICIAL_LETTERHEAD) {
    const provinceLogoUrl = settings?.province_logo_url?.trim() || "/logo-provinsi-sulsel.svg";
    const schoolLogoUrl = settings?.logo_url?.trim() || "/logo-sekolah.png";
    const markup = schoolOfficialLetterheadHtml(settings, provinceLogoUrl, schoolLogoUrl);
    return options.kuitansiSlot
      ? markup.replace(/<div class="lpj-official-letterhead-rule"><\/div>/, "")
      : markup;
  }
  const letterhead = letterheads.find(item => item.id === selection);
  if (!letterhead) return "";
  return options.insideSlot
    ? `<img class="lpj-letterhead-image" src="${escapeHtml(letterhead.image_url)}" alt="${escapeHtml(letterhead.name)}" style="width:100%;height:auto;max-height:40mm;object-fit:contain;display:block;margin:0 auto;border:none;background:transparent;mix-blend-mode:multiply">`
    : letterheadImageHtml(letterhead);
}

function isItalicPdfItem(item: PdfTextItem): boolean {
  const fontName = (item.fontName ?? "").toLocaleLowerCase("id-ID");
  const skew = item.transform[2] ?? 0;
  return /italic|oblique/.test(fontName) || Math.abs(skew) > 0.001;
}

function textItemsInColumn(line: PdfTextLine, minX: number, maxX: number): string {
  return normalizedPdfText(line.items
    .filter(item => {
      const x = item.transform[4] ?? 0;
      return x >= minX && x < maxX;
    })
    .map(item => item.str)
    .join(" "));
}

function indonesianPdfNumber(value: string): number {
  const normalized = normalizedPdfText(value).replace(/[^\d.,]/g, "");
  if (!normalized) return 0;
  if (/[,]/.test(normalized)) {
    const [whole, decimal] = normalized.split(",");
    return Number(`${whole.replace(/[.\s]/g, "")}.${decimal.replace(/\D/g, "")}`) || 0;
  }
  return Number(normalized.replace(/\./g, "").replace(/\D/g, "")) || 0;
}

function isRepeatedReferenceHeader(value: string): boolean {
  const text = normalizedPdfText(value).toLocaleUpperCase("id-ID");
  if (/^REFERENSI\s+KODE/i.test(text) || /^HIERARKI\s*:/.test(text)) return true;
  if (/KODE\s+KOMPONEN|KOMPONEN\s+BARU|KODE\s+SUB\s+KEGIATAN|SUB\s+KEGIATAN\s*\(?.*URAIAN/i.test(text)) return true;
  if (/^SNP$/i.test(text)) return true;
  if (/ARKAS\s+BOS\s+2026/i.test(text) || /HALAMAN\s+\d+\s+DARI\s+\d+/i.test(text)) return true;
  return /\bTOTAL\b/i.test(text) && /\b2026\b/.test(text);
}

function parseReferencePdfLines(pages: PdfTextLine[][], sourceName: string): AccountCode[] {
  const records: AccountCode[] = [];
  const seen = new Set<string>();

  for (const lines of pages) {
    const header = lines.find(line =>
      line.items.some(item => /KODE\s+KOMPONEN/i.test(normalizedPdfText(item.str)))
      && line.items.some(item => /SUB\s+KEGIATAN/i.test(normalizedPdfText(item.str)))
    );
    const headerItems = header?.items ?? [];
    const componentHeader = headerItems.find(item => /KODE\s+KOMPONEN/i.test(normalizedPdfText(item.str)));
    const componentNameHeader = headerItems.find(item => /KOMPONEN\s+BARU/i.test(normalizedPdfText(item.str)));
    const subCodeHeader = headerItems.find(item => /KODE\s+SUB\s+KEGIATAN/i.test(normalizedPdfText(item.str)));
    const subNameHeader = headerItems.find(item => /SUB\s+KEGIATAN/i.test(normalizedPdfText(item.str)) && !/KODE/i.test(normalizedPdfText(item.str)));
    const snpHeader = headerItems.find(item => /^SNP$/i.test(normalizedPdfText(item.str)));

    const componentCodeX = componentHeader ? (componentHeader.transform[4] ?? 46) : 46;
    const componentNameX = componentNameHeader ? (componentNameHeader.transform[4] ?? 128) : 128;
    const subCodeX = subCodeHeader ? (subCodeHeader.transform[4] ?? 350) : 350;
    const subNameX = subNameHeader ? (subNameHeader.transform[4] ?? 444) : 444;
    const snpX = snpHeader ? (snpHeader.transform[4] ?? 766) : 766;

    for (const line of lines) {
      const fullText = normalizedPdfText(line.items.map(item => item.str).join(" "));
      if (!fullText || isRepeatedReferenceHeader(fullText)) continue;

      const componentCode = textItemsInColumn(line, componentCodeX - 18, componentNameX - 8);
      const componentName = textItemsInColumn(line, componentNameX - 8, subCodeX - 8);
      const subCode = textItemsInColumn(line, subCodeX - 18, subNameX - 8);
      const subName = textItemsInColumn(line, subNameX - 8, snpX - 8);
      const snp = textItemsInColumn(line, snpX - 8, Number.POSITIVE_INFINITY);

      const componentMatch = componentCode.match(/\b\d{2}\.\d{2}\b/)?.[0]
        ?? fullText.match(/\b(\d{2}\.\d{2})\s+\D/i)?.[1]
        ?? "";
      const subMatch = subCode.match(/\b\d{2}\.\d{2}\.\d{2}\b/)?.[0]
        ?? fullText.match(/\b\d{2}\.\d{2}\.(\d{2})\b/)?.[0]
        ?? "";
      if (!/^\d{2}\.\d{2}$/.test(componentMatch) || !/^\d{2}\.\d{2}\.\d{2}$/.test(subMatch)) continue;

      const exactComponentName = componentName.match(/\d{2}\.\d{2}/) ? "" : componentName;
      const exactSubName = subName.match(/\d{2}\.\d{2}\.\d{2}/) ? "" : subName;
      const snpValue = snp && !/^\d{2}\.\d{2}/.test(snp) ? snp : "";
      const key = `${componentMatch}|${subMatch}`;
      if (seen.has(key)) continue;
      seen.add(key);
      records.push({
        code: subMatch,
        description: exactSubName || exactComponentName,
        component_code: componentMatch,
        component_name: exactComponentName,
        sub_activity_code: subMatch,
        sub_activity_name: exactSubName,
        snp: snpValue,
        source_name: sourceName,
      });
    }

    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      const subCode = textItemsInColumn(line, subCodeX - 18, subNameX - 8).match(/\b\d{2}\.\d{2}\.\d{2}\b/)?.[0] ?? "";
      if (!subCode) continue;
      const componentCode = textItemsInColumn(line, componentCodeX - 18, componentNameX - 8).match(/\b\d{2}\.\d{2}\b/)?.[0] ?? "";
      if (!/^\d{2}\.\d{2}$/.test(componentCode)) continue;
      const record = records.find(row => row.component_code === componentCode && row.sub_activity_code === subCode);
      if (!record) continue;

      const componentParts: Array<{ y: number; text: string }> = record.component_name
        ? [{ y: line.y, text: record.component_name }]
        : [];
      const subParts: Array<{ y: number; text: string }> = record.sub_activity_name
        ? [{ y: line.y, text: record.sub_activity_name }]
        : [];
      for (let neighborIndex = Math.max(0, index - 4); neighborIndex <= Math.min(lines.length - 1, index + 4); neighborIndex++) {
        const neighbor = lines[neighborIndex];
        if (Math.abs(neighbor.y - line.y) > 18) continue;
        const neighborSubCode = textItemsInColumn(neighbor, subCodeX - 18, subNameX - 8).match(/\b\d{2}\.\d{2}\.\d{2}\b/)?.[0] ?? "";
        if (neighborSubCode && neighborSubCode !== subCode) continue;
        const componentText = textItemsInColumn(neighbor, componentNameX - 8, subCodeX - 8);
        const subText = textItemsInColumn(neighbor, subNameX - 8, snpX - 8);
        if (componentText && !componentText.match(/\d{2}\.\d{2}/)) {
          componentParts.push({ y: neighbor.y, text: componentText });
        }
        if (subText && !subText.match(/\d{2}\.\d{2}\.\d{2}/)) {
          subParts.push({ y: neighbor.y, text: subText });
        }
      }
      record.component_name = [...new Map(componentParts
        .filter(part => part.text)
        .sort((a, b) => b.y - a.y)
        .map(part => [part.text, part] as const)).values()]
        .map(part => part.text).join(" ");
      record.sub_activity_name = [...new Map(subParts
        .filter(part => part.text)
        .sort((a, b) => b.y - a.y)
        .map(part => [part.text, part] as const)).values()]
        .map(part => part.text).join(" ");
    }
  }

  return records.filter(row =>
    /^\d{2}\.\d{2}$/.test(row.component_code ?? "")
    && /^\d{2}\.\d{2}\.\d{2}$/.test(row.sub_activity_code ?? "")
  );
}

function parseAccountCodeLineLines(pages: PdfTextLine[][], sourceName: string): AccountCode[] {
  const records: AccountCode[] = [];
  const seen = new Set<string>();
  for (const lines of pages) {
    for (const line of lines) {
      const fullText = normalizedPdfText(line.items.map(item => item.str).join(" "));
      if (!fullText || isRepeatedReferenceHeader(fullText) || !/\d/.test(fullText)) continue;
      const match = fullText.match(/\b\d+(?:\.\d+){5}\b/);
      if (!match) continue;
      const code = match[0];
      if (seen.has(code)) continue;
      seen.add(code);
      const description = normalizedPdfText(fullText.replace(code, "").replace(/\b2026\b/g, "").trim());
      if (!description) continue;
      records.push({
        code,
        description,
        sub_activity_code: code,
        sub_activity_name: description,
        source_name: sourceName,
      });
    }
  }
  return records;
}

function parseAnnualRkasPdfLines(pages: PdfTextLine[][], sourceName: string): RkasItem[] {
  const records: RkasItem[] = [];
  const seen = new Set<string>();
  for (const lines of pages) {
    const headerText = lines
      .filter(line => line.y >= 511)
      .flatMap(line => line.items.map(item => normalizedPdfText(item.str)))
      .join(" ");
    const isStructured =
      /Kode Utama/i.test(headerText)
      && /Kegiatan Utama/i.test(headerText)
      && /Kode Sub/i.test(headerText)
      && /Sub Kegiatan/i.test(headerText)
      && /Kode Rekening/i.test(headerText)
      && /Kegiatan\s*\(Miring\)|Kegiatan/i.test(headerText)
      && /Uraian Barang\s*\/\s*Jasa/i.test(headerText)
      && /Anggaran\s*\(Rp\)/i.test(headerText);
    if (!isStructured) continue;

    const bounds: Record<string, [number, number]> = {
      kode_utama: [20, 66],
      kegiatan_utama: [66, 174],
      kode_sub: [174, 220],
      sub_kegiatan: [220, 352],
      kode_rekening: [352, 432],
      kegiatan: [432, 556],
      uraian: [556, 751.89],
      anggaran: [751.89, 822],
    };
    const allItems = lines
      .flatMap(line => line.items)
      .filter(item => {
        const y = item.transform[5] ?? 0;
        const x = item.transform[4] ?? 0;
        return y < 511.28 && y > 22 && x >= 20 && x <= 822;
      });
    const anchors = allItems
      .filter(item => {
        const x = item.transform[4] ?? 0;
        const y = item.transform[5] ?? 0;
        return x >= 20 && x < 75 && y > 22 && /^\d{2}\.\d{2}$/.test(normalizedPdfText(item.str));
      })
      .sort((a, b) => (b.transform[5] ?? 0) - (a.transform[5] ?? 0));

    const uniqueAnchors: PdfTextItem[] = [];
    for (const anchor of anchors) {
      const y = anchor.transform[5] ?? 0;
      if (!uniqueAnchors.some(item => Math.abs((item.transform[5] ?? 0) - y) < 3)) {
        uniqueAnchors.push(anchor);
      }
    }

    for (let index = 0; index < uniqueAnchors.length; index++) {
      const anchor = uniqueAnchors[index];
      const anchorY = anchor.transform[5] ?? 0;
      const horizontalRowBounds = (lines as PdfTextPage).horizontalRowBounds ?? [];
      const matchingBounds = horizontalRowBounds.filter(bound =>
        bound.bottomY <= anchorY && anchorY <= bound.topY
      );
      const borderTop = matchingBounds
        .map(bound => bound.topY)
        .filter(top => top >= anchorY)
        .sort((a, b) => a - b)[0];
      const borderBottom = matchingBounds
        .map(bound => bound.bottomY)
        .filter(bottom => bottom <= anchorY)
        .sort((a, b) => b - a)[0];
      const topY = borderTop
        ?? (index === 0 ? 511.28 : ((uniqueAnchors[index - 1].transform[5] ?? 0) + anchorY) / 2);
      const bottomY = borderBottom
        ?? (index === uniqueAnchors.length - 1
          ? 22
          : (anchorY + (uniqueAnchors[index + 1].transform[5] ?? 0)) / 2);

      const columnText = (range: [number, number]) => normalizedPdfText(allItems
        .filter(item => {
          const x = item.transform[4] ?? 0;
          const y = item.transform[5] ?? 0;
          return x >= range[0] && x < range[1] && bottomY <= y && y < topY;
        })
        .sort((a, b) => {
          const yDiff = (b.transform[5] ?? 0) - (a.transform[5] ?? 0);
          if (Math.abs(yDiff) > 0.5) return yDiff;
          return (a.transform[4] ?? 0) - (b.transform[4] ?? 0);
        })
        .map(item => item.str)
        .join(" "));

      const kodeUtama = columnText(bounds.kode_utama).match(/^\d{2}\.\d{2}$/)?.[0] ?? "";
      const kegiatanUtama = columnText(bounds.kegiatan_utama);
      const kodeSub = columnText(bounds.kode_sub).match(/\d{2}(?:\.\d{2})+/)?.[0] ?? "";
      const subKegiatan = columnText(bounds.sub_kegiatan);
      const kodeRekening = columnText(bounds.kode_rekening).match(/\d+(?:\.\d+)+/)?.[0] ?? "";
      const kegiatan = columnText(bounds.kegiatan);
      const uraianFull = columnText(bounds.uraian);
      const uraian = uraianFull;
      const anggaranText = columnText(bounds.anggaran);
      const anggaranToken = anggaranText.match(/\d{1,3}(?:\.\d{3})*(?:,\d+)?|\d+/)?.[0] ?? "";
      const anggaran = indonesianPdfNumber(anggaranToken);

      if (!/^\d{2}\.\d{2}$/.test(kodeUtama)
        || !/^\d{2}\.\d{2}\.\d{2}$/.test(kodeSub)
        || !/^\d+(?:\.\d+)+$/.test(kodeRekening)
        || anggaran <= 0
      ) continue;

      const key = `${kodeUtama}|${kodeSub}|${kodeRekening}|${uraian}|${anggaran}`;
      if (seen.has(key)) continue;
      seen.add(key);
      records.push({
        kode_utama: kodeUtama,
        kegiatan_utama: kegiatanUtama,
        kode_sub: kodeSub,
        sub_kegiatan: subKegiatan,
        kode_rekening: kodeRekening,
        kegiatan,
        uraian,
        anggaran,
        activity_name: kegiatan,
        sub_activity_name: subKegiatan,
        component_code: kodeUtama,
        sub_activity_code: kodeSub,
        program_code: kodeSub,
        account_code: kodeRekening,
        item_description: uraian,
        quantity: 1,
        unit_name: "",
        unit_price: anggaran,
        budget_amount: anggaran,
        source_name: sourceName,
      });
    }
  }

  return records.filter(row =>
    /^\d+(?:\.\d+)+$/.test(row.account_code)
    && row.item_description
  );
}

function normalizeRkasText(value: string): string {
  return normalizedPdfText(value)
    .toLocaleLowerCase("id-ID")
    .replace(/^\d{3,}\.\s*/, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function rkasTextSimilarity(a: string, b: string): number {
  const left = normalizeRkasText(a);
  const right = normalizeRkasText(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (left.includes(right) || right.includes(left)) return 0.92;
  const leftWords = new Set(left.split(" ").filter(word => word.length > 2));
  const rightWords = new Set(right.split(" ").filter(word => word.length > 2));
  if (!leftWords.size || !rightWords.size) return 0;
  let matches = 0;
  for (const word of leftWords) if (rightWords.has(word)) matches++;
  return matches / Math.max(leftWords.size, rightWords.size);
}

function parseRkasPdfLines(pages: PdfTextLine[][], sourceName: string): RkasItem[] {
  const records: RkasItem[] = [];
  let activityName = "";
  let componentCode = "";
  let subActivityCode = "";
  let subActivityName = "";
  const seen = new Set<string>();

  for (const lines of pages) {
    for (const line of lines) {
      const fullText = normalizedPdfText(line.items.map(item => item.str).join(" "));
      if (
        !fullText
        || /^RINCIAN\s+KERTAS\s+KERJA/i.test(fullText)
        || /^TAHUN\s+ANGGARAN/i.test(fullText)
        || /^A\.\s+PENERIMAAN/i.test(fullText)
        || /^B\.\s+BELANJA/i.test(fullText)
        || /^TOTAL\s+PENERIMAAN/i.test(fullText)
        || /^HALAMAN\s+\d+\s+DARI\s+\d+/i.test(fullText)
        || /KERTAS\s+KERJA\s+PERBULAN\s+-\s+NPSN/i.test(fullText)
      ) continue;

      const rowNumber = textItemsInColumn(line, 38, 68).match(/^(\d+)\.?$/)?.[1] ?? "";
      const accountCode = textItemsInColumn(line, 68, 163).match(/\b\d+(?:\.\d+){4,}\b/)?.[0]
        ?? fullText.match(/\b\d+(?:\.\d+){5}\b/)?.[0]
        ?? "";

      const programText = line.items
        .filter(item => (item.transform[4] ?? 0) >= 163 && (item.transform[4] ?? 0) < 214)
        .sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0))
        .map(item => normalizedPdfText(item.str))
        .filter(Boolean)
        .map(value => value.match(/\d{2}/)?.[0])
        .filter((value): value is string => Boolean(value));
      const programCode = programText.join(".");

      const hierarchyText = textItemsInColumn(line, 214, 570);
      const italicText = normalizedPdfText(line.items
        .filter(isItalicPdfItem)
        .filter(item => (item.transform[4] ?? 0) >= 214)
        .map(item => item.str)
        .join(" "));

      const componentMatch = hierarchyText.match(/^\d{2}\.\d{2}$/)
        ? hierarchyText
        : fullText.match(/\b(\d{2}\.\d{2})\b/)?.[1] ?? "";
      const subMatch = hierarchyText.match(/\b\d{2}\.\d{2}\.\d{2}\b/)?.[0]
        ?? fullText.match(/\b\d{2}\.\d{2}\.\d{2}\b/)?.[0]
        ?? "";

      if (!rowNumber && !accountCode) {
        if (/^(Standar|Pelaksanaan|Pengembangan|Kegiatan|Sub\s*Kegiatan)\b/i.test(hierarchyText)) {
          subActivityName = hierarchyText;
        }
        if (/^(Standar)\b/i.test(hierarchyText)) {
          activityName = hierarchyText;
          subActivityName = hierarchyText;
        } else if (/^Pelaksanaan\b/i.test(hierarchyText)) {
          subActivityName = hierarchyText;
        } else if (/^Pengembangan|^Kegiatan\b/i.test(hierarchyText)) {
          activityName = hierarchyText;
        }
        if (italicText && !accountCode) activityName = italicText;
        if (/^\d{2}\.\d{2}$/.test(componentMatch)) componentCode = componentMatch;
        if (/^\d{2}(?:\.\d{2}){1,2}$/.test(programCode)) {
          const parts = programCode.split(".");
          if (parts.length >= 2) componentCode = `${parts[0]}.${parts[1]}`;
          if (parts.length >= 3) subActivityCode = `${parts[0]}.${parts[1]}.${parts[2]}`;
        }
        if (/^\d{2}\.\d{2}\.\d{2}$/.test(subMatch)) {
          subActivityCode = subMatch;
          subActivityName = normalizedPdfText(hierarchyText.replace(subMatch, "").trim());
        }
        if (/^\d{2}\.\d{2}\.\d{2}/.test(hierarchyText) && !subMatch) {
          subActivityCode = hierarchyText.match(/^\d{2}\.\d{2}\.\d{2}/)?.[0] ?? subActivityCode;
        }
        continue;
      }

      if (!rowNumber || !accountCode) continue;
      const itemDescription = textItemsInColumn(line, 214, 570);
      if (!itemDescription || isRepeatedReferenceHeader(itemDescription) || /^TOTAL\b/i.test(itemDescription)) continue;

      const volume = textItemsInColumn(line, 570, 628);
      const unitColumn = textItemsInColumn(line, 628, 692);
      const unitPrice = textItemsInColumn(line, 692, 812);
      const totalText = textItemsInColumn(line, 812, Number.POSITIVE_INFINITY);
      const quantityMatch = volume.match(/^([\d.,]+)/)?.[1] ?? "";
      const quantity = indonesianPdfNumber(quantityMatch);
      const unitName = unitColumn || normalizedPdfText(volume.replace(quantityMatch, "").replace(/^[\s.-]+/, ""));
      const unitPriceValue = indonesianPdfNumber(unitPrice);
      const totalValue = indonesianPdfNumber(totalText);

      const normalizedProgramCode = /^\d{2}\.\d{2}\.\d{2}$/.test(programCode)
        ? programCode
        : /^\d{2}(?:\.\d{2}){1,2}$/.test(programCode)
          ? programCode
          : programCode;
      const key = `${normalizedProgramCode}|${accountCode}|${itemDescription}|${quantity}|${unitPriceValue}|${totalValue}`;
      if (seen.has(key)) continue;
      seen.add(key);
      records.push({
        activity_name: activityName,
        sub_activity_name: subActivityName,
        component_code: componentCode,
        sub_activity_code: subActivityCode,
        program_code: normalizedProgramCode,
        account_code: accountCode,
        item_description: itemDescription,
        quantity: quantity || 1,
        unit_name: unitName,
        unit_price: unitPriceValue,
        budget_amount: totalValue,
        source_name: sourceName,
      });
    }
  }

  return records.filter(row =>
    row.item_description
    && /^\d+(?:\.\d+){4,}$/.test(row.account_code)
  );
}

function terbilang(value: number): string {
  const angka = ["", "Satu", "Dua", "Tiga", "Empat", "Lima", "Enam", "Tujuh", "Delapan", "Sembilan", "Sepuluh", "Sebelas"];
  const n = Math.floor(Math.abs(value));
  if (!n) return "Nol Rupiah";
  const convert = (x: number): string => {
    if (x < 12) return angka[x];
    if (x < 20) return `${convert(x - 10)} Belas`;
    if (x < 100) return `${convert(Math.floor(x / 10))} Puluh${x % 10 ? " " + convert(x % 10) : ""}`;
    if (x < 200) return `Seratus${x - 100 ? " " + convert(x - 100) : ""}`;
    if (x < 1000) return `${convert(Math.floor(x / 100))} Ratus${x % 100 ? " " + convert(x % 100) : ""}`;
    if (x < 2_000_000) return x < 1_000_000
      ? `${convert(Math.floor(x / 1000))} Ribu${x % 1000 ? " " + convert(x % 1000) : ""}`
      : `${convert(Math.floor(x / 1_000_000))} Juta${x % 1_000_000 ? " " + convert(x % 1_000_000) : ""}`;
    if (x < 1_000_000_000) return `${convert(Math.floor(x / 1_000_000))} Juta${x % 1_000_000 ? " " + convert(x % 1_000_000) : ""}`;
    if (x < 1_000_000_000_000) return `${convert(Math.floor(x / 1_000_000_000))} Miliar${x % 1_000_000_000 ? " " + convert(x % 1_000_000_000) : ""}`;
    return `${convert(Math.floor(x / 1_000_000_000_000))} Triliun${x % 1_000_000_000_000 ? " " + convert(x % 1_000_000_000_000) : ""}`;
  };
  return `${convert(n)} Rupiah`;
}

function tanggalHuruf(value: string): string {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  const hari = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"][date.getDay()];
  const bulan = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"][date.getMonth()];
  const angka = ["", "Satu", "Dua", "Tiga", "Empat", "Lima", "Enam", "Tujuh", "Delapan", "Sembilan"];
  const twoDigits = (n: number): string => {
    if (n < 10) return angka[n];
    if (n === 10) return "Sepuluh";
    if (n === 11) return "Sebelas";
    if (n < 20) return `${angka[n - 10]} Belas`;
    return `${angka[Math.floor(n / 10)]} Puluh${n % 10 ? " " + angka[n % 10] : ""}`;
  };
  const year = String(date.getFullYear()).split("").map(n => angka[Number(n)] || "Nol").join(" ");
  return `Pada hari ${hari} Tanggal ${twoDigits(date.getDate())} Bulan ${bulan} Tahun ${year}`;
}

function formatTanggalNota(value: string): string {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(date);
}

const ALLOWED_TAGS = new Set(["a","b","blockquote","br","caption","col","colgroup","div","em","h1","h2","h3","h4","h5","h6","hr","i","li","ol","p","s","span","strong","sub","sup","table","tbody","thead","tfoot","tr","td","th","ul","img"]);
const ALLOWED_STYLES = new Set(["text-align","font-size","font-weight","font-family","line-height","margin","margin-top","margin-right","margin-bottom","margin-left","padding","padding-top","padding-right","padding-bottom","padding-left","width","height","min-height","max-width","max-height","object-fit","border","border-collapse","border-spacing","border-width","border-style","border-color","border-top","border-right","border-bottom","border-left","background","background-color","color","display","vertical-align","mix-blend-mode","page-break-before","page-break-after","break-before","break-after"]);

function sanitizeHtml(value: string): string {
  if (typeof DOMParser === "undefined") return "";
  const parsed = new DOMParser().parseFromString(value, "text/html");
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? "";
      return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }
    if (!(node instanceof Element)) return "";
    const tag = node.tagName.toLowerCase();
    if (["script","style","iframe","object","embed","form","input","button","svg"].includes(tag)) return "";
    const children = [...node.childNodes].map(walk).join("");
    if (!ALLOWED_TAGS.has(tag)) return children;
    const attrs: string[] = [];
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      const content = attr.value.trim();
      if (name === "style") {
        const styles = content.split(";").map(rule => {
          const separator = rule.indexOf(":");
          if (separator < 0) return "";
          const property = rule.slice(0, separator).trim().toLowerCase();
          const styleValue = rule.slice(separator + 1).trim();
          if (!ALLOWED_STYLES.has(property) || /(?:url\s*\(|expression\s*\(|javascript\s*:|@import|behavior\s*:)/i.test(styleValue)) return "";
          return `${property}:${styleValue}`;
        }).filter(Boolean).join(";");
        if (styles) attrs.push(`style="${styles.replace(/"/g, "&quot;")}"`);
      } else if (["colspan","rowspan","scope","width","height","class","alt"].includes(name)) {
        attrs.push(`${name}="${content.replace(/"/g, "&quot;")}"`);
      } else if (name === "src" && /^(https?:\/\/|\/(?!\/)|data:image\/(?:png|jpeg|gif|webp);base64,)/i.test(content)) {
        attrs.push(`src="${content.replace(/"/g, "&quot;")}"`);
      }
    }
    const attrText = attrs.length ? ` ${attrs.join(" ")}` : "";
    return ["br","hr","img"].includes(tag) ? `<${tag}${attrText}>` : `<${tag}${attrText}>${children}</${tag}>`;
  };
  return [...parsed.body.childNodes].map(walk).join("");
}

function containsTemplateToken(html: string, token: string): boolean {
  return html.includes(token) || sanitizeHtml(html).includes(token);
}

export default function LpjModule({ currentUser, onBack }: { currentUser: LpjUser; onBack?: () => void }) {
  const { schoolSettings } = useSchoolContext();
  const [tab, setTab] = useState<"packages" | "create" | "receipt" | "master" | "templates">("packages");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [packages, setPackages] = useState<LpjPackage[]>([]);
  const [packageItems, setPackageItems] = useState<Record<string, PackageItem[]>>({});
  const [accountCodes, setAccountCodes] = useState<AccountCode[]>([]);
  const [rkasItems, setRkasItems] = useState<RkasItem[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [officials, setOfficials] = useState<Official[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [letterheads, setLetterheads] = useState<Letterhead[]>([]);
  const [letterheadName, setLetterheadName] = useState("");
  const [letterheadScope, setLetterheadScope] = useState("");
  const [letterheadFile, setLetterheadFile] = useState<File | null>(null);
  const [letterheadBusy, setLetterheadBusy] = useState(false);
  const [deleteLetterheadTarget, setDeleteLetterheadTarget] = useState<Letterhead | null>(null);
  const [settings, setSettings] = useState({
    unit_name: "BOSP-SMAN7",
    city_code: "MRS",
    default_ppn_rate: 12,
    default_pph_rate: 0.5,
    number_patterns: {
      NP: "No. {seq}/NP/{unit}/{city}/{stage}/{year}",
      FTB: "NO. {seq}/FTB/{unit}/{city}/{year}",
      PB: "Nomor: {seq}/PB/{unit}/{city}/{year}",
      BAST: "Nomor: {seq}/BAST/{unit}/{city}/{year}",
      PDB: "Nomor: {seq}/PDB/{unit}/{city}/{year}",
      KWT: "No. {seq}/KWT/{unit}/{city}/{year}",
    },
  });
  const [accountPreview, setAccountPreview] = useState<AccountCode[]>([]);
  const [rkasAnnualPreview, setRkasAnnualPreview] = useState<RkasItem[]>([]);
  const [rkasMonthlyPreview, setRkasMonthlyPreview] = useState<RkasItem[]>([]);
  const [previewPackageId, setPreviewPackageId] = useState<string | null>(null);
  const [previewDocumentCode, setPreviewDocumentCode] = useState<string>("ALL");
  const [deletePackageTarget, setDeletePackageTarget] = useState<LpjPackage | null>(null);
  const [deletingPackage, setDeletingPackage] = useState(false);
  const [receiptPackageId, setReceiptPackageId] = useState("");
  const [receiptPurpose, setReceiptPurpose] = useState("");
  const rkasSyncPreview = useMemo<RkasSyncStatus[]>(() => {
    return rkasMonthlyPreview.map(monthly => {
      let bestMatch: RkasItem | null = null;
      let bestSimilarity = 0;
      for (const annual of rkasAnnualPreview) {
        if (
          (annual.sub_activity_code && monthly.sub_activity_code
            && annual.sub_activity_code !== monthly.sub_activity_code)
          || (annual.account_code && monthly.account_code
            && annual.account_code !== monthly.account_code)
        ) continue;
        const similarity = rkasTextSimilarity(annual.item_description, monthly.item_description);
        if (similarity > bestSimilarity) {
          bestSimilarity = similarity;
          bestMatch = annual;
        }
      }
      const match = bestSimilarity >= 0.72 ? bestMatch : null;
      if (!match) return { ...monthly, sync_status: "Belum Cocok" as const };
      return {
        ...monthly,
        activity_name: match.kegiatan || match.activity_name || monthly.activity_name,
        sub_activity_name: match.sub_kegiatan || match.sub_activity_name || monthly.sub_activity_name,
        component_code: match.kode_utama || match.component_code || monthly.component_code,
        sub_activity_code: match.kode_sub || match.sub_activity_code || monthly.sub_activity_code,
        account_code: match.kode_rekening || match.account_code || monthly.account_code,
        budget_amount: monthly.budget_amount || match.anggaran || match.budget_amount,
        sync_status: "Tersinkron" as const,
      };
    });
  }, [rkasAnnualPreview, rkasMonthlyPreview]);

  const [form, setForm] = useState({
    year_number: new Date().getFullYear(),
    fund_stage: "T.I",
    activity_name: "",
    sub_activity_name: "",
    account_code: "",
    vendor_id: "",
    package_title: "",
    note_order_date: "",
    invoice_date: "",
    inspection_date: "",
    reception_date: "",
    distribution_date: "",
    ppn_enabled: true,
    ppn_rate: 12,
    pph_enabled: false,
    pph_rate: 0.5,
  });
  const [items, setItems] = useState<PackageItem[]>([{ ...EMPTY_ITEM }]);
  const [selectedTemplate, setSelectedTemplate] = useState<Template | null>(null);

  const isAdmin = currentUser.role === "super_admin";
  const isAllowed = isAdmin || currentUser.role === "staff_tata_usaha";

  const totalAmount = useMemo(() => items.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unit_price) || 0), 0), [items]);
  const ppnAmount = form.ppn_enabled ? totalAmount * (Number(form.ppn_rate) || 0) / 100 : 0;
  const pphAmount = form.pph_enabled ? totalAmount * (Number(form.pph_rate) || 0) / 100 : 0;

  const reload = useCallback(async () => {
    setLoading(true);
    const [pkgRes, accountRes, rkasRes, vendorRes, officialRes, templateRes, settingsRes, letterheadRes] = await Promise.all([
      supabase.from("lpj_packages").select("*").order("year_number", { ascending: false }).order("sequence_number", { ascending: false }),
      supabase.from("lpj_account_codes").select("*").order("code"),
      supabase.from("lpj_rkas_items").select("*").order("activity_name").order("item_description"),
      supabase.from("lpj_vendors").select("*").order("name"),
      supabase.from("lpj_officials").select("*").order("official_role"),
      supabase.from("lpj_document_templates").select("*").order("code"),
      supabase.from("lpj_settings").select("*").eq("id", 1).maybeSingle(),
      supabase.from("lpj_letterheads").select("*").order("name"),
    ]);
    if (!pkgRes.error) setPackages((pkgRes.data ?? []) as LpjPackage[]);
    if (!accountRes.error) setAccountCodes((accountRes.data ?? []) as AccountCode[]);
    if (!rkasRes.error) setRkasItems((rkasRes.data ?? []) as RkasItem[]);
    if (!vendorRes.error) setVendors((vendorRes.data ?? []) as Vendor[]);
    if (!officialRes.error) setOfficials((officialRes.data ?? []) as Official[]);
    if (!templateRes.error) setTemplates((templateRes.data ?? []) as Template[]);
    if (!settingsRes.error && settingsRes.data) setSettings(settingsRes.data as typeof settings);
    if (letterheadRes.error) {
      setMessage(`Gagal memuat Master Kop Surat LPJ. Pastikan migrasi LPJ kop surat sudah dijalankan: ${letterheadRes.error.message}`);
    } else {
      setLetterheads((letterheadRes.data ?? []) as Letterhead[]);
    }

    const packageIds = (pkgRes.data ?? []).map(row => row.id);
    if (packageIds.length) {
      const itemsRes = await supabase.from("lpj_package_items").select("*").in("package_id", packageIds).order("item_number");
      if (!itemsRes.error) {
        const grouped: Record<string, PackageItem[]> = {};
        for (const row of itemsRes.data ?? []) {
          const packageId = row.package_id as string;
          grouped[packageId] = [...(grouped[packageId] ?? []), row as PackageItem];
        }
        setPackageItems(grouped);
      }
    } else {
      setPackageItems({});
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!isAllowed) return;
    const timer = window.setTimeout(() => { void reload(); }, 0);
    return () => window.clearTimeout(timer);
  }, [isAllowed, reload]);

  const templatePreviewHtml = useMemo(() => {
    if (!selectedTemplate) return "";
    const provinceLogoUrl = schoolSettings?.province_logo_url?.trim() || "/logo-provinsi-sulsel.svg";
    const schoolLogoUrl = schoolSettings?.logo_url?.trim() || "/logo-sekolah.png";
    const headerMarkup = letterheadMarkup(templateLetterheadSelection(selectedTemplate), letterheads, schoolSettings);
    const headerSlotMarkup = letterheadMarkup(templateLetterheadSelection(selectedTemplate), letterheads, schoolSettings, {
      insideSlot: true,
      kuitansiSlot: selectedTemplate.code.toLocaleUpperCase("id-ID") === "KWT",
    });
    const hasKopSuratToken = containsTemplateToken(selectedTemplate.html_content, "{{kop_surat}}");
    let preview = sanitizeHtml(selectedTemplate.html_content);
    preview = preview
      .replaceAll("{{logo_provinsi_url}}", `<img src="${provinceLogoUrl}" alt="Logo Provinsi Sulawesi Selatan" style="width:72px;height:72px;object-fit:contain">`)
      .replaceAll("{{logo_sekolah_url}}", `<img src="${schoolLogoUrl}" alt="Logo SMAN 7 Maros" style="width:72px;height:72px;object-fit:contain">`)
      .replaceAll("{{kop_surat}}", headerSlotMarkup)
      .replaceAll("{{kop_sekolah}}", headerMarkup)
      .replaceAll("{{kop_sekolah_np}}", headerMarkup)
      .replaceAll("{{nama_sekolah}}", schoolSettings?.school_name || "UPT SMA NEGERI 7 MAROS")
      .replaceAll("{{alamat_sekolah}}", schoolSettings?.school_address || "")
      .replaceAll("{{nama_rekanan}}", "Nama Toko / Rekanan")
      .replaceAll("{{alamat_rekanan}}", "Alamat Rekanan")
      .replaceAll("{{hp_rekanan}}", "08xxxxxxxxxx")
      .replaceAll("{{nama_penanggungjawab}}", "Nama Penanggungjawab BOSP")
      .replaceAll("{{jabatan_penanggungjawab}}", "Penanggungjawab BOSP")
      .replaceAll("{{nip_penanggungjawab}}", "NIP. 000000000000000000")
      .replaceAll("{{tanggal_nota}}", "28 September 2026")
      .replaceAll("{{kegiatan}}", "Kegiatan")
      .replaceAll("{{sub_kegiatan}}", "Sub Kegiatan")
      .replaceAll("{{kop_surat}}", headerSlotMarkup);
    const hasHeaderToken = hasKopSuratToken
      || selectedTemplate.html_content.includes("{{kop_sekolah}}")
      || selectedTemplate.html_content.includes("{{kop_sekolah_np}}");
    if (headerMarkup && !hasHeaderToken) {
      preview = `${headerMarkup}${preview}`;
    }
    return sanitizeHtml(preview);
  }, [selectedTemplate, schoolSettings, letterheads]);

  if (!isAllowed) {
    return <div className="lpj-forbidden">Anda tidak memiliki hak akses ke modul Laporan Pertanggung Jawaban.</div>;
  }

  const setOfficialRole = (role: string, official: Partial<Official>) => {
    setOfficials(previous => {
      const found = previous.find(item => item.official_role === role);
      return found
        ? previous.map(item => item.official_role === role ? { ...item, ...official } : item)
        : [...previous, { official_role: role, full_name: "", nip: "", position: "", ...official }];
    });
  };

  const syncPrincipal = async () => {
    if (!isAdmin || !schoolSettings) return;
    const row: Official = { official_role: "kepala_sekolah", full_name: schoolSettings.principal_name ?? "", nip: schoolSettings.principal_nip ?? "", position: "Kepala Sekolah" };
    setOfficialRole("kepala_sekolah", row);
    await supabase.from("lpj_officials").upsert(row, { onConflict: "official_role" });
    setMessage("Kepala Sekolah berhasil disinkronkan dari pengaturan sekolah.");
  };

  const saveOfficials = async () => {
    if (!isAdmin) return;
    const { error } = await supabase.from("lpj_officials").upsert(officials, { onConflict: "official_role" });
    setMessage(error ? `Gagal menyimpan pejabat: ${error.message}` : "Pejabat LPJ berhasil disimpan.");
  };

  const saveVendors = async () => {
    if (!isAdmin) return;
    const { error } = await supabase.from("lpj_vendors").upsert(vendors);
    setMessage(error ? `Gagal menyimpan rekanan: ${error.message}` : "Daftar rekanan berhasil disimpan.");
  };

  const importAccountPdf = async (file: File) => {
    if (!isAdmin) return;
    const pdfjs = await import("pdfjs-dist");
    const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const document = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages: PdfTextLine[][] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(pdfTextLines(content.items));
    }
    let rows = parseReferencePdfLines(pages, file.name);
    if (!rows.length) rows = parseAccountCodeLineLines(pages, file.name);
    setAccountPreview(rows);
  };

  const readPdfPages = async (file: File): Promise<PdfTextLine[][]> => {
    const pdfjs = await import("pdfjs-dist");
    const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const document = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages: PdfTextLine[][] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const textPage = pdfTextLines(content.items) as PdfTextPage;
      try {
        const operatorList = await page.getOperatorList();
        const horizontalRowBounds: Array<{ topY: number; bottomY: number }> = [];
        for (let index = 0; index < operatorList.fnArray.length; index++) {
          if (operatorList.fnArray[index] !== pdfjs.OPS.rectangle) continue;
          const args = operatorList.argsArray[index];
          if (!Array.isArray(args) || args.length < 4) continue;
          const x = Number(args[0]) || 0;
          const y = Number(args[1]) || 0;
          const width = Number(args[2]) || 0;
          const height = Number(args[3]) || 0;
          if (x >= 20 && x <= 40 && width >= 760 && 0 <= height && height <= 3) {
            horizontalRowBounds.push({
              topY: y + height,
              bottomY: y,
            });
          }
        }
        if (horizontalRowBounds.length) {
          textPage.horizontalRowBounds = [...horizontalRowBounds]
            .sort((a, b) => b.topY - a.topY);
        }
      } catch {
        textPage.horizontalRowBounds = [];
      }
      pages.push(textPage);
    }
    return pages;
  };

  const importAnnualRkas = async (file: File) => {
    setMessage("Membaca RKAS...");
    let rows: RkasItem[] = [];
    if (/\.xlsx?$/i.test(file.name)) {
      const XLSX = await import("xlsx");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false });
      rows = raw.map(row => ({
        activity_name: String(row["Kegiatan"] ?? row["KEGIATAN"] ?? ""),
        sub_activity_name: String(row["Sub Kegiatan"] ?? row["SUB KEGIATAN"] ?? ""),
        component_code: String(row["Kode Komponen"] ?? row["KODE KOMPONEN"] ?? ""),
        sub_activity_code: String(row["Kode Sub Kegiatan"] ?? row["KODE SUB KEGIATAN"] ?? ""),
        program_code: String(row["Kode Program"] ?? row["KODE PROGRAM"] ?? ""),
        account_code: String(row["Kode Rekening"] ?? row["KODE REKENING"] ?? ""),
        item_description: String(row["Uraian Barang/Jasa"] ?? row["Uraian"] ?? row["URAIAN"] ?? ""),
        quantity: Number(String(row["Volume"] ?? row["VOLUME"] ?? 0).replace(",", ".")) || 0,
        unit_name: String(row["Satuan"] ?? row["SATUAN"] ?? ""),
        unit_price: Number(String(row["Harga Satuan"] ?? row["HARGA SATUAN"] ?? 0).replace(/[^\d.,]/g, "").replace(/\./g, "").replace(",", ".")) || 0,
        budget_amount: Number(String(row["Anggaran"] ?? row["ANGGARAN"] ?? 0).replace(/[^\d.,]/g, "").replace(/\./g, "").replace(",", ".")) || 0,
        source_name: file.name,
      })).filter(row => row.item_description);
    } else if (/\.csv$/i.test(file.name)) {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter(Boolean);
      const headers = lines.shift()?.split(/[,;]/).map(value => value.trim()) ?? [];
      rows = lines.map(line => {
        const values = line.split(/[,;]/);
        const row = Object.fromEntries(headers.map((header, index) => [header, values[index]?.trim() ?? ""]));
        return {
          activity_name: row["Kegiatan"] ?? row["KEGIATAN"] ?? "",
          sub_activity_name: row["Sub Kegiatan"] ?? row["SUB KEGIATAN"] ?? "",
          component_code: row["Kode Komponen"] ?? row["KODE KOMPONEN"] ?? "",
          sub_activity_code: row["Kode Sub Kegiatan"] ?? row["KODE SUB KEGIATAN"] ?? "",
          program_code: row["Kode Program"] ?? row["KODE PROGRAM"] ?? "",
          account_code: row["Kode Rekening"] ?? row["KODE REKENING"] ?? "",
          item_description: row["Uraian Barang/Jasa"] ?? row["Uraian"] ?? row["URAIAN"] ?? "",
          quantity: Number(row["Volume"] ?? row["VOLUME"] ?? 0) || 0,
          unit_name: row["Satuan"] ?? row["SATUAN"] ?? "",
          unit_price: Number(String(row["Harga Satuan"] ?? row["HARGA SATUAN"] ?? 0).replace(/[^\d]/g, "")) || 0,
          budget_amount: Number(String(row["Anggaran"] ?? row["ANGGARAN"] ?? 0).replace(/[^\d]/g, "")) || 0,
          source_name: file.name,
        };
      }).filter(row => row.item_description);
    } else if (/\.pdf$/i.test(file.name)) {
      const pages = await readPdfPages(file);
      rows = parseAnnualRkasPdfLines(pages, file.name);
      if (!rows.length) rows = parseRkasPdfLines(pages, file.name);
    }
    setRkasAnnualPreview(rows);
    setMessage(rows.length ? `${rows.length} baris RKAS Tahunan berhasil dibaca.` : "Tidak ada baris RKAS Tahunan yang terdeteksi.");
  };

  const importMonthlyRkas = async (file: File) => {
    setMessage("Membaca RKAS bulanan...");
    if (/\.pdf$/i.test(file.name)) {
      const rows = parseRkasPdfLines(await readPdfPages(file), file.name);
      setRkasMonthlyPreview(rows);
      setMessage(rows.length ? `${rows.length} baris RKAS Bulanan berhasil dibaca.` : "Tidak ada baris RKAS Bulanan yang terdeteksi.");
      return;
    }
    if (/\.xlsx?$/i.test(file.name)) {
      const XLSX = await import("xlsx");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false });
      const rows = raw.map(row => ({
        activity_name: String(row["Kegiatan"] ?? ""),
        sub_activity_name: String(row["Sub Kegiatan"] ?? ""),
        component_code: String(row["Kode Komponen"] ?? ""),
        sub_activity_code: String(row["Kode Sub"] ?? row["Kode Sub Kegiatan"] ?? row["Kode Program"] ?? ""),
        program_code: String(row["Kode Program"] ?? ""),
        account_code: String(row["Kode Rekening"] ?? "").match(/\d+(?:\.\d+)+/)?.[0] ?? "",
        item_description: String(row["Uraian"] ?? row["Uraian Barang/Jasa"] ?? ""),
        quantity: indonesianPdfNumber(String(row["Volume"] ?? "0")),
        unit_name: String(row["Satuan"] ?? ""),
        unit_price: indonesianPdfNumber(String(row["Tarif Harga"] ?? row["Harga Satuan"] ?? "0")),
        budget_amount: indonesianPdfNumber(String(row["Jumlah/Total"] ?? row["Anggaran"] ?? "0")),
        source_name: file.name,
      })).filter(row => row.item_description);
      setRkasMonthlyPreview(rows);
      setMessage(`${rows.length} baris RKAS Bulanan dibaca.`);
    }
  };

  const saveAccountPreview = async () => {
    if (!isAdmin || !accountPreview.length) return;
    const { error } = await supabase.from("lpj_account_codes").upsert(accountPreview);
    setMessage(error ? `Gagal menyimpan kode rekening: ${error.message}` : "Kode Rekening berhasil disimpan.");
    await reload();
  };

  const saveRkasPreview = async () => {
    if (!isAdmin) return;
    const synchronized = rkasSyncPreview.length ? rkasSyncPreview : rkasAnnualPreview;
    if (!synchronized.length) return;
    const payload = synchronized.map(row => ({
      activity_name: row.kegiatan || row.activity_name || "",
      sub_activity_name: row.sub_kegiatan || row.sub_activity_name || "",
      component_code: row.kode_utama || row.component_code || "",
      sub_activity_code: row.kode_sub || row.sub_activity_code || "",
      program_code: row.kode_sub || row.program_code || row.sub_activity_code || "",
      account_code: (row.kode_rekening || row.account_code).match(/\d+(?:\.\d+)+/)?.[0] ?? row.account_code,
      item_description: row.uraian || row.item_description,
      quantity: row.volume ?? row.quantity ?? 0,
      unit_name: row.satuan ?? row.unit_name ?? "",
      unit_price: row.tarif_harga ?? row.unit_price ?? 0,
      budget_amount: row.anggaran ?? row.jumlah_total ?? row.budget_amount ?? 0,
      source_name: "BOSP Reguler",
    }));
    const { data: existing } = await supabase
      .from("lpj_rkas_items")
      .select("id,sub_activity_code,account_code,item_description");
    const existingKeys = new Set((existing ?? []).map(row =>
      `${row.sub_activity_code}|${row.account_code}|${normalizeRkasText(String(row.item_description))}`,
    ));
    const newRows = payload.filter(row => !existingKeys.has(
      `${row.sub_activity_code}|${row.account_code}|${normalizeRkasText(row.item_description)}`,
    ));
    let error: { message: string } | null = null;
    if (newRows.length) {
      const result = await supabase.from("lpj_rkas_items").insert(newRows);
      error = result.error;
    }
    setMessage(error
      ? `Gagal menyimpan RKAS: ${error.message}`
      : `RKAS disimpan: ${newRows.length} baris baru, ${payload.length - newRows.length} baris sudah ada dan tidak ditimpa.`);
    await reload();
  };

  const saveSettings = async () => {
    if (!isAdmin) return;
    const { error } = await supabase.from("lpj_settings").upsert({ id: 1, ...settings, updated_at: new Date().toISOString() });
    setMessage(error ? `Gagal menyimpan pengaturan: ${error.message}` : "Pengaturan LPJ berhasil disimpan.");
  };

  const addItem = () => setItems(previous => [...previous, { ...EMPTY_ITEM }]);
  const removeItem = (index: number) => setItems(previous => previous.length === 1 ? previous : previous.filter((_, i) => i !== index));
  const updateItem = (index: number, patch: Partial<PackageItem>) => setItems(previous => previous.map((item, i) => i === index ? { ...item, ...patch } : item));

  const createPackage = async () => {
    if (!form.activity_name.trim() || !items.some(item => item.item_description.trim())) {
      setMessage("Lengkapi kegiatan dan minimal satu uraian barang.");
      return;
    }
    const officialsSnapshot: Record<string, { full_name: string; nip: string; position: string }> = {};
    for (const official of officials) officialsSnapshot[official.official_role] = { full_name: official.full_name, nip: official.nip, position: official.position };
    const payload = { ...form, items: items.map(item => ({ ...item, quantity: Number(item.quantity), unit_price: Number(item.unit_price) })), officials_snapshot: officialsSnapshot };
    const { data, error } = await supabase.rpc("lpj_create_package", { p_payload: payload });
    if (error) {
      setMessage(`Gagal membuat paket: ${error.message}`);
      return;
    }
    setMessage(`Paket LPJ berhasil dibuat${data ? "." : "."}`);
    await reload();
    setTab("packages");
  };

  const packageLetterheadId = (pkg: LpjPackage, template: Template): string | null => {
    const overrides = pkg.letterhead_overrides ?? {};
    if (Object.prototype.hasOwnProperty.call(overrides, template.code)) {
      const overrideId = overrides[template.code];
      if (overrideId === SCHOOL_OFFICIAL_LETTERHEAD) return SCHOOL_OFFICIAL_LETTERHEAD;
      return letterheads.some(item => item.id === overrideId) ? overrideId : null;
    }
    const templateSelection = templateLetterheadSelection(template);
    if (templateSelection === SCHOOL_OFFICIAL_LETTERHEAD) return SCHOOL_OFFICIAL_LETTERHEAD;
    return letterheads.some(item => item.id === templateSelection) ? templateSelection : null;
  };

  const savePackageLetterheadOverride = async (pkg: LpjPackage, code: string, value: string) => {
    const overrides = { ...(pkg.letterhead_overrides ?? {}) };
    if (value === "__template__") delete overrides[code];
    else overrides[code] = value === "__none__" ? "" : value;
    const { error } = await supabase
      .from("lpj_packages")
      .update({ letterhead_overrides: overrides })
      .eq("id", pkg.id);
    if (error) {
      setMessage(`Gagal menyimpan pilihan kop paket: ${error.message}`);
      return;
    }
    setPackages(previous => previous.map(item => item.id === pkg.id
      ? { ...item, letterhead_overrides: overrides }
      : item));
    setMessage(`Pilihan kop untuk ${code} berhasil disimpan.`);
  };

  const buildDocument = (
    template: Template,
    pkg: LpjPackage,
    overrides: Record<string, string> = {},
    letterheadOverride?: string | null,
  ) => {
    const vendor = (pkg.vendor_snapshot ?? {}) as Record<string, string>;
    const officialsSnapshot = (pkg.officials_snapshot ?? {}) as Record<string, Record<string, string>>;
    const itemRows = packageItems[pkg.id] ?? [];
    const schoolLetterhead = getSchoolLetterhead(schoolSettings, "1");
    const provinceLogoUrl = schoolSettings?.province_logo_url?.trim() || "/logo-provinsi-sulsel.svg";
    const schoolLogoUrl = schoolSettings?.logo_url?.trim() || "/logo-sekolah.png";
    const selectedLetterheadId = letterheadOverride === undefined
      ? templateLetterheadSelection(template)
      : letterheadOverride;
    const selectedKop = letterheadMarkup(selectedLetterheadId, letterheads, schoolSettings);
    const selectedKopSlot = letterheadMarkup(selectedLetterheadId, letterheads, schoolSettings, {
      insideSlot: true,
      kuitansiSlot: template.code.toLocaleUpperCase("id-ID") === "KWT",
    });
    const shortRows = itemRows.map((item, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(item.item_description)}</td><td>${item.quantity}</td><td>${escapeHtml(item.unit_name)}</td><td></td></tr>`).join("");
    const fullRows = itemRows.map((item, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(item.item_description)}</td><td>${item.quantity}</td><td>${escapeHtml(item.unit_name)}</td><td>${rupiah(item.unit_price)}</td><td>${rupiah(item.quantity * item.unit_price)}</td></tr>`).join("");
    const lampRows = itemRows.map((item, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(item.item_description)}</td><td>${pkg.np_number}</td><td>${item.quantity} ${escapeHtml(item.unit_name)}</td><td>${rupiah(item.unit_price)}</td><td>${rupiah(item.quantity * item.unit_price)}</td><td>${escapeHtml(item.keterangan)}</td></tr>`).join("");
    const principal = officialsSnapshot.kepala_sekolah ?? {};
    const htmlFragments: Record<string, string> = {
      kop_surat: selectedKopSlot,
      kop_sekolah: selectedKop,
      kop_sekolah_np: selectedKop,
      tabel_barang_singkat: shortRows,
      tabel_barang_lengkap: fullRows,
      tabel_barang_lampiran: lampRows,
    };
    const officialValues: Record<string, string> = {
      logo_provinsi_url: provinceLogoUrl,
      logo_sekolah_url: schoolLogoUrl,
      np_number: pkg.np_number,
      ftb_number: pkg.ftb_number,
      pb_number: pkg.pb_number,
      bast_number: pkg.bast_number,
      pdb_number: pkg.pdb_number,
      kwt_number: pkg.kwt_number,
      tanggal_huruf: tanggalHuruf(pkg.inspection_date || pkg.reception_date || pkg.note_order_date),
      nama_rekanan: vendor.name ?? "",
      tagline_rekanan: vendor.tagline ?? "",
      alamat_rekanan: vendor.address ?? "",
      hp_rekanan: vendor.phone ?? "",
      nama_penanggungjawab_rekanan: vendor.responsible_name ?? "",
      nama_pengurus_barang: officialsSnapshot.pengurus_barang?.full_name ?? "",
      nip_pengurus_barang: officialsSnapshot.pengurus_barang?.nip ?? "",
      nama_bendahara_bosp: officialsSnapshot.bendahara_bosp?.full_name ?? "",
      nama_penanggungjawab_kegiatan: officialsSnapshot.penanggungjawab_kegiatan?.full_name ?? "",
      nip_penanggungjawab: officialsSnapshot.penanggungjawab_bosp?.nip ?? officialsSnapshot.penanggungjawab_kegiatan?.nip ?? "",
      nama_penanggungjawab: officialsSnapshot.penanggungjawab_bosp?.full_name ?? officialsSnapshot.penanggungjawab_kegiatan?.full_name ?? "",
      nama_kepala_sekolah: principal.full_name ?? "",
      nip_kepala_sekolah: principal.nip ?? "",
      jumlah_seluruhnya: rupiah(pkg.total_amount),
      terbilang: terbilang(pkg.total_amount),
      ppn_amount: rupiah(pkg.ppn_enabled ? pkg.ppn_amount : 0),
      pph_amount: rupiah(pkg.pph_enabled ? pkg.pph_amount : 0),
      kegiatan: pkg.activity_name,
      keterangan_paket: pkg.package_title || pkg.activity_name,
      tujuan_pembayaran: pkg.activity_name,
      nama_sekolah: schoolLetterhead.school_name,
      alamat_sekolah: schoolSettings?.school_address ?? "",
      sub_kegiatan: pkg.sub_activity_name ?? "",
      tanggal_nota: formatTanggalNota(pkg.note_order_date),
      jabatan_penanggungjawab: officialsSnapshot.penanggungjawab_bosp?.position ?? "Penanggungjawab BOSP",
      ...overrides,
    };
    const templateHasKopToken = containsTemplateToken(template.html_content, "{{kop_surat}}")
      || template.html_content.includes("{{kop_sekolah}}")
      || template.html_content.includes("{{kop_sekolah_np}}");
    let html = template.html_content;
    for (const [token, value] of Object.entries(htmlFragments)) html = html.replaceAll(`{{${token}}}`, value);
    for (const [token, value] of Object.entries(officialValues)) html = html.replaceAll(`{{${token}}}`, escapeHtml(value));
    html = html.replaceAll("{{kop_surat}}", selectedKopSlot);
    if (selectedKop && !templateHasKopToken) html = `${selectedKop}${html}`;
    return sanitizeHtml(html);
  };

  const getPackageTemplates = (includeKwitansi = false) => {
    const allowedCodes = includeKwitansi
      ? [...LPJ_PACKAGE_DOCUMENT_CODES, "KWT"] as readonly string[]
      : LPJ_PACKAGE_DOCUMENT_CODES;
    return allowedCodes
      .map(code => templates.find(template =>
        template.is_active
        && template.code !== "RC"
        && template.code.toLocaleUpperCase("id-ID") === code
      ))
      .filter((template): template is Template => Boolean(template));
  };

  const printPackage = (pkg: LpjPackage) => {
    const chosen = getPackageTemplates(false);
    const sections = chosen
      .map(template => `<section class="lpj-page lpj-${template.orientation}">${buildDocument(template, pkg, {}, packageLetterheadId(pkg, template))}</section>`)
      .join("");
    openPrintWindow(sections);
  };

  const printDocument = (
    pkg: LpjPackage,
    templateCode: string,
    overrides: Record<string, string> = {},
  ) => {
    const template = templates.find(item =>
      item.is_active
      && item.code !== "RC"
      && item.code.toLocaleUpperCase("id-ID") === templateCode
    );
    if (!template) return;
    openPrintWindow(`<section class="lpj-page lpj-${template.orientation}">${buildDocument(template, pkg, overrides, packageLetterheadId(pkg, template))}</section>`);
  };

  const deletePackage = async () => {
    if (!deletePackageTarget) return;
    setDeletingPackage(true);
    const { error } = await supabase.rpc("lpj_delete_package", {
      p_package_id: deletePackageTarget.id,
    });
    setDeletingPackage(false);
    if (error) {
      setMessage(`Gagal menghapus paket LPJ: ${error.message}`);
      return;
    }
    setDeletePackageTarget(null);
    setPreviewPackageId(null);
    setMessage(`Paket ${String(deletePackageTarget.sequence_number).padStart(3, "0")} berhasil dihapus beserta data barangnya.`);
    await reload();
  };

  const saveTemplate = async () => {
    if (!isAdmin || !selectedTemplate) return;
    const row = {
      code: selectedTemplate.code,
      name: selectedTemplate.name,
      orientation: selectedTemplate.orientation,
      html_content: sanitizeHtml(selectedTemplate.html_content),
      number_pattern: selectedTemplate.number_pattern,
      is_active: selectedTemplate.is_active,
      letterhead_mode: selectedTemplate.letterhead_mode ?? "none",
      letterhead_id: selectedTemplate.letterhead_mode === "uploaded" ? selectedTemplate.letterhead_id ?? null : null,
    };
    const { error } = await supabase.from("lpj_document_templates").upsert(row, { onConflict: "code" });
    setMessage(error ? `Gagal menyimpan template: ${error.message}` : "Template LPJ berhasil disimpan.");
    await reload();
  };

  const uploadLetterhead = async () => {
    if (!isAdmin || !letterheadFile || !letterheadName.trim()) {
      setMessage("Isi nama kop dan pilih gambar sebelum mengunggah.");
      return;
    }
    if (!["image/png", "image/jpeg", "image/webp"].includes(letterheadFile.type)) {
      setMessage("Format kop harus PNG, JPG, JPEG, atau WebP.");
      return;
    }
    if (letterheadFile.size > 8 * 1024 * 1024) {
      setMessage("Ukuran gambar kop maksimal 8 MB.");
      return;
    }

    setLetterheadBusy(true);
    const extension = letterheadFile.type === "image/png" ? "png" : letterheadFile.type === "image/webp" ? "webp" : "jpg";
    const storagePath = `${currentUser.id}/${crypto.randomUUID()}.${extension}`;
    const storage = supabase.storage.from("lpj-letterheads");
    const { error: uploadError } = await storage.upload(storagePath, letterheadFile, {
      cacheControl: "3600",
      contentType: letterheadFile.type,
      upsert: false,
    });
    if (uploadError) {
      setLetterheadBusy(false);
      setMessage(`Gagal mengunggah gambar kop: ${uploadError.message}`);
      return;
    }

    const { data: publicUrl } = storage.getPublicUrl(storagePath);
    const { data, error } = await supabase.from("lpj_letterheads").insert({
      name: letterheadName.trim(),
      image_url: publicUrl.publicUrl,
      storage_path: storagePath,
      scope: letterheadScope.trim() || null,
    }).select("*").single();
    if (error) {
      const { error: cleanupError } = await storage.remove([storagePath]);
      setLetterheadBusy(false);
      setMessage(cleanupError
        ? `Gagal menyimpan data kop: ${error.message}. File sementara juga gagal dibersihkan: ${cleanupError.message}`
        : `Gagal menyimpan data kop: ${error.message}`);
      return;
    }

    setLetterheads(previous => [...previous, data as Letterhead].sort((a, b) => a.name.localeCompare(b.name, "id")));
    setLetterheadName("");
    setLetterheadScope("");
    setLetterheadFile(null);
    setLetterheadBusy(false);
    setMessage("Gambar kop berhasil diunggah.");
  };

  const saveLetterhead = async (letterhead: Letterhead) => {
    if (!isAdmin) return;
    const { error } = await supabase.from("lpj_letterheads")
      .update({ name: letterhead.name.trim(), scope: letterhead.scope?.trim() || null, updated_at: new Date().toISOString() })
      .eq("id", letterhead.id);
    setMessage(error ? `Gagal menyimpan kop surat: ${error.message}` : "Kop surat berhasil diperbarui.");
    if (!error) await reload();
  };

  const deleteLetterhead = async () => {
    if (!isAdmin || !deleteLetterheadTarget) return;
    setLetterheadBusy(true);
    const target = deleteLetterheadTarget;
    const { data, error } = await supabase.from("lpj_letterheads")
      .delete()
      .eq("id", target.id)
      .select("id")
      .maybeSingle();
    if (error) {
      setLetterheadBusy(false);
      setMessage(`Gagal menghapus kop surat: ${error.message}`);
      return;
    }
    if (!data) {
      setLetterheadBusy(false);
      setMessage("Kop surat tidak ditemukan atau tidak dapat dihapus.");
      return;
    }
    setLetterheads(previous => previous.filter(item => item.id !== target.id));
    setTemplates(previous => previous.map(item => item.letterhead_id === target.id ? { ...item, letterhead_id: null } : item));
    setPackages(previous => previous.map(pkg => {
      const next = { ...(pkg.letterhead_overrides ?? {}) };
      for (const [code, id] of Object.entries(next)) if (id === target.id) next[code] = "";
      return { ...pkg, letterhead_overrides: next };
    }));
    const { error: storageError } = await supabase.storage.from("lpj-letterheads").remove([target.storage_path]);
    setLetterheadBusy(false);
    setDeleteLetterheadTarget(null);
    setMessage(storageError
      ? `Kop dihapus, tetapi file Storage gagal dibersihkan: ${storageError.message}`
      : "Kop surat berhasil dihapus.");
  };

  const addTemplate = () => {
    setSelectedTemplate({ code: `DOC_${Date.now()}`, name: "Jenis Dokumen Baru", orientation: "portrait", html_content: "<h3 style=\"text-align:center\">JUDUL DOKUMEN</h3><p>{{kegiatan}}</p><table class=\"lpj-table\"><tbody>{{tabel_barang_lengkap}}</tbody></table>", number_pattern: "No. {seq}/DOC/BOSP-SMAN7/MRS/{year}", is_active: true, letterhead_id: null, letterhead_mode: "none" });
  };

  const selectedVendor = vendors.find(vendor => vendor.id === form.vendor_id);

  return (
    <div className="lpj-module">
      <header className="lpj-topbar">
        {onBack && (
          <button type="button" className="lpj-back-button" onClick={onBack}>
            <ChevronLeft size={18} /> Kembali ke Dashboard
          </button>
        )}
        <div className="lpj-header">
          <div>
            <span className="lpj-eyebrow">Administrasi Keuangan</span>
            <h1>Laporan Pertanggung Jawaban</h1>
          </div>
          <button type="button" className="lpj-secondary" onClick={() => void reload()}><RefreshCw size={16} /> Muat ulang</button>
        </div>
      </header>

      <nav className="lpj-tabs" aria-label="Tab LPJ">
        <button type="button" className={tab === "packages" ? "active" : ""} onClick={() => setTab("packages")}>Paket LPJ</button>
        <button type="button" className={tab === "create" ? "active" : ""} onClick={() => setTab("create")}>+ Buat Paket LPJ Baru</button>
        <button type="button" className={tab === "receipt" ? "active" : ""} onClick={() => setTab("receipt")}>Kuitansi</button>
        {isAdmin && <button type="button" className={tab === "master" ? "active" : ""} onClick={() => setTab("master")}>Pengaturan / Master LPJ</button>}
        {isAdmin && <button type="button" className={tab === "templates" ? "active" : ""} onClick={() => setTab("templates")}>Template HTML</button>}
      </nav>

      {message && <div className="lpj-message" role="status">{message}</div>}

      {tab === "packages" && (
        <section className="lpj-panel">
          <div className="lpj-panel-heading">
            <h2>Daftar Paket LPJ</h2>
            <button type="button" className="lpj-primary" onClick={() => setTab("create")}><Plus size={16} /> Buat Paket</button>
          </div>
          {loading ? <p>Memuat paket LPJ...</p> : (
            <div className="lpj-package-grid">
              {packages.map(pkg => (
                <article className="lpj-package-card" key={pkg.id}>
                  <div>
                    <span className="lpj-sequence">{String(pkg.sequence_number).padStart(3, "0")}</span>
                    <h3>{pkg.activity_name}</h3>
                    <p>{pkg.fund_stage} / {pkg.year_number} · {pkg.sub_activity_name || pkg.account_code}</p>
                    <strong>{rupiah(pkg.total_amount)}</strong>
                  </div>
                  <div className="lpj-card-actions">
                    <button type="button" className="lpj-secondary" onClick={() => {
                      setPreviewPackageId(pkg.id);
                      setPreviewDocumentCode("ALL");
                    }}><Eye size={15} /> Lihat / Preview</button>
                    <button type="button" className="lpj-primary" onClick={() => printPackage(pkg)}><Printer size={15} /> Cetak Paket</button>
                    <button type="button" className="lpj-danger" onClick={() => setDeletePackageTarget(pkg)}><Trash2 size={15} /> Hapus</button>
                  </div>
                </article>
              ))}
              {!packages.length && <p className="lpj-empty">Belum ada paket LPJ.</p>}
            </div>
          )}
        </section>
      )}

      {tab === "create" && (
        <section className="lpj-panel lpj-form">
          <h2>Buat Paket LPJ Baru</h2>
          <div className="lpj-form-grid">
            <label>Jenis Dana/Tahap<select value={form.fund_stage} onChange={event => setForm({ ...form, fund_stage: event.target.value })}><option>T.I</option><option>T.II</option><option>T.III</option><option>T.IV</option></select></label>
            <label>Tahun Anggaran<input type="number" min="2000" max="2100" value={form.year_number} onChange={event => setForm({ ...form, year_number: Number(event.target.value) })} /></label>
            <label>Kegiatan<input value={form.activity_name} list="lpj-rkas-activity" onChange={event => setForm({ ...form, activity_name: event.target.value })} /><datalist id="lpj-rkas-activity">{rkasItems.map(item => <option key={item.id ?? item.item_description} value={item.activity_name} />)}</datalist></label>
            <label>Sub Kegiatan<input value={form.sub_activity_name} onChange={event => setForm({ ...form, sub_activity_name: event.target.value })} /></label>
            <label>Kode Rekening<input value={form.account_code} list="lpj-account-codes" onChange={event => setForm({ ...form, account_code: event.target.value })} /><datalist id="lpj-account-codes">{accountCodes.map(row => <option key={row.id ?? row.code} value={row.code}>{row.description}</option>)}</datalist></label>
            <label>Rekanan/Toko<select value={form.vendor_id} onChange={event => setForm({ ...form, vendor_id: event.target.value })}><option value="">-- Pilih Rekanan --</option>{vendors.map(vendor => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}</select></label>
            <label>Judul Paket<input value={form.package_title} onChange={event => setForm({ ...form, package_title: event.target.value })} /></label>
            <label>Tanggal Nota Pesanan<input type="date" value={form.note_order_date} onChange={event => setForm({ ...form, note_order_date: event.target.value })} /></label>
            <label>Tanggal Faktur<input type="date" value={form.invoice_date} onChange={event => setForm({ ...form, invoice_date: event.target.value })} /></label>
            <label>Tanggal Pemeriksaan<input type="date" value={form.inspection_date} onChange={event => setForm({ ...form, inspection_date: event.target.value })} /></label>
            <label>Tanggal Penerimaan<input type="date" value={form.reception_date} onChange={event => setForm({ ...form, reception_date: event.target.value })} /></label>
            <label>Tanggal Pendistribusian<input type="date" value={form.distribution_date} onChange={event => setForm({ ...form, distribution_date: event.target.value })} /></label>
          </div>

          {selectedVendor && <div className="lpj-vendor-preview"><strong>{selectedVendor.name}</strong><span>{selectedVendor.tagline}</span><span>{selectedVendor.address}</span><span>{selectedVendor.phone}</span></div>}

          <div className="lpj-table-editor">
            <div className="lpj-panel-heading"><h3>Daftar Barang/Jasa</h3><button type="button" className="lpj-secondary" onClick={addItem}><Plus size={15} /> Tambah Baris</button></div>
            <div className="lpj-item-table">
              <div className="lpj-item-head"><span>No</span><span>Jenis/Uraian</span><span>Jumlah</span><span>Satuan</span><span>Harga Satuan</span><span>Total</span><span>Keterangan</span><span></span></div>
              {items.map((item, index) => (
                <div className="lpj-item-row" key={index}>
                  <span>{index + 1}</span>
                  <input value={item.item_description} list="lpj-rkas-items" onChange={event => {
                    const rkas = rkasItems.find(row => row.item_description === event.target.value);
                    updateItem(index, rkas ? { item_description: rkas.item_description, quantity: rkas.quantity || 1, unit_name: rkas.unit_name, unit_price: rkas.unit_price, keterangan: item.keterangan } : { item_description: event.target.value });
                  }} />
                  <datalist id="lpj-rkas-items">{rkasItems.map(row => <option key={row.id ?? row.item_description} value={row.item_description} />)}</datalist>
                  <input type="number" min="0" step="0.0001" value={item.quantity} onChange={event => updateItem(index, { quantity: Number(event.target.value) })} />
                  <input value={item.unit_name} onChange={event => updateItem(index, { unit_name: event.target.value })} />
                  <input type="number" min="0" step="1" value={item.unit_price} onChange={event => updateItem(index, { unit_price: Number(event.target.value) })} />
                  <strong>{rupiah((item.quantity || 0) * (item.unit_price || 0))}</strong>
                  <input value={item.keterangan} onChange={event => updateItem(index, { keterangan: event.target.value })} />
                  <button type="button" className="lpj-icon-button" aria-label="Hapus baris" onClick={() => removeItem(index)}><Trash2 size={16} /></button>
                </div>
              ))}
            </div>
          </div>

          <div className="lpj-calculation">
            <div><span>Jumlah Seluruhnya</span><strong>{rupiah(totalAmount)}</strong></div>
            <div><span>Terbilang</span><strong>{terbilang(totalAmount)}</strong></div>
            <label><input type="checkbox" checked={form.ppn_enabled} onChange={event => setForm({ ...form, ppn_enabled: event.target.checked })} /> PPN Aktif</label>
            {form.ppn_enabled && <label>Tarif PPN (%)<input type="number" min="0" step="0.01" value={form.ppn_rate} onChange={event => setForm({ ...form, ppn_rate: Number(event.target.value) })} /></label>}
            <div><span>PPN</span><strong>{rupiah(ppnAmount)}</strong></div>
            <label><input type="checkbox" checked={form.pph_enabled} onChange={event => setForm({ ...form, pph_enabled: event.target.checked })} /> PPh 22 Aktif</label>
            {form.pph_enabled && <label>Tarif PPh 22 (%)<input type="number" min="0" step="0.01" value={form.pph_rate} onChange={event => setForm({ ...form, pph_rate: Number(event.target.value) })} /></label>}
            <div><span>PPh 22</span><strong>{rupiah(pphAmount)}</strong></div>
            {form.inspection_date && <div><span>Ejaan Tanggal Berita Acara</span><strong>{tanggalHuruf(form.inspection_date)}</strong></div>}
          </div>

          <div className="lpj-form-actions"><button type="button" className="lpj-primary" onClick={() => void createPackage()}><Save size={16} /> Simpan & Buat Paket</button></div>
        </section>
      )}

      {tab === "receipt" && (
        <section className="lpj-panel lpj-receipt">
          <h2>Kuitansi</h2>
          <div className="lpj-receipt-form">
            <label>Pilih Paket LPJ
              <select value={receiptPackageId} onChange={event => setReceiptPackageId(event.target.value)}>
                <option value="">-- Pilih Paket LPJ --</option>
                {packages.map(pkg => (
                  <option key={pkg.id} value={pkg.id}>
                    {String(pkg.sequence_number).padStart(3, "0")} - {pkg.activity_name}
                  </option>
                ))}
              </select>
            </label>
            <label>Tujuan Pembayaran
              <input value={receiptPurpose} onChange={event => setReceiptPurpose(event.target.value)} placeholder="Contoh: Pembayaran belanja bahan dan perlengkapan" />
            </label>
            <label>Pilih Kop Surat Kuitansi
              <select
                value={(() => {
                  const selectedPackage = packages.find(pkg => pkg.id === receiptPackageId);
                  const template = templates.find(item => item.code.toLocaleUpperCase("id-ID") === "KWT");
                  if (!selectedPackage || !template) return "__template__";
                  if (Object.prototype.hasOwnProperty.call(selectedPackage.letterhead_overrides ?? {}, template.code)) {
                    return selectedPackage.letterhead_overrides?.[template.code] || "__none__";
                  }
                  return "__template__";
                })()}
                disabled={!receiptPackageId}
                onChange={event => {
                  const selectedPackage = packages.find(pkg => pkg.id === receiptPackageId);
                  const template = templates.find(item => item.code.toLocaleUpperCase("id-ID") === "KWT");
                  if (selectedPackage && template) void savePackageLetterheadOverride(selectedPackage, template.code, event.target.value);
                }}
              >
                <option value="__template__">Ikuti pilihan kop Template HTML</option>
                <option value="__none__">Tanpa Kop</option>
                <option value={SCHOOL_OFFICIAL_LETTERHEAD}>Kop Resmi Sekolah (Teks Tajam)</option>
                {letterheads.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          </div>
          {receiptPackageId && (() => {
            const selectedPackage = packages.find(pkg => pkg.id === receiptPackageId);
            if (!selectedPackage) return null;
            const receiptTemplate = templates.find(item => item.code.toLocaleUpperCase("id-ID") === "KWT");
            const receiptLetterheadMarkup = receiptTemplate
              ? letterheadMarkup(packageLetterheadId(selectedPackage, receiptTemplate), letterheads, schoolSettings)
              : "";
            const receiptTemplatePreviewHtml = receiptTemplate && containsTemplateToken(receiptTemplate.html_content, "{{kop_surat}}")
              ? buildDocument(receiptTemplate, selectedPackage, {
                tujuan_pembayaran: receiptPurpose || selectedPackage.activity_name,
                kegiatan: receiptPurpose || selectedPackage.activity_name,
              }, packageLetterheadId(selectedPackage, receiptTemplate))
              : null;
            return (
              <div className="lpj-receipt-preview">
                {receiptTemplatePreviewHtml !== null
                  ? <div className="lpj-preview-page lpj-preview-portrait lpj-receipt-template-preview" dangerouslySetInnerHTML={{ __html: receiptTemplatePreviewHtml }} />
                  : (
                    <div className="lpj-receipt-sheet">
                      {receiptLetterheadMarkup && <div dangerouslySetInnerHTML={{ __html: sanitizeHtml(receiptLetterheadMarkup) }} />}
                      <h3>KUITANSI</h3>
                      <p><strong>Nomor:</strong> {selectedPackage.kwt_number}</p>
                      <p><strong>Nilai:</strong> {rupiah(selectedPackage.total_amount)}</p>
                      <p><strong>Terbilang:</strong> {terbilang(selectedPackage.total_amount)}</p>
                      <p><strong>Untuk Pembayaran:</strong> {receiptPurpose || selectedPackage.activity_name}</p>
                      <div className="lpj-receipt-signature">
                        <div>
                          <span>Bendahara BOSP</span>
                          <strong>{officials.find(item => item.official_role === "bendahara_bosp")?.full_name || "-"}</strong>
                        </div>
                        <div>
                          <span>Rekanan</span>
                          <strong>{(selectedPackage.vendor_snapshot as Record<string, string>)?.name || "-"}</strong>
                        </div>
                      </div>
                    </div>
                  )}
                <div className="lpj-panel-heading">
                  <button type="button" className="lpj-primary" onClick={() => printDocument(selectedPackage, "KWT", {
                    tujuan_pembayaran: receiptPurpose || selectedPackage.activity_name,
                    kegiatan: receiptPurpose || selectedPackage.activity_name,
                  })}>
                    <Printer size={16} /> Cetak / Unduh Kuitansi
                  </button>
                </div>
              </div>
            );
          })()}
        </section>
      )}

      {tab === "master" && isAdmin && (
        <section className="lpj-panel lpj-master">
          <h2>Pengaturan / Master LPJ</h2>
          <div className="lpj-master-grid">
            <article className="lpj-letterhead-master">
              <h3>Master Kop Surat LPJ</h3>
              <p>Unggah gambar PNG, JPG, JPEG, atau WebP (maks. 8 MB). Gambar disesuaikan proporsional pada lembar F4.</p>
              <p className="lpj-letterhead-tip">Untuk hasil cetak F4 tajam (tanpa blur), unggah PNG/JPG resolusi tinggi min. lebar 2.200 px (300 DPI) tanpa screenshot dan crop ruang putih berlebih.</p>
              <div className="lpj-letterhead-upload-form">
                <label>Nama Kop<input value={letterheadName} onChange={event => setLetterheadName(event.target.value)} placeholder="Kop UPT SMAN 7 Maros / Kop Toko" /></label>
                <label>Lingkup / Catatan<input value={letterheadScope} onChange={event => setLetterheadScope(event.target.value)} placeholder="Sekolah, rekanan, umum (opsional)" /></label>
                <label className="lpj-upload">Pilih Gambar Kop<input type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" onChange={event => setLetterheadFile(event.target.files?.[0] ?? null)} /></label>
                {letterheadFile && <span>{letterheadFile.name}</span>}
                <button type="button" className="lpj-primary" disabled={letterheadBusy} onClick={() => void uploadLetterhead()}>
                  <Upload size={15} /> {letterheadBusy ? "Menyimpan..." : "Unggah Gambar Kop"}
                </button>
              </div>
              <div className="lpj-letterhead-list">
                {letterheads.map(item => (
                  <div className="lpj-letterhead-card" key={item.id}>
                    <img className="lpj-letterhead-master-preview" src={item.image_url} alt={`Pratinjau ${item.name}`} />
                    <div className="lpj-letterhead-details">
                      <label>Nama<input value={item.name} onChange={event => setLetterheads(previous => previous.map(row => row.id === item.id ? { ...row, name: event.target.value } : row))} /></label>
                      <label>Lingkup / Catatan<input value={item.scope ?? ""} onChange={event => setLetterheads(previous => previous.map(row => row.id === item.id ? { ...row, scope: event.target.value } : row))} /></label>
                      <div className="lpj-card-actions">
                        <button type="button" className="lpj-secondary" onClick={() => void saveLetterhead(item)}><Save size={14} /> Simpan Perubahan</button>
                        <button type="button" className="lpj-danger" onClick={() => setDeleteLetterheadTarget(item)}><Trash2 size={14} /> Hapus</button>
                      </div>
                    </div>
                  </div>
                ))}
                {!letterheads.length && <p className="lpj-empty">Belum ada gambar kop surat.</p>}
              </div>
            </article>

            <article>
              <h3>Impor PDF Kode Rekening</h3>
              <label className="lpj-upload"><Upload size={16} /> Pilih PDF<input type="file" accept=".pdf" onChange={event => { const file = event.target.files?.[0]; if (file) void importAccountPdf(file); }} /></label>
              {accountPreview.length > 0 && <div className="lpj-reference-preview">
                <div className="lpj-reference-preview-head">
                  <span>Kode Komponen</span>
                  <span>Komponen Baru</span>
                  <span>Kode Sub Kegiatan</span>
                  <span>Sub Kegiatan</span>
                  <span>SNP</span>
                  <span></span>
                </div>
                {accountPreview.map((row, index) => <div className="lpj-reference-preview-row" key={index}>
                  <input aria-label="Kode Komponen" value={row.component_code ?? ""} onChange={event => setAccountPreview(previous => previous.map((item, i) => i === index ? { ...item, component_code: event.target.value } : item))} />
                  <input aria-label="Komponen Baru" value={row.component_name ?? ""} onChange={event => setAccountPreview(previous => previous.map((item, i) => i === index ? { ...item, component_name: event.target.value } : item))} />
                  <input aria-label="Kode Sub Kegiatan" value={row.sub_activity_code ?? row.code} onChange={event => setAccountPreview(previous => previous.map((item, i) => i === index ? { ...item, sub_activity_code: event.target.value, code: event.target.value } : item))} />
                  <input aria-label="Sub Kegiatan" value={row.sub_activity_name ?? row.description} onChange={event => setAccountPreview(previous => previous.map((item, i) => i === index ? { ...item, sub_activity_name: event.target.value, description: event.target.value } : item))} />
                  <input aria-label="SNP" value={row.snp ?? ""} onChange={event => setAccountPreview(previous => previous.map((item, i) => i === index ? { ...item, snp: event.target.value } : item))} />
                  <button type="button" className="lpj-icon-button" aria-label="Hapus baris" onClick={() => setAccountPreview(previous => previous.filter((_, i) => i !== index))}><Trash2 size={15} /></button>
                </div>)}
              </div>}
              {accountPreview.length > 0 && <button type="button" className="lpj-primary" onClick={() => void saveAccountPreview()}>Simpan {accountPreview.length} Kode Rekening</button>}
            </article>

            <article>
              <h3>Impor & Sinkronisasi RKAS Tahunan/Bulanan</h3>
              <div className="lpj-rkas-import-options">
                <label className="lpj-upload"><Upload size={16} /> 1. PDF RKAS Tahunan (.pdf/.xlsx/.csv)<input type="file" accept=".pdf,.xlsx,.xls,.csv" onChange={event => { const file = event.target.files?.[0]; if (file) void importAnnualRkas(file); }} /></label>
                <label className="lpj-upload"><Upload size={16} /> 2. PDF RKAS Bulanan (.pdf/.xlsx)<input type="file" accept=".pdf,.xlsx,.xls" onChange={event => { const file = event.target.files?.[0]; if (file) void importMonthlyRkas(file); }} /></label>
              </div>

              {rkasAnnualPreview.length > 0 && (
                <div className="lpj-rkas-preview">
                  <h4>Pratinjau RKAS Tahunan</h4>
                  <div className="lpj-rkas-preview-head lpj-rkas-annual-head">
                    <span>Kode Utama</span><span>Kegiatan Utama</span><span>Kode Sub</span><span>Sub Kegiatan</span><span>Kode Rekening</span><span>Kegiatan (Miring)</span><span>Uraian Barang / Jasa</span><span>Anggaran (Rp)</span><span></span>
                  </div>
                  {rkasAnnualPreview.map((row, index) => (
                    <div className="lpj-rkas-preview-row lpj-rkas-annual-row" key={index}>
                      <input aria-label="Kode Utama" value={row.kode_utama ?? row.component_code ?? ""} onChange={event => setRkasAnnualPreview(previous => previous.map((item, i) => i === index ? { ...item, kode_utama: event.target.value, component_code: event.target.value } : item))} />
                      <input aria-label="Kegiatan Utama" value={row.kegiatan_utama ?? row.activity_name} onChange={event => setRkasAnnualPreview(previous => previous.map((item, i) => i === index ? { ...item, kegiatan_utama: event.target.value, activity_name: event.target.value } : item))} />
                      <input aria-label="Kode Sub" value={row.kode_sub ?? row.sub_activity_code ?? ""} onChange={event => setRkasAnnualPreview(previous => previous.map((item, i) => i === index ? { ...item, kode_sub: event.target.value, sub_activity_code: event.target.value, program_code: event.target.value } : item))} />
                      <input aria-label="Sub Kegiatan" value={row.sub_kegiatan ?? row.sub_activity_name ?? ""} onChange={event => setRkasAnnualPreview(previous => previous.map((item, i) => i === index ? { ...item, sub_kegiatan: event.target.value, sub_activity_name: event.target.value } : item))} />
                      <input aria-label="Kode Rekening" value={row.kode_rekening ?? row.account_code} onChange={event => setRkasAnnualPreview(previous => previous.map((item, i) => i === index ? { ...item, kode_rekening: event.target.value, account_code: event.target.value } : item))} />
                      <input aria-label="Kegiatan (Miring)" value={row.kegiatan ?? ""} onChange={event => setRkasAnnualPreview(previous => previous.map((item, i) => i === index ? { ...item, kegiatan: event.target.value } : item))} />
                      <input aria-label="Uraian Barang / Jasa" value={row.uraian ?? row.item_description} onChange={event => setRkasAnnualPreview(previous => previous.map((item, i) => i === index ? { ...item, uraian: event.target.value, item_description: event.target.value } : item))} />
                      <input aria-label="Anggaran (Rp)" type="number" min="0" value={row.anggaran ?? row.budget_amount} onChange={event => setRkasAnnualPreview(previous => previous.map((item, i) => i === index ? { ...item, anggaran: Number(event.target.value), budget_amount: Number(event.target.value), unit_price: Number(event.target.value) } : item))} />
                      <button type="button" className="lpj-icon-button" aria-label="Hapus baris" onClick={() => setRkasAnnualPreview(previous => previous.filter((_, i) => i !== index))}><Trash2 size={15} /></button>
                    </div>
                  ))}
                </div>
              )}

              {rkasMonthlyPreview.length > 0 && (
                <div className="lpj-rkas-preview">
                  <h4>Pratinjau RKAS Bulanan</h4>
                  <div className="lpj-rkas-preview-head lpj-rkas-monthly-head">
                    <span>No. Urut</span><span>Kode Program/Sub</span><span>Kode Rekening</span><span>Uraian</span><span>Volume</span><span>Satuan</span><span>Tarif Harga</span><span>Total</span><span></span>
                  </div>
                  {rkasMonthlyPreview.map((row, index) => (
                    <div className="lpj-rkas-preview-row lpj-rkas-monthly-row" key={index}>
                      <input aria-label="No. Urut" value={index + 1} readOnly />
                      <input aria-label="Kode Program/Sub" value={row.sub_activity_code ?? row.program_code ?? ""} onChange={event => setRkasMonthlyPreview(previous => previous.map((item, i) => i === index ? { ...item, sub_activity_code: event.target.value, program_code: event.target.value } : item))} />
                      <input aria-label="Kode Rekening" value={row.account_code} onChange={event => setRkasMonthlyPreview(previous => previous.map((item, i) => i === index ? { ...item, account_code: event.target.value } : item))} />
                      <input aria-label="Uraian" value={row.item_description} onChange={event => setRkasMonthlyPreview(previous => previous.map((item, i) => i === index ? { ...item, item_description: event.target.value } : item))} />
                      <input aria-label="Volume" type="number" min="0" step="0.0001" value={row.quantity} onChange={event => setRkasMonthlyPreview(previous => previous.map((item, i) => i === index ? { ...item, quantity: Number(event.target.value) } : item))} />
                      <input aria-label="Satuan" value={row.unit_name} onChange={event => setRkasMonthlyPreview(previous => previous.map((item, i) => i === index ? { ...item, unit_name: event.target.value } : item))} />
                      <input aria-label="Tarif Harga" type="number" min="0" value={row.unit_price} onChange={event => setRkasMonthlyPreview(previous => previous.map((item, i) => i === index ? { ...item, unit_price: Number(event.target.value) } : item))} />
                      <input aria-label="Jumlah/Total" type="number" min="0" value={row.budget_amount} onChange={event => setRkasMonthlyPreview(previous => previous.map((item, i) => i === index ? { ...item, budget_amount: Number(event.target.value) } : item))} />
                      <button type="button" className="lpj-icon-button" aria-label="Hapus baris" onClick={() => setRkasMonthlyPreview(previous => previous.filter((_, i) => i !== index))}><Trash2 size={15} /></button>
                    </div>
                  ))}
                </div>
              )}

              {rkasSyncPreview.length > 0 && (
                <div className="lpj-rkas-preview">
                  <h4>Hasil Sinkronisasi Tahunan - Bulanan</h4>
                  <div className="lpj-rkas-preview-head lpj-rkas-sync-head">
                    <span>Kegiatan Utama</span><span>Sub Kegiatan</span><span>Kegiatan</span><span>Kode Rekening</span><span>Uraian + Volume/Satuan/Tarif/Total</span><span>Status</span>
                  </div>
                  {rkasSyncPreview.map((row, index) => (
                    <div className="lpj-rkas-preview-row lpj-rkas-sync-row" key={index}>
                      <span>{row.activity_name || "-"}</span>
                      <span>{row.sub_activity_code} {row.sub_activity_name}</span>
                      <span>{row.activity_name || "-"}</span>
                      <span>{row.account_code}</span>
                      <span>{row.item_description} · {row.quantity} {row.unit_name} · {rupiah(row.unit_price)} · {rupiah(row.budget_amount)}</span>
                      <strong className={row.sync_status === "Tersinkron" ? "lpj-sync-ok" : "lpj-sync-missing"}>{row.sync_status}</strong>
                    </div>
                  ))}
                </div>
              )}

              {(rkasAnnualPreview.length > 0 || rkasMonthlyPreview.length > 0) && <button type="button" className="lpj-primary" onClick={() => void saveRkasPreview()}>
                {rkasMonthlyPreview.length > 0
                  ? `Simpan RKAS (${rkasSyncPreview.filter(row => row.sync_status === "Tersinkron").length} tersinkron, ${rkasSyncPreview.filter(row => row.sync_status === "Belum Cocok").length} belum cocok)`
                  : `Simpan ${rkasAnnualPreview.length} baris RKAS Tahunan`}
              </button>}
            </article>

            <article>
              <h3>Daftar Rekanan</h3>
              <button type="button" className="lpj-secondary" onClick={() => setVendors(previous => [...previous, { name: "", tagline: "", address: "", phone: "", responsible_name: "", logo_url: "", is_active: true }])}><Plus size={15} /> Tambah Rekanan</button>
              {vendors.map((vendor, index) => <div className="lpj-master-form" key={vendor.id ?? index}>
                <input placeholder="Nama Toko" value={vendor.name} onChange={event => setVendors(previous => previous.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} />
                <input placeholder="Subjudul" value={vendor.tagline} onChange={event => setVendors(previous => previous.map((item, i) => i === index ? { ...item, tagline: event.target.value } : item))} />
                <input placeholder="Alamat" value={vendor.address} onChange={event => setVendors(previous => previous.map((item, i) => i === index ? { ...item, address: event.target.value } : item))} />
                <input placeholder="No. HP" value={vendor.phone} onChange={event => setVendors(previous => previous.map((item, i) => i === index ? { ...item, phone: event.target.value } : item))} />
                <input placeholder="Nama Penanggungjawab" value={vendor.responsible_name} onChange={event => setVendors(previous => previous.map((item, i) => i === index ? { ...item, responsible_name: event.target.value } : item))} />
              </div>)}
              <button type="button" className="lpj-primary" onClick={() => void saveVendors()}><Save size={15} /> Simpan Rekanan</button>
            </article>

            <article>
              <h3>Pejabat LPJ</h3>
              <button type="button" className="lpj-secondary" onClick={() => void syncPrincipal()}>Sinkronkan Kepala Sekolah</button>
              {[
                ["kepala_sekolah","Kepala Sekolah"],
                ["pengurus_barang","Pengurus Barang"],
                ["bendahara_bosp","Bendahara BOSP"],
                ["penanggungjawab_bosp","Penanggungjawab BOSP"],
                ["penanggungjawab_kegiatan","Penanggungjawab Kegiatan"],
              ].map(([role, label]) => {
                const official = officials.find(item => item.official_role === role) ?? { official_role: role, full_name: "", nip: "", position: label };
                return <div className="lpj-master-form" key={role}>
                  <strong>{label}</strong>
                  <input placeholder="Nama" value={official.full_name} onChange={event => setOfficialRole(role, { full_name: event.target.value })} />
                  <input placeholder="NIP" value={official.nip} onChange={event => setOfficialRole(role, { nip: event.target.value })} />
                  <input placeholder="Jabatan" value={official.position} onChange={event => setOfficialRole(role, { position: event.target.value })} />
                </div>;
              })}
              <button type="button" className="lpj-primary" onClick={() => void saveOfficials()}><Save size={15} /> Simpan Pejabat</button>
            </article>

            <article>
              <h3>Pengaturan Nomor & Pajak</h3>
              <label>Unit Kerja<input value={settings.unit_name} onChange={event => setSettings({ ...settings, unit_name: event.target.value })} /></label>
              <label>Kode Kota/Wilayah<input value={settings.city_code} onChange={event => setSettings({ ...settings, city_code: event.target.value })} /></label>
              <label>PPN Default (%)<input type="number" step="0.01" value={settings.default_ppn_rate} onChange={event => setSettings({ ...settings, default_ppn_rate: Number(event.target.value) })} /></label>
              <label>PPh 22 Default (%)<input type="number" step="0.01" value={settings.default_pph_rate} onChange={event => setSettings({ ...settings, default_pph_rate: Number(event.target.value) })} /></label>
              {(["NP","FTB","PB","BAST","PDB","KWT"] as const).map(code => (
                <label key={code}>Pola Nomor {code}<input value={settings.number_patterns[code]} onChange={event => setSettings({
                  ...settings,
                  number_patterns: { ...settings.number_patterns, [code]: event.target.value },
                })} /></label>
              ))}
              <button type="button" className="lpj-primary" onClick={() => void saveSettings()}><Save size={15} /> Simpan Pengaturan</button>
            </article>
          </div>
        </section>
      )}

      {tab === "templates" && isAdmin && (
        <section className="lpj-panel lpj-template-editor">
          <div className="lpj-template-sidebar">
            <button type="button" className="lpj-primary" onClick={addTemplate}><Plus size={15} /> Tambah Jenis Surat</button>
            {templates
              .filter(template => template.code.toLocaleUpperCase("id-ID") !== "RC")
              .map(template => <button type="button" key={template.id ?? template.code} className={selectedTemplate?.code === template.code ? "active" : ""} onClick={() => setSelectedTemplate(template)}>{template.name}<small>{template.orientation}</small></button>)}
          </div>
          {selectedTemplate ? (
            <div className="lpj-template-workspace">
              <div className="lpj-template-fields">
                <label>Nama Dokumen<input value={selectedTemplate.name} onChange={event => setSelectedTemplate({ ...selectedTemplate, name: event.target.value })} /></label>
                <label>Kode<input value={selectedTemplate.code} onChange={event => setSelectedTemplate({ ...selectedTemplate, code: event.target.value })} /></label>
                <label>Orientasi<select value={selectedTemplate.orientation} onChange={event => setSelectedTemplate({ ...selectedTemplate, orientation: event.target.value as "portrait" | "landscape" })}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
                <label>Pola Nomor<input value={selectedTemplate.number_pattern} onChange={event => setSelectedTemplate({ ...selectedTemplate, number_pattern: event.target.value })} /></label>
                <label>Pilih Kop Surat
                  <select
                    value={templateLetterheadSelection(selectedTemplate) ?? ""}
                    onChange={event => {
                      const value = event.target.value;
                      setSelectedTemplate({
                        ...selectedTemplate,
                        letterhead_mode: value === SCHOOL_OFFICIAL_LETTERHEAD ? "school_official" : value ? "uploaded" : "none",
                        letterhead_id: value && value !== SCHOOL_OFFICIAL_LETTERHEAD ? value : null,
                      });
                    }}
                  >
                    <option value="">Tanpa Kop</option>
                    <option value={SCHOOL_OFFICIAL_LETTERHEAD}>Kop Resmi Sekolah (Teks Tajam)</option>
                    {letterheads.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </label>
                <button type="button" className="lpj-primary" onClick={() => void saveTemplate()}><Save size={15} /> Simpan Template</button>
              </div>
              <textarea className="lpj-html-editor" value={selectedTemplate.html_content} onChange={event => setSelectedTemplate({ ...selectedTemplate, html_content: event.target.value })} />
              <div className="lpj-preview lpj-template-live-preview">
                <h3>Live Preview</h3>
                <div className={`lpj-preview-page lpj-preview-${selectedTemplate.orientation}`} dangerouslySetInnerHTML={{ __html: templatePreviewHtml }} />
              </div>
              <div className="lpj-token-list"><strong>Token dinamis:</strong> <code>{`{{logo_provinsi_url}} {{logo_sekolah_url}} {{kop_surat}} {{kop_sekolah}} {{kop_sekolah_np}} {{np_number}} {{ftb_number}} {{pb_number}} {{bast_number}} {{pdb_number}} {{kwt_number}} {{nama_sekolah}} {{alamat_sekolah}} {{nama_rekanan}} {{alamat_rekanan}} {{hp_rekanan}} {{nama_penanggungjawab}} {{jabatan_penanggungjawab}} {{nip_penanggungjawab}} {{kegiatan}} {{sub_kegiatan}} {{tanggal_nota}} {{tanggal_huruf}} {{tabel_barang_singkat}} {{tabel_barang_lengkap}} {{tabel_barang_lampiran}} {{jumlah_seluruhnya}} {{terbilang}}`}</code></div>
            </div>
          ) : <p>Pilih template atau tambahkan jenis dokumen baru.</p>}
        </section>
      )}

      {previewPackageId && (() => {
        const previewPackage = packages.find(pkg => pkg.id === previewPackageId);
        if (!previewPackage) return null;
        const packageTemplates = getPackageTemplates(false);
        const visibleTemplates = previewDocumentCode === "ALL"
          ? packageTemplates
          : packageTemplates.filter(template =>
              template.code.toLocaleUpperCase("id-ID") === previewDocumentCode
            );
        return (
          <div className="lpj-modal-backdrop" role="presentation">
            <div className="lpj-package-modal" role="dialog" aria-modal="true" aria-label="Preview paket LPJ">
              <div className="lpj-modal-header">
                <div>
                  <span className="lpj-eyebrow">Preview Paket</span>
                  <h2>Paket {String(previewPackage.sequence_number).padStart(3, "0")} · {previewPackage.activity_name}</h2>
                </div>
                <button type="button" className="lpj-icon-button" aria-label="Tutup preview" onClick={() => setPreviewPackageId(null)}><X size={18} /></button>
              </div>
              <nav className="lpj-preview-tabs" aria-label="Dokumen paket">
                <button type="button" className={previewDocumentCode === "ALL" ? "active" : ""} onClick={() => setPreviewDocumentCode("ALL")}>Semua 8 Dokumen</button>
                {packageTemplates.map((template, index) => (
                  <button
                    type="button"
                    key={template.id ?? template.code}
                    className={previewDocumentCode === template.code ? "active" : ""}
                    onClick={() => setPreviewDocumentCode(template.code)}
                  >
                    {index + 1}. {template.name}
                    <small>{template.orientation === "landscape" ? "Landscape" : "Portrait"}</small>
                  </button>
                ))}
              </nav>
              <div className="lpj-preview-toolbar">
                <span>{visibleTemplates.length} dokumen · Urutan NP, FTB, PB, Lampiran PB, BAST, Lampiran BAST, PDB, Lampiran PDB</span>
                <button type="button" className="lpj-primary" onClick={() => printPackage(previewPackage)}><Printer size={16} /> Cetak Paket</button>
              </div>
              <div className="lpj-package-preview-pages">
                {visibleTemplates.map(template => (
                  <section key={template.id ?? template.code} className={`lpj-preview-page lpj-preview-${template.orientation}`}>
                    <div className="lpj-preview-page-meta">
                      <strong>{template.name}</strong>
                      <span>{template.orientation === "landscape" ? "Landscape" : "Portrait"}</span>
                    </div>
                    <label className="lpj-letterhead-override">
                      Kop Surat Dokumen
                      <select
                        value={Object.prototype.hasOwnProperty.call(previewPackage.letterhead_overrides ?? {}, template.code)
                          ? (previewPackage.letterhead_overrides?.[template.code] || "__none__")
                          : "__template__"}
                        onChange={event => void savePackageLetterheadOverride(previewPackage, template.code, event.target.value)}
                      >
                        <option value="__template__">Ikuti pilihan kop Template HTML</option>
                        <option value="__none__">Tanpa Kop</option>
                        <option value={SCHOOL_OFFICIAL_LETTERHEAD}>Kop Resmi Sekolah (Teks Tajam)</option>
                        {letterheads.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                      </select>
                    </label>
                    <div dangerouslySetInnerHTML={{ __html: buildDocument(template, previewPackage, {}, packageLetterheadId(previewPackage, template)) }} />
                  </section>
                ))}
              </div>
            </div>
          </div>
        );
      })()}

      {deletePackageTarget && (
        <div className="lpj-modal-backdrop" role="presentation">
          <div className="lpj-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="lpj-delete-title">
            <h2 id="lpj-delete-title">Hapus Paket LPJ?</h2>
            <p>
              Paket <strong>{String(deletePackageTarget.sequence_number).padStart(3, "0")} · {deletePackageTarget.activity_name}</strong> beserta seluruh baris barangnya akan dihapus permanen.
            </p>
            <div className="lpj-confirm-actions">
              <button type="button" className="lpj-secondary" disabled={deletingPackage} onClick={() => setDeletePackageTarget(null)}>Batal</button>
              <button type="button" className="lpj-danger" disabled={deletingPackage} onClick={() => void deletePackage()}>
                {deletingPackage ? "Menghapus..." : "Ya, Hapus Paket"}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteLetterheadTarget && (
        <div className="lpj-modal-backdrop" role="presentation">
          <div className="lpj-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="lpj-delete-letterhead-title">
            <h2 id="lpj-delete-letterhead-title">Hapus Gambar Kop?</h2>
            <p>Gambar kop <strong>{deleteLetterheadTarget.name}</strong> akan dihapus dari Master Kop Surat LPJ. Template terkait akan beralih ke Tanpa Kop.</p>
            <div className="lpj-confirm-actions">
              <button type="button" className="lpj-secondary" disabled={letterheadBusy} onClick={() => setDeleteLetterheadTarget(null)}>Batal</button>
              <button type="button" className="lpj-danger" disabled={letterheadBusy} onClick={() => void deleteLetterhead()}>
                {letterheadBusy ? "Menghapus..." : "Ya, Hapus Kop"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function letterheadImageHtml(letterhead: Letterhead): string {
  return `<img class="lpj-letterhead-image" src="${escapeHtml(letterhead.image_url)}" alt="${escapeHtml(letterhead.name)}" style="width:100%;height:auto;max-height:45mm;object-fit:contain;display:block;margin:0 0 5mm 0;border:none;background:transparent;mix-blend-mode:multiply">`;
}

function openPrintWindow(sections: string) {
  if (typeof document === "undefined") return;
  const printHtml = `<!doctype html><html><head><title>Cetak LPJ</title><style>
@page lpj_f4_portrait{size:215mm 330mm;margin:14mm}
@page lpj_f4_landscape{size:330mm 215mm;margin:12mm 14mm 12mm 14mm}
*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;box-sizing:border-box}
html,body{margin:0;padding:0;color:#111;font-family:"Times New Roman","Liberation Serif",serif;font-size:11pt;line-height:1.35}
.lpj-page{width:auto;min-height:0;margin:0;padding:0;transform:none;zoom:1;box-shadow:none}
.lpj-portrait{page:lpj_f4_portrait}.lpj-landscape{page:lpj_f4_landscape}
.lpj-page:not(:last-child){break-after:page;page-break-after:always}
.lpj-page:last-child{break-after:auto;page-break-after:auto}
.lpj-letterhead-image{width:100%;height:auto;max-height:45mm;object-fit:contain;display:block;margin:0 0 5mm 0;border:none;background:transparent;mix-blend-mode:multiply}
.lpj-official-letterhead{width:100%;border:0;border-collapse:collapse;table-layout:fixed;margin:0}
.lpj-official-letterhead td{border:0;padding:0}
.lpj-official-letterhead-logo{width:25mm;text-align:center;vertical-align:middle}
.lpj-official-letterhead-logo img{display:block;width:auto;height:22mm;max-width:22mm;object-fit:contain;margin:0 auto;border:0;background:transparent;box-shadow:none;padding:0}
.lpj-official-letterhead-text{text-align:center;font-family:"Times New Roman","Liberation Serif",serif;line-height:1.15}
.lpj-official-government,.lpj-official-school{font-size:13.5pt;font-weight:bold;text-transform:uppercase}
.lpj-official-department{font-size:12.5pt;font-weight:bold;text-transform:uppercase}
.lpj-official-address{margin-top:1mm;font-size:8.75pt;font-weight:normal}
.lpj-official-letterhead-rule{height:0;border-bottom:2.5pt solid #0b2458;margin:0 0 4mm}
h1,h2,h3,h4{font-size:13pt;font-weight:bold}
.lpj-table{width:100%;border-collapse:collapse;table-layout:auto;font-size:10pt}
.lpj-table th,.lpj-table td{border:1px solid #111;padding:1.5mm 2.5mm;break-inside:avoid;page-break-inside:avoid}
table{border-collapse:collapse;table-layout:auto}
td,th{break-inside:avoid;page-break-inside:avoid}
.lpj-landscape-table{font-size:9.5pt}
.lpj-sign-grid,.lpj-sign-grid>div,.lpj-receipt-signature{break-inside:avoid;page-break-inside:avoid}
.lpj-sign-grid{display:flex;justify-content:space-around;text-align:center;margin-top:8mm}
.lpj-sign-grid>div{width:30%}
.lpj-official-letterhead{width:100%;border:0;border-collapse:collapse;table-layout:fixed;margin:0}
.lpj-official-letterhead td{border:0;padding:0}
.lpj-official-letterhead-logo{width:25mm;text-align:center;vertical-align:middle}
.lpj-official-letterhead-logo img{display:block;width:auto;height:22mm;max-width:22mm;object-fit:contain;margin:0 auto;border:0;background:transparent;box-shadow:none;padding:0}
.lpj-official-letterhead-text{text-align:center;font-family:"Times New Roman","Liberation Serif",serif;line-height:1.15}
.lpj-official-government,.lpj-official-school{font-size:13.5pt;font-weight:bold;text-transform:uppercase}
.lpj-official-department{font-size:12.5pt;font-weight:bold;text-transform:uppercase}
.lpj-official-address{margin-top:1mm;font-size:8.75pt;font-weight:normal}
.lpj-official-letterhead-rule{height:0;border-bottom:2.5pt solid #0b2458;margin:0 0 4mm}
.lpj-np-frame{box-sizing:border-box;min-height:290mm;display:flex;flex-direction:column;border:3px double #111;padding:2mm 3mm 5mm;font-family:"Times New Roman","Liberation Serif",serif;font-size:9.5pt;line-height:1.35;color:#111}
.lpj-np-kop{width:100%;border-collapse:collapse;table-layout:fixed;text-align:center}
.lpj-np-kop td{border:0;padding:0}
.lpj-np-logo{width:18mm}
.lpj-np-logo img{display:block;width:17mm;height:17mm;object-fit:contain;margin:auto}
.lpj-np-kop-text{font-family:Arial,sans-serif;font-size:10pt;line-height:1.15}
.lpj-np-kop-text strong,.lpj-np-kop-text b{font-size:10pt}
.lpj-np-address{padding-top:1mm!important;text-align:center;font-family:Arial,sans-serif;font-size:7pt;line-height:1.15}
.lpj-np-header{padding:1mm 0 2mm;border-bottom:1px solid #111}
.lpj-np-title{margin:8mm 0 0;text-align:center;font-size:10pt;font-weight:bold;letter-spacing:2px}
.lpj-np-number{margin:0 0 7mm;text-align:center;font-family:Arial,sans-serif;font-size:8pt}
.lpj-np-red{color:#e00000}
.lpj-np-parties{display:grid;grid-template-columns:14mm 5mm minmax(0,1fr);gap:1mm 0;margin:0 1mm 4mm;font-size:8.5pt}
.lpj-np-recipient{grid-column:1/-1;display:grid;grid-template-columns:14mm 5mm minmax(0,1fr);margin-top:3mm}
.lpj-np-recipient-details{grid-column:3;line-height:1.35}
.lpj-np-body{margin:0 1mm 4mm;font-size:8.5pt}
.lpj-np-items{width:90%!important;margin:0 auto 4mm;border-collapse:collapse;table-layout:fixed;font-family:Arial,sans-serif;font-size:8pt}
.lpj-np-items th,.lpj-np-items td{height:5mm;border:1px solid #111;padding:.5mm 1mm;vertical-align:middle}
.lpj-np-items th{text-align:center;font-weight:bold}
.lpj-np-items th:nth-child(1),.lpj-np-items td:nth-child(1){width:8%;text-align:center}
.lpj-np-items th:nth-child(2),.lpj-np-items td:nth-child(2){width:27%}
.lpj-np-items th:nth-child(3),.lpj-np-items td:nth-child(3){width:12%;text-align:center}
.lpj-np-items th:nth-child(4),.lpj-np-items td:nth-child(4){width:14%;text-align:center}
.lpj-np-items th:nth-child(5),.lpj-np-items td:nth-child(5){width:39%}
.lpj-np-closing{margin:0 1mm;font-size:8.5pt}
.lpj-np-signature{margin:8mm 4mm 0 auto;width:48%;text-align:center;font-size:8.5pt}
.lpj-np-signature-date{margin-bottom:5mm}
.lpj-np-signature-title{min-height:12mm}
.lpj-np-signer{display:inline-block;margin-top:3mm;border-bottom:1px solid #111;font-weight:bold}
.lpj-np-signer-nip{font-size:7.5pt;text-align:left}
@media print{
  html,body{width:auto!important;min-height:0!important;margin:0!important;padding:0!important}
  .lpj-page{transform:none!important;zoom:1!important;width:auto!important;box-shadow:none!important}
}
</style></head><body>${sections}</body></html>`;
  const iframe = document.createElement("iframe");
  iframe.setAttribute("title", "Cetak Laporan Pertanggung Jawaban");
  iframe.style.position = "fixed";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.opacity = "0";
  iframe.style.pointerEvents = "none";
  iframe.setAttribute("srcdoc", printHtml);
  document.body.appendChild(iframe);
  iframe.onload = () => {
    window.setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      window.setTimeout(() => iframe.remove(), 1000);
    }, 400);
  };
}
