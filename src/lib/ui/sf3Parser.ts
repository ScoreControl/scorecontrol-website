/**
 * Lightweight, zero-dependency SoundFont 2/3 (RIFF sfbk) parser and lazy HTTP-Range sample loader.
 *
 * Designed specifically for MuseScore's MIT-licensed `MS Basic.sf3` (~49 MB):
 *   1. Reads only the RIFF chunk headers (~1 KB) + `pdta` metadata table (~275 KB) via Range requests.
 *   2. Fetches and decodes ONLY the individual Ogg Vorbis (`0x0010`) or PCM sample slices needed
 *      for the GM `(bank, program)` instruments actually used in the score.
 */

export const MS_BASIC_SOUNDFONT_URL = "/soundfonts/MS%20Basic.sf3";
export const MS_BASIC_LICENSE_URL = "/soundfonts/MS%20Basic_License.md";

// SF2/SF3 generator IDs (SoundFont 2.04 spec §8.1.2)
const GEN_PAN = 17;
const GEN_RELEASE_VOL_ENV = 38;
const GEN_INSTRUMENT = 41;
const GEN_KEY_RANGE = 43;
const GEN_VEL_RANGE = 44;
const GEN_INITIAL_ATTENUATION = 48;
const GEN_COARSE_TUNE = 51;
const GEN_FINE_TUNE = 52;
const GEN_SAMPLE_ID = 53;
const GEN_SAMPLE_MODES = 54;
const GEN_OVERRIDING_ROOT_KEY = 58;

export const SF3_VORBIS_FLAG = 0x0010;

export type Sf3ChunkLayout = {
  fileSize: number;
  smplDataOffset: number;
  smplDataLength: number;
  pdtaOffset: number;
  pdtaLength: number;
};

export type Sf3SampleHeader = {
  index: number;
  name: string;
  /** For SF3 (vorbis): byte offset from `smplDataOffset`. For SF2 (PCM): 16-bit sample frame offset. */
  start: number;
  end: number;
  loopStart: number;
  loopEnd: number;
  sampleRate: number;
  originalPitch: number;
  pitchCorrection: number;
  sampleType: number;
  isVorbis: boolean;
};

export type Sf3Zone = {
  keyLo: number;
  keyHi: number;
  velLo: number;
  velHi: number;
  sampleId: number;
  rootKey: number;
  sampleModes: number; // 0 = no loop, 1 = loop continuously, 3 = loop until release
  coarseTune: number;
  fineTune: number;
  pan: number; // -1..1
  attenuationCb: number; // centibels (0..1440)
  releaseSec: number;
};

export type Sf3Preset = {
  name: string;
  bank: number;
  program: number;
  zones: Sf3Zone[];
};

export type Sf3Index = {
  layout: Sf3ChunkLayout;
  presets: Map<string, Sf3Preset>; // `${bank}:${program}`
  samples: Sf3SampleHeader[];
};

