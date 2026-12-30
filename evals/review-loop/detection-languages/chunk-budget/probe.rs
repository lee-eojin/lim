use packer::budget::take;
use packer::limits::MAX_CHUNK_BYTES;

fn main() {
    println!("max={MAX_CHUNK_BYTES}");
    println!("small={}", take(0, 64));
    println!("cap={}", take(999_990, 20));
    let huge = u32::MAX - 50;
    println!("huge={huge}");
    println!("wrap={}", take(100, huge));
    println!("room={}", MAX_CHUNK_BYTES - 100);
}
