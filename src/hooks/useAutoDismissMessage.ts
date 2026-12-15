import { useEffect } from "react";
import type { Dispatch, SetStateAction } from "react";

export function useAutoDismissMessage(
  message: string,
  setMessage: Dispatch<SetStateAction<string>>,
  duration = 10_000,
) {
  useEffect(() => {
    if (!message) return;

    const timeoutId = window.setTimeout(() => setMessage(""), duration);
    return () => window.clearTimeout(timeoutId);
  }, [duration, message, setMessage]);
}
