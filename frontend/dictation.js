import { apiUrl, apiFetch } from "./api.mjs";

export const canRecord = !!(
  navigator.mediaDevices?.getUserMedia &&
  window.MediaRecorder &&
  window.AudioContext
);

export async function record(signal, ready) {
  // Use the device's native sample rate. The server converts the final container.
  const ctx = new AudioContext();
  let stream, recorder, interval, deadline;
  try {
    await ctx.resume();
    signal.throwIfAborted();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, autoGainControl: true },
    });
    signal.throwIfAborted();
    const analyzer = ctx.createAnalyser();
    analyzer.fftSize = 2048;
    ctx.createMediaStreamSource(stream).connect(analyzer);
    const samples = new Float32Array(analyzer.fftSize);
    const mimeType = [
      "audio/webm;codecs=opus",
      "audio/mp4",
      "audio/ogg;codecs=opus",
    ].find((t) => MediaRecorder.isTypeSupported(t));
    recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
    const chunks = [];
    await new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
      stream.getAudioTracks()[0].onended = () =>
        reject(Error("Microphone disconnected. Please reconnect it."));
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onerror = () =>
        reject(Error("Recording failed. Check your microphone."));
      // MediaRecorder dispatches the final audio chunk before the stop event.
      recorder.onstop = resolve;
      recorder.start();
      const stop = () => {
        if (recorder.state === "recording") recorder.stop();
      };
      const levels = [];
      let last = performance.now(),
        active = 0;
      interval = setInterval(() => {
        analyzer.getFloatTimeDomainData(samples);
        let power = 0;
        for (const x of samples) power += x * x;
        const rms = Math.sqrt(power / samples.length);
        levels.push(rms);
        if (levels.length > 100) levels.shift();
        const floor = [...levels].sort((a, b) => a - b)[
          Math.floor(levels.length / 10)
        ];
        active = rms > Math.max(0.00015, 2 * floor) ? active + 1 : 0;
        if (active >= 2) last = performance.now();
        if (performance.now() - last >= 10000) stop();
      }, 50);
      deadline = setTimeout(stop, 59000);
      ready(stop);
    });
    if (!chunks.length)
      throw Error("The microphone returned no audio. Try again.");
    return new Blob(chunks, {
      type: (chunks[0].type || recorder.mimeType).split(";")[0],
    });
  } finally {
    clearInterval(interval);
    clearTimeout(deadline);
    if (recorder?.state === "recording") recorder.stop();
    stream?.getTracks().forEach((track) => track.stop());
    ctx.close().catch(() => {});
  }
}

export async function transcribe(audio, language, signal) {
  const request = new AbortController();
  const timer = setTimeout(() => request.abort(), 65000);
  signal.addEventListener("abort", () => request.abort(), { once: true });
  try {
    let response;
    for (const delay of [0, 500, 1000, 2000, 3000]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      request.signal.throwIfAborted();
      response = await apiFetch(apiUrl("/voice/transcribe?language=" + language),
        {
          method: "POST",
          body: audio,
          signal: request.signal,
        },
      );
      if (response.status !== 429) break;
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data)
      throw Error(
        typeof data?.detail === "string"
          ? data.detail
          : "PixMixa transcription is unavailable. Check the server.",
      );
    if (!data.text?.trim())
      throw Error(
        "No clear speech detected. Check your microphone and language.",
      );
    return data.text.trim();
  } catch (e) {
    if (request.signal.aborted)
      throw Error("Transcription timed out. Try a shorter recording.");
    if (e instanceof TypeError)
      throw Error(
        "Cannot reach the transcription server. Check your connection.",
      );
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
