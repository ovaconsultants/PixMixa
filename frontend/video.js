import { surface, render } from "./render";
import { lengthOf } from "./clips.mjs";
// Hold the outgoing frame during the dissolve so neither audio nor clip timing changes.
export function dissolveFrames(file) {
 let cached, stamp, input, closed=false
 return {
 async get(time,w,h) {
 if (cached && stamp===time) return cached
 const m=await import("mediabunny")
 if(closed)return null
 input??=new m.Input({source:new m.BlobSource(file),formats:m.ALL_FORMATS})
 const sink=new m.CanvasSink(await input.getPrimaryVideoTrack(),{width:w,height:h,fit:'contain'})
 const frame=await sink.getCanvas(time)
 if(!frame)return null
 stamp=time
 cached=frame.canvas
 return cached
 },
 close(){closed=true;input?.dispose();cached=null}
 }
}
export async function decorate(canvas, settings, time, clips, frames) {
  const duration = lengthOf(clips),
    d = settings.duration || 0.5;
  let offset = 0,
    index = 0;
  while (
    index < clips.length - 1 &&
    offset + clips[index][1] - clips[index][0] <= time
  ) {
    offset += clips[index][1] - clips[index][0];
    index++;
  }
  const s = {
    ...settings,
    ...settings.local?.[index],
    bg: settings.bg || "Solid",
  };
  const c = await render(canvas, s, time, duration),
    w = c.width,
    h = c.height,
    g = c.getContext("2d");
  const distance = Math.min(
    time - offset,
    offset + clips[index][1] - clips[index][0] - time,
  );
  const t =
    s.transition && s.transition !== "None" && s.transition!=="Dissolve"
      ? Math.max(0, Math.min(1, 1 - distance / d))
      : 0;
  if (t || (s.motion && s.motion !== "None")) {
    const copy = surface(w, h);
    copy.getContext("2d").drawImage(c, 0, 0);
    g.fillStyle = "black";
    g.fillRect(0, 0, w, h);
    g.save();
    let x = 0,
      y = 0,
      z = 1,
      f = (time - offset) / (clips[index][1] - clips[index][0]),
      a = (s.amount ?? 25) / 100;
    if (s.motion === "Zoom in") z += a * f;
    if (s.motion === "Zoom out") z += a * (1 - f);
    if (s.motion === "Pan") {
      z += a;
      x = w * a * (0.5 - f);
    }
    if (s.motion === "Shake") {
      z += a * 0.2;
      x = w * a * 0.08 * Math.sin(time * 40);
      y = h * a * 0.08 * Math.cos(time * 27);
    }
    if (s.transition === "Slide") x += t * w;
    else if (s.transition === "Wipe") {
      g.beginPath();
      g.rect(0, 0, w * (1 - t), h);
      g.clip();
    } else if (s.transition === "Zoom") z *= 1 - t;
    else if (s.transition === "Blur") g.filter = "blur(" + 20 * t + "px)";
    else g.globalAlpha = 1 - t;
    g.drawImage(
      copy,
      x + ((1 - z) * w) / 2,
      y + ((1 - z) * h) / 2,
      z * w,
      z * h,
    );
    g.restore();
  }
  if(s.transition==="Dissolve" && index>0 && time-offset<d){
 const [start,end]=clips[index-1]
 const prev=await frames.get(Math.max(start,end-.04),w,h)
 if(prev){
 const hold=surface(w,h)
 hold.getContext("2d").drawImage(prev,0,0,w,h)
 await render(hold,{...settings,...settings.local?.[index-1],bg:s.bg},offset-.001,duration)
 g.save();g.globalAlpha=1-(time-offset)/Math.min(d,clips[index][1]-clips[index][0]);g.drawImage(hold,0,0);g.restore()
 }
 }
 return c;
}
export async function finish(blob, s, clips, progress,source) {
 const frames=dissolveFrames(source)
  const m = await import("mediabunny");
  const web = s.format === "WebM";
  const input = new m.Input({
    source: new m.BlobSource(blob),
    formats: [m.MP4],
  });
  try {
    const output = new m.Output({
      format: web ? new m.WebMOutputFormat() : new m.Mp4OutputFormat(),
      target: new m.BufferTarget(),
    });
    const track = await input.getPrimaryVideoTrack();
    const ratio = s.edgeSize
      ? Number(s.edgeSize) /
        Math.max(await track.getDisplayWidth(), await track.getDisplayHeight())
      : 1;
    const size = (n) => Math.max(2, 2 * Math.round((n * ratio) / 2));
    const conversion = await m.Conversion.init({
      input,
      output,
      video: {
        codec: web ? "vp9" : "avc",
        width: size(await track.getDisplayWidth()),
        height: size(await track.getDisplayHeight()),
        fit: "contain",
        frameRate: +s.fps || undefined,
        bitrate:
          { Compact: m.QUALITY_LOW, High: m.QUALITY_HIGH }[s.quality] ||
          m.QUALITY_MEDIUM,
        process: async (sample) => {
          const c = surface(sample.displayWidth, sample.displayHeight);
          sample.draw(c.getContext("2d"), 0, 0, c.width, c.height);
          return decorate(c, s, sample.timestamp, clips,frames);
        },
      },
      audio: { codec: web ? "opus" : "aac" },
    });
    if (!conversion.isValid || conversion.discardedTracks.length)
      throw Error(
        "This browser cannot encode the chosen video or audio. Try Edge with a lower resolution.",
      );
    conversion.onProgress = (f) => progress(Math.round(f * 100));
    await conversion.execute();
    return new Blob([output.target.buffer], {
      type: web ? "video/webm" : "video/mp4",
    });
  } finally {
    frames.close();input.dispose();
  }
}
