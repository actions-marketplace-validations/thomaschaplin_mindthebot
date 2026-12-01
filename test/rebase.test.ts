import { describe, expect, it } from "vitest";
import { Cache } from "../src/collect/cache.ts";
import { changedLinesSince } from "../src/collect/changes.ts";
import type { GitHubClient } from "../src/collect/github.ts";
import type { PrCommit } from "../src/types.ts";

const cache = new Cache("unused", false);
const commit = (oid: string, isMerge = false): PrCommit => ({ oid, committedDate: "2026-11-01T00:00:00Z", isMerge });
const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);
const file = (lines: string[]) => `${lines.join("\n")}\n`;
const replace = (lines: string[], line: number, text: string) => lines.with(line - 1, text);

/** Reviewed commit "c1" was on "old-base"; the PR was rebased to "head" on "new-base". */
function rebased(texts: Record<string, string>, files: unknown[] = []) {
  return {
    request: async (route: string, params: { basehead?: string; path?: string; ref?: string }) => {
      if (route.includes("compare")) {
        return params.basehead!.startsWith("c1...")
          ? { data: { status: "diverged", merge_base_commit: { sha: "old-base" }, files } }
          : { data: { status: "diverged", merge_base_commit: { sha: "new-base" }, files: [] } };
      }
      const text = texts[`${params.ref}:${params.path}`];
      if (text === undefined) throw Object.assign(new Error("Not Found"), { status: 404 });
      return { data: text };
    },
  } as unknown as GitHubClient;
}

const changes = (client: GitHubClient, path: string, commits = [commit("head")]) =>
  changedLinesSince(client, cache, "o/r", "c1", "head", commits, { baseRefOid: "main", paths: [path] });

describe("a PR rebased after the comment", () => {
  const base = numbered(60);

  it("ignores lines the PR had already changed before the comment", async () => {
    const reviewed = file(replace(base, 20, "PR edit"));
    const client = rebased(
      { "c1:a.ts": reviewed, "head:a.ts": reviewed, "old-base:a.ts": file(base), "new-base:a.ts": file(base) },
      [{ filename: "a.ts", patch: "@@ -20,1 +20,1 @@\n-line 20\n+PR edit" }],
    );
    expect(await changes(client, "a.ts")).toEqual({});
  });

  it("reports a fix in the commented commit's line numbers, even when the PR added the file", async () => {
    const client = rebased({ "c1:a.ts": file(base), "head:a.ts": file(replace(base, 50, "fixed")) });
    expect(await changes(client, "a.ts")).toEqual({ "a.ts": [50] });
  });

  it("leaves out changes the rebase brought in from the base branch", async () => {
    const upstream = replace(base, 10, "upstream");
    const client = rebased({
      "c1:a.ts": file(base),
      "head:a.ts": file(replace(upstream, 40, "fixed")),
      "old-base:a.ts": file(base),
      "new-base:a.ts": file(upstream),
    });
    expect(await changes(client, "a.ts")).toEqual({ "a.ts": [40] });
  });

  it("checks for a rebase even when the PR also has merge commits", async () => {
    const client = rebased({ "c1:a.ts": file(base), "head:a.ts": file(replace(base, 5, "fixed")) });
    expect(await changes(client, "a.ts", [commit("m1", true), commit("head")])).toEqual({ "a.ts": [5] });
  });

  it("resolves a path relative to a package and encodes it for the API", async () => {
    const client = rebased(
      { "c1:pkg/a%20b.ts": file(base), "head:pkg/a%20b.ts": file(replace(base, 5, "fixed")) },
      [{ filename: "pkg/a b.ts" }],
    );
    expect(await changes(client, "a b.ts")).toEqual({ "pkg/a b.ts": [5] });
  });

  it("follows renames, and counts every line of a deleted file", async () => {
    const moved = rebased({ "c1:a.ts": file(base), "head:b.ts": file(replace(base, 5, "fixed")) }, [
      { filename: "b.ts", previous_filename: "a.ts" },
    ]);
    expect(await changes(moved, "a.ts")).toEqual({ "a.ts": [5] });
    const deleted = rebased({ "c1:a.ts": file(numbered(3)) });
    expect((await changes(deleted, "a.ts"))!["a.ts"]).toEqual(expect.arrayContaining([1, 2, 3]));
  });

  it("reports a changed binary file without line numbers", async () => {
    const client = rebased({ "c1:a.bin": "\0one", "head:a.bin": "\0two" });
    expect(await changes(client, "a.bin")).toEqual({ "a.bin": null });
  });
});
