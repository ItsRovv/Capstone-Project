import { useCallback, useEffect, useRef, useState } from 'react';

const PREFIX = 'jlmc:form-draft:';

export function readFormDraft(key) {
  if (key == null) return undefined;
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function writeFormDraft(key, value) {
  if (key == null) return;
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // storage full or unavailable — drafts are best-effort
  }
}

export function clearFormDraft(key) {
  if (key == null) return;
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    // ignore
  }
}

/**
 * useState persisted to localStorage so form input survives reloads and
 * navigation. Pass key=null to disable persistence (e.g. edit mode).
 *
 * Returns [value, setValue, api] where api.clear() removes the stored draft
 * (state untouched) and api.reset() clears storage and restores the initial value.
 */
export function useDraftState(key, initial, serialize) {
  const initRef = useRef();
  if (initRef.current === undefined) {
    initRef.current = typeof initial === 'function' ? initial() : initial;
  }
  const serializeRef = useRef(serialize);
  serializeRef.current = serialize;

  const [value, setValue] = useState(() => {
    if (key == null) return initRef.current;
    const draft = readFormDraft(key);
    return draft === undefined ? initRef.current : draft;
  });

  // Reload the draft when the key changes (e.g. switching patients).
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (key == null) return;
    const draft = readFormDraft(key);
    setValue(draft === undefined ? initRef.current : draft);
  }, [key]);

  // Persist on every change.
  useEffect(() => {
    if (key == null) return;
    const s = serializeRef.current;
    writeFormDraft(key, s ? s(value) : value);
  }, [key, value]);

  const clear = useCallback(() => clearFormDraft(key), [key]);
  const reset = useCallback(() => {
    clearFormDraft(key);
    setValue(initRef.current);
  }, [key]);

  return [value, setValue, { clear, reset }];
}
