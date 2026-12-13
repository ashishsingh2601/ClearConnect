import { useCallback, useEffect, useRef, useState } from 'react';
import { copyText } from '../lib/clipboard';

export function useCopy(resetMs = 2000) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = useCallback(
    async (text: string) => {
      clearTimeout(timer.current);
      let ok = false;
      try {
        ok = await copyText(text);
      } catch {
        ok = false;
      }
      setCopied(ok);
      setFailed(!ok);
      if (ok) {
        timer.current = setTimeout(() => setCopied(false), resetMs);
      }
    },
    [resetMs],
  );

  return { copied, failed, copy };
}
