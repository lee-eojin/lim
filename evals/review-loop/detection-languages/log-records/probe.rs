use journal::record::{checksum, decode, encode};
use journal::segment::replay;

fn main() {
    let body = b"put a=1";
    let record = encode(body);
    println!("encoded_len={}", record.len());
    println!("checksum={}", checksum(body));
    println!("stored={}", record[record.len() - 1]);
    match decode(&record) {
        Ok(decoded) => println!("round_trip={}", decoded == body),
        Err(err) => println!("round_trip_err={err:?}"),
    }
    let mut flipped = record.clone();
    flipped[4] ^= 0x10;
    match decode(&flipped) {
        Ok(_) => println!("flipped=ok"),
        Err(_) => println!("flipped=caught"),
    }
    let good = encode(b"ok");
    let later = encode(b"later");
    let mut applied = 0usize;
    let result = replay([good.as_slice(), flipped.as_slice(), later.as_slice()], |_| {
        applied += 1;
    });
    println!("replay_applied={applied}");
    match result {
        Ok(count) => println!("replay_ok={count}"),
        Err(_) => println!("replay=stopped"),
    }
}
