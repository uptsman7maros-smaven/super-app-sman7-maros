import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { formatIndonesianDate } from "./formatters";
import "./kelulusan.css";

type VerificationResult = {
  valid: boolean;
  student_name?: string;
  nisn_masked?: string | null;
  skl_number?: string;
  status?: string;
  skl_issue_date?: string | null;
  tte_status?: "BELUM_DIMINTA" | "MENUNGGU_TTE" | "SUDAH_DITANDATANGANI" | "GAGAL" | null;
  school_name?: string;
};

function isVerificationResult(value: unknown): value is VerificationResult {
  return typeof value === "object"
    && value !== null
    && "valid" in value
    && typeof value.valid === "boolean";
}

export default function PublicSklVerification({ token }: { token: string }) {
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.rpc("verify_skl_qr", { p_token: token }))
      .then(({ data, error: rpcError }) => {
        if (!active) return;
        if (rpcError) setError(rpcError.message);
        else if (isVerificationResult(data)) setResult(data);
        else setError("Respons verifikasi SKL tidak sesuai format.");
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : "Verifikasi SKL gagal.");
      });
    return () => { active = false; };
  }, [token]);

  return (
    <main className="graduation-page graduation-public-verification">
      <header className="graduation-hero">
        <span className="graduation-eyebrow"><ShieldCheck size={15} /> VERIFIKASI DOKUMEN</span>
        <h1>Keaslian SKL</h1>
        <p>{result?.school_name || "UPT SMA Negeri 7 Maros"}</p>
      </header>
      <section className="graduation-panel" aria-live="polite">
        {error ? <div className="graduation-alert" role="alert">{error}</div>
          : !result ? <p className="graduation-loading">Memeriksa dokumen…</p>
            : result.valid ? (
              <>
                <h2 className="graduation-verification-valid"><ShieldCheck size={21} /> Dokumen terverifikasi</h2>
                <dl className="graduation-verification-list">
                  <div><dt>Nama</dt><dd>{result.student_name || "—"}</dd></div>
                  <div><dt>NISN</dt><dd>{result.nisn_masked || "—"}</dd></div>
                  <div><dt>Nomor SKL</dt><dd>{result.skl_number || "—"}</dd></div>
                  <div><dt>Status</dt><dd>{result.status || "—"}</dd></div>
                  <div><dt>Tanggal terbit</dt><dd>{formatIndonesianDate(result.skl_issue_date)}</dd></div>
                  <div><dt>Status TTE</dt><dd>{result.tte_status === "SUDAH_DITANDATANGANI"
                    ? "Ditandatangani elektronik"
                    : result.tte_status === "MENUNGGU_TTE"
                      ? "Menunggu tanda tangan elektronik"
                      : result.tte_status === "GAGAL"
                        ? "Tanda tangan elektronik gagal"
                        : "Belum diminta"}</dd></div>
                </dl>
              </>
            ) : <div className="graduation-alert" role="status">Dokumen tidak valid atau belum diterbitkan.</div>}
      </section>
    </main>
  );
}
