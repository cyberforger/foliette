# Foliette

[简体中文](README.zh-CN.md)

Foliette is a local Markdown reader for Windows x64. Read files directly, highlight text and leave margin comments. Your Markdown stays unchanged. No account or cloud workspace is required.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/preview-dark.png">
  <img alt="Foliette reading and margin review preview" src="docs/images/preview-light.png">
</picture>

## Trying the preview

Open a file with **Ctrl + O** or a folder with **Ctrl + Shift + O**. Select text to comment (**Ctrl + Alt + M**) or highlight (**Ctrl + H**). **Ctrl + Shift + M** toggles the review panel. Comments and highlights have separate views. Use **Ctrl + ,** for language, reading preferences and keyboard shortcuts. Language changes apply immediately.

- The portable preview requires WebView2. Extract the entire archive and keep any accompanying DLL next to the executable. Preferences are stored in your Windows profile.
- The optional per-user installer adds Explorer entries. Windows controls your default app. Only installed builds with a configured public key can check for updates, on request.
- Local diagrams and formulas work offline. Remote images still require network access. MDX is read as Markdown without executing JSX.

## Moving annotations

The first saved annotation on `design.md` creates `design.md.review.json` alongside it. Move the two files together. Rename the matching sidecar if the document name changes. External tools can read the [example](docs/review.example.json). Preserve unknown fields and stable IDs when writing. Unsubmitted drafts live in memory.

## Development

Use Node 24, Python 3.12, Rust stable with the Windows MSVC toolchain, Visual Studio C++ build tools, Windows SDK and WebView2. Run `npm ci`, then `npm run tauri dev`. Run `npm run build` before browser tests or direct Cargo builds. Python tests require Playwright and Chrome. See [verification and packaging](docs/ENGINEERING.md) for test commands and remaining release gates.

## License

[MIT](LICENSE). Includes code adapted from [MarkSide](third-party/MarkSide-LICENSE). Third-party components retain their respective licenses.
