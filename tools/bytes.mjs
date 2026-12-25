/** Collects small whole numbers in as few bytes as possible (LEB128). The site reads them back in js/bytes.js. */
export class Writer {
  #bytes = [];
  unsigned(value) {
    if (!Number.isInteger(value) || value < 0) throw new Error(`Not a whole positive number: ${value}`);
    while (value > 127) {
      this.#bytes.push((value % 128) | 128);
      value = Math.floor(value / 128);
    }
    this.#bytes.push(value);
  }
  signed(value) {
    this.unsigned(value < 0 ? -value * 2 - 1 : value * 2);
  }
  raw(bytes) {
    for (const byte of bytes) this.#bytes.push(byte);
  }
  finish() {
    return Uint8Array.from(this.#bytes);
  }
}
