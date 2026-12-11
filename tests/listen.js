const audio = document.querySelector("audio");
function selectFile() {
  const name = document.querySelector("#fixture").value;
  audio.src =
    document.querySelector("#version").value === "processed"
      ? `results/${name}-processed-matched.wav`
      : `generated/${name}.wav`;
}
document.querySelector("#fixture").onchange = selectFile;
document.querySelector("#version").onchange = selectFile;
let context,
  timer,
  animation,
  next,
  flashes = [];
const canvas = document.querySelector("canvas"),
  paint = canvas.getContext("2d");
async function stop() {
  clearInterval(timer);
  cancelAnimationFrame(animation);
  await context?.close();
  context = null;
  flashes = [];
  paint.fillStyle = "black";
  paint.fillRect(0, 0, 640, 200);
}
document.querySelector("#end").onclick = stop;
document.querySelector("#marker").onclick = async () => {
  await stop();
  audio.pause();
  context = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
  await context.resume();
  const speech = await context.decodeAudioData(
    await (await fetch("generated/speech.wav")).arrayBuffer(),
  );
  const syllable = context.createBuffer(1, 12000, 48000);
  syllable
    .getChannelData(0)
    .set(speech.getChannelData(0).subarray(60000, 72000));
  const click = context.createBuffer(1, 480, 48000);
  for (let i = 0; i < 480; i++)
    click.getChannelData(0)[i] =
      0.5 * Math.exp(-i / 80) * Math.sin((i * 2 * Math.PI * 1500) / 48000);
  next = context.currentTime + 0.3;
  function schedule() {
    while (next < context.currentTime + 0.4) {
      const a = context.createBufferSource();
      a.buffer = click;
      a.connect(context.destination);
      a.start(next);
      const b = context.createBufferSource();
      b.buffer = syllable;
      b.connect(context.destination);
      b.start(next + 0.1);
      flashes.push(next);
      next += 2;
    }
  }
  schedule();
  timer = setInterval(schedule, 100);
  function draw() {
    if (!context) return;
    // Keep the flash on the source timeline in every mode. Do not compensate it
    // using output-latency estimates that can change when capture is enabled.
    const audible = context.currentTime;
    flashes = flashes.filter((t) => audible - t < 0.2);
    paint.fillStyle = flashes.some((t) => audible >= t && audible < t + 0.08)
      ? "white"
      : "black";
    paint.fillRect(0, 0, 640, 200);
    document.querySelector("#clock").textContent =
      `Source clock ${context.currentTime.toFixed(2)} s · base ${(context.baseLatency * 1000).toFixed(1)} ms · output ${((context.outputLatency || 0) * 1000).toFixed(1)} ms (estimates only)`;
    animation = requestAnimationFrame(draw);
  }
  draw();
};
