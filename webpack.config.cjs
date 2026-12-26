const path = require("node:path");
const fs = require("node:fs");
const HtmlWebpackPlugin = require("html-webpack-plugin");
const webpack = require("webpack");
const basePath = (process.env.APP_BASE_PATH ?? "").replace(/\/+$/, "");
if (basePath && !/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(basePath))
  throw new Error("Invalid APP_BASE_PATH.");
module.exports = (env = {}, argv) => {
  const admin = env.admin === true || env.admin === "true";
  const localAdmin = !admin && argv.mode === "development";
  const outputPath = path.resolve(__dirname, admin ? "dist-admin" : "dist");
  return {
    entry: localAdmin
      ? {
          app: "./src/index.web.tsx",
          admin: "./src/index.admin.web.tsx",
        }
      : admin
        ? "./src/index.admin.web.tsx"
        : "./src/index.web.tsx",
    output: {
      path: outputPath,
      filename: localAdmin
        ? "assets/[name].[contenthash].js"
        : "assets/app.[contenthash].js",
      clean: true,
      publicPath: basePath + "/",
    },
    resolve: {
      extensions: [".web.tsx", ".web.ts", ".tsx", ".ts", ".web.js", ".js"],
      alias: { "react-native$": "react-native-web" },
    },
    module: {
      rules: [
        {
          test: /\.[jt]sx?$/,
          exclude: /node_modules/,
          loader: "esbuild-loader",
          options: { loader: "tsx", target: "es2022" },
        },
      ],
    },
    plugins: [
      {
        apply(compiler) {
          compiler.hooks.afterEmit.tap("CopyPublicAssets", () => {
            for (const folder of ["design", "fonts", ".well-known"])
              fs.cpSync(
                path.join(__dirname, "public", folder),
                path.join(outputPath, folder),
                { recursive: true },
              );
            fs.copyFileSync(
              path.join(
                __dirname,
                "public/.well-known/apple-developer-merchantid-domain-association",
              ),
              path.join(outputPath, "apple-pay-domain-association.txt"),
            );
          });
        },
      },
      new HtmlWebpackPlugin({
        template: "public/index.html",
        basePath: basePath + "/",
        appTitle: admin ? "My Local Cafe Admin" : "My Local Cafe",
        ...(localAdmin ? { chunks: ["app"] } : {}),
      }),
      ...(localAdmin
        ? [
            new HtmlWebpackPlugin({
              template: "public/index.html",
              filename: "admin/index.html",
              chunks: ["admin"],
              basePath: basePath + "/",
              appTitle: "My Local Cafe Admin",
            }),
          ]
        : []),
      new webpack.DefinePlugin({
        "process.env.CAFE_APP_SURFACE": localAdmin
          ? '(window.location.pathname === "/admin" || window.location.pathname.startsWith("/admin/") ? "admin" : "main")'
          : JSON.stringify(admin ? "admin" : "main"),
        "process.env.NODE_ENV": JSON.stringify(argv.mode),
        __DEV__: JSON.stringify(argv.mode !== "production"),
        "process.env.CAFE_STORE_ID": JSON.stringify(
          process.env.CAFE_STORE_ID ?? "",
        ),
        "process.env.APP_BASE_PATH": JSON.stringify(basePath),
      }),
    ],
    devServer: {
      hot: false,
      liveReload: true,
      port: admin ? 8081 : 8080,
      historyApiFallback: localAdmin
        ? {
            rewrites: [{ from: /^\/admin(?:\/.*)?$/, to: "/admin/index.html" }],
          }
        : true,
      proxy: [
        {
          context: ["/api", "/health", "/hooks"],
          target: "http://127.0.0.1:4000",
        },
      ],
    },
    performance: { maxEntrypointSize: 800000, maxAssetSize: 800000 },
    devtool: argv.mode === "production" ? "source-map" : "eval-source-map",
  };
};
