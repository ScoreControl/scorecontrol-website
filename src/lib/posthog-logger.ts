import { SeverityNumber, type AnyValueMap, type Logger } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { after } from "next/server";

// A dedicated logger for PostHog Logs. Only lines emitted through logServer() are exported;
// the app's existing console output and loggers are not touched.
let provider: LoggerProvider | null = null;
let logger: Logger | null = null;
let warnedMissingConfig = false;

function getLogger(): Logger | null {
  if (logger) return logger;
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim().replace(/\/+$/, "");
  if (!token || !host) {
    if (!warnedMissingConfig && process.env.NODE_ENV === "development") {
      warnedMissingConfig = true;
      const missing = !token ? "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN" : "NEXT_PUBLIC_POSTHOG_HOST";
      console.warn(
        `${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`,
      );
    }
    return null;
  }

  // The logger comes from this provider, not from the global logs API, which can stay a no-op
  // when OpenTelemetry package versions differ.
  provider = new LoggerProvider({
    resource: resourceFromAttributes({ "service.name": "scorecontrol-website" }),
    processors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({
          url: `${host}/i/v1/logs`,
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          timeoutMillis: 2000,
        }),
      }),
    ],
  });
  logger = provider.getLogger("scorecontrol-website");
  return logger;
}

type Level = "info" | "warn" | "error";

const SEVERITY: Record<Level, SeverityNumber> = {
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

/**
 * Emits one structured line to PostHog Logs and schedules a bounded flush after the response.
 * Never throws and never waits on delivery. Pass ids, counts and flags only: no secrets,
 * request bodies or personal data.
 */
export function logServer(level: Level, body: string, attributes: AnyValueMap = {}): void {
  try {
    const target = getLogger();
    if (!target || !provider) return;
    target.emit({ body, severityNumber: SEVERITY[level], severityText: level.toUpperCase(), attributes });
    const flush = () => provider?.forceFlush().catch(() => {});
    try {
      // Route handlers finish before the batch timer fires, so flush once the response is out.
      after(flush);
    } catch {
      // Outside a request scope: just flush in the background.
      void flush();
    }
  } catch {
    // Logging must never break the app
  }
}
