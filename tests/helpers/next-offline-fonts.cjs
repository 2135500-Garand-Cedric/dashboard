const { dirname, join } = process.getBuiltinModule("node:path");
const root = dirname(require.resolve("next/package.json"));

module.exports = new Proxy({}, {
  get(_, url) {
    if (typeof url !== "string" || !url.startsWith("https://fonts.googleapis.com/css2?family=Geist")) return;
    const mono = url.includes("Geist+Mono");
    const family = mono ? "Geist Mono" : "Geist";
    const file = join(root, "dist", "next-devtools", "server", "font", mono ? "geist-mono-latin.woff2" : "geist-latin.woff2");
    return `/* latin */
@font-face { font-family: '${family}'; font-style: normal; font-weight: 100 900; src: url(${file}) format('woff2'); }`;
  },
});
