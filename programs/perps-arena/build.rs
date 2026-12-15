use std::{env, fs, path::PathBuf};

fn main() {
    let value = |name: &str| {
        println!("cargo:rerun-if-env-changed={name}");
        let key = env::var(name).expect("Select a configured Arena network before deploying");
        assert!((32..=44).contains(&key.len()) && key.chars().all(|v| v.is_ascii_alphanumeric()));
        key
    };
    let program = value("ARENA_PROGRAM_ID");
    let tee = value("ARENA_TEE_VALIDATOR");
    let usdc = value("ARENA_USDC");
    let recorder = value("ARENA_RECORDER");
    let out = PathBuf::from(env::var("OUT_DIR").unwrap()).join("network.rs");
    fs::write(out, format!(r#"
        declare_id!("{program}");
        const TEE: Pubkey = pubkey!("{tee}");
        const USDC: Pubkey = pubkey!("{usdc}");
        const RECORDER: Pubkey = pubkey!("{recorder}");
    "#)).unwrap();
}
