import type { ForgejoClient } from "./forgejo.ts";
import type { PullRequestRef } from "./types.ts";

// The Stacks merge queue lands a stack through a machine-made landing PR labelled stacks/landing,
// and marks each layer PR merged at its own commit. The top layer and the landing PR then record
// the same merge commit, and Forgejo's commit-to-PR lookup answers with the landing PR, which
// carries none of the layer's labels.
export const DEFAULT_LANDING_LABELS: readonly string[] = ["stacks/landing"];

function isLanding(pr: PullRequestRef, landingLabels: readonly string[]): boolean {
  const wanted = new Set(landingLabels.map((l) => l.toLowerCase()));
  return pr.labels.some((l) => wanted.has(l.toLowerCase()));
}

/** Attribute only the exact commits in the caller's verified baseline range. */
export async function findMergedPrs(
  client: ForgejoClient,
  commits: readonly string[],
  landingLabels: readonly string[] = [],
): Promise<PullRequestRef[]> {
  await client.requireCommitPullLookup();
  const prs = new Map<number, PullRequestRef>();
  let merged: PullRequestRef[] | undefined;
  for (const sha of commits) {
    const pr = await client.getCommitPullRequest(sha);
    if (!pr) continue;
    if (!isLanding(pr, landingLabels)) {
      prs.set(pr.number, pr);
      continue;
    }
    // A landing PR stands for the layer merged at the same commit: attribute the commit to it.
    merged ??= await client.listMergedPullRequests();
    const layers = merged.filter(
      (p) => p.mergeCommitSha.toLowerCase() === sha.toLowerCase() && !isLanding(p, landingLabels),
    );
    if (layers.length === 0) {
      throw new Error(
        `Commit ${sha} was merged by landing PR #${pr.number}, but no layer PR records it as its merge commit.`,
      );
    }
    for (const layer of layers) prs.set(layer.number, layer);
  }
  return [...prs.values()];
}

/** With complete target history, absent SHAs are definitively not ancestors. */
export function findFirstReleasePrs(
  prs: PullRequestRef[],
  ancestors: ReadonlySet<string>,
  landingLabels: readonly string[] = [],
): PullRequestRef[] {
  return prs.filter((pr) => {
    if (isLanding(pr, landingLabels)) return false;
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(pr.mergeCommitSha)) {
      throw new Error(
        `Cannot establish first-release ancestry for PR #${pr.number}: missing or invalid merge commit SHA.`,
      );
    }
    return ancestors.has(pr.mergeCommitSha.toLowerCase());
  });
}
