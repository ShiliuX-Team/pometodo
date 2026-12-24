fn main() {
    println!("cargo:rerun-if-env-changed=POMETODO_BUILD_ID");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref()==Ok("windows") {
        println!("cargo:rerun-if-changed=selection-native/native");
        println!("cargo:rerun-if-changed=selection-native/vendor");
        println!("cargo:rerun-if-changed=selection-native/scripts/build-native.ps1");
        let root=std::path::PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").unwrap());
        let result=std::process::Command::new("powershell.exe").args(["-NoProfile","-File"]).arg(root.join("selection-native/scripts/build-native.ps1")).status().expect("Windows C++ selection bridge build must start");
        assert!(result.success(),"Windows selection bridge fixtures/build failed");
        let output=std::fs::read_to_string(root.join("selection-native/target/native-latest.txt")).expect("native build output");
        let path=std::path::PathBuf::from(output.trim().trim_start_matches('\u{feff}')).join("selection_core.dll");
        assert!(path.is_file(),"selection bridge DLL must exist");
        println!("cargo:rustc-env=POMETODO_SELECTION_DLL={}",path.display());
    }
    tauri_build::build();
}
