(() => {
  let context = null;
  let masterGain = null;
  let enabled = false;
  let musicEnabled = false;
  let musicTimer = null;
  let chordIndex = 0;

  function getContext() {
    if (context) return context;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) throw new Error("Web Audio API no está disponible.");
    context = new AudioContext();
    masterGain = context.createGain();
    masterGain.gain.value = 0;
    masterGain.connect(context.destination);
    return context;
  }

  function tone(frequency, start, duration, volume, type) {
    const audio = getContext();
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = type || "sine";
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(volume, 0.001), start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(gain);
    gain.connect(masterGain);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }

  function playSequence(notes, interval, volume, type) {
    const audio = getContext();
    const start = audio.currentTime + 0.015;
    notes.forEach((frequency, index) => {
      tone(frequency, start + index * interval, interval * 1.5, volume, type);
    });
  }

  function playPop() {
    const audio = getContext();
    const start = audio.currentTime + 0.01;
    tone(245, start, 0.11, 0.12, "triangle");
    tone(880, start + 0.07, 0.32, 0.13, "sine");
    tone(1320, start + 0.15, 0.38, 0.08, "sine");
  }

  function playMusicChord() {
    if (!enabled || !musicEnabled) return;
    try {
      const chords = [
        [261.63, 329.63, 392],
        [220, 261.63, 329.63],
        [174.61, 220, 261.63],
        [196, 246.94, 293.66]
      ];
      const audio = getContext();
      const start = audio.currentTime + 0.02;
      chords[chordIndex % chords.length].forEach((frequency, index) => {
        tone(frequency, start + index * 0.045, 1.05, 0.028, "triangle");
      });
      tone(1046.5, start + 0.35, 0.22, 0.018, "sine");
      chordIndex += 1;
    } catch (error) {
      console.warn("No se pudo reproducir la música de fondo:", error);
    }
  }

  async function enable() {
    try {
      const audio = getContext();
      await audio.resume();
      if (audio.state !== "running") return false;
      enabled = true;
      masterGain.gain.setTargetAtTime(0.34, audio.currentTime, 0.035);
      return true;
    } catch (error) {
      console.warn("No se pudo activar el audio:", error);
      enabled = false;
      return false;
    }
  }

  function disable() {
    try {
      enabled = false;
      musicEnabled = false;
      clearInterval(musicTimer);
      musicTimer = null;
      if (context && masterGain) {
        masterGain.gain.setTargetAtTime(0, context.currentTime, 0.025);
        context.suspend().catch((error) => console.warn("No se pudo suspender el audio:", error));
      }
    } catch (error) {
      console.warn("No se pudo silenciar el audio:", error);
    }
  }

  function play(effect) {
    if (!enabled) return;
    try {
      const audio = getContext();
      if (audio.state !== "running") {
        audio.resume().catch((error) => console.warn("No se pudo reanudar el audio:", error));
        return;
      }
      if (effect === "join") playSequence([987.77, 1318.51], 0.09, 0.18, "sine");
      else if (effect === "question" || effect === "draw") playPop();
      else if (effect === "tick") tone(880, audio.currentTime + 0.01, 0.055, 0.055, "sine");
      else if (effect === "reveal" || effect === "correct") playSequence([523.25, 659.25, 783.99, 1046.5], 0.105, 0.14, "sine");
      else if (effect === "fanfare" || effect === "podium") playSequence([523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5], 0.13, 0.17, "triangle");
      else if (effect === "buzzer") playSequence([164.81, 146.83], 0.15, 0.15, "sawtooth");
      else if (effect === "roll") playSequence([110, 147, 196, 220, 261.63, 329.63], 0.055, 0.1, "triangle");
    } catch (error) {
      console.warn("No se pudo reproducir el efecto de sonido:", error);
    }
  }

  function setMusic(playMusic) {
    try {
      if (!enabled && playMusic) return false;
      musicEnabled = Boolean(playMusic);
      clearInterval(musicTimer);
      musicTimer = null;
      if (musicEnabled) {
        playMusicChord();
        musicTimer = setInterval(playMusicChord, 2500);
      }
      return true;
    } catch (error) {
      console.warn("No se pudo cambiar la música:", error);
      musicEnabled = false;
      return false;
    }
  }

  window.NavarAudio = { enable, disable, play, setMusic };
})();
