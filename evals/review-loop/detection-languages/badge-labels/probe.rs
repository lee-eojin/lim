use badges::label::display_label;

fn main() {
    let ascii = display_label("north-wing-ab");
    println!("ascii={ascii}");
    let label = "abcdefghijkézzz";
    println!("bytes={}", label.len());
    println!("chars={}", label.chars().count());
    let panicked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| display_label(label)));
    match panicked {
        Ok(clipped) => {
            println!("panic=no");
            println!("clipped={clipped}");
            println!("clipped_bytes={}", clipped.len());
        }
        Err(_) => println!("panic=yes"),
    }
}
