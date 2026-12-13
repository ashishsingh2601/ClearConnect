import { useCallback, useEffect, useRef, useState } from 'react';
import { copyText } from '../lib/clipboard';

export function useCopy(resetMs = 2000) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [failCount, setFailCount] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  const copy = useCallback(
    async (text: string) => {
      clearTimeout(timer.current);
      let ok = false;
      try {
        ok = await copyText(text);
      } catch {
        ok = false;
      }
      if (!mounted.current) return;
      setCopied(ok);
      setFailed(!ok);
      if (!ok) setFailCount((n) => n + 1);
      if (ok) {
        timer.current = setTimeout(() => setCopied(false), resetMs);
      }
    },
    [resetMs],
  );

  return { copied, failed, failCount, copy };
}
