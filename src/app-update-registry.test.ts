import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createAppUpdateService,
  installGlobalPackageSafely,
  resolveNpmInstallInvocation,
  type SafeGlobalInstallOptions,
} from "./app-update.js";
import type { RunNpmOptions } from "./npm-registry.js";

const mirror = "https://registry.npmmirror.com";
const official = "https://registry.npmjs.org";
const githubLatestUrl = "https://api.github.com/repos/zhangshuaijie1/Codexly/releases/latest";
const githubReleaseTagUrl = "https://api.github.com/repos/zhangshuaijie1/Codexly/releases/tags/v1.4.0";
const installedPackageRoot = "/installed/lib/node_modules/@bryanhu/codexly";

describe("app update registry selection", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));
  });
  it("checks the forked GitHub Releases latest endpoint and parses release body notes", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      if (url === githubLatestUrl) {
        return Promise.resolve(Response.json({ tag_name: "v1.4.0" }));
      }
      if (url === githubReleaseTagUrl) {
        return Promise.resolve(Response.json({ body: "### 新增\n\n- 定制更新说明。" }));
      }
      return Promise.resolve(new Response("Not found", { status: 404 }));
    });
    const service = createAppUpdateService({
      appVersion: "1.3.0",
      codexVersion: "0.163.0",
    });

    await expect(service.read()).resolves.toMatchObject({
      latestVersion: "1.4.0",
      releaseNotes: "### 新增\n\n- 定制更新说明。",
      status: "available",
      updateAvailable: true,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0]?.[0]).toBe(githubLatestUrl);
    expect(fetch.mock.calls[0]?.[1]?.headers).toMatchObject({ "user-agent": "Codexly" });
    expect(fetch.mock.calls[1]?.[0]).toBe(githubReleaseTagUrl);
  });
  it("identifies release notes requests with the same User-Agent", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("## [1.4.0] - 2026-08-06\n\n### Added\n\n- Update notes.\n"));
    const service = createAppUpdateService({
      appVersion: "1.3.0",
      codexVersion: "0.163.0",
      fetchLatestVersion: () => Promise.resolve("1.4.0"),
    });

    await expect(service.read()).resolves.toMatchObject({ latestVersion: "1.4.0" });
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]?.[1]?.headers).toMatchObject({ "user-agent": "Codexly" });
  });

  it("falls back to CHANGELOG.md when GitHub release tag metadata has no body", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      if (url === githubLatestUrl) {
        return Promise.resolve(Response.json({ tag_name: "v1.4.0" }));
      }
      if (url === githubReleaseTagUrl) {
        return Promise.resolve(Response.json({ body: "" }));
      }
      if (url === "https://raw.githubusercontent.com/zhangshuaijie1/Codexly/v1.4.0/CHANGELOG.md") {
        return Promise.resolve(new Response("## [1.4.0]\n\n- Fallback notes."));
      }
      return Promise.resolve(new Response("", { status: 404 }));
    });
    const service = createAppUpdateService({
      appVersion: "1.3.0",
      codexVersion: "0.163.0",
    });

    await expect(service.read()).resolves.toMatchObject({
      latestVersion: "1.4.0",
      releaseNotes: "- Fallback notes.",
      status: "available",
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it.each(["network", "invalid", "error-status"])(
    "reports check-failed when GitHub release check fails (%s)",
    async (failure) => {
      vi.spyOn(globalThis, "fetch").mockImplementation(() => {
        if (failure === "network") return Promise.reject(new Error("offline"));
        if (failure === "invalid") return Promise.resolve(Response.json({ tag_name: "bad" }));
        return Promise.resolve(new Response("server error", { status: 500 }));
      });
      const service = createAppUpdateService({
        appVersion: "1.3.0",
        codexVersion: "0.163.0",
      });

      await expect(service.read()).resolves.toMatchObject({
        latestVersion: null,
        status: "check-failed",
        updateAvailable: false,
      });
    },
  );

  it.each(["pack", "install"])(
    "retries failed remote %s with the official registry and revalidates stale cache metadata",
    async (failedCommand) => {
      const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((url) =>
        Promise.resolve(
          new Response(null, {
            status: typeof url === "string" && url.startsWith(mirror) ? 200 : 503,
          }),
        ),
      );
      const runNpm = vi.fn((args: readonly string[]) => {
        const isRemote = args[0] === "install" || args.at(-1)?.startsWith("@bryanhu/");
        if (isRemote && args[0] === failedCommand && args.includes(`--registry=${mirror}`)) {
          return Promise.reject(new Error("mirror unavailable"));
        }
        return Promise.resolve(
          args[0] === "pack" ? JSON.stringify([{ filename: "codexly.tgz" }]) : "",
        );
      });

      await installGlobalPackageSafely("1.4.0", {
        currentPackageRoot: installedPackageRoot,
        runNpm,
      });

      const commands = runNpm.mock.calls.map(([args]) => args);
      // 包下载和依赖安装复用同一组探测，不因切源重试再次探测。
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(commands[0]).not.toContain(`--registry=${mirror}`);
      const remote = commands.slice(1);
      for (const args of remote) {
        expect(args).not.toContain("--prefer-offline");
        expect(args).not.toContain("--prefer-online=false");
        expect(args.some((arg) => arg.startsWith("--cache"))).toBe(false);
      }
      expect(
        remote
          .filter((args) => args[0] === failedCommand)
          .map((args) => args.find((arg) => arg.startsWith("--registry="))),
      ).toEqual([`--registry=${mirror}`, `--registry=${official}`]);
    },
  );

  it("does not retry or replace the installation after cancellation during download", async () => {
    const runNpm = vi.fn((args: readonly string[]) => {
      if (args.at(-1)?.startsWith("@bryanhu/")) {
        process.emit("SIGINT");
        return Promise.reject(new Error("cancelled"));
      }
      return Promise.resolve(JSON.stringify([{ filename: "backup.tgz" }]));
    });

    await expect(
      installGlobalPackageSafely("1.4.0", { currentPackageRoot: installedPackageRoot, runNpm }),
    ).rejects.toThrow();
    expect(runNpm).toHaveBeenCalledTimes(2);
    expect(runNpm.mock.calls.some(([args]) => args[0] === "install")).toBe(false);
  });

  it("runs npm through sudo for an elevated Linux installation", () => {
    expect(resolveNpmInstallInvocation("1.4.0", "linux", "/usr/bin/node", true)).toEqual({
      args: ["--", "npm", "install", "--global", "@bryanhu/codexly@1.4.0"],
      command: "sudo",
    });
  });

  it("elevates replacement and rollback when the global package directory is not writable", async () => {
    const invocations: { args: readonly string[]; elevated: boolean }[] = [];
    let installAttempts = 0;
    const runNpm = vi.fn((args: readonly string[], options?: RunNpmOptions) => {
      invocations.push({
        args,
        elevated: options?.elevated === true,
      });
      if (args[0] === "install" && ++installAttempts <= 2) {
        return Promise.reject(new Error("replacement failed"));
      }
      return Promise.resolve(
        args[0] === "pack" ? JSON.stringify([{ filename: "codexly.tgz" }]) : "",
      );
    });
    const options: SafeGlobalInstallOptions = {
      currentPackageRoot: "/usr/lib/node_modules/@bryanhu/codexly",
      requiresElevation: () => Promise.resolve(true),
      runNpm,
    };

    await expect(installGlobalPackageSafely("1.4.0", options)).rejects.toThrow(
      "replacement failed",
    );

    const installs = invocations.filter(({ args }) => args[0] === "install");
    expect(installs).toHaveLength(3);
    expect(installs.every(({ elevated }) => elevated)).toBe(true);
    expect(
      invocations.filter(({ args }) => args[0] === "pack").every(({ elevated }) => !elevated),
    ).toBe(true);
  });
});
