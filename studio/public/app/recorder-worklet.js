// Creature Lab — AudioWorklet tap for the recorder: forwards raw input PCM to the main thread in
// ~2048-frame blocks. No processing of any kind (the point is an untouched capture).
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 2048;
    this.L = new Float32Array(this.size);
    this.R = new Float32Array(this.size);
    this.n = 0;
    this.stereo = false;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length || !input[0]) return true;
    const l = input[0], r = input[1] || input[0];
    if (input.length > 1) this.stereo = true;
    for (let i = 0; i < l.length; i++) {
      this.L[this.n] = l[i];
      this.R[this.n] = r[i];
      if (++this.n === this.size) {
        const L = this.L.slice(), R = this.R.slice();
        this.port.postMessage({ L, R, stereo: this.stereo }, [L.buffer, R.buffer]);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('creature-capture', CaptureProcessor);
