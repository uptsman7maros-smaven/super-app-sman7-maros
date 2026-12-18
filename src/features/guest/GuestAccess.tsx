import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAutoDismissMessage } from "../../hooks/useAutoDismissMessage";
import "./GuestAccess.css";

type GuestAccount = {
  email: string;
  full_name: string;
  status: "active" | "expired" | "revoked";
  expires_at: string;
};

type GuestIncomingLetter = {
  id: string;
  tracking_token: string;
  external_number: string;
  sender: string;
  subject: string;
  letter_date: string | null;
  received_date: string;
  letter_nature: string;
  follow_up_status: string;
};

type GuestDisposition = {
  id: string;
  incoming_id: string;
  instruction: string;
  status: string;
  follow_up_note: string | null;
  created_at: string;
};
type GuestTrackingStatus = { status: string; received_at: string | null };

const letterNatures = ["Biasa", "Segera", "Sangat Segera", "Rahasia", "Sangat Rahasia"];
const productionAppUrl = "https://super-app-sman7-maros.vercel.app/";

type GuestEmailConfirmation = {
  kind: "success" | "error";
  message: string;
};

function readGuestEmailConfirmation(): GuestEmailConfirmation | null {
  const search = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const error = search.get("error_description")
    ?? hash.get("error_description")
    ?? search.get("error")
    ?? hash.get("error");

  if (error) {
    return {
      kind: "error",
      message: "Tautan konfirmasi tidak valid atau sudah kedaluwarsa. Minta tautan baru atau masuk jika email sudah dikonfirmasi.",
    };
  }
  if (search.get("guestEmailConfirmation") !== "1") return null;

  return {
    kind: "success",
    message: "Email Akun Tamu berhasil dikonfirmasi. Anda dapat melanjutkan masuk melalui Portal Tamu.",
  };
}