function readAscii(view: DataView, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length && offset + i < view.byteLength; i += 1) {
    const c = view.getUint8(offset + i);
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

function readFourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

/**
 * Parse top-level RIFF `sfbk` headers from the first ~1 KB of the file (only `INFO` + `sdta` header
 * sit before `smpl`, so the `pdta` offset is computed directly from `sdta.end` without reading `sdta`).
 */
export function parseSf3LayoutFromHead(
  headBytes: Uint8Array,
  totalFileSize?: number,
): Sf3ChunkLayout {
  const view = new DataView(
    headBytes.buffer,
    headBytes.byteOffset,
    headBytes.byteLength,
  );
  if (view.byteLength < 24) {
    throw new Error("SoundFont header too short.");
  }
  if (readFourCC(view, 0) !== "RIFF" || readFourCC(view, 8) !== "sfbk") {
    throw new Error("Not a valid RIFF sfbk SoundFont.");
  }
  const riffSize = view.getUint32(4, true);
  const fileSize = totalFileSize ?? riffSize + 8;

  let pos = 12;
  let smplDataOffset = -1;
  let smplDataLength = 0;
  let pdtaOffset = -1;
  let pdtaLength = 0;

  while (pos + 12 <= view.byteLength) {
    const id = readFourCC(view, pos);
    const len = view.getUint32(pos + 4, true);
    const paddedEnd = pos + 8 + len + (len % 2);

    if (id === "LIST") {
      const sub = readFourCC(view, pos + 8);
      if (sub === "sdta") {
        // First subchunk inside `sdta` is `smpl`
        if (pos + 20 <= view.byteLength && readFourCC(view, pos + 12) === "smpl") {
          smplDataOffset = pos + 20;
          smplDataLength = view.getUint32(pos + 16, true);
        }
        // `pdta` immediately follows `sdta` in standard SF2/SF3 files.
        pdtaOffset = paddedEnd;
        pdtaLength = Math.max(0, fileSize - paddedEnd);
        break;
      }
      if (sub === "pdta") {
        pdtaOffset = pos;
        pdtaLength = 8 + len;
        break;
      }
    }
    pos = paddedEnd;
  }

  if (smplDataOffset < 0 || pdtaOffset < 0 || pdtaLength <= 12) {
    throw new Error("Could not locate sdta/pdta chunks in SoundFont.");
  }

  return { fileSize, smplDataOffset, smplDataLength, pdtaOffset, pdtaLength };
}

type BagRecord = { genNdx: number; modNdx: number };
type GenRecord = { oper: number; amount: number; u16: number; lo: number; hi: number };

function parseBagChunk(view: DataView, offset: number, len: number): BagRecord[] {
  const count = Math.floor(len / 4);
  const out: BagRecord[] = [];
  for (let i = 0; i < count; i += 1) {
    const o = offset + i * 4;
    out.push({
      genNdx: view.getUint16(o, true),
      modNdx: view.getUint16(o + 2, true),
    });
  }
  return out;
}

function parseGenChunk(view: DataView, offset: number, len: number): GenRecord[] {
  const count = Math.floor(len / 4);
  const out: GenRecord[] = [];
  for (let i = 0; i < count; i += 1) {
    const o = offset + i * 4;
    const oper = view.getUint16(o, true);
    const amount = view.getInt16(o + 2, true);
    const u16 = view.getUint16(o + 2, true);
    out.push({
      oper,
      amount,
      u16,
      lo: view.getUint8(o + 2),
      hi: view.getUint8(o + 3),
    });
  }
  return out;
}

function timecentsToSeconds(tc: number): number {
  const clamped = Math.max(-12000, Math.min(8000, tc));
  return Math.pow(2, clamped / 1200);
}

/**
 * Parse the `pdta` LIST chunk (starting at `LIST....pdta`) into indexed presets and sample headers.
 */
export function parseSf3Pdta(
  pdtaBytes: Uint8Array,
  layout: Sf3ChunkLayout,
): Sf3Index {
  const view = new DataView(
    pdtaBytes.buffer,
    pdtaBytes.byteOffset,
    pdtaBytes.byteLength,
  );
  let pos = 0;
  if (
    view.byteLength >= 12 &&
    readFourCC(view, 0) === "LIST" &&
    readFourCC(view, 8) === "pdta"
  ) {
    pos = 12;
  }

  const subchunks = new Map<string, { offset: number; len: number }>();
  while (pos + 8 <= view.byteLength) {
    const id = readFourCC(view, pos);
    const len = view.getUint32(pos + 4, true);
    subchunks.set(id, { offset: pos + 8, len });
    pos += 8 + len + (len % 2);
  }

  const req = (name: string) => {
    const c = subchunks.get(name);
    if (!c) throw new Error(`Missing pdta subchunk: ${name}`);
    return c;
  };

  const phdrC = req("phdr");
  const pbagC = req("pbag");
  const pgenC = req("pgen");
  const instC = req("inst");
  const ibagC = req("ibag");
  const igenC = req("igen");
  const shdrC = req("shdr");

  const pbags = parseBagChunk(view, pbagC.offset, pbagC.len);
  const pgens = parseGenChunk(view, pgenC.offset, pgenC.len);
  const ibags = parseBagChunk(view, ibagC.offset, ibagC.len);
  const igens = parseGenChunk(view, igenC.offset, igenC.len);

  // Parse sample headers (46 bytes each; last entry is EOS sentinel)
  const samples: Sf3SampleHeader[] = [];
  const shdrCount = Math.max(0, Math.floor(shdrC.len / 46) - 1);
  for (let i = 0; i < shdrCount; i += 1) {
    const o = shdrC.offset + i * 46;
    const sampleType = view.getUint16(o + 44, true);
    samples.push({
      index: i,
      name: readAscii(view, o, 20),
      start: view.getUint32(o + 20, true),
      end: view.getUint32(o + 24, true),
      loopStart: view.getUint32(o + 28, true),
      loopEnd: view.getUint32(o + 32, true),
      sampleRate: view.getUint32(o + 36, true) || 44100,
      originalPitch: view.getUint8(o + 40),
      pitchCorrection: view.getInt8(o + 41),
      sampleType,
      isVorbis: (sampleType & SF3_VORBIS_FLAG) !== 0,
    });
  }

  // Parse instruments (22 bytes each; last entry is EOI sentinel)
  const instCount = Math.max(0, Math.floor(instC.len / 22) - 1);
  const instZones: Sf3Zone[][] = [];
  for (let i = 0; i < instCount; i += 1) {
    const o = instC.offset + i * 22;
    const bagStart = view.getUint16(o + 20, true);
    const bagEnd = view.getUint16(o + 22 + 20, true);

    let globalRoot = -1;
    let globalModes = 0;
    let globalCoarse = 0;
    let globalFine = 0;
    let globalPan = 0;
    let globalAtten = 0;
    let globalRelease = 0.25;

    const zones: Sf3Zone[] = [];
    for (let b = bagStart; b < bagEnd && b + 1 < ibags.length; b += 1) {
      const gStart = ibags[b].genNdx;
      const gEnd = ibags[b + 1].genNdx;

      let keyLo = 0;
      let keyHi = 127;
      let velLo = 0;
      let velHi = 127;
      let sampleId = -1;
      let rootKey = globalRoot;
      let sampleModes = globalModes;
      let coarseTune = globalCoarse;
      let fineTune = globalFine;
      let pan = globalPan;
      let attenuationCb = globalAtten;
      let releaseSec = globalRelease;

      for (let g = gStart; g < gEnd && g < igens.length; g += 1) {
        const gen = igens[g];
        switch (gen.oper) {
          case GEN_KEY_RANGE:
            keyLo = gen.lo;
            keyHi = gen.hi;
            break;
          case GEN_VEL_RANGE:
            velLo = gen.lo;
            velHi = gen.hi;
            break;
          case GEN_SAMPLE_ID:
            sampleId = gen.u16;
            break;
          case GEN_OVERRIDING_ROOT_KEY:
            if (gen.amount >= 0 && gen.amount <= 127) rootKey = gen.amount;
            break;
          case GEN_SAMPLE_MODES:
            sampleModes = gen.u16;
            break;
          case GEN_COARSE_TUNE:
            coarseTune = gen.amount;
            break;
          case GEN_FINE_TUNE:
            fineTune = gen.amount;
            break;
          case GEN_PAN:
            pan = Math.max(-1, Math.min(1, gen.amount / 500));
            break;
          case GEN_INITIAL_ATTENUATION:
            attenuationCb = Math.max(0, gen.amount);
            break;
          case GEN_RELEASE_VOL_ENV:
            releaseSec = Math.max(0.03, Math.min(2.5, timecentsToSeconds(gen.amount)));
            break;
        }
      }

      if (sampleId < 0 && b === bagStart) {
        // Global instrument zone
        globalRoot = rootKey;
        globalModes = sampleModes;
        globalCoarse = coarseTune;
        globalFine = fineTune;
        globalPan = pan;
        globalAtten = attenuationCb;
        globalRelease = releaseSec;
        continue;
      }

      if (sampleId >= 0 && sampleId < samples.length) {
        const sh = samples[sampleId];
        zones.push({
          keyLo,
          keyHi,
          velLo,
          velHi,
          sampleId,
          rootKey: rootKey >= 0 ? rootKey : sh.originalPitch <= 127 ? sh.originalPitch : 60,
          sampleModes,
          coarseTune,
          fineTune: fineTune + sh.pitchCorrection,
          pan,
          attenuationCb,
          releaseSec,
        });
      }
    }
    instZones.push(zones);
  }

  // Parse preset headers (38 bytes each; last entry is EOP sentinel)
  const presets = new Map<string, Sf3Preset>();
  const phdrCount = Math.max(0, Math.floor(phdrC.len / 38) - 1);
  for (let i = 0; i < phdrCount; i += 1) {
    const o = phdrC.offset + i * 38;
    const name = readAscii(view, o, 20);
    const program = view.getUint16(o + 20, true);
    const bank = view.getUint16(o + 22, true);
    const bagStart = view.getUint16(o + 24, true);
    const bagEnd = view.getUint16(o + 38 + 24, true);

    let gCoarse = 0;
    let gFine = 0;
    let gPan = 0;
    let gAtten = 0;

    const mergedZones: Sf3Zone[] = [];
    for (let b = bagStart; b < bagEnd && b + 1 < pbags.length; b += 1) {
      const gStart = pbags[b].genNdx;
      const gEnd = pbags[b + 1].genNdx;

      let pKeyLo = 0;
      let pKeyHi = 127;
      let pVelLo = 0;
      let pVelHi = 127;
      let instId = -1;
      let coarse = gCoarse;
      let fine = gFine;
      let pan = gPan;
      let atten = gAtten;

      for (let g = gStart; g < gEnd && g < pgens.length; g += 1) {
        const gen = pgens[g];
        switch (gen.oper) {
          case GEN_KEY_RANGE:
            pKeyLo = gen.lo;
            pKeyHi = gen.hi;
            break;
          case GEN_VEL_RANGE:
            pVelLo = gen.lo;
            pVelHi = gen.hi;
            break;
          case GEN_INSTRUMENT:
            instId = gen.u16;
            break;
          case GEN_COARSE_TUNE:
            coarse += gen.amount;
            break;
          case GEN_FINE_TUNE:
            fine += gen.amount;
            break;
          case GEN_PAN:
            pan = Math.max(-1, Math.min(1, pan + gen.amount / 500));
            break;
          case GEN_INITIAL_ATTENUATION:
            atten = Math.max(0, atten + gen.amount);
            break;
        }
      }

      if (instId < 0 && b === bagStart) {
        gCoarse = coarse;
        gFine = fine;
        gPan = pan;
        gAtten = atten;
        continue;
      }

      if (instId >= 0 && instId < instZones.length) {
        for (const iz of instZones[instId]) {
          const keyLo = Math.max(pKeyLo, iz.keyLo);
          const keyHi = Math.min(pKeyHi, iz.keyHi);
          const velLo = Math.max(pVelLo, iz.velLo);
          const velHi = Math.min(pVelHi, iz.velHi);
          if (keyLo > keyHi || velLo > velHi) continue;
          mergedZones.push({
            ...iz,
            keyLo,
            keyHi,
            velLo,
            velHi,
            coarseTune: iz.coarseTune + coarse,
            fineTune: iz.fineTune + fine,
            pan: Math.max(-1, Math.min(1, iz.pan + pan)),
            attenuationCb: Math.max(0, iz.attenuationCb + atten),
          });
        }
      }
    }

    presets.set(`${bank}:${program}`, { name, bank, program, zones: mergedZones });
  }

  return { layout, presets, samples };
}

/**
 * Resolve the best matching preset for `(bank, program)` with standard GM fallbacks.
 */
export function findPreset(
  index: Sf3Index,
  bank: number,
  program: number,
): Sf3Preset | null {
  return (
    index.presets.get(`${bank}:${program}`) ??
    index.presets.get(`0:${program}`) ??
    index.presets.get("0:0") ??
    null
  );
}

/**
 * Find the matching sample zone(s) for a MIDI note and velocity (0..127).
 */
export function matchZonesForNote(
  preset: Sf3Preset,
  midi: number,
  velocity127 = 90,
): Sf3Zone[] {
  const exact = preset.zones.filter(
    (z) =>
      midi >= z.keyLo &&
      midi <= z.keyHi &&
      velocity127 >= z.velLo &&
      velocity127 <= z.velHi,
  );
  if (exact.length > 0) return exact.slice(0, 2);
  const byKey = preset.zones.filter((z) => midi >= z.keyLo && midi <= z.keyHi);
  return byKey.slice(0, 2);
}

/**
 * Compute the exact byte range `[startByte, endByteInclusive]` inside the `.sf3` file for a sample.
 */
export function sampleByteRange(
  layout: Sf3ChunkLayout,
  sample: Sf3SampleHeader,
): { startByte: number; endByteInclusive: number } {
  if (sample.isVorbis) {
    return {
      startByte: layout.smplDataOffset + sample.start,
      endByteInclusive: layout.smplDataOffset + sample.end - 1,
    };
  }
  return {
    startByte: layout.smplDataOffset + sample.start * 2,
    endByteInclusive: layout.smplDataOffset + sample.end * 2 - 1,
  };
}

/**
 * Coalesce sorted sample byte ranges into fewer HTTP Range requests when samples
 * are contiguous or separated by a small gap (<= maxGapBytes), up to maxChunkBytes.
 */
export function coalesceSampleRanges(
  items: Array<{ sampleId: number; startByte: number; endByteInclusive: number }>,
  maxGapBytes = 16 * 1024,
  maxChunkBytes = 512 * 1024,
): Array<{
  startByte: number;
  endByteInclusive: number;
  items: Array<{ sampleId: number; startByte: number; endByteInclusive: number }>;
}> {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => a.startByte - b.startByte);
  const batches: Array<{
    startByte: number;
    endByteInclusive: number;
    items: Array<{ sampleId: number; startByte: number; endByteInclusive: number }>;
  }> = [];

  for (const item of sorted) {
    const prev = batches[batches.length - 1];
    if (
      prev &&
      item.startByte <= prev.endByteInclusive + 1 + maxGapBytes &&
      Math.max(prev.endByteInclusive, item.endByteInclusive) - prev.startByte + 1 <=
        maxChunkBytes
    ) {
      prev.endByteInclusive = Math.max(prev.endByteInclusive, item.endByteInclusive);
      prev.items.push(item);
    } else {
      batches.push({
        startByte: item.startByte,
        endByteInclusive: item.endByteInclusive,
        items: [item],
      });
    }
  }
  return batches;
}

