use cifra_core::{model::Item, store};
fn main() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("fixture.vault");
    let key = std::env::var("CIFRA_TEST_KEY").unwrap();
    store::init(&path, &key).unwrap();
    let mut unlocked = store::open(&path, &key).unwrap();
    for site in ["https://login.test", "https://other.test"] {
        unlocked.vault.items.push(Item::new(
            site,
            "tester",
            std::env::var("CIFRA_TEST_VALUE").unwrap(),
            site,
            "",
        ));
    }
    unlocked.vault.items[0].prepare_change(24, true).unwrap();
    unlocked.save(&path).unwrap();
    drop(unlocked);
    println!("{}", path.display());
    std::io::stdin().read_line(&mut String::new()).unwrap();
}
