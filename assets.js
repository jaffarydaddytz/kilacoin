const fs = require("node:fs");
fs.mkdirSync("public/vendor", { recursive: true });
fs.copyFileSync(
  "node_modules/chart.js/dist/chart.umd.js",
  "public/vendor/chart.js",
);
fs.copyFileSync(
  "node_modules/lucide/dist/umd/lucide.min.js",
  "public/vendor/lucide.js",
);
fs.copyFileSync(
  "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  "public/vendor/inter.woff2",
);
