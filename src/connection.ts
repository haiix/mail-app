import { useCallback, useEffect, useRef, useState } from "react";
import { updateBadge } from "./badge";

type Session = { auth: boolean; setup: boolean };

export function useConnection() {
  const [session, setSession] = useState<Session>();
  const [problem, setProblem] = useState("");
  const pending = useRef<AbortController | null>(null);

  const reconnect = useCallback(async () => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch("/api/session", {
        signal: controller.signal,
      });
      if (!response.ok) {
        setProblem("接続確認エラー（HTTP " + response.status + "）");
        return;
      }
      const next: Session = await response.json();
      if (controller.signal.aborted) return;
      setProblem("");
      setSession(next);
      if (!next.auth) {
        document.title = "Hako Mail";
        void updateBadge(0);
      }
    } catch {
      if (pending.current === controller)
        setProblem("サーバーに接続できません");
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) pending.current = null;
    }
  }, []);

  function cancel() {
    pending.current?.abort();
    pending.current = null;
  }

  useEffect(() => {
    const failed = () => {
      cancel();
      setProblem("サーバーに接続できません");
    };
    const expired = () => {
      cancel();
      document.title = "Hako Mail";
      setSession({ auth: false, setup: false });
    };
    const resume = () => {
      if (document.visibilityState === "visible") void reconnect();
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) resume();
    };
    void reconnect();
    window.addEventListener("expired", expired);
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", reconnect);
    window.addEventListener("unreachable", failed);
    window.addEventListener("pageshow", restored);
    document.addEventListener("visibilitychange", resume);
    return () => {
      cancel();
      window.removeEventListener("expired", expired);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", reconnect);
      window.removeEventListener("unreachable", failed);
      window.removeEventListener("pageshow", restored);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [reconnect]);

  useEffect(() => {
    if (!problem) return;
    const timer = setInterval(reconnect, 10000);
    return () => clearInterval(timer);
  }, [problem, reconnect]);

  function loggedIn() {
    cancel();
    setProblem("");
    setSession({ auth: true, setup: false });
  }
  return { session, problem, reconnect, loggedIn };
}
