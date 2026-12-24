import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Printer, RefreshCw, Save, Trash2, Upload } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useSchoolContext } from "../../context/useSchoolContext";
import { getSchoolLetterhead } from "../../services/masterDataService";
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
  account_code: string;
  item_description: string;
  quantity: number;
  unit_name: string;
  unit_price: number;
  budget_amount: number;
  source_name?: string | null;
};
type Vendor = { id?: string; name: string; tagline: string; address: string; phone: string; responsible_name: string; logo_url: string; is_active?: boolean };
type Official = { id?: string; official_role: string; full_name: string; nip: string; position: string; is_active?: boolean };
type Template = { id?: string; code: string; name: string; orientation: "portrait" | "landscape"; html_content: string; number_pattern: string; is_active: boolean; is_builtin?: boolean };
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
};

const EMPTY_ITEM: PackageItem = { item_description: "", quantity: 1, unit_name: "buah", unit_price: 0, keterangan: "" };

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

function isRepeatedPdfHeaderOrFooter(value: string): boolean {
  const text = normalizedPdfText(value).toLocaleUpperCase("id-ID");
  return (
    /KODE\s+KOMPONEN|KOMPONEN\s+BARU|KODE\s+SUB\s+KEGIATAN|SUB\s+KEGIATAN|(^|\s)SNP($|\s)/i.test(text)
    || /ARKAS\s+BOS\s+2026/i.test(text)
    || /(^|\s)TOTAL(?:\s|$)/i.test(text)
  );
}