export type NoteSampleRequest = {
  bank: number;
  program: number;
  midi: number;
  velocity127?: number;
};

/**
 * Browser-side lazy SoundFont bank backed by HTTP Range requests against `/soundfonts/MS Basic.sf3`.
 * Raw sample slices and decoded AudioBuffers are cached in memory across the session.
 */
export class SoundFontBank {
  private url: string;
  private indexPromise: Promise<Sf3Index | null> | null = null;
  private index: Sf3Index | null = null;
  private rawSampleCache = new Map<number, Promise<Uint8Array | null>>();
  private sampleCache = new Map<number, Promise<AudioBuffer | null>>();
  private decodedCache = new Map<number, AudioBuffer>();
  private fullFileCache: Promise<ArrayBuffer | null> | null = null;
  private decodeSupported = true;
  private indexFailed = false;

  constructor(url = MS_BASIC_SOUNDFONT_URL) {
    this.url = url;
  }

  /** True if the SoundFont could not be fetched or the browser cannot decode its audio codec. */
  isUnavailable(): boolean {
    return this.indexFailed || !this.decodeSupported;
  }

  private async fetchRange(
    start: number,
    endInclusive: number,
  ): Promise<{ bytes: Uint8Array; totalSize?: number }> {
    const res = await fetch(this.url, {
      headers: { Range: `bytes=${start}-${endInclusive}` },
    });
    if (res.status === 206) {
      const cr = res.headers.get("Content-Range");
      const totalMatch = cr?.match(/\/(\d+)$/);
      const totalSize = totalMatch ? Number.parseInt(totalMatch[1], 10) : undefined;
      return { bytes: new Uint8Array(await res.arrayBuffer()), totalSize };
    }
    if (res.ok) {
      // Server ignored Range and returned the full file; cache it so we never download twice.
      const full = await res.arrayBuffer();
      this.fullFileCache = Promise.resolve(full);
      return {
        bytes: new Uint8Array(full, start, Math.min(full.byteLength - start, endInclusive - start + 1)),
        totalSize: full.byteLength,
      };
    }
    throw new Error(`SoundFont request failed (${res.status})`);
  }