function clearGuestEmailConfirmation() {
  const url = new URL(window.location.href);
  url.searchParams.delete("guestEmailConfirmation");
  url.searchParams.delete("error");
  url.searchParams.delete("error_description");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

function guestEmailRedirectUrl() {
  const configuredUrl = import.meta.env.VITE_PUBLIC_APP_URL?.trim();
  const redirectUrl = new URL(configuredUrl || window.location.origin);
  if (
    redirectUrl.protocol !== "https:"
    || ["localhost", "localhost.localdomain", "127.0.0.1", "::1"].includes(redirectUrl.hostname)
  ) {
    redirectUrl.href = productionAppUrl;
  }
  redirectUrl.searchParams.set("guestEmailConfirmation", "1");
  return redirectUrl.toString();
}

function GuestEmailConfirmationNotice({
  onContinue,
  continueLabel,
}: {
  onContinue: () => void;
  continueLabel: string;
}) {
  const [confirmation, setConfirmation] = useState(readGuestEmailConfirmation);
  if (!confirmation) return null;

  const continueToPortal = () => {
    clearGuestEmailConfirmation();
    setConfirmation(null);
    onContinue();
  };

  return (
    <div
      className={`guest-email-confirmation ${confirmation.kind === "error" ? "is-error" : "is-success"}`}
      role={confirmation.kind === "error" ? "alert" : "status"}
    >
      <strong>{confirmation.kind === "success" ? "Konfirmasi email berhasil" : "Konfirmasi email belum berhasil"}</strong>
      <p>{confirmation.message}</p>
      <button type="button" onClick={continueToPortal}>{continueLabel}</button>
    </div>
  );
}

function localDate() {
  const date = new Date();
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function GuestTrackingLookup() {
  const [token, setToken] = useState("");
  const [trackingStatus, setTrackingStatus] = useState<GuestTrackingStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function checkStatus(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setTrackingStatus(null);
    try {
      const cleanToken = token.trim();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cleanToken)) {
        throw new Error("Kode resi tidak valid.");
      }
      const { data, error: queryError } = await supabase.rpc("guest_track_letter", {
        p_tracking_token: cleanToken,
      });
      if (queryError) throw queryError;
      const row = Array.isArray(data) ? data[0] : data;
      if (!row || typeof row.status !== "string") {
        throw new Error("Data resi tidak ditemukan.");
      }
      setTrackingStatus({
        status: row.status,
        received_at: typeof row.received_at === "string" ? row.received_at : null,
      });
    } catch (lookupError) {
      setError(errorMessage(lookupError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="guest-access-card" aria-labelledby="guest-tracking-title">
      <header>
        <span className="guest-access-eyebrow">PELACAKAN SURAT</span>
        <h2 id="guest-tracking-title">Cek status dengan kode resi</h2>
        <p>Pelacakan hanya menampilkan status proses dan waktu surat diterima.</p>
      </header>
      <form className="guest-access-form" onSubmit={(event) => void checkStatus(event)}>
        <label>Kode resi
          <input required value={token} onChange={(event) => setToken(event.target.value)} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
        </label>
        <button className="guest-access-submit" type="submit" disabled={busy}>
          {busy ? "Memeriksa..." : "Cek Status"}
        </button>
      </form>
      {error && <p className="guest-access-error" role="alert">{error}</p>}
      {trackingStatus && (
        <p className="guest-access-message" role="status">
          Status: {trackingStatus.status.replaceAll("_", " ")}
          {trackingStatus.received_at
            ? ` · Diterima ${new Date(trackingStatus.received_at).toLocaleString("id-ID")}`
            : ""}
        </p>
      )}
    </section>
  );
}

export function GuestAccountAccess() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useAutoDismissMessage(message, setMessage);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setBusy(true);

    try {
      if (mode === "register") {
        const name = fullName.trim();
        if (name.length < 2 || name.length > 150) {
          throw new Error("Nama lengkap harus terdiri dari 2–150 karakter.");
        }
        if (password.length < 8) {
          throw new Error("Password minimal 8 karakter.");
        }

        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim().toLowerCase(),
          password,
          options: {
            emailRedirectTo: guestEmailRedirectUrl(),
            data: { account_type: "guest", full_name: name },
          },
        });
        if (signUpError) throw signUpError;

        setPassword("");
        setMessage(data.session
          ? "Akun Tamu berhasil dibuat. Anda dapat mengisi surat dan lembar disposisi di halaman ini."
          : "Pendaftaran berhasil. Periksa email untuk konfirmasi, lalu masuk melalui portal Tamu.");
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });
        if (signInError) throw signInError;
        setPassword("");
      }
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="guest-access-card" aria-labelledby="guest-access-title">
        <GuestEmailConfirmationNotice
          onContinue={() => setMode("login")}
          continueLabel="Lanjut masuk Portal Tamu"
        />
        <header>
          <span className="guest-access-eyebrow">LAYANAN SURAT TAMU</span>
          <h1 id="guest-access-title">{mode === "register" ? "Daftar Akun Tamu" : "Login Akun Tamu"}</h1>
          <p>Akun ini hanya dapat mengirim dan melihat surat serta lembar disposisi milik sendiri.</p>
        </header>
        <div className="guest-access-switch" aria-label="Pilih tindakan akun tamu">
          <button type="button" aria-pressed={mode === "login"} onClick={() => { setMode("login"); setError(""); setMessage(""); }}>
            Login
          </button>
          <button type="button" aria-pressed={mode === "register"} onClick={() => { setMode("register"); setError(""); setMessage(""); }}>
            Daftar
          </button>
        </div>
        <form className="guest-access-form" onSubmit={(event) => void submit(event)}>
          {mode === "register" && (
            <label>
              Nama lengkap
              <input
                autoComplete="name"
                maxLength={150}
                minLength={2}
                required
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
              />
            </label>
          )}
          <label>
            Email
            <input
              autoComplete="email"
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            Password
            <input
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              type="password"
              minLength={8}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {error && <p className="guest-access-error" role="alert">{error}</p>}
          {message && <p className="guest-access-message" role="status">{message}</p>}
          <button className="guest-access-submit" type="submit" disabled={busy}>
            {busy ? "Memproses..." : mode === "register" ? "Daftar Akun Tamu" : "Login sebagai Tamu"}
          </button>
        </form>
        <p className="guest-access-footnote">
          Akun kedaluwarsa otomatis sesuai durasi yang ditetapkan Administrator. Surat yang telah dikirim tetap tersedia bagi petugas sekolah untuk diproses.
        </p>
      </section>
      <GuestTrackingLookup />
    </>
  );
}

