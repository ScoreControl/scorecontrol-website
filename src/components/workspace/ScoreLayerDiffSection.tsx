"use client";

export type LayerBucket = { label: string; items: unknown[] };

export function extractLayerBuckets(
  raw: Record<string, unknown> | null | undefined,
  fields: [string, string][],
): { total: number; buckets: LayerBucket[] } {
  if (!raw || raw.available === false) return { total: 0, buckets: [] };
  const buckets: LayerBucket[] = [];
  let count = 0;
  for (const [key, label] of fields) {
    const val = raw[key];
    if (Array.isArray(val) && val.length > 0) {
      buckets.push({ label, items: val });
      count += val.length;
    } else if (val && typeof val === "object" && !Array.isArray(val)) {
      const entries = Object.entries(val as Record<string, unknown>);
      if (entries.length > 0) {
        buckets.push({
          label,
          items: entries.map(([k, v]) =>
            v && typeof v === "object" && !Array.isArray(v)
              ? { key: k, ...(v as Record<string, unknown>) }
              : { key: k, value: v },
          ),
        });
        count += entries.length;
      }
    }
  }
  const total =
    typeof raw.total_changes === "number" ? raw.total_changes : count;
  return { total, buckets };
}

function fmtVal(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function LayerDiffCard({
  eyebrow,
  title,
  buckets,
  total,
}: {
  eyebrow: string;
  title: string;
  buckets: LayerBucket[];
  total: number;
}) {
  if (buckets.length === 0) return null;
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-white">
      <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--surface-2)] px-4 py-2.5">
        <div>
          <div className="eyebrow">{eyebrow}</div>
          <h3 className="text-sm font-bold text-[var(--ink)]">{title}</h3>
        </div>
        <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-secondary">
          {total} change{total === 1 ? "" : "s"}
        </span>
      </div>
      <div className="divide-y divide-[var(--line-2)]">
        {buckets.map((bucket) => (
          <div key={bucket.label}>
            <div className="bg-[var(--accent-soft)]/50 px-4 py-1.5 font-mono text-[11px] font-semibold text-secondary">
              {bucket.label} ({bucket.items.length})
            </div>
            <div className="divide-y divide-[var(--line-2)]">
              {bucket.items.map((item, idx) => {
                if (typeof item === "string") {
                  return (
                    <div
                      key={idx}
                      className="px-4 py-2 font-mono text-xs text-[var(--ink)]"
                    >
                      {item}
                    </div>
                  );
                }
                const obj = (item ?? {}) as Record<string, unknown>;
                const heading =
                  fmtVal(
                    obj.track ??
                      obj.part ??
                      obj.path ??
                      obj.field ??
                      obj.tag ??
                      obj.name ??
                      obj.key ??
                      obj.location ??
                      obj.type,
                  ) || `Change ${idx + 1}`;
                const subField =
                  obj.track && obj.field ? fmtVal(obj.field) : "";
                const before = fmtVal(
                  obj.before ?? obj.old ?? obj.from ?? obj.left,
                );
                const after = fmtVal(
                  obj.after ?? obj.new ?? obj.to ?? obj.right,
                );
                const desc = fmtVal(obj.description ?? obj.summary ?? obj.value);
                const hasPair = before !== "" || after !== "";
                return (
                  <div key={idx} className="text-xs">
                    <div className="flex items-center justify-between gap-2 bg-[var(--surface-2)]/60 px-4 py-1.5 font-mono text-[11px] text-[var(--ink-2)]">
                      <span className="font-semibold text-[var(--ink)]">
                        {heading}
                        {subField ? ` · ${subField}` : ""}
                      </span>
                      {desc && !hasPair && (
                        <span className="truncate text-[var(--ink-2)]">
                          {desc}
                        </span>
                      )}
                    </div>
                    {desc && hasPair && (
                      <div className="px-4 py-1 text-[11px] text-[var(--ink-2)]">
                        {desc}
                      </div>
                    )}
                    {before && (
                      <div className="flex gap-2 bg-[var(--del-bg)] px-4 py-1 font-mono text-[var(--del)]">
                        <span className="font-bold">−</span>
                        <span className="break-all">{before}</span>
                      </div>
                    )}
                    {after && (
                      <div className="flex gap-2 bg-[var(--add-bg)] px-4 py-1 font-mono text-[var(--add)]">
                        <span className="font-bold">+</span>
                        <span className="break-all">{after}</span>
                      </div>
                    )}
                    {!hasPair && !desc && (
                      <div className="px-4 py-1.5 font-mono text-[11px] text-[var(--ink-2)]">
                        {fmtVal(item)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const AUDIO_FIELDS: [string, string][] = [
  ["soundfont_changes", "Sounds & Instruments"],
  ["mixer_changes", "Mixer Levels, Mute & Effects"],
  ["track_changes", "Audio Tracks"],
  ["global_changes", "Master Playback Settings"],
];

const META_FIELDS: [string, string][] = [
  ["metadata_changes", "Title & Score Information"],
  ["part_changes", "Parts & Instrumentation"],
  ["style_changes", "Page Layout & Engraving"],
  ["automation_changes", "Playback Automation"],
];

export function countLayerDiffChanges(
  audio: Record<string, unknown> | null | undefined,
  metadata: Record<string, unknown> | null | undefined,
): number {
  const audioDiff = extractLayerBuckets(audio, AUDIO_FIELDS);
  const metaDiff = extractLayerBuckets(metadata, META_FIELDS);
  return audioDiff.total + metaDiff.total;
}

export default function ScoreLayerDiffSection({
  audio,
  metadata,
}: {
  audio: Record<string, unknown> | null | undefined;
  metadata: Record<string, unknown> | null | undefined;
}) {
  const audioDiff = extractLayerBuckets(audio, AUDIO_FIELDS);
  const metaDiff = extractLayerBuckets(metadata, META_FIELDS);
  if (audioDiff.buckets.length === 0 && metaDiff.buckets.length === 0) {
    return null;
  }
  return (
    <div className="space-y-3 pt-2">
      <div>
        <div className="eyebrow">MuseScore Project Details</div>
        <h3 className="text-lg font-bold text-[var(--ink)]">
          Playback, Instrumentation &amp; Page Layout Changes
        </h3>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <LayerDiffCard
          eyebrow="Playback & Mixer"
          title="Sounds, Instruments & Mixer"
          buckets={audioDiff.buckets}
          total={audioDiff.total}
        />
        <LayerDiffCard
          eyebrow="Score Info & Layout"
          title="Score Info, Parts & Engraving Style"
          buckets={metaDiff.buckets}
          total={metaDiff.total}
        />
      </div>
    </div>
  );
}
