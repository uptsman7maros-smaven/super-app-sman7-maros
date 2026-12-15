import { supabase } from "../lib/supabase";

let channelId = 0;

export async function getNonAdminPasswordChangeEnabled(): Promise<boolean> {
  const { data, error } = await supabase
    .from("school_settings")
    .select("non_admin_password_change_enabled")
    .order("id")
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data || typeof data.non_admin_password_change_enabled !== "boolean") {
    throw new Error("Pengaturan Ubah Kata Sandi belum tersedia. Pastikan migrasi sudah diterapkan.");
  }
  return data.non_admin_password_change_enabled;
}

export async function setNonAdminPasswordChangeEnabled(enabled: boolean): Promise<void> {
  const { error } = await supabase.rpc("set_non_admin_password_change_enabled", {
    p_enabled: enabled,
  });
  if (error) throw error;
}

export function subscribeToNonAdminPasswordChangeSetting(
  onValue: (enabled: boolean) => void,
  onError: (error: Error) => void,
) {
  return supabase
    .channel(`school-password-change-setting-${++channelId}`)
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "school_settings",
      },
      (payload) => {
        const value = payload.new.non_admin_password_change_enabled;
        if (typeof value !== "boolean") {
          onError(new Error("Pembaruan pengaturan Ubah Kata Sandi tidak valid."));
          return;
        }
        onValue(value);
      },
    )
    .subscribe((status, error) => {
      if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT") && error) {
        onError(error);
      }
    });
}
