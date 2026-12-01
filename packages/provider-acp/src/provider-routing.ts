import { readNativeConnection, type NativeConnection } from "./native-connection.js";
import * as acp from "@agentclientprotocol/sdk/unstable";
import { Value } from "@sinclair/typebox/value";
import {
  AcpProviderConfigSchema,
  type AcpProviderConfig,
  type AcpProviderPage,
  type AgentEngine,
} from "@codexly/protocol";
import type { AcpConnection } from "./connection.js";
import type { AcpSettingsStore } from "./settings-store.js";

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/u, "");
}

function sameHeaders(
  a: Readonly<Record<string, string>> | undefined,
  b: Readonly<Record<string, string>> | undefined,
): boolean {
  const entriesA = Object.entries(a ?? {}).map(([k, v]) => [k.toLowerCase(), v] as const);
  const entriesB = new Map(Object.entries(b ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  return (
    entriesA.length === entriesB.size && entriesA.every(([k, v]) => entriesB.get(k) === v)
  );
}

/** claude-agent-acp 的 providers/set 会注入占位 ANTHROPIC_AUTH_TOKEN="acp-proxy"，与本机原生配置一致时跳过覆盖以保留原生真实认证。 */
function matchesNativeClaudeAnthropic(
  engine: AgentEngine,
  config: AcpProviderConfig,
  native: NativeConnection | undefined,
): boolean {
  return (
    engine === "claude" &&
    config.apiType === "anthropic" &&
    native?.apiType === "anthropic" &&
    native.baseUrl !== undefined &&
    normalizeBaseUrl(config.baseUrl) === normalizeBaseUrl(native.baseUrl) &&
    sameHeaders(config.headers, native.headers)
  );
}

/** 只调用 ACP 的通用供应商接口；协议、请求头和模型查询均由 agent 处理。 */
export class AcpProviderRouting {
  #restartRequired = false;
  constructor(
    readonly engine: AgentEngine,
    readonly store: AcpSettingsStore,
    readonly readNative: () => Promise<NativeConnection | undefined> = () =>
      readNativeConnection(engine),
  ) {}
  async list(connection: AcpConnection): Promise<AcpProviderPage> {
    if (!connection.initialization.agentCapabilities?.providers)
      throw new Error("ACP agent 不支持供应商配置");
    const { providers } = await connection.transport.agent.request(
      acp.methods.agent.providers.list,
      {},
    );
    const saved = await this.store.inspect(this.engine);
    const native = await this.readNative();
    return {
      restartRequired: this.#restartRequired,
      providers: providers.map((provider) => ({
        providerId: provider.providerId,
        supported: provider.supported,
        required: provider.required,
        ...(!saved.providers?.[provider.providerId] &&
        ["openai", "anthropic"].includes(provider.providerId) &&
        native?.baseUrl
          ? { current: { apiType: native.apiType, baseUrl: native.baseUrl } }
          : provider.current
            ? { current: { apiType: provider.current.apiType, baseUrl: provider.current.baseUrl } }
            : { current: null }),
      })),
    };
  }
  async #set(connection: AcpConnection, config: AcpProviderConfig): Promise<void> {
    if (!Value.Check(AcpProviderConfigSchema, config)) throw new Error("ACP 供应商配置无效");
    for (const [name, value] of Object.entries(config.headers ?? {})) {
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u.test(name) || /[\r\n\0]/u.test(value))
        throw new Error("ACP 认证请求头无效");
    }
    const url = new URL(config.baseUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      throw new Error("ACP 供应商地址无效");
    const provider = (await this.list(connection)).providers.find(
      (item) => item.providerId === config.providerId,
    );
    if (!provider || !provider.supported.includes(config.apiType))
      throw new Error("ACP 供应商或协议未公布");
    await connection.transport.agent.request(acp.methods.agent.providers.set, config);
  }
  async configure(connection: AcpConnection, config: AcpProviderConfig): Promise<AcpProviderPage> {
    const saved = structuredClone(config);
    const native =
      this.engine === "claude" || saved.headers === undefined ? await this.readNative() : undefined;
    // 密钥留空表示保留；先用应用私有配置，再复用原生凭据，绝不回传给浏览器。
    if (saved.headers === undefined) {
      const previous = (await this.store.read(this.engine)).providers?.[saved.providerId];
      saved.headers = previous?.headers ?? native?.headers ?? {};
    }
    if (matchesNativeClaudeAnthropic(this.engine, saved, native)) {
      const provider = (await this.list(connection)).providers.find(
        (item) => item.providerId === saved.providerId,
      );
      if (provider && !provider.required) {
        return this.disable(connection, saved.providerId);
      }
    }
    await this.#set(connection, saved);
    await this.store.update(this.engine, (current) => ({
      ...current,
      providers: { ...current.providers, [saved.providerId]: saved },
      disabledProviders: (current.disabledProviders ?? []).filter((id) => id !== saved.providerId),
    }));
    // 已经打开的项目连接保持原路由，保存后需重启以统一所有会话；不打断运行中的聊天。
    this.#restartRequired = true;
    return this.list(connection);
  }
  async disable(connection: AcpConnection, providerId: string): Promise<AcpProviderPage> {
    await this.#disable(connection, providerId);
    await this.store.update(this.engine, (current) => ({
      ...current,
      providers: Object.fromEntries(
        Object.entries(current.providers ?? {}).filter(([id]) => id !== providerId),
      ),
      disabledProviders: [...new Set([...(current.disabledProviders ?? []), providerId])],
    }));
    this.#restartRequired = true;
    return this.list(connection);
  }
  async #disable(connection: AcpConnection, providerId: string): Promise<void> {
    const provider = (await this.list(connection)).providers.find(
      (item) => item.providerId === providerId,
    );
    if (!provider) throw new Error("ACP 供应商未公布");
    if (provider.required) throw new Error("ACP 必需供应商不能禁用");
    await connection.transport.agent.request(acp.methods.agent.providers.disable, { providerId });
  }
  async restore(connection: AcpConnection): Promise<void> {
    const saved = await this.store.inspect(this.engine);
    const native =
      this.engine === "claude" && Object.keys(saved.providers ?? {}).length > 0
        ? await this.readNative()
        : undefined;
    for (const config of Object.values(saved.providers ?? {})) {
      if (matchesNativeClaudeAnthropic(this.engine, config, native)) continue;
      await this.#set(connection, config);
    }
    for (const id of saved.disabledProviders ?? []) await this.#disable(connection, id);
  }
}
