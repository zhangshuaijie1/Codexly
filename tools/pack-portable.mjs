import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rootPkg = JSON.parse(readFileSync(join(repositoryRoot, "package.json"), "utf8"));
const appVersion = rootPkg.version;

function parseArgs(argv) {
  let outDir = resolve(repositoryRoot, "..", `Codexly-v${appVersion}-Portable`);
  let zip = true;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out") {
      const value = argv[i + 1];
      if (!value) throw new Error("Missing path after --out");
      outDir = resolve(value);
      i += 1;
    } else if (arg === "--no-zip") {
      zip = false;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return { outDir, zip };
}

function resolvePackageDir(requireFrom, packageName) {
  try {
    return realpathSync(dirname(requireFrom.resolve(`${packageName}/package.json`)));
  } catch {
    let current = dirname(requireFrom.resolve(packageName));
    while (current !== dirname(current)) {
      if (existsSync(join(current, "package.json"))) return realpathSync(current);
      current = dirname(current);
    }
    throw new Error(`Unable to locate package directory for ${packageName}`);
  }
}

function copyTree(source, destination) {
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(source, destination, { dereference: true, force: true, recursive: true });
}

function copyBetterSqlite3(rootRequire, outModules) {
  const sourceDir = resolvePackageDir(rootRequire, "better-sqlite3");
  const targetDir = join(outModules, "better-sqlite3");
  mkdirSync(targetDir, { recursive: true });
  for (const rel of ["package.json", "lib", "LICENSE"]) {
    const src = join(sourceDir, rel);
    if (existsSync(src)) copyTree(src, join(targetDir, rel));
  }
  const nativeCandidates = [
    join("prebuilds", "win32-x64.node"),
    join("build", "Release", "better_sqlite3.node"),
  ].filter((rel) => existsSync(join(sourceDir, rel)));
  if (nativeCandidates.length === 0) {
    throw new Error(`Missing better-sqlite3 native binary in ${sourceDir}`);
  }
  for (const rel of nativeCandidates) {
    copyTree(join(sourceDir, rel), join(targetDir, rel));
  }
  const sqliteRequire = createRequire(join(sourceDir, "package.json"));
  const manifest = JSON.parse(readFileSync(join(sourceDir, "package.json"), "utf8"));
  for (const dep of Object.keys(manifest.dependencies ?? {})) {
    copyTree(resolvePackageDir(sqliteRequire, dep), join(outModules, dep));
  }
  return manifest.version;
}

function copyNodeRuntime(outDir) {
  const nodeSourceDir = dirname(process.execPath);
  const nodeTargetDir = join(outDir, "runtime", "node");
  const entries = [
    "node.exe",
    "npm",
    "npm.cmd",
    "npm.ps1",
    "npx",
    "npx.cmd",
    "npx.ps1",
    "LICENSE",
    join("node_modules", "npm"),
  ];
  for (const rel of entries) {
    const src = join(nodeSourceDir, rel);
    if (existsSync(src)) copyTree(src, join(nodeTargetDir, rel));
  }
  if (
    !existsSync(join(nodeTargetDir, "node.exe")) ||
    !existsSync(join(nodeTargetDir, "node_modules", "npm", "bin", "npm-cli.js"))
  ) {
    throw new Error(`Incomplete Node 24/npm runtime copied from ${nodeSourceDir}`);
  }
}

function cleanRuntimeTargets(outDir, version) {
  const replaceTargets = [
    "runtime",
    "dist",
    "extension",
    "node_modules",
    "package.json",
    "启动 Codexly.bat",
    "后台启动 Codexly (无黑框).vbs",
    "停止 Codexly.bat",
    "启动 Codexly v0.54.bat",
    "后台启动 Codexly v0.54 (无黑框).vbs",
    "停止 Codexly v0.54.bat",
    `启动 Codexly v${version}.bat`,
    `后台启动 Codexly v${version} (无黑框).vbs`,
    `停止 Codexly v${version}.bat`,
    "使用说明.txt",
  ];
  for (const entry of replaceTargets) {
    rmSync(join(outDir, entry), { force: true, recursive: true });
  }
}

