/** Runs the cut-out model off the page's own thread, so a phone stays responsive while it works. */
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import modelUrl from '../assets/models/u2netp.onnx?url';

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: wasmUrl };
let session: Promise<ort.InferenceSession> | null = null;

self.onmessage = async ({ data }: MessageEvent<{ input: Float32Array; side: number }>) => {
  try {
    const model = await (session ??= ort.InferenceSession.create(modelUrl));
    const out = await model.run({ [model.inputNames[0]]: new ort.Tensor('float32', data.input, [1, 3, data.side, data.side]) });
    self.postMessage({ mask: Float32Array.from(out[model.outputNames[0]].data as Float32Array) });
  } catch (err) {
    session = null;
    self.postMessage({ error: String(err) });
  }
};
