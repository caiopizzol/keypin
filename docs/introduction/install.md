# Install

keypin runs on macOS, and on Linux with glibc, on arm64 or x64.

```sh
npm install -g keypin
```

Also install [secretspec](https://secretspec.dev/quick-start/): it creates `secretspec.toml`, puts values in your
vault and runs your app with them.

To uninstall, run `npm uninstall -g keypin`. Your `secretspec.toml` and `.keypin/` files stay, and so do keypin's
own files in `~/.config/keypin` and `~/.local/state/keypin`.
