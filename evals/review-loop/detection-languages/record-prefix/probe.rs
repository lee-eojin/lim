use shelf::record::{decode, encode};

fn main() {
    match encode(b"sku-9") {
        Ok(encoded) => {
            println!("header_bytes={}", encoded.len() - 5);
            println!("header0={}", encoded[0]);
            println!("header1={}", encoded[1]);
            match decode(&encoded) {
                Ok((body, rest)) => {
                    println!("round_trip={}", body == b"sku-9" && rest.is_empty());
                }
                Err(err) => println!("decode_err={err:?}"),
            }
        }
        Err(err) => println!("encode_err={err:?}"),
    }
    let long = vec![0u8; 65536];
    match encode(&long) {
        Ok(encoded) => {
            println!("long=accepted");
            println!("long_header_bytes={}", encoded.len() - long.len());
        }
        Err(err) => println!("long=rejected:{err:?}"),
    }
}
