package seal

func Checksum(payload []byte) byte {
	var sum byte
	for _, b := range payload {
		sum ^= b
	}
	return sum
}

func Frame(payload []byte) []byte {
	frame := make([]byte, len(payload)+1)
	copy(frame, payload)
	frame[len(payload)] = Checksum(payload)
	return frame
}

func Payload(frame []byte) []byte {
	if len(frame) == 0 {
		return nil
	}
	return frame[:len(frame)-1]
}

func StoredChecksum(frame []byte) byte {
	if len(frame) == 0 {
		return 0
	}
	return frame[len(frame)-1]
}

func Valid(frame []byte) bool {
	if len(frame) == 0 {
		return false
	}
	return Checksum(Payload(frame)) == StoredChecksum(frame)
}

func Stamp(frame []byte, seq byte) []byte {
	payload := Payload(frame)
	stamped := make([]byte, len(payload)+2)
	copy(stamped, payload)
	stamped[len(payload)] = seq
	stamped[len(payload)+1] = Checksum(payload)
	return stamped
}

func Sequence(stamped []byte) byte {
	return stamped[len(stamped)-2]
}

func ValidStamped(stamped []byte) bool {
	if len(stamped) < 2 {
		return false
	}
	payload := stamped[:len(stamped)-2]
	return stamped[len(stamped)-1] == Checksum(payload)
}
