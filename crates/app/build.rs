fn main() {
    #[cfg(feature = "legacy-ui")]
    println!("cargo:rerun-if-changed=../../web-legacy/dist");
    println!("cargo:rerun-if-changed=../../web/dist-local");
}
