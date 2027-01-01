import fs from "node:fs";
const root = "./node_modules/@mediapipe/selfie_segmentation/";
const assets = fs
  .readdirSync(root)
  .filter((f) => f.startsWith("selfie_segmentation"));
export default {
  optimizeDeps: { include: ["@mediapipe/tasks-vision", "pdf-lib", "fflate"] },
  plugins: [
    {
      name: "local-person-model",
      configureServer(server) {
        server.middlewares.use("/segment", (req, res, next) => {
          const name = req.url.slice(1).split("?")[0];
          if (!assets.includes(name)) return next();
          res.setHeader(
            "Content-Type",
            name.endsWith(".js")
              ? "application/javascript"
              : name.endsWith(".wasm")
                ? "application/wasm"
                : "application/octet-stream",
          );
          fs.createReadStream(root + name).pipe(res);
        });
      },
      generateBundle() {
        for (const f of assets)
          this.emitFile({
            type: "asset",
            fileName: "segment/" + f,
            source: fs.readFileSync(root + f),
          });
      },
    },
  ],
  server: { proxy: { "/api": "http://127.0.0.1:8000" } },
};
