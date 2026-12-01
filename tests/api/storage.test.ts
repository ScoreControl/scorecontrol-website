import { describe, expect, it, vi } from "vitest";
import { removeTree, type ListingBucket } from "@/lib/storage";

// A fake bucket with Supabase's listing shape: one level at a time, folders listed with a null id.
function bucket(paths: string[], { failRemove = false } = {}) {
  const objects = new Set(paths);
  const fake: ListingBucket & { objects: Set<string> } = {
    objects,
    list: vi.fn(async (prefix: string, { limit }: { limit: number }) => {
      const entries = new Map<string, string | null>();
      for (const path of objects) {
        if (!path.startsWith(`${prefix}/`)) continue;
        const [first, ...rest] = path.slice(prefix.length + 1).split("/");
        entries.set(first, rest.length ? null : "id");
      }
      return { data: [...entries].slice(0, limit).map(([name, id]) => ({ name, id })), error: null };
    }),
    remove: vi.fn(async (list: string[]) => {
      if (failRemove) return { error: new Error("denied") };
      for (const path of list) objects.delete(path);
      return { error: null };
    }),
  };
  return fake;
}

describe("removing a project's objects", () => {
  it("removes blobs and the merge temp folder", async () => {
    const b = bucket(["p1/aaa", "p1/bbb", "p1/tmp/merge-1", "p1/tmp/merge-2", "p2/ccc"]);
    expect(await removeTree(b, "p1")).toBe(4);
    expect([...b.objects]).toEqual(["p2/ccc"]);
  });

  it("pages through more than one listing", async () => {
    const b = bucket(Array.from({ length: 250 }, (_, i) => `p1/${i}`));
    expect(await removeTree(b, "p1")).toBe(250);
    expect(b.objects.size).toBe(0);
  });

  it("stops at once when nothing can be removed, instead of looping", async () => {
    const b = bucket(["p1/tmp/merge-1"], { failRemove: true });
    expect(await removeTree(b, "p1")).toBe(0);
    expect(vi.mocked(b.list).mock.calls.length).toBeLessThan(5);
  });
});