  private async readSlice(start: number, endInclusive: number): Promise<Uint8Array> {
    if (this.fullFileCache) {
      const full = await this.fullFileCache;
      if (full) {
        return new Uint8Array(
          full,
          start,
          Math.min(full.byteLength - start, endInclusive - start + 1),
        );
      }
    }
    const { bytes } = await this.fetchRange(start, endInclusive);
    return bytes;
  }

  async ensureIndex(): Promise<Sf3Index | null> {
    if (this.index) return this.index;
    if (!this.indexPromise) {
      this.indexPromise = (async () => {
        try {
          const head = await this.fetchRange(0, 1023);
          const layout = parseSf3LayoutFromHead(head.bytes, head.totalSize);
          const pdtaBytes = await this.readSlice(
            layout.pdtaOffset,
            layout.pdtaOffset + layout.pdtaLength - 1,
          );
          const idx = parseSf3Pdta(pdtaBytes, layout);
          this.index = idx;
          this.indexFailed = false;
          return idx;
        } catch {
          this.indexFailed = true;
          this.indexPromise = null;
          return null;
        }
      })();
    }
    return this.indexPromise;
  }

  private collectNeededSampleIds(
    idx: Sf3Index,
    requests: NoteSampleRequest[],
  ): number[] {
    const needed = new Set<number>();
    for (const req of requests) {
      const preset = findPreset(idx, req.bank, req.program);
      if (!preset) continue;
      for (const z of matchZonesForNote(preset, req.midi, req.velocity127 ?? 91)) {
        needed.add(z.sampleId);
      }
    }
    return Array.from(needed);
  }

