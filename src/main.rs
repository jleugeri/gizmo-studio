//! `gizmo` with this Studio's packages; `gizmo studio` serves this Studio's built site (`web/`).

fn main() -> std::process::ExitCode {
    let web = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("web");
    gizmo_cli::run_studio(gizmo_studio::packages(), web)
}
