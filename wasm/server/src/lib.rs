//! Score's server engraver: eui-score-server (in eui) built at the pin the
//! browser's module uses (`wasm/Cargo.toml`), so the server and the browser
//! engrave with the same eui-score. `wasm/build.sh` writes the module to
//! `engraver/eui_score_server.wasm`, which `soli.toml` names (#1090).

pub use eui_score_server::*;
