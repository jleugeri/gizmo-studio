//! Johannes' Gizmo Studio: the packages it has built in. The same packages run natively (`gizmo`,
//! see `main.rs`) and in the hosted Studio's WASM module.

#[cfg(any(feature = "editors", feature = "trace-player"))]
use gizmo_dpc::package::DpcNetwork;
use gizmo_package::{Package, Packages};
#[cfg(feature = "editors")]
use schem_gizmo::SchemDrawing;

/// A package as Studio has it: its drawing (`/views/schema`) a schematic can also make. A page
/// runs the drawing as generated, so the exported module leaves that out.
#[cfg(feature = "editors")]
fn in_studio(p: Package) -> Package {
    p.component(SchemDrawing::new("schema"))
}

/// … and a dpc network can make its drawing too, and a trace player's trace: that one the page
/// simulates again when a reader drags input spikes, so the module keeps it. Studio offers the
/// blog's dpc figures as the trace player's examples.
#[allow(unused_variables)]
fn with_network(p: Package, trace: bool) -> Package {
    #[cfg(feature = "editors")]
    {
        return if trace {
            in_studio(p).component(DpcNetwork::drawing_and_trace().with_examples())
        } else {
            in_studio(p).component(DpcNetwork::drawing())
        };
    }
    #[cfg(not(feature = "editors"))]
    {
        #[cfg(feature = "trace-player")]
        if trace {
            return p.component(DpcNetwork::trace_only());
        }
        p
    }
}

/// The gizmo packages this Studio has built in (those whose features are on).
pub fn packages() -> Packages {
    let mut ps = Packages::new();
    // Plain branches, so the linker drops a gizmo whose feature is off.
    if cfg!(feature = "keyframe-inspector") {
        ps.add(with_network(gizmo_player::package::inspector(), false));
    }
    if cfg!(feature = "fsm") {
        ps.add(with_network(gizmo_player::package::fsm(), false));
    }
    if cfg!(feature = "trace-player") {
        ps.add(with_network(gizmo_player::package::trace_player(), true));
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
        assert_eq!(ids, ["keyframe-inspector", "fsm", "trace-player"]);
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
        assert_eq!(editors, ["schem", "dpc-morphology", "dpc-dynamics"]);
        // Every example is valid, and generates the instance a page runs. The trace player
        // offers dpc's figures too.
        let trace = ps.get("trace-player").unwrap().manifest().examples;
        assert!(trace.iter().any(|e| e.id == "dpc-sequence1"));
        for id in ids {
            let p = ps.get(&id).unwrap();
            for e in p.manifest().examples {
                let demo = p.example(&e.id).unwrap();
                let issues = p.validate(&demo);
                assert!(
                    issues.iter().all(|i| !i.is_error()),
                    "{id}/{}: {issues:?}",
                    e.id
                );
                let files = p.generate(&demo).unwrap().files;
                let run = String::from_utf8(files["instance.json"].clone()).unwrap();
                assert!(
                    !run.contains("\"adapted\""),
                    "{id}/{}: adapted blocks are filled in",
                    e.id
                );
            }
        }
    }

    /// A trace player plays a dpc network's simulation, drawn from the same network; a reader
    /// reverses the inputs' order and the page simulates it again: the soma no longer fires.
    #[test]
    #[cfg(feature = "editors")]
    fn a_trace_player_plays_a_network_and_resimulates_it() {
        use gizmo_package::Instance;
        use serde_json::json;
        let ps = packages();
        let p = ps.get("trace-player").unwrap();
        let morphology = gizmo_dpc::package::example_morphology();
        let dynamics = gizmo_dpc::package::example_dynamics();
        let doc = json!({
            "gizmo": format!("trace-player@{}", p.manifest().version),
            "caption": "Two-stage gating: A then B makes the soma fire; reversed, it stays silent.",
            "morphology": morphology,
            "dynamics": dynamics,
            "views": { "schema": { "adapted": { "by": "dpc/neuron@1", "from": "/morphology" } } },
            "trace": { "adapted": { "by": "dpc/simulate@1", "from": "/dynamics" } },
            "engine": { "speed": 1.0, "units_per_sec": 100.0, "mode": "loop", "scrub": true, "zoom": true,
                        "edit_markers": false, "reverse": true }
        });
        let inst = Instance::from_doc(doc);
        let issues = p.validate(&inst);
        assert!(issues.iter().all(|i| !i.is_error()), "{issues:?}");
        let files = p.generate(&inst).unwrap().files;
        let page: serde_json::Value = serde_json::from_slice(&files["instance.json"]).unwrap();
        assert_eq!(page["live"]["/trace"], "dpc/simulate@1");
        // The somatic spikes the timeline marks.
        let spikes = |patch: Option<String>| {
            let v: serde_json::Value = serde_json::from_str(&patch.unwrap()).unwrap();
            v["scene"]["marks"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|m| {
                    m["id"]
                        .as_str()
                        .is_some_and(|id| id.starts_with("marker:spike"))
                })
                .count()
        };
        // As the page runs it.
        let mut g = p.create(&Instance::from_doc(page)).unwrap();
        assert!(
            spikes(g.poll_view("activity", true)) > 0,
            "A then B: the soma fires"
        );
        g.action("reverse");
        assert_eq!(spikes(g.poll_view("activity", true)), 0, "B then A: silent");
        g.action("reset");
        assert!(spikes(g.poll_view("activity", true)) > 0);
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
