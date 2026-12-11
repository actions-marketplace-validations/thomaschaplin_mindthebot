import { buildLedger, type Ledger } from "./aggregate/metrics.ts";
import { classify } from "./classify/rules.ts";
import type { Cache } from "./collect/cache.ts";
import { changedLinesSince } from "./collect/changes.ts";
import type { GitHubClient } from "./collect/github.ts";
import { fetchMergedPullRequests, toRecord } from "./collect/pull-requests.ts";
import type { Config } from "./config.ts";
import type { ChangedLines, ClassifiedFinding, PullRequestRecord } from "./types.ts";
import { parseDuration } from "./util/duration.ts";

export interface RunOptions {
  repos: string[];
  since: string;
  maxPrs: number;
  log?: (message: string) => void;
}

export async function run(
  client: GitHubClient,
  cache: Cache,
  config: Config,
  options: RunOptions,
): Promise<Ledger> {
  const log = options.log ?? (() => {});
  const sinceMs = parseDuration(options.since);
  const records: PullRequestRecord[] = [];
  const classified: ClassifiedFinding[] = [];

  for (const repo of options.repos) {
    log(`${repo}: fetching merged PRs from the last ${options.since}…`);
    const raw = await fetchMergedPullRequests(client, cache, repo, sinceMs, options.maxPrs);
    const prs = raw.map((pr) => toRecord(repo, pr, config));
    const findingCount = prs.reduce((n, pr) => n + pr.findings.length, 0);
    log(`${repo}: ${prs.length} PRs, ${findingCount} AI findings`);

    for (const pr of prs) {
      // One diff per distinct commented commit, not per comment.
      const diffs = new Map<string, ChangedLines | null>();
      for (const finding of pr.findings) {
        let changes: ChangedLines | null | undefined;
        if (finding.commitOid) {
          if (!diffs.has(finding.commitOid)) {
            const paths = pr.findings.flatMap((f) => (f.commitOid === finding.commitOid && f.path ? [f.path] : []));
            diffs.set(
              finding.commitOid,
              await changedLinesSince(client, cache, repo, finding.commitOid, pr.headOid, pr.commits, {
                baseRefOid: pr.baseRefOid,
                paths: [...new Set(paths)],
              }),
            );
          }
          changes = diffs.get(finding.commitOid);
        } else {
          changes = null;
        }
        classified.push(classify(finding, changes, config));
      }
    }
    records.push(...prs);
  }

  return buildLedger(records, classified, { since: options.since, repos: options.repos });
}