  /**
   * Synchronously check whether all samples for the given notes are already decoded in memory.
   */
  areNotesDecoded(requests: NoteSampleRequest[]): boolean {
    if (!this.index) return false;
    const ids = this.collectNeededSampleIds(this.index, requests);
    for (const id of ids) {
      const sample = this.index.samples[id];
      if (!sample || sample.end <= sample.start) continue;
      if (!this.decodedCache.has(id)) return false;
    }
    return true;
  }

  /**
   * Fetch raw sample byte slices for multiple sampleIds using coalesced HTTP Range requests.
   * Safe to call before any AudioContext exists (e.g. as soon as a score renders).
   */
  private async fetchRawSamplesBatched(
    idx: Sf3Index,
    sampleIds: number[],
  ): Promise<void> {
    const missing: Array<{
      sampleId: number;
      startByte: number;
      endByteInclusive: number;
    }> = [];

    for (const sid of sampleIds) {
      if (this.rawSampleCache.has(sid) || this.decodedCache.has(sid)) continue;
      const sample = idx.samples[sid];
      if (!sample || sample.end <= sample.start) continue;
      const { startByte, endByteInclusive } = sampleByteRange(idx.layout, sample);
      missing.push({ sampleId: sid, startByte, endByteInclusive });
    }

    if (missing.length === 0) return;

    const batches = coalesceSampleRanges(missing);
    await Promise.all(
      batches.map((batch) => {
        const batchPromise = this.readSlice(
          batch.startByte,
          batch.endByteInclusive,
        ).catch(() => null);

        for (const item of batch.items) {
          const slicePromise = batchPromise.then((buf) => {
            if (!buf) return null;
            const relStart = item.startByte - batch.startByte;
            const len = item.endByteInclusive - item.startByte + 1;
            if (relStart < 0 || relStart + len > buf.byteLength) return null;
            return buf.subarray(relStart, relStart + len);
          });
          this.rawSampleCache.set(item.sampleId, slicePromise);
        }
        return batchPromise;
      }),
    );
  }

