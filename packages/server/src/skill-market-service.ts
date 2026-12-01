import type { PluginReconcileResult } from "@codexly/protocol";
import { basename, dirname } from "node:path";
import { realpath } from "node:fs/promises";
import type { ProjectRepository } from "@codexly/core";
import type {
  ConfiguredMcpServerPage,
  InstalledSkillPage,
  OpenSkillDirectoryResponse,
  OfficialPluginDetail,
  OfficialPluginInstallResult,
  OfficialPluginPage,
  OfficialPluginUninstallResult,
  SetMcpServerEnabledResult,
  SetSkillEnabledResult,
} from "@codexly/protocol";
import {
  getCodexOfficialPlugin,
  installCodexOfficialPlugin,
  listCodexConfiguredMcpServers,
  listCodexInstalledSkills,
  listCodexOfficialPlugins,
  reconcileCodexPlugins,
  setCodexMcpServerEnabled,
  setCodexSkillEnabled,
  uninstallCodexOfficialPlugin,
  type SkillMarketRpcClient,
} from "./codex-skill-market-mapping.js";
import type { ProjectOpenService } from "./project-open.js";

export interface SkillMarketService {
  reconcileOfficialPlugins(): Promise<PluginReconcileResult>;
  getOfficialPlugin(
    marketplaceName: string,
    marketplacePath: string | null,
    pluginName: string,
  ): Promise<OfficialPluginDetail>;
  installOfficialPlugin(
    marketplaceName: string,
    marketplacePath: string | null,
    pluginName: string,
    installAttemptId: string,
  ): Promise<OfficialPluginInstallResult>;
  listConfiguredMcpServers(cwd?: string): Promise<ConfiguredMcpServerPage>;
  listInstalledSkills(forceReload: boolean): Promise<InstalledSkillPage>;
  listOfficialPlugins(forceRefetch: boolean): Promise<OfficialPluginPage>;
  openSkillDirectory(path: string): Promise<OpenSkillDirectoryResponse>;
  setMcpServerEnabled(name: string, enabled: boolean): Promise<SetMcpServerEnabledResult>;
  setSkillEnabled(path: string, enabled: boolean): Promise<SetSkillEnabledResult>;
  uninstallOfficialPlugin(pluginId: string): Promise<OfficialPluginUninstallResult>;
}

type CreateSkillMarketServiceOptions = Readonly<{
  projectOpenService: ProjectOpenService;
  projectRepository: ProjectRepository;
  client: SkillMarketRpcClient;
}>;

export class SkillDirectoryError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "SkillDirectoryError";
  }
}

export function createSkillMarketService(
  options: CreateSkillMarketServiceOptions,
): SkillMarketService {
  const discover = async (forceReload: boolean) => {
    const projects = await options.projectRepository.list();
    const page = await listCodexInstalledSkills(options.client, projects, forceReload);
    return { page, projects };
  };
  return {
    getOfficialPlugin: (marketplaceName, marketplacePath, pluginName) =>
      getCodexOfficialPlugin(options.client, marketplaceName, marketplacePath, pluginName),
    installOfficialPlugin: (marketplaceName, marketplacePath, pluginName, installAttemptId) =>
      installCodexOfficialPlugin(
        options.client,
        marketplaceName,
        marketplacePath,
        pluginName,
        installAttemptId,
      ),
    listConfiguredMcpServers: (cwd) => listCodexConfiguredMcpServers(options.client, cwd),
    async listInstalledSkills(forceReload) {
      const { page } = await discover(forceReload);
      return page;
    },
    reconcileOfficialPlugins: () => reconcileCodexPlugins(options.client),
    async listOfficialPlugins(forceRefetch) {
      const projects = await options.projectRepository.list();
      return listCodexOfficialPlugins(options.client, projects, forceRefetch);
    },
    async openSkillDirectory(path) {
      const { page } = await discover(false);
      if (!page.data.some((skill) => skill.path === path)) {
        throw new SkillDirectoryError("Skill path was not discovered");
      }
      let target: string;
      try {
        target = await realpath(path);
      } catch {
        throw new SkillDirectoryError("Skill path is unavailable");
      }
      if (basename(target) !== "SKILL.md") throw new SkillDirectoryError("Skill path is invalid");
      const capabilities = await options.projectOpenService.getCapabilities();
      const fileManager = capabilities.apps.find((app) => app.kind === "file-manager");
      if (fileManager === undefined) throw new SkillDirectoryError("File manager is unavailable");
      await options.projectOpenService.open(dirname(target), fileManager.id, target);
      return { status: "opened" };
    },
    setMcpServerEnabled: (name, enabled) =>
      setCodexMcpServerEnabled(options.client, name, enabled),
    setSkillEnabled: (path, enabled) => setCodexSkillEnabled(options.client, path, enabled),
    uninstallOfficialPlugin: (pluginId) => uninstallCodexOfficialPlugin(options.client, pluginId),
  };
}
