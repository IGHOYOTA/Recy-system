import { readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const output = "recy/frontend/scanner-lib.js";
await build({
  entryPoints: ["recy/frontend/scanner-entry.js"],
  bundle: true,
  minify: true,
  format: "esm",
  outfile: output,
});

const bundle = await readFile(output, "utf8");
await writeFile(output, bundle.replace(/[\t ]+$/gm, ""));