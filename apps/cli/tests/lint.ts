import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isRecord } from "@keypin/core";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));

interface Flag {
  readonly file: string;
  readonly code: string;
  readonly message: string;
  readonly help: string;
}

export async function lintFiles(
  files: Readonly<Record<string, string>>,
  folder = "keypin",
): Promise<Flag[]> {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "keypin-lint-")));
  try {
    const checkout = join(temp, folder);
    await mkdir(checkout, { recursive: true });
    for (const name of ["package.json", "vite.config.ts", "lint-plugin.ts"])
      await copyFile(join(REPO, name), join(checkout, name));
    await symlink(join(REPO, "node_modules"), join(checkout, "node_modules"));
    for (const [path, code] of Object.entries(files)) {
      await mkdir(dirname(join(checkout, path)), { recursive: true });
      await writeFile(join(checkout, path), code);
    }
    const lint = spawnSync(
      process.execPath,
      [join(checkout, "node_modules/.bin/vp"), "lint", "-f", "json", ...Object.keys(files)],
      { cwd: checkout, encoding: "utf8" },
    );
    const report: unknown = JSON.parse(lint.stdout);
    if (!isRecord(report) || !Array.isArray(report.diagnostics))
      throw new Error("vp lint printed no diagnostics list");
    return report.diagnostics.filter(isRecord).map((diagnostic) => ({
      file: relative(checkout, resolve(checkout, String(diagnostic.filename))),
      code: String(diagnostic.code),
      message: String(diagnostic.message),
      help: String(diagnostic.help),
    }));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
