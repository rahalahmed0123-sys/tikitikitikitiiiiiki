import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import WebView from "react-native-webview";

import { useApi, type ParsedCookie } from "@/contexts/ApiContext";

const NETFLIX_URL = "https://www.netflix.com";

// Shape of @react-native-cookies/cookies default export
let CookieManager: {
  clearAll: (useWebKit?: boolean) => Promise<void>;
  set: (
    url: string,
    cookie: {
      name: string;
      value: string;
      domain: string;
      path: string;
      expires?: string;
      secure?: boolean;
      httpOnly?: boolean;
    },
    useWebKit?: boolean
  ) => Promise<boolean>;
  get: (url: string, useWebKit?: boolean) => Promise<Record<string, string>>;
  flush?: () => Promise<void>;
} | null = null;

try {
  CookieManager = require("@react-native-cookies/cookies").default;
} catch {
  // Expo Go — native module not available
}

interface InjectionResult {
  success: boolean;
  injectedCount: number;
  verifiedCount: number;
  error?: string;
}

async function injectCookiesNatively(
  parsedCookies: ParsedCookie[],
  rawCookieValue: string | null
): Promise<InjectionResult> {
  if (!CookieManager) {
    return { success: false, injectedCount: 0, verifiedCount: 0, error: "Native module unavailable" };
  }

  try {
    const useWebKit = Platform.OS === "ios";
    await CookieManager.clearAll(useWebKit);

    const now = Math.floor(Date.now() / 1000);
    const defaultExpiry = now + 60 * 60 * 24 * 30;

    const cookiesToSet: ParsedCookie[] =
      parsedCookies.length > 0
        ? parsedCookies
        : rawCookieValue
          ? [{
              name: "NetflixId",
              value: rawCookieValue.trim(),
              domain: ".netflix.com",
              path: "/",
              secure: true,
              expiry: defaultExpiry,
            }]
          : [];

    if (cookiesToSet.length === 0) {
      return { success: false, injectedCount: 0, verifiedCount: 0, error: "No cookies to inject" };
    }

    let injectedCount = 0;
    for (const c of cookiesToSet) {
      const expiry = (!c.expiry || c.expiry === 0) ? defaultExpiry : c.expiry;
      const expiresDate = new Date(expiry * 1000).toUTCString();
      const domain = c.domain.startsWith(".") ? c.domain : `.${c.domain}`;

      try {
        await CookieManager.set(
          "https://www.netflix.com",
          {
            name: c.name,
            value: c.value,
            domain,
            path: c.path || "/",
            expires: expiresDate,
            secure: c.secure,
          },
          useWebKit
        );
        injectedCount++;
      } catch {
        // skip individual cookie failures, keep going
      }
    }

    // Flush cookie store to disk (Android — required for WebView to see changes)
    if (CookieManager.flush) {
      await CookieManager.flush();
    }

    // Verify by reading back
    let verifiedCount = 0;
    try {
      const stored = await CookieManager.get("https://www.netflix.com", useWebKit);
      verifiedCount = Object.keys(stored).length;
    } catch {
      verifiedCount = -1; // can't read back
    }

    return { success: true, injectedCount, verifiedCount };
  } catch (e: any) {
    return { success: false, injectedCount: 0, verifiedCount: 0, error: String(e?.message ?? e) };
  }
}

