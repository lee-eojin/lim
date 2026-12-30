use relay::frame::{decode, encode};

fn main() {
    let message = vec![0u8; 65536];
    let mut out = Vec::new();
    encode(&message, &mut out).expect("encode");
    println!("header0={}", out[0]);
    println!("header1={}", out[1]);
    match decode(&out) {
        Ok((body, rest)) => {
            println!("decoded_len={}", body.len());
            println!("rest_len={}", rest.len());
        }
        Err(err) => println!("decode_err={err:?}"),
    }
}
