import AsyncStorage from "@react-native-async-storage/async-storage";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";

const API_URL_KEY = "@netflixy/api_url";

export interface ParsedCookie {
  domain: string;
  path: string;
  secure: boolean;
  expiry: number;
  name: string;
  value: string;
}

export type CookieStatus = "idle" | "loading" | "ready" | "no_cookie" | "error";

interface ApiContextValue {
  apiUrl: string | null;
  cookieStatus: CookieStatus;
  cookieCount: number;
  cookieLabel: string;
  rawCookieValue: string | null;
  parsedCookies: ParsedCookie[];
  setApiUrl: (url: string) => Promise<void>;
  clearApiUrl: () => Promise<void>;
  refresh: () => void;
}

const ApiContext = createContext<ApiContextValue | null>(null);

// ── Parsers ────────────────────────────────────────────────────────────────

/** Netscape / curl cookie file: tab-separated 7-column lines */
function parseNetscape(raw: string): ParsedCookie[] {
  const cookies: ParsedCookie[] = [];
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const parts = t.split("\t");
    if (parts.length < 7) continue;
    const [domain, , path, secureStr, expiryStr, name, ...rest] = parts;
    cookies.push({
      domain,
      path,
      secure: secureStr === "TRUE",
      expiry: parseInt(expiryStr, 10) || 0,
      name,
      value: rest.join("\t"),
    });
  }
  return cookies;
}

/** Chrome extension JSON export: array of cookie objects */
function parseJsonArray(raw: string): ParsedCookie[] {
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const now = Math.floor(Date.now() / 1000);
    return arr
      .filter((c: any) => c && typeof c.name === "string" && typeof c.value === "string")
      .map((c: any) => ({
        domain: c.domain ?? ".netflix.com",
        path: c.path ?? "/",
        secure: !!c.secure,
        expiry: c.expirationDate ? Math.floor(c.expirationDate) : now + 86400 * 30,
        name: c.name,
        value: c.value,
      }));
  } catch {
    return [];
  }
}

/** Plain cookie header string: "Name=Value; Name2=Value2" */
function parseCookieHeader(raw: string): ParsedCookie[] {
  const now = Math.floor(Date.now() / 1000);
  const defaultExpiry = now + 86400 * 30;
  const cookies: ParsedCookie[] = [];
  for (const part of raw.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const name = part.slice(0, eqIdx).trim();
    const value = part.slice(eqIdx + 1).trim();
    if (!name || !value) continue;
    cookies.push({
      domain: ".netflix.com",
      path: "/",
      secure: true,
      expiry: defaultExpiry,
      name,
      value,
    });
  }
  return cookies;
}

/**
 * Try every known format in order and return the first non-empty result.
 * Falls back to a single "raw value" cookie if nothing else parses.
 */
export function parseCookies(raw: string): ParsedCookie[] {
  if (!raw || !raw.trim()) return [];

  // 1. Netscape tab-separated
  if (raw.includes("\t")) {
    const r = parseNetscape(raw);
    if (r.length > 0) return r;
  }

  // 2. JSON array
  if (raw.trim().startsWith("[")) {
    const r = parseJsonArray(raw);
    if (r.length > 0) return r;
  }

  // 3. Semicolon-separated "Name=Value" pairs (cookie header format)
  if (raw.includes("=")) {
    const r = parseCookieHeader(raw);
    if (r.length > 0) return r;
  }

  // 4. Bare value — treat as NetflixId
  return [
    {
      domain: ".netflix.com",
      path: "/",
      secure: true,
      expiry: Math.floor(Date.now() / 1000) + 86400 * 30,
      name: "NetflixId",
      value: raw.trim(),
    },
  ];
}

// Keep old export name for any direct consumers
export const parseNetscapeCookies = parseCookies;

// ── Provider ───────────────────────────────────────────────────────────────

export function ApiProvider({ children }: { children: React.ReactNode }) {
  const [apiUrl, setApiUrlState] = useState<string | null>(null);
  const [cookieStatus, setCookieStatus] = useState<CookieStatus>("idle");
  const [cookieCount, setCookieCount] = useState(0);
  const [cookieLabel, setCookieLabel] = useState("");
  const [rawCookieValue, setRawCookieValue] = useState<string | null>(null);
  const [parsedCookies, setParsedCookies] = useState<ParsedCookie[]>([]);

  useEffect(() => {
    AsyncStorage.getItem(API_URL_KEY).then((url) => {
      if (url) setApiUrlState(url);
    });
  }, []);

  const fetchCookieStatus = useCallback(async (url: string) => {
    setCookieStatus("loading");
    setRawCookieValue(null);
    setParsedCookies([]);
    setCookieCount(0);
    setCookieLabel("");
    try {
      const res = await fetch(`${url}/api/access`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.found && data.cookieValue) {
        const raw: string = data.cookieValue;
        setRawCookieValue(raw);
        const parsed = parseCookies(raw);
        setParsedCookies(parsed);
        setCookieCount(parsed.length);
        setCookieLabel(data.label ?? "");
        setCookieStatus("ready");
      } else {
        setCookieStatus("no_cookie");
      }
    } catch {
      setCookieStatus("error");
    }
  }, []);

  useEffect(() => {
    if (apiUrl) fetchCookieStatus(apiUrl);
  }, [apiUrl, fetchCookieStatus]);

  const setApiUrl = async (url: string) => {
    const normalized = url.trim().replace(/\/$/, "");
    await AsyncStorage.setItem(API_URL_KEY, normalized);
    setApiUrlState(normalized);
  };

  const clearApiUrl = async () => {
    await AsyncStorage.removeItem(API_URL_KEY);
    setApiUrlState(null);
    setCookieStatus("idle");
    setRawCookieValue(null);
    setParsedCookies([]);
    setCookieCount(0);
    setCookieLabel("");
  };

  const refresh = () => {
    if (apiUrl) fetchCookieStatus(apiUrl);
  };

  return (
    <ApiContext.Provider
      value={{
        apiUrl,
        cookieStatus,
        cookieCount,
        cookieLabel,
        rawCookieValue,
        parsedCookies,
        setApiUrl,
        clearApiUrl,
        refresh,
      }}
    >
      {children}
    </ApiContext.Provider>
  );
}

export function useApi() {
  const ctx = useContext(ApiContext);
  if (!ctx) throw new Error("useApi must be used inside ApiProvider");
  return ctx;
}
