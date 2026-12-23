// 音声スレッドで音量を測る。描画が一瞬止まっても、声の時刻を取りこぼさない。
registerProcessor('level', class extends AudioWorkletProcessor {
  sum = 0; n = 0;
  process([[samples]]) {
    if (samples) for (const x of samples) this.sum += x * x;
    this.n += 128;
    if (this.n >= 1024) {
      this.port.postMessage({ t: currentTime, level: Math.sqrt(this.sum / this.n) });
      this.sum = this.n = 0;
    }
    return true;
  }
});