function isItalicPdfItem(item: PdfTextItem): boolean {
  const fontName = (item.fontName ?? "").toLocaleLowerCase("id-ID");
  const skew = item.transform[2] ?? 0;
  return /italic|oblique/.test(fontName) || Math.abs(skew) > 0.001;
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

const ALLOWED_TAGS = new Set(["a","b","blockquote","br","caption","col","colgroup","div","em","h1","h2","h3","h4","h5","h6","hr","i","li","ol","p","s","span","strong","sub","sup","table","tbody","thead","tfoot","tr","td","th","ul","img"]);
const ALLOWED_STYLES = new Set(["text-align","font-size","font-weight","font-family","line-height","margin","margin-top","margin-right","margin-bottom","margin-left","padding","padding-top","padding-right","padding-bottom","padding-left","width","height","min-height","max-width","border","border-collapse","border-spacing","border-width","border-style","border-color","border-top","border-right","border-bottom","border-left","background","background-color","color","display","vertical-align","page-break-before","page-break-after","break-before","break-after"]);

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

export default function LpjModule({ currentUser }: { currentUser: LpjUser }) {
  const { schoolSettings } = useSchoolContext();
  const [tab, setTab] = useState<"packages" | "create" | "master" | "templates">("packages");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [packages, setPackages] = useState<LpjPackage[]>([]);
  const [packageItems, setPackageItems] = useState<Record<string, PackageItem[]>>({});
  const [accountCodes, setAccountCodes] = useState<AccountCode[]>([]);
  const [rkasItems, setRkasItems] = useState<RkasItem[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [officials, setOfficials] = useState<Official[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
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
      RC: "No. {seq}/RC/{unit}/{city}/{year}",
    },
  });
  const [accountPreview, setAccountPreview] = useState<AccountCode[]>([]);
  const [rkasPreview, setRkasPreview] = useState<RkasItem[]>([]);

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
    const [pkgRes, accountRes, rkasRes, vendorRes, officialRes, templateRes, settingsRes] = await Promise.all([
      supabase.from("lpj_packages").select("*").order("year_number", { ascending: false }).order("sequence_number", { ascending: false }),
      supabase.from("lpj_account_codes").select("*").order("code"),
      supabase.from("lpj_rkas_items").select("*").order("activity_name").order("item_description"),
      supabase.from("lpj_vendors").select("*").order("name"),
      supabase.from("lpj_officials").select("*").order("official_role"),
      supabase.from("lpj_document_templates").select("*").order("code"),
      supabase.from("lpj_settings").select("*").eq("id", 1).maybeSingle(),
    ]);
    if (!pkgRes.error) setPackages((pkgRes.data ?? []) as LpjPackage[]);
    if (!accountRes.error) setAccountCodes((accountRes.data ?? []) as AccountCode[]);
    if (!rkasRes.error) setRkasItems((rkasRes.data ?? []) as RkasItem[]);
    if (!vendorRes.error) setVendors((vendorRes.data ?? []) as Vendor[]);
    if (!officialRes.error) setOfficials((officialRes.data ?? []) as Official[]);
    if (!templateRes.error) setTemplates((templateRes.data ?? []) as Template[]);
    if (!settingsRes.error && settingsRes.data) setSettings(settingsRes.data as typeof settings);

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
    const sampleKop = `<table style="width:100%;border-collapse:collapse"><tr><td style="width:18%;text-align:center"><img src="${provinceLogoUrl}" alt="Logo Provinsi Sulawesi Selatan" style="width:72px;height:72px;object-fit:contain"></td><td style="width:64%;text-align:center"><strong>UPT SMA NEGERI 7 MAROS</strong><br><span>Logo Sekolah &amp; Kop Surat</span></td><td style="width:18%;text-align:center"><img src="${schoolLogoUrl}" alt="Logo SMAN 7 Maros" style="width:72px;height:72px;object-fit:contain"></td></tr></table>`;
    let preview = sanitizeHtml(selectedTemplate.html_content);
    preview = preview
      .replaceAll("{{logo_provinsi_url}}", `<img src="${provinceLogoUrl}" alt="Logo Provinsi Sulawesi Selatan" style="width:72px;height:72px;object-fit:contain">`)
      .replaceAll("{{logo_sekolah_url}}", `<img src="${schoolLogoUrl}" alt="Logo SMAN 7 Maros" style="width:72px;height:72px;object-fit:contain">`)
      .replaceAll("{{kop_sekolah}}", sampleKop);
    return sanitizeHtml(preview);
  }, [selectedTemplate, schoolSettings]);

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
    const rows: AccountCode[] = [];
    const seen = new Set<string>();
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const lines = pdfTextLines(content.items);
      let columnX: { componentCode: number; componentName: number; subCode: number; subName: number; snp: number } | null = null;

      for (const line of lines) {
        for (const item of line.items) {
          const text = normalizedPdfText(item.str).toLocaleUpperCase("id-ID");
          if (/KODE\s+KOMPONEN/.test(text) && !columnX) columnX = { componentCode: item.transform[4] ?? 0, componentName: (item.transform[4] ?? 0) + 90, subCode: (item.transform[4] ?? 0) + 260, subName: (item.transform[4] ?? 0) + 350, snp: (item.transform[4] ?? 0) + 560 };
          if (/KOMPONEN\s+BARU/.test(text) && columnX) columnX.componentName = item.transform[4] ?? columnX.componentName;
          if (/KODE\s+SUB\s+KEGIATAN/.test(text) && columnX) columnX.subCode = item.transform[4] ?? columnX.subCode;
          if (/SUB\s+KEGIATAN/.test(text) && columnX) columnX.subName = item.transform[4] ?? columnX.subName;
          if (/^SNP$/.test(text) && columnX) columnX.snp = item.transform[4] ?? columnX.snp;
        }
      }

      for (const line of lines) {
        const fullText = normalizedPdfText(line.items.map(item => item.str).join(" "));
        if (!fullText || isRepeatedPdfHeaderOrFooter(fullText)) continue;

        let componentCode = "";
        let componentName = "";
        let subCode = "";
        let subName = "";
        let snp = "";

        if (columnX) {
          const columns = {
            componentCode: [] as string[],
            componentName: [] as string[],
            subCode: [] as string[],
            subName: [] as string[],
            snp: [] as string[],
          };
          for (const item of line.items) {
            const x = item.transform[4] ?? 0;
            const distances = [
              [Math.abs(x - columnX.componentCode), "componentCode"],
              [Math.abs(x - columnX.componentName), "componentName"],
              [Math.abs(x - columnX.subCode), "subCode"],
              [Math.abs(x - columnX.subName), "subName"],
              [Math.abs(x - columnX.snp), "snp"],
            ] as const;
            const nearest = [...distances].sort((a, b) => a[0] - b[0])[0]?.[1];
            if (nearest) columns[nearest].push(normalizedPdfText(item.str));
          }
          componentCode = columns.componentCode.join(" ");
          componentName = columns.componentName.join(" ");
          subCode = columns.subCode.join(" ");
          subName = columns.subName.join(" ");
          snp = columns.snp.join(" ");
        }

        const componentMatch = fullText.match(/\b(\d{2}\.\d{2})\b/);
        const subMatch = fullText.match(/\b(\d{2}\.\d{2}\.\d{2})\b/);
        if (!subMatch && !/^\d{2}\.\d{2}/.test(componentCode)) continue;

        componentCode = /^\d{2}\.\d{2}$/.test(componentCode) ? componentCode : (componentMatch?.[1] ?? "");
        subCode = /^\d{2}\.\d{2}\.\d{2}$/.test(subCode) ? subCode : (subMatch?.[1] ?? "");
        if (!subCode) continue;

        const remainingText = fullText
          .replace(componentCode, "")
          .replace(subCode, "")
          .replace(/\bSNP\b/gi, "")
          .replace(/\s+/g, " ")
          .trim();
        if (!componentName) componentName = remainingText;
        if (!subName) subName = remainingText;

        const key = `${componentCode}|${subCode}|${subName}|${snp}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push({
          code: subCode,
          description: subName || remainingText,
          component_code: componentCode,
          component_name: componentName,
          sub_activity_code: subCode,
          sub_activity_name: subName,
          snp,
          source_name: file.name,
        });
      }
    }
    setAccountPreview(rows.filter(row => row.component_code && row.sub_activity_code));
  };

  const importRkas = async (file: File) => {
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
      const pdfjs = await import("pdfjs-dist");
      const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      const document = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      let activity = "";
      let componentCode = "";
      let subActivityCode = "";
      let subActivityName = "";
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
        const page = await document.getPage(pageNumber);
        const content = await page.getTextContent();
        const lines = pdfTextLines(content.items);
        for (const line of lines) {
          const fullText = normalizedPdfText(line.items.map(item => item.str).join(" "));
          if (!fullText || isRepeatedPdfHeaderOrFooter(fullText) || /ARKAS\s+BOS\s+2026/i.test(fullText)) continue;

          const italicText = normalizedPdfText(line.items
            .filter(isItalicPdfItem)
            .map(item => item.str)
            .join(" "));
          if (italicText && !/\d/.test(italicText)) {
            activity = italicText;
          }

          const componentMatch = fullText.match(/\b(\d{2}\.\d{2})\b/);
          const subMatch = fullText.match(/\b(\d{2}\.\d{2}\.\d{2})\b/);
          if (subMatch) {
            subActivityCode = subMatch[1];
            subActivityName = normalizedPdfText(fullText.replace(subMatch[1], "").replace(/\bKomponen\b/gi, "").trim());
          } else if (componentMatch) {
            componentCode = componentMatch[1];
          }

          const accountMatches = [...fullText.matchAll(/\b\d+(?:\.\d+){2,}\b/g)]
            .map(match => match[0])
            .filter(code => code !== subActivityCode);
          const accountCode = accountMatches.sort((a, b) => b.length - a.length)[0] ?? "";
          if (!accountCode) continue;

          const itemDescription = normalizedPdfText(fullText
            .replace(accountCode, "")
            .replace(subActivityCode, "")
            .replace(componentCode, "")
            .replace(/\s+/g, " ")
            .trim());
          if (!itemDescription || isRepeatedPdfHeaderOrFooter(itemDescription)) continue;

          rows.push({
            activity_name: activity,
            sub_activity_name: subActivityName,
            component_code: componentCode,
            sub_activity_code: subActivityCode,
            account_code: accountCode,
            item_description: itemDescription,
            quantity: 1,
            unit_name: "paket",
            unit_price: 0,
            budget_amount: 0,
            source_name: file.name,
          });
        }
      }
    }
    setRkasPreview(rows);
    setMessage(rows.length ? `${rows.length} baris RKAS berhasil dibaca.` : "Tidak ada baris tabel RKAS yang terdeteksi.");
  };

  const saveAccountPreview = async () => {
    if (!isAdmin || !accountPreview.length) return;
    const { error } = await supabase.from("lpj_account_codes").upsert(accountPreview);
    setMessage(error ? `Gagal menyimpan kode rekening: ${error.message}` : "Kode Rekening berhasil disimpan.");
    await reload();
  };

  const saveRkasPreview = async () => {
    if (!isAdmin || !rkasPreview.length) return;
    const { error } = await supabase.from("lpj_rkas_items").insert(rkasPreview);
    setMessage(error ? `Gagal menyimpan RKAS: ${error.message}` : "RKAS berhasil disinkronkan.");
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

  const buildDocument = (template: Template, pkg: LpjPackage) => {
    const vendor = pkg.vendor_snapshot as Record<string, string>;
    const officialsSnapshot = pkg.officials_snapshot as Record<string, Record<string, string>>;
    const itemRows = packageItems[pkg.id] ?? [];
    const schoolLetterhead = getSchoolLetterhead(schoolSettings, "1");
    const provinceLogoUrl = schoolSettings?.province_logo_url?.trim() || "/logo-provinsi-sulsel.svg";
    const schoolLogoUrl = schoolSettings?.logo_url?.trim() || "/logo-sekolah.png";
    const kop = `<table style="width:100%;border-collapse:collapse"><tr><td style="width:18%;text-align:center"><img src="${escapeHtml(provinceLogoUrl)}" alt="Logo Provinsi Sulawesi Selatan" style="width:72px;height:72px;object-fit:contain"></td><td style="width:64%;text-align:center"><strong>${escapeHtml(schoolLetterhead.school_name)}</strong><br><span>${schoolSettings?.npsn ? `NPSN ${schoolSchoolNpsn(schoolSettings.npsn)}` : ""}</span><br><span>${escapeHtml(schoolLetterhead.letterhead)}</span></td><td style="width:18%;text-align:center"><img src="${escapeHtml(schoolLogoUrl)}" alt="Logo SMAN 7 Maros" style="width:72px;height:72px;object-fit:contain"></td></tr></table>`;
    const shortRows = itemRows.map((item, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(item.item_description)}</td><td>${item.quantity}</td><td>${escapeHtml(item.unit_name)}</td></tr>`).join("");
    const fullRows = itemRows.map((item, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(item.item_description)}</td><td>${item.quantity}</td><td>${escapeHtml(item.unit_name)}</td><td>${rupiah(item.unit_price)}</td><td>${rupiah(item.quantity * item.unit_price)}</td></tr>`).join("");
    const lampRows = itemRows.map((item, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(item.item_description)}</td><td>${pkg.np_number}</td><td>${item.quantity} ${escapeHtml(item.unit_name)}</td><td>${rupiah(item.unit_price)}</td><td>${rupiah(item.quantity * item.unit_price)}</td><td>${escapeHtml(item.keterangan)}</td></tr>`).join("");
    const principal = officialsSnapshot.kepala_sekolah ?? {};
    const htmlFragments: Record<string, string> = {
      kop_sekolah: kop,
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
      rc_number: pkg.rc_number,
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
      keterangan_paket: pkg.package_title,
    };
    let html = template.html_content;
    for (const [token, value] of Object.entries(htmlFragments)) html = html.replaceAll(`{{${token}}}`, value);
    for (const [token, value] of Object.entries(officialValues)) html = html.replaceAll(`{{${token}}}`, escapeHtml(value));
    return sanitizeHtml(html);
  };

  const printPackage = (pkg: LpjPackage, templateCode?: string) => {
    const selected = templateCode ? templates.find(template => template.code === templateCode) : null;
    const chosen = selected ? [selected] : templates.filter(template => template.is_active);
    const sections = chosen.map(template => `<section class="lpj-page lpj-${template.orientation}">${buildDocument(template, pkg)}</section>`).join("");
    openPrintWindow(sections);
  };

  const printAllPackages = () => {
    const sections = packages.flatMap(pkg =>
      templates.filter(template => template.is_active).map(template => `<section class="lpj-page lpj-${template.orientation}">${buildDocument(template, pkg)}</section>`)
    ).join("");
    openPrintWindow(sections);
  };

  const saveTemplate = async () => {
    if (!isAdmin || !selectedTemplate) return;
    const row = { code: selectedTemplate.code, name: selectedTemplate.name, orientation: selectedTemplate.orientation, html_content: sanitizeHtml(selectedTemplate.html_content), number_pattern: selectedTemplate.number_pattern, is_active: selectedTemplate.is_active };
    const { error } = await supabase.from("lpj_document_templates").upsert(row, { onConflict: "code" });
    setMessage(error ? `Gagal menyimpan template: ${error.message}` : "Template LPJ berhasil disimpan.");
    await reload();
  };

  const addTemplate = () => {
    setSelectedTemplate({ code: `DOC_${Date.now()}`, name: "Jenis Dokumen Baru", orientation: "portrait", html_content: "<h3 style=\"text-align:center\">JUDUL DOKUMEN</h3><p>{{kegiatan}}</p><table class=\"lpj-table\"><tbody>{{tabel_barang_lengkap}}</tbody></table>", number_pattern: "No. {seq}/DOC/BOSP-SMAN7/MRS/{year}", is_active: true });
  };

  const selectedVendor = vendors.find(vendor => vendor.id === form.vendor_id);

  return (
    <div className="lpj-module">
      <header className="lpj-header">
        <div>
          <span className="lpj-eyebrow">Administrasi Keuangan</span>
          <h1>Laporan Pertanggung Jawaban</h1>
        </div>
        <button type="button" className="lpj-secondary" onClick={() => void reload()}><RefreshCw size={16} /> Muat ulang</button>
      </header>

      <nav className="lpj-tabs" aria-label="Tab LPJ">
        <button type="button" className={tab === "packages" ? "active" : ""} onClick={() => setTab("packages")}>Paket LPJ</button>
        <button type="button" className={tab === "create" ? "active" : ""} onClick={() => setTab("create")}>+ Buat Paket LPJ Baru</button>
        {isAdmin && <button type="button" className={tab === "master" ? "active" : ""} onClick={() => setTab("master")}>Pengaturan / Master LPJ</button>}
        {isAdmin && <button type="button" className={tab === "templates" ? "active" : ""} onClick={() => setTab("templates")}>Template HTML</button>}
      </nav>

      {message && <div className="lpj-message" role="status">{message}</div>}

      {tab === "packages" && (
        <section className="lpj-panel">
          <div className="lpj-panel-heading">
            <h2>Daftar Paket LPJ</h2>
            <button type="button" className="lpj-primary" onClick={() => setTab("create")}><Plus size={16} /> Buat Paket</button>
            <button type="button" className="lpj-secondary" onClick={printAllPackages}><Printer size={16} /> Cetak Semua Paket</button>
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
                    {templates.filter(template => template.is_active).map(template => (
                      <button type="button" key={template.id ?? template.code} onClick={() => printPackage(pkg, template.code)}>{template.name}</button>
                    ))}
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

      {tab === "master" && isAdmin && (
        <section className="lpj-panel lpj-master">
          <h2>Pengaturan / Master LPJ</h2>
          <div className="lpj-master-grid">
            <article>
              <h3>Impor PDF Kode Rekening</h3>
              <label className="lpj-upload"><Upload size={16} /> Pilih PDF<input type="file" accept=".pdf" onChange={event => { const file = event.target.files?.[0]; if (file) void importAccountPdf(file); }} /></label>
              {accountPreview.map((row, index) => <div className="lpj-master-row lpj-account-preview-row" key={index}>
                <input aria-label="Kode Komponen" placeholder="Kode Komponen" value={row.component_code ?? ""} onChange={event => setAccountPreview(previous => previous.map((item, i) => i === index ? { ...item, component_code: event.target.value } : item))} />
                <input aria-label="Komponen Baru" placeholder="Komponen Baru" value={row.component_name ?? ""} onChange={event => setAccountPreview(previous => previous.map((item, i) => i === index ? { ...item, component_name: event.target.value } : item))} />
                <input aria-label="Kode Sub Kegiatan" placeholder="Kode Sub Kegiatan" value={row.sub_activity_code ?? row.code} onChange={event => setAccountPreview(previous => previous.map((item, i) => i === index ? { ...item, sub_activity_code: event.target.value, code: event.target.value } : item))} />
                <input aria-label="Sub Kegiatan" placeholder="Sub Kegiatan (Uraian Baru)" value={row.sub_activity_name ?? row.description} onChange={event => setAccountPreview(previous => previous.map((item, i) => i === index ? { ...item, sub_activity_name: event.target.value, description: event.target.value } : item))} />
                <input aria-label="SNP" placeholder="SNP" value={row.snp ?? ""} onChange={event => setAccountPreview(previous => previous.map((item, i) => i === index ? { ...item, snp: event.target.value } : item))} />
              </div>)}
              {accountPreview.length > 0 && <button type="button" className="lpj-primary" onClick={() => void saveAccountPreview()}>Simpan {accountPreview.length} Kode Rekening</button>}
            </article>

            <article>
              <h3>Impor & Sinkronisasi RKAS</h3>
              <label className="lpj-upload"><Upload size={16} /> PDF / XLSX / CSV<input type="file" accept=".pdf,.xlsx,.xls,.csv" onChange={event => { const file = event.target.files?.[0]; if (file) void importRkas(file); }} /></label>
              {rkasPreview.length > 0 && <div className="lpj-preview-list">{rkasPreview.slice(0, 20).map((row, index) => <div key={index}>
                {row.activity_name && <strong className="lpj-italic-activity">Kegiatan: {row.activity_name}</strong>}
                {row.component_code && <span>Komponen: {row.component_code}</span>}
                {row.sub_activity_code && <span>Sub Kegiatan: {row.sub_activity_code} {row.sub_activity_name}</span>}
                <span>{row.account_code} · {row.item_description}</span>
                <span>{row.quantity} {row.unit_name} · {rupiah(row.unit_price)}</span>
              </div>)}</div>}
              {rkasPreview.length > 0 && <button type="button" className="lpj-primary" onClick={() => void saveRkasPreview()}>Simpan {rkasPreview.length} baris RKAS</button>}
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
              {(["NP","FTB","PB","BAST","PDB","KWT","RC"] as const).map(code => (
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
            {templates.map(template => <button type="button" key={template.id ?? template.code} className={selectedTemplate?.code === template.code ? "active" : ""} onClick={() => setSelectedTemplate(template)}>{template.name}<small>{template.orientation}</small></button>)}
          </div>
          {selectedTemplate ? (
            <div className="lpj-template-workspace">
              <div className="lpj-template-fields">
                <label>Nama Dokumen<input value={selectedTemplate.name} onChange={event => setSelectedTemplate({ ...selectedTemplate, name: event.target.value })} /></label>
                <label>Kode<input value={selectedTemplate.code} onChange={event => setSelectedTemplate({ ...selectedTemplate, code: event.target.value })} /></label>
                <label>Orientasi<select value={selectedTemplate.orientation} onChange={event => setSelectedTemplate({ ...selectedTemplate, orientation: event.target.value as "portrait" | "landscape" })}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
                <label>Pola Nomor<input value={selectedTemplate.number_pattern} onChange={event => setSelectedTemplate({ ...selectedTemplate, number_pattern: event.target.value })} /></label>
                <button type="button" className="lpj-primary" onClick={() => void saveTemplate()}><Save size={15} /> Simpan Template</button>
              </div>
              <textarea className="lpj-html-editor" value={selectedTemplate.html_content} onChange={event => setSelectedTemplate({ ...selectedTemplate, html_content: event.target.value })} />
              <div className="lpj-preview">
                <h3>Live Preview</h3>
                <div dangerouslySetInnerHTML={{ __html: templatePreviewHtml }} />
              </div>
              <div className="lpj-token-list"><strong>Token dinamis:</strong> <code>{`{{logo_provinsi_url}} {{logo_sekolah_url}} {{np_number}} {{ftb_number}} {{pb_number}} {{bast_number}} {{pdb_number}} {{kwt_number}} {{rc_number}} {{kop_sekolah}} {{tabel_barang_singkat}} {{tabel_barang_lengkap}} {{tabel_barang_lampiran}} {{jumlah_seluruhnya}} {{terbilang}} {{tanggal_huruf}}`}</code></div>
            </div>
          ) : <p>Pilih template atau tambahkan jenis dokumen baru.</p>}
        </section>
      )}
    </div>
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function schoolSchoolNpsn(value: string): string {
  return value.replace(/[^\d]/g, "");
}

function openPrintWindow(sections: string) {
  const printWindow = window.open("", "_blank", "noopener,noreferrer");
  if (!printWindow) return;
  printWindow.document.write(`<!doctype html><html><head><title>Cetak LPJ</title><style>
@page lpj-portrait{size:A4 portrait;margin:12mm 14mm}@page lpj-landscape{size:A4 landscape;margin:10mm 12mm}
*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;box-sizing:border-box}
body{margin:0;color:#111;font-family:"Times New Roman",serif;font-size:11pt}
.lpj-page{width:100%;break-after:page}.lpj-page:last-child{break-after:auto}
.lpj-portrait{page:lpj-portrait}.lpj-landscape{page:lpj-landscape}
.lpj-table{width:100%;border-collapse:collapse}.lpj-table th,.lpj-table td{border:1px solid #111;padding:5px}.lpj-landscape-table{font-size:9pt}.lpj-rc-table{font-size:9pt}
.lpj-sign-grid{display:flex;justify-content:space-around;text-align:center;margin-top:24px}.lpj-sign-grid>div{width:30%}
@media print{body{width:100%}.lpj-page{break-inside:avoid}}
</style></head><body>${sections}</body></html>`);
  printWindow.document.close();
  printWindow.focus();
  window.setTimeout(() => printWindow.print(), 400);
}