export function GuestServicePortal({
  userId,
  onBack,
}: {
  userId: string;
  onBack: () => void;
}) {
  const [account, setAccount] = useState<GuestAccount | null>(null);
  const [incoming, setIncoming] = useState<GuestIncomingLetter[]>([]);
  const [dispositions, setDispositions] = useState<GuestDisposition[]>([]);
  const [sender, setSender] = useState("");
  const [externalNumber, setExternalNumber] = useState("");
  const [letterDate, setLetterDate] = useState(localDate);
  const [subject, setSubject] = useState("");
  const [letterNature, setLetterNature] = useState("Biasa");
  const [summary, setSummary] = useState("");
  const [instruction, setInstruction] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useAutoDismissMessage(message, setMessage);

  const loadSubmissions = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data: accountData, error: accountError } = await supabase
        .from("guest_accounts")
        .select("email,full_name,status,expires_at")
        .eq("user_id", userId)
        .maybeSingle();
      if (accountError) throw accountError;
      if (!accountData) throw new Error("Akun Tamu tidak ditemukan atau sudah dibersihkan.");
      const currentAccount = accountData as GuestAccount;
      if (currentAccount.status !== "active" || Date.parse(currentAccount.expires_at) <= Date.now()) {
        throw new Error("Masa berlaku Akun Tamu telah berakhir.");
      }

      const [incomingResult, dispositionResult] = await Promise.all([
        supabase
          .from("letter_incoming")
          .select("id,tracking_token,external_number,sender,subject,letter_date,received_date,letter_nature,follow_up_status")
          .eq("created_by", userId)
          .order("created_at", { ascending: false }),
        supabase
          .from("letter_dispositions")
          .select("id,incoming_id,instruction,status,follow_up_note,created_at")
          .eq("created_by", userId)
          .order("created_at", { ascending: false }),
      ]);
      if (incomingResult.error) throw incomingResult.error;
      if (dispositionResult.error) throw dispositionResult.error;

      setAccount(currentAccount);
      setSender((current) => current || currentAccount.full_name);
      setIncoming((incomingResult.data ?? []) as GuestIncomingLetter[]);
      setDispositions((dispositionResult.data ?? []) as GuestDisposition[]);
    } catch (loadError) {
      setError(`Data Akun Tamu gagal dimuat: ${errorMessage(loadError)}`);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    const timerId = window.setTimeout(() => void loadSubmissions(), 0);
    return () => window.clearTimeout(timerId);
  }, [loadSubmissions]);

  useEffect(() => {
    if (!account) return;
    const remaining = Date.parse(account.expires_at) - Date.now();
    if (remaining <= 0) {
      void supabase.auth.signOut({ scope: "local" });
      return;
    }
    const timeoutId = window.setTimeout(() => {
      setError("Masa berlaku Akun Tamu telah berakhir.");
      void supabase.auth.signOut({ scope: "local" });
    }, remaining);
    return () => window.clearTimeout(timeoutId);
  }, [account]);

  const dispositionByIncoming = useMemo(
    () => new Map(dispositions.map((disposition) => [disposition.incoming_id, disposition])),
    [dispositions],
  );

  async function submitLetter(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { error: submitError } = await supabase.rpc("submit_guest_letter", {
        p_sender: sender.trim(),
        p_external_number: externalNumber.trim() || null,
        p_letter_date: letterDate,
        p_subject: subject.trim(),
        p_letter_nature: letterNature,
        p_summary: summary.trim() || null,
        p_instruction: instruction.trim(),
      });
      if (submitError) throw submitError;
      setExternalNumber("");
      setLetterDate(localDate());
      setSubject("");
      setLetterNature("Biasa");
      setSummary("");
      setInstruction("");
      setMessage("Surat dan lembar disposisi terkirim kepada petugas sekolah.");
      await loadSubmissions();
    } catch (submitError) {
      setError(`Surat gagal dikirim: ${errorMessage(submitError)}`);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
    if (signOutError) {
      setError(`Logout gagal: ${signOutError.message}`);
      setBusy(false);
      return;
    }
    onBack();
  }

  return (
    <main className="guest-service-page">
      <GuestEmailConfirmationNotice
        onContinue={() => setMessage("Anda sudah masuk ke Portal Tamu.")}
        continueLabel="Lanjut ke Portal Tamu"
      />
      <header className="guest-service-header">
        <div>
          <span className="guest-access-eyebrow">LAYANAN SURAT TAMU</span>
          <h1>Surat Tamu & Lembar Disposisi</h1>
          <p>Ruang terbatas untuk mengirim surat dan memantau tindak lanjut surat milik Anda.</p>
        </div>
        <button type="button" className="guest-service-logout" onClick={() => void signOut()} disabled={busy}>
          Keluar
        </button>
      </header>

      {account && (
        <section className="guest-service-account" aria-label="Masa berlaku akun tamu">
          <span>{account.full_name} · {account.email}</span>
          <strong>Kedaluwarsa {new Date(account.expires_at).toLocaleString("id-ID")}</strong>
        </section>
      )}
      {error && <p className="guest-access-error" role="alert">{error}</p>}
      {message && <p className="guest-access-message" role="status">{message}</p>}
      {loading ? (
        <p className="guest-service-loading" role="status">Memuat surat dan lembar disposisi Anda…</p>
      ) : (
        <>
          <section className="guest-service-card">
            <h2>Isi Surat & Lembar Disposisi</h2>
            <p>Surat akan masuk ke antrean petugas TU/Kepala Sekolah. Anda tidak dapat mengakses modul internal lainnya.</p>
            <form className="guest-service-form" onSubmit={(event) => void submitLetter(event)}>
              <label>
                Asal surat / nama pengirim
                <input required maxLength={150} value={sender} onChange={(event) => setSender(event.target.value)} />
              </label>
              <label>
                Nomor surat (opsional)
                <input maxLength={100} value={externalNumber} onChange={(event) => setExternalNumber(event.target.value)} />
              </label>
              <label>
                Tanggal surat
                <input type="date" required value={letterDate} onChange={(event) => setLetterDate(event.target.value)} />
              </label>
              <label>
                Perihal
                <input required maxLength={250} value={subject} onChange={(event) => setSubject(event.target.value)} />
              </label>
              <label>
                Sifat surat
                <select value={letterNature} onChange={(event) => setLetterNature(event.target.value)}>
                  {letterNatures.map((nature) => <option key={nature}>{nature}</option>)}
                </select>
              </label>
              <label>
                Ringkasan / isi surat
                <textarea rows={4} maxLength={4000} value={summary} onChange={(event) => setSummary(event.target.value)} />
              </label>
              <label className="guest-service-wide">
                Isi disposisi / tindak lanjut yang dimohonkan
                <textarea required rows={4} maxLength={4000} value={instruction} onChange={(event) => setInstruction(event.target.value)} />
              </label>
              <p className="guest-service-wide guest-service-routing">
                Diteruskan kepada petugas TU/Kepala Sekolah aktif secara otomatis. Catatan tindak lanjut dan status proses dapat dilihat di daftar surat setelah petugas memperbaruinya.
              </p>
              <button type="submit" className="guest-access-submit guest-service-wide" disabled={busy}>
                {busy ? "Mengirim..." : "Kirim Surat & Disposisi"}
              </button>
            </form>
          </section>

          <section className="guest-service-card">
            <h2>Surat yang Anda kirim</h2>
            {incoming.length === 0 ? (
              <p className="guest-service-empty">Belum ada surat yang dikirim.</p>
            ) : (
              <div className="guest-service-list">
                {incoming.map((letter) => {
                  const disposition = dispositionByIncoming.get(letter.id);
                  return (
                    <article className="guest-service-letter" key={letter.id}>
                      <div className="guest-service-letter-heading">
                        <div>
                          <strong>{letter.subject}</strong>
                          <span>{letter.external_number} · {letter.sender}</span>
                        </div>
                        <span className="guest-service-status">{letter.follow_up_status.replaceAll("_", " ")}</span>
                      </div>
                      <dl>
                        <div><dt>Tanggal surat</dt><dd>{letter.letter_date || "—"}</dd></div>
                        <div><dt>Sifat surat</dt><dd>{letter.letter_nature}</dd></div>
                        <div><dt>Tanggal diterima</dt><dd>{letter.received_date}</dd></div>
                        <div><dt>Kode resi (simpan untuk pelacakan)</dt><dd><code>{letter.tracking_token}</code></dd></div>
                      </dl>
                      {disposition && (
                        <div className="guest-service-disposition">
                          <strong>Lembar disposisi · {disposition.status.replaceAll("_", " ")}</strong>
                          <p>{disposition.instruction}</p>
                          {disposition.follow_up_note && <small>Catatan petugas: {disposition.follow_up_note}</small>}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}