function writeLaunchers(outDir, version) {
  const crlf = (lines) => lines.join("\r\n") + "\r\n";
  writeFileSync(
    join(outDir, `启动 Codexly v${version}.bat`),
    crlf([
      "@echo off",
      "chcp 65001 >nul",
      "setlocal",
      'set "PATH=%~dp0runtime\\node;%PATH%"',
      'set "CODEXLY_APP_DATA_DIR=%~dp0data\\.codexly"',
      'set "CODEXLY_STARTUP_UPDATE_APPLIED=1"',
      `echo 正在启动 Codexly v${version} Web 服务（端口 3220，关闭此窗口将停止服务）...`,
      '"%~dp0runtime\\node\\node.exe" "%~dp0dist\\cli.js" start --port 3220 %*',
      "if errorlevel 1 (",
      "  echo.",
      "  echo Codexly 启动或运行异常，请检查上方输出信息。",
      "  pause",
      ")",
    ]),
    "utf8",
  );
  writeFileSync(
    join(outDir, `后台启动 Codexly v${version} (无黑框).vbs`),
    crlf([
      'Set fso = CreateObject("Scripting.FileSystemObject")',
      'Set shell = CreateObject("WScript.Shell")',
      "baseDir = fso.GetParentFolderName(WScript.ScriptFullName)",
      'Set env = shell.Environment("Process")',
      'env("PATH") = baseDir & "\\runtime\\node;" & env("PATH")',
      'env("CODEXLY_APP_DATA_DIR") = baseDir & "\\data\\.codexly"',
      'env("CODEXLY_STARTUP_UPDATE_APPLIED") = "1"',
      'cmd = Chr(34) & baseDir & "\\runtime\\node\\node.exe" & Chr(34) & " " & Chr(34) & baseDir & "\\dist\\cli.js" & Chr(34) & " start --port 3220"',
      "shell.Run cmd, 0, False",
    ]),
    "utf8",
  );
  writeFileSync(
    join(outDir, `停止 Codexly v${version}.bat`),
    crlf([
      "@echo off",
      "chcp 65001 >nul",
      'powershell -NoProfile -Command "$cli = \'%~dp0dist\\cli.js\'; Get-CimInstance Win32_Process | Where-Object { $_.Name -eq \'node.exe\' -and $_.CommandLine -like (\'*\' + $cli + \'*\') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"',
      `echo 已尝试停止当前便携目录的 Codexly v${version} 后台服务。`,
      "timeout /t 2 >nul",
    ]),
    "utf8",
  );
  writeFileSync(
    join(outDir, "使用说明.txt"),
    `\uFEFF${crlf([
      `Codexly v${version} 绿色便携版使用说明（ACP v1 + Node 24）`,
      "=======================================================",
      "",
      "1. 运行环境与数据隔离",
      "   - 本便携版内嵌 Node.js 24 运行时，电脑无需预装 Node.js。",
      "   - 数据独立存放在本目录的 data\\.codexly（与默认 ~/.codexly 完全隔离）。",
      "",
      "2. 启动与停止（默认端口 3220）",
      `   - 前台启动：双击「启动 Codexly v${version}.bat」，自动启动并打开 http://127.0.0.1:3220`,
      `   - 后台无黑框启动：双击「后台启动 Codexly v${version} (无黑框).vbs」`,
      `   - 停止服务：双击「停止 Codexly v${version}.bat」（仅停止当前便携目录进程）`,
      "",
      "3. ACP v1 引擎架构",
      `   - Codex / Claude / Antigravity 及官方 ACP Agent 均由 v${version} ACPHost 在首次使用时按需准备，数据缓存在 data\\.codexly。`,
      "",
      "4. 已移植与新增定制功能",
      "   - 主模型规划 + 子模型执行（Orchestrator 编排模式 + 停止按钮 + 防全盘扫描约束 + 子任务结束后自动清理原生会话）",
      "   - Antigravity 风格对话表格（圆角网格美化 + 复制为 Markdown + 最大化宽度）",
      "   - 扩展中心（左侧栏入口：Codex / Claude / Antigravity 的 Skills、MCP 与官方插件管理）",
      "   - 项目待办清单（Todo）",
      "   - 网页 AI 对话同步插件（extension 文件夹）：浏览器加载已解压扩展后，可在 ChatGPT / Gemini / DeepSeek 推送对话并用 @ 引用。",
    ])}`,
    "utf8",
  );
}

function main() {
  if (process.platform !== "win32" || process.arch !== "x64") {
    throw new Error("Portable packager currently targets Windows x64");
  }
  const { outDir, zip } = parseArgs(process.argv.slice(2));
  const distDir = join(repositoryRoot, "dist");
  if (!existsSync(join(distDir, "cli.js")) || !existsSync(join(distDir, "web", "index.html"))) {
    throw new Error("Missing built dist artifacts; run web build and build:node first");
  }

  mkdirSync(outDir, { recursive: true });
  cleanRuntimeTargets(outDir, appVersion);
  copyNodeRuntime(outDir);
  copyTree(distDir, join(outDir, "dist"));
  const extensionDir = join(repositoryRoot, "extension");
  if (existsSync(extensionDir)) copyTree(extensionDir, join(outDir, "extension"));

  const outModules = join(outDir, "node_modules");
  const rootRequire = createRequire(join(repositoryRoot, "package.json"));
  const sqliteVersion = copyBetterSqlite3(rootRequire, outModules);

  const portablePkg = {
    name: rootPkg.name,
    version: appVersion,
    private: true,
    type: "module",
    bin: { codexly: "dist/cli.js" },
    dependencies: {
      "better-sqlite3": sqliteVersion,
    },
  };
  writeFileSync(join(outDir, "package.json"), `${JSON.stringify(portablePkg, null, 2)}\n`, "utf8");
  writeLaunchers(outDir, appVersion);

  if (zip) {
    const zipPath = `${outDir}.zip`;
    rmSync(zipPath, { force: true });
    const result = spawnSync(
      "tar.exe",
      ["-a", "-c", "-f", zipPath, "-C", dirname(outDir), basename(outDir)],
      { stdio: "inherit", shell: false },
    );
    if (result.status !== 0) {
      throw result.error ?? new Error(`Failed to create zip archive: ${zipPath}`);
    }
    process.stdout.write(`Portable package ready: ${outDir} and ${zipPath}\n`);
  } else {
    process.stdout.write(`Portable folder ready: ${outDir}\n`);
  }
}

main();