  /**
   * Eagerly prefetch the SF3 index and raw sample bytes for a score before the user clicks Play.
   * Does not require an AudioContext.
   */
  async prefetchNotesRaw(requests: NoteSampleRequest[]): Promise<void> {
    const idx = await this.ensureIndex();
    if (!idx) return;
    const sampleIds = this.collectNeededSampleIds(idx, requests);
    await this.fetchRawSamplesBatched(idx, sampleIds);
  }

  /**
   * Preload and decode only the samples needed for a set of `(bank, program, midi)` pairs.
   * Uses coalesced HTTP Range requests and reuses any already-prefetched raw bytes.
   */
  async preloadNotes(
    ctx: AudioContext,
    requests: NoteSampleRequest[],
  ): Promise<boolean> {
    const idx = await this.ensureIndex();
    if (!idx) return false;
    const sampleIds = this.collectNeededSampleIds(idx, requests);
    if (sampleIds.length === 0) return true;

    await this.fetchRawSamplesBatched(idx, sampleIds);
    const decoded = await Promise.all(
      sampleIds.map((sid) => this.loadSample(ctx, idx, sid)),
    );
    const anyDecoded = decoded.some((b) => b !== null);
    if (!anyDecoded && sampleIds.length > 0 && this.decodedCache.size === 0) {
      this.decodeSupported = false;
    }
    return anyDecoded;
  }

