/* global AudioWorkletProcessor, registerProcessor */

/** Hands on the microphone's samples, mixed to one channel, in runs of `size`. */
class PageMicrophone extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.size = processorOptions.size;
    this.run = new Float32Array(this.size);
    this.at = 0;
  }

  process([input]) {
    const [first] = input;
    if (!first) return true;
    for (let index = 0; index < first.length; index += 1) {
      let sum = 0;
      for (const channel of input) sum += channel[index];
      this.run[this.at] = sum / input.length;
      this.at += 1;
      if (this.at === this.size) {
        this.port.postMessage(this.run.buffer, [this.run.buffer]);
        this.run = new Float32Array(this.size);
        this.at = 0;
      }
    }
    return true;
  }
}
registerProcessor('clio-page-microphone', PageMicrophone);
