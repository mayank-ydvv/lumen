/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" builds the dev-only performance overlay in. */
  readonly VITE_LUMEN_BENCH?: string;
  /** "1" replaces the Rust core with an in-browser mock, for designing the UI in a browser. */
  readonly VITE_LUMEN_MOCK_CORE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
