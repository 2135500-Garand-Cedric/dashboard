import { copyFileSync, mkdirSync } from "node:fs";

// PDF.js imports these decoders by filename at runtime when useWasm is false.
const output = new URL("../public/pdfjs/", import.meta.url);
mkdirSync(output, { recursive: true });
for (const file of ["jbig2_nowasm_fallback.js", "openjpeg_nowasm_fallback.js"]) {
  copyFileSync(new URL(import.meta.resolve(`pdfjs-dist/wasm/${file}`)), new URL(file, output));
}
