use greenhouse::readings::trailing_average;

fn main() {
    let five = [1.0, 2.0, 3.0, 4.0, 5.0];
    println!("five_len={}", trailing_average(&five, 5).len());
    let six = [1.0, 2.0, 3.0, 4.0, 5.0, 100.0];
    println!("six={:?}", trailing_average(&six, 5));
}
