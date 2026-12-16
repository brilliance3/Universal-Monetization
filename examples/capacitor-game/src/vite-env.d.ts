/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public AdSense publisher id (`ca-pub-…`) for web test ads; empty for mock ads. See `.env.example`. */
  readonly VITE_ADSENSE_CLIENT?: string;
}
