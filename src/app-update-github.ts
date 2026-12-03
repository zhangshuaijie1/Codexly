import { fetchDirect } from "@codexly/core/direct-fetch";
import { CODEXLY_USER_AGENT } from "@codexly/protocol";

const GITHUB_REPOSITORY = "zhangshuaijie1/Codexly";
const GITHUB_RELEASES_LATEST_URL = `https://api.github.com/repos/${GITHUB_REPOSITORY}/releases/latest`;
const GITHUB_RELEASE_TAG_PREFIX = `https://api.github.com/repos/${GITHUB_REPOSITORY}/releases/tags/v`;
const CHANGELOG_URL_PREFIX = `https://raw.githubusercontent.com/${GITHUB_REPOSITORY}/v`;
const REGISTRY_TIMEOUT_MS = 10_000;

export class UnpublishedPackageError extends Error {}

export async function fetchLatestGitHubReleaseVersion(
  isValidVersion: (version: string) => boolean,
): Promise<string> {
  const response = await fetchDirect(GITHUB_RELEASES_LATEST_URL, {
    headers: { accept: "application/vnd.github+json", "user-agent": CODEXLY_USER_AGENT },
    signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
  });
  // 仓库尚未发布任何 Release 时视为未发布首版本，避免无发布状态被误报为检查失败。
  if (response.status === 401 || response.status === 404) {
    throw new UnpublishedPackageError("Release has not been published");
  }
  if (!response.ok) throw new Error(`GitHub returned ${String(response.status)}`);
  const payload: unknown = await response.json();
  const tagName =
    typeof payload === "object" &&
    payload !== null &&
    "tag_name" in payload &&
    typeof payload.tag_name === "string"
      ? payload.tag_name.trim().replace(/^v/u, "")
      : "";
  if (!isValidVersion(tagName)) {
    throw new Error("GitHub returned an invalid latest version");
  }
  return tagName;
}

export async function fetchGitHubTaggedChangelog(version: string): Promise<string> {
  const releaseResponse = await fetchDirect(`${GITHUB_RELEASE_TAG_PREFIX}${version}`, {
    headers: {
      accept: "application/vnd.github+json, text/markdown",
      "user-agent": CODEXLY_USER_AGENT,
    },
    signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
  });
  if (releaseResponse.ok) {
    const raw = await releaseResponse.text();
    try {
      const payload: unknown = JSON.parse(raw);
      if (
        typeof payload === "object" &&
        payload !== null &&
        "body" in payload &&
        typeof payload.body === "string" &&
        payload.body.trim() !== ""
      ) {
        return `## [${version}]\n\n${payload.body.trim()}`;
      }
    } catch {
      return raw;
    }
  }
  const response = await fetchDirect(`${CHANGELOG_URL_PREFIX}${version}/CHANGELOG.md`, {
    headers: { accept: "text/markdown", "user-agent": CODEXLY_USER_AGENT },
    signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`GitHub returned ${String(response.status)}`);
  return response.text();
}
