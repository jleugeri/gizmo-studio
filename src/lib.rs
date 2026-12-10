//! Johannes' Gizmo Studio: the packages it has built in. The same packages run natively (`gizmo`,
//! see `main.rs`) and in the hosted Studio's WASM module.

use gizmo_package::{Package, Packages};
use schem_gizmo::SchemDrawing;

/// A package as Studio has it: its drawing (`/views/schema`) a schematic can also make. A page
/// runs the drawing as generated, so the exported module leaves that out.
fn in_studio(p: Package) -> Package {
    if cfg!(feature = "editors") {
        p.component(SchemDrawing::new("schema"))
    } else {
        p
    }
}

/// The gizmo packages this Studio has built in (those whose features are on).
pub fn packages() -> Packages {
    let mut ps = Packages::new();
    // Plain branches, so the linker drops a gizmo whose feature is off.
    if cfg!(feature = "keyframe-inspector") {
        ps.add(in_studio(gizmo_player::package::inspector()));
    }
    if cfg!(feature = "fsm") {
        ps.add(in_studio(gizmo_player::package::fsm()));
    }
    if cfg!(feature = "trace-player") {
        ps.add(in_studio(gizmo_player::package::trace_player()));
    }
    if cfg!(feature = "dpc-svg") {
        ps.add(in_studio(gizmo_dpc::package::svg_package()));
    }
    ps
}

#[cfg(feature = "editors")]
gizmo_package::export!(crate::packages);
#[cfg(not(feature = "editors"))]
gizmo_package::export!(crate::packages, runtime);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(feature = "editors")]
    fn packages_fit_together() {
        let ps = packages();
        let ids: Vec<String> = ps.manifests().into_iter().map(|m| m.id).collect();
        assert_eq!(
            ids,
            ["keyframe-inspector", "fsm", "trace-player", "dpc-svg"]
        );
        // Every drawing can come from a schematic.
        for m in ps.manifests() {
            let view = m.block("/views/schema").expect("a drawing");
            assert!(
                view.adaptors.iter().any(|a| a.id == "schem/keyed-svg@1"),
                "{}",
                m.id
            );
        }
        // The editors of schem and dpc come along.
        let editors: Vec<&str> = ps.editors().iter().map(|e| e.id).collect();
        assert_eq!(editors, ["schem", "dpc-network"]);
        // Every demo is valid, and generates the instance a page runs.
        for id in ids {
            let p = ps.get(&id).unwrap();
            let demo = p.demo().unwrap();
            let issues = p.validate(&demo);
            assert!(issues.iter().all(|i| !i.is_error()), "{id}: {issues:?}");
            let files = p.generate(&demo).unwrap().files;
            let run = String::from_utf8(files["instance.json"].clone()).unwrap();
            assert!(
                !run.contains("\"adapted\""),
                "{id}: adapted blocks are filled in"
            );
        }
    }

    /// A state machine animates a circuit drawn as a schematic: the drawing comes from the
    /// schematic (its probes' keys in volts), and a state sets `v(x)` to the supply.
    #[test]
    #[cfg(feature = "editors")]
    fn a_state_machine_drives_a_circuit_in_volts() {
        use gizmo_package::Instance;
        use serde_json::json;
        let ps = packages();
        let p = ps.get("fsm").unwrap();
        let mut circuit = serde_json::to_value(schem_gizmo::Schematic::inverter_example()).unwrap();
        circuit["options"]["supply_v"] = json!(1.8);
        circuit["probes"] = json!([{ "id": "v_x", "kind": { "type": "voltage", "net_id": "n_x" }, "label_tex": "V_x" }]);
        let doc = json!({
            "gizmo": format!("fsm@{}", p.manifest().version),
            "schematics": { "schema": circuit },
            "views": { "schema": { "adapted": { "by": "schem/keyed-svg@1", "from": "/schematics/schema" } } },
            "engine": {
                "initial": "low",
                "states": {
                    "low": { "label": "Low", "set": { "v(x)": { "value": 0.0 } } },
                    "high": { "label": "High", "set": { "v(x)": { "value": 1.8 } } }
                },
                "transitions": [{ "from": "low", "to": "high", "on": "up" }]
            }
        });
        let inst = Instance::from_doc(doc);
        let issues = p.validate(&inst);
        assert!(issues.iter().all(|i| !i.is_error()), "{issues:?}");
        let files = p.generate(&inst).unwrap().files;
        let kf = String::from_utf8(files["views/schema/keyframes.json"].clone()).unwrap();
        assert!(
            kf.contains("\"quantities\"") && kf.contains("\"V\""),
            "the drawing says v(x) is in volts"
        );
        let mut g = p.create(&inst).unwrap();
        g.poll_view("schema", true);
        g.action("up");
        for _ in 0..40 {
            g.step(0.05);
        }
        let patch = g.poll_view("schema", true).unwrap_or_default();
        assert!(
            patch.contains("\"probe-v_x-val.text\":\"1.80\""),
            "the label reads 1.8 V: {patch}"
        );
    }
}
