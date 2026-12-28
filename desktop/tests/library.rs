use any2cursor::{
    archive,
    library::{hash, Asset, Library, Prefs},
    manifest,
};
use serde_json::json;
use std::{fs, path::PathBuf};
struct Space(PathBuf);
impl Space {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("a2c-{}-{name}", std::process::id()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn library(&self) -> Library {
        Library::new(self.0.clone())
    }
}
impl Drop for Space {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}
fn example(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../examples")
        .join(name)
}
#[test]
fn preserve_legacy_index_and_settings() {
    let space = Space::new("legacy");
    let asset = Asset::import(&[example("nunu-desktop")]).unwrap();
    let mut lib = space.library();
    assert!(lib.open().unwrap().is_none());
    let original = fs::read_to_string(example("nunu-desktop/manifest.json")).unwrap();
    let old = json!({"model":asset.id,"json":original,"prefs":{"size":192,"screen":"-7","opacity":89,"pointer":"work"}});
    let file = space.0.join("desktop.json");
    fs::write(&file, old.to_string()).unwrap();
    fs::write(
        space.0.join("models").join(format!("{}.glb", asset.id)),
        asset.bytes.as_slice(),
    )
    .unwrap();
    let loaded = lib.open().unwrap().unwrap();
    assert_eq!(loaded.work(), asset.work());
    assert_eq!(fs::read_to_string(&file).unwrap(), old.to_string());
    let mut p = lib.index.prefs.clone();
    assert_eq!(
        (p.size, p.screen.as_str(), p.opacity, p.volume),
        (192, "-7", 89, 0)
    );
    p.paused = true;
    lib.prefs(p.clone()).unwrap();
    let mut next = space.library();
    assert_eq!(next.open().unwrap().unwrap().work(), asset.work());
    assert_eq!(next.index.prefs, p);
    let manifest = space
        .0
        .join("manifests")
        .join(format!("{}.json", hash(original.as_bytes())));
    fs::write(manifest, b"{}").unwrap();
    assert!(space.library().open().is_err());
}
#[test]
fn one_model_can_have_independent_configurations() {
    let space = Space::new("edit");
    let mut lib = space.library();
    let a = Asset::import(&[example("midnight")]).unwrap();
    let mut w = a.work().clone();
    w["title"] = json!("同一模型的第二个作品");
    let b = Asset::load(a.bytes.as_ref().clone(), &serde_json::to_vec(&w).unwrap()).unwrap();
    for item in [&a, &a, &b] {
        lib.add(item).unwrap()
    }
    assert_eq!(lib.index.entries.len(), 2);
    let old = lib.index.entries[0].key.clone();
    let new = lib.index.entries[1].key.clone();
    lib.remove(&old).unwrap();
    assert_eq!(lib.load(&new).unwrap().work(), b.work());
    let mut bad = b.work().clone();
    bad["events"]["idle"] = json!("不存在");
    assert!(Asset::load(b.bytes.as_ref().clone(), &serde_json::to_vec(&bad).unwrap()).is_err());
    assert_eq!(space.library().open().unwrap().unwrap().work(), b.work());
    let packed = archive::pack(&b.bytes, b.manifest_bytes()).unwrap();
    let back = Asset::from_zip(&packed).unwrap();
    assert_eq!(back.work(), b.work());
    assert_eq!(back.id, b.id);
    lib.remove(&new).unwrap();
    assert_eq!(fs::read_dir(space.0.join("models")).unwrap().count(), 0);
    assert!(space.library().open().unwrap().is_none())
}
#[test]
fn broken_index_is_backed_up_and_invalid_preferences_never_commit() {
    let space = Space::new("broken");
    let mut lib = space.library();
    let state = space.0.join("desktop.json");
    fs::write(&state, b"{").unwrap();
    assert!(lib.open().is_err());
    let mut p = Prefs {
        volume: 30,
        ..Default::default()
    };
    lib.prefs(p.clone()).unwrap();
    let copy = fs::read_dir(&space.0)
        .unwrap()
        .flatten()
        .find(|f| {
            f.file_name()
                .to_string_lossy()
                .starts_with("desktop-backup-")
        })
        .unwrap();
    assert_eq!(fs::read(copy.path()).unwrap(), b"{");
    p.excluded = vec!["C:\\path".into()];
    assert!(lib.prefs(p).is_err());
    assert!(lib.index.prefs.excluded.is_empty());
}
#[test]
fn selection_formats() {
    for name in ["midnight", "nunu-desktop"] {
        let dir = example(name);
        let glb = dir.join("model.glb");
        let a = Asset::import(&[dir.join("manifest.json"), glb.clone()]).unwrap();
        assert!(a
            .model
            .names
            .contains(&a.work()["events"]["idle"].as_str().unwrap().to_owned()));
        for path in [glb, dir.join("manifest.json"), dir.clone()] {
            let paired = Asset::import(&[path]).unwrap();
            assert_eq!(paired.work(), a.work());
            assert_eq!(
                paired.manifest_bytes(),
                fs::read(dir.join("manifest.json")).unwrap()
            );
        }
        let json = manifest::encode(a.work()).unwrap();
        let mut zip = archive::pack(&a.bytes, &json).unwrap();
        zip[44] ^= 1;
        assert!(Asset::from_zip(&zip).is_err());
    }
}

#[test]
fn reimport_pre_native_work_preserves_key_and_distinct_edits() {
    let space = Space::new("pre-native");
    let mut lib = space.library();
    lib.open().unwrap();
    let model = fs::read(example("midnight/model.glb")).unwrap();
    // The old JS writer kept the author’s field order instead of sorting keys.
    let text = fs::read_to_string(example("midnight/manifest.json")).unwrap();
    let original = text.trim_end().as_bytes();
    let zip = archive::pack(&model, original).unwrap();
    let asset = Asset::from_zip(&zip).unwrap();
    assert_ne!(manifest::encode(asset.work()).unwrap(), original);
    let key = "12803ff5-98b5-4564-bc43-5a935f78ea05";
    let saved = hash(original);
    fs::write(
        space.0.join("models").join(format!("{}.glb", asset.id)),
        &model,
    )
    .unwrap();
    fs::write(
        space.0.join("manifests").join(format!("{saved}.json")),
        original,
    )
    .unwrap();
    let index = json!({
        "active":key, "entries":[{
            "key":key, "title":asset.work()["title"], "model":asset.id, "manifest":saved,
        }], "prefs":{"size":129,"fps":60,"pointer":"system","screen":"auto","paused":false}
    });
    fs::write(space.0.join("desktop.json"), index.to_string()).unwrap();

    let mut lib = space.library();
    assert_eq!(lib.open().unwrap().unwrap().work(), asset.work());
    // Import an edited variation first. It must not inherit the file identity.
    let mut variation = asset.work().clone();
    variation["position"]["distance"] = json!(100);
    let edited = Asset::load(
        asset.bytes.as_ref().clone(),
        &serde_json::to_vec(&variation).unwrap(),
    )
    .unwrap();
    lib.add(&edited).unwrap();
    let other = lib.index.active.clone().unwrap();
    assert_ne!(other, key);
    assert_eq!(lib.load(key).unwrap().work(), asset.work());
    for _ in 0..2 {
        lib.add(&asset).unwrap();
        assert_eq!(lib.index.entries.len(), 2);
        assert_eq!(lib.index.active.as_deref(), Some(key));
    }
    let mut reopened = space.library();
    assert_eq!(reopened.open().unwrap().unwrap().work(), asset.work());
    assert_eq!(reopened.load(&other).unwrap().work(), edited.work());
    assert_eq!(reopened.index.prefs.size, 129);
}

#[test]
fn reimport_native_library_keeps_identity_and_author_bytes() {
    let space = Space::new("native");
    let mut lib = space.library();
    let imported = Asset::import(&[example("nunu-desktop")]).unwrap();
    // The old desktop app reserialized the configuration on import.
    let canonical = manifest::encode(imported.work()).unwrap();
    assert_ne!(canonical, imported.manifest_bytes());
    let previous = Asset::load(imported.bytes.as_ref().clone(), &canonical).unwrap();
    lib.add(&previous).unwrap();
    let key = lib.index.active.clone().unwrap();
    let mut prefs = lib.index.prefs.clone();
    prefs.size = 136;
    lib.prefs(prefs.clone()).unwrap();
    lib.add(&imported).unwrap();
    let mut reopened = space.library();
    let loaded = reopened.open().unwrap().unwrap();
    assert_eq!(reopened.index.entries.len(), 1);
    assert_eq!(reopened.index.active.as_deref(), Some(key.as_str()));
    assert_eq!(reopened.index.prefs, prefs);
    assert_eq!(loaded.manifest_bytes(), imported.manifest_bytes());
    assert_eq!(fs::read_dir(space.0.join("manifests")).unwrap().count(), 1);
}