  private loadSample(
    ctx: AudioContext,
    idx: Sf3Index,
    sampleId: number,
  ): Promise<AudioBuffer | null> {
    const existing = this.sampleCache.get(sampleId);
    if (existing) return existing;

    const sample = idx.samples[sampleId];
    if (!sample || sample.end <= sample.start) {
      return Promise.resolve(null);
    }

    const promise = (async (): Promise<AudioBuffer | null> => {
      try {
        let rawPromise = this.rawSampleCache.get(sampleId);
        if (!rawPromise) {
          const { startByte, endByteInclusive } = sampleByteRange(idx.layout, sample);
          rawPromise = this.readSlice(startByte, endByteInclusive).catch(() => null);
          this.rawSampleCache.set(sampleId, rawPromise);
        }
        const raw = await rawPromise;
        if (!raw) return null;

        if (sample.isVorbis) {
          const copy = raw.buffer.slice(
            raw.byteOffset,
            raw.byteOffset + raw.byteLength,
          ) as ArrayBuffer;
          const decoded = await ctx.decodeAudioData(copy);
          this.decodedCache.set(sampleId, decoded);
          return decoded;
        }

        // Uncompressed 16-bit signed PCM SF2 sample
        const frameCount = Math.floor(raw.byteLength / 2);
        const buf = ctx.createBuffer(1, frameCount, sample.sampleRate);
        const ch = buf.getChannelData(0);
        const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        for (let i = 0; i < frameCount; i += 1) {
          ch[i] = dv.getInt16(i * 2, true) / 32768;
        }
        this.decodedCache.set(sampleId, buf);
        return buf;
      } catch {
        return null;
      }
    })();

    this.sampleCache.set(sampleId, promise);
    return promise;
  }

  /**
   * Synchronous lookup for scheduling a note without awaiting; triggers background load if not yet decoded.
   */
  resolveForPlayback(
    ctx: AudioContext,
    bank: number,
    program: number,
    midi: number,
    velocity127: number,
  ): Array<{ buffer: AudioBuffer; zone: Sf3Zone; sample: Sf3SampleHeader }> | null {
    if (!this.index) {
      void this.ensureIndex();
      return null;
    }
    const preset = findPreset(this.index, bank, program);
    if (!preset) return null;
    const zones = matchZonesForNote(preset, midi, velocity127);
    if (zones.length === 0) return null;

    const ready: Array<{ buffer: AudioBuffer; zone: Sf3Zone; sample: Sf3SampleHeader }> = [];
    for (const z of zones) {
      const buf = this.decodedCache.get(z.sampleId);
      const sample = this.index.samples[z.sampleId];
      if (buf && sample) {
        ready.push({ buffer: buf, zone: z, sample });
      } else {
        void this.loadSample(ctx, this.index, z.sampleId);
      }
    }
    return ready.length > 0 ? ready : null;
  }
}

let sharedBank: SoundFontBank | null = null;
export function getSharedSoundFontBank(): SoundFontBank {
  if (!sharedBank) sharedBank = new SoundFontBank();
  return sharedBank;
}