export default function NetflixScreen() {
  const insets = useSafeAreaInsets();
  const webviewRef = useRef<WebView>(null);
  const { parsedCookies, rawCookieValue } = useApi();
  const [loading, setLoading] = useState(true);
  const [preparing, setPreparing] = useState(true);
  const [injResult, setInjResult] = useState<InjectionResult | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [pageTitle, setPageTitle] = useState("Netflix");

  useEffect(() => {
    injectCookiesNatively(parsedCookies, rawCookieValue).then((result) => {
      setInjResult(result);
      setPreparing(false);
    });
  }, [parsedCookies, rawCookieValue]);

  const usingNative = injResult?.success === true;

  // Fallback: send cookies as headers on the initial request
  const cookieHeader =
    !usingNative && parsedCookies.length > 0
      ? parsedCookies.map((c) => `${c.name}=${c.value}`).join("; ")
      : !usingNative && rawCookieValue
        ? `NetflixId=${rawCookieValue.trim()}`
        : undefined;

  const handleGoBack = () => {
    if (canGoBack) webviewRef.current?.goBack();
    else router.back();
  };

  const showDebugInfo = () => {
    if (!injResult) return;
    Alert.alert(
      "Injection Debug",
      `Success: ${injResult.success}\n` +
      `Cookies sent: ${injResult.injectedCount}\n` +
      `Cookies in store: ${injResult.verifiedCount}\n` +
      `Parsed from API: ${parsedCookies.length}\n` +
      (injResult.error ? `Error: ${injResult.error}` : "") +
      `\nCookie names:\n${parsedCookies.map((c) => c.name).join(", ")}`,
      [{ text: "OK" }]
    );
  };

  if (preparing) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color="#e50914" />
        <Text style={styles.prepareText}>Injecting session cookies...</Text>
      </View>
    );
  }

  const bannerColor = usingNative ? "#0a1a0a" : "#1a1200";
  const bannerBorder = usingNative ? "#1a4a1a" : "#3a2a00";
  const bannerIcon = usingNative ? "check-circle" : "alert-triangle";
  const bannerIconColor = usingNative ? "#22c55e" : "#f59e0b";
  const bannerText = usingNative
    ? `${injResult?.verifiedCount ?? injResult?.injectedCount} cookies in store — tap for details`
    : `Fallback mode (${injResult?.error ?? "native unavailable"}) — tap for details`;

  return (
    <View style={styles.container}>
      <View style={[styles.toolbar, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={handleGoBack} hitSlop={12} style={styles.toolbarBtn}>
          <Feather name={canGoBack ? "chevron-left" : "x"} size={22} color="#fff" />
        </Pressable>

        <View style={styles.titleRow}>
          <Text style={styles.titleText} numberOfLines={1}>
            {loading ? "Opening Netflix..." : pageTitle}
          </Text>
          {loading && (
            <ActivityIndicator size="small" color="#e50914" style={{ marginLeft: 8 }} />
          )}
        </View>

        <Pressable
          onPress={() => { setLoading(true); webviewRef.current?.reload(); }}
          hitSlop={12}
          style={styles.toolbarBtn}
        >
          <Feather name="refresh-cw" size={18} color="#888" />
        </Pressable>
      </View>

      {/* Diagnostic banner — always visible so user can see what happened */}
      <Pressable
        onPress={showDebugInfo}
        style={[styles.warnBanner, { backgroundColor: bannerColor, borderBottomColor: bannerBorder }]}
      >
        <Feather name={bannerIcon as any} size={13} color={bannerIconColor} />
        <Text style={[styles.warnText, { color: bannerIconColor }]}>{bannerText}</Text>
      </Pressable>

      <WebView
        ref={webviewRef}
        source={{
          uri: NETFLIX_URL,
          ...(cookieHeader ? { headers: { Cookie: cookieHeader } } : {}),
        }}
        style={styles.webview}
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        domStorageEnabled
        javaScriptEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        onLoadStart={() => setLoading(true)}
        onLoadEnd={() => setLoading(false)}
        onNavigationStateChange={(navState) => {
          setCanGoBack(navState.canGoBack);
          if (navState.title) setPageTitle(navState.title);
        }}
        userAgent={
          Platform.OS === "ios"
            ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
            : "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#141414" },
  center: { alignItems: "center", justifyContent: "center", gap: 16 },
  prepareText: { color: "#888", fontSize: 14, fontFamily: "Inter_500Medium" },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 12,
    backgroundColor: "#141414",
    borderBottomWidth: 1,
    borderBottomColor: "#2a2a2a",
    gap: 12,
  },
  toolbarBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  titleRow: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  titleText: { fontSize: 14, color: "#fff", fontFamily: "Inter_500Medium", maxWidth: "80%" },
  warnBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderBottomWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  warnText: { flex: 1, fontSize: 11, fontFamily: "Inter_400Regular" },
  webview: { flex: 1, backgroundColor: "#141414" },
});
