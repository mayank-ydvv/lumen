/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" builds the dev-only performance overlay in. */
  readonly VITE_LUMEN_BENCH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
