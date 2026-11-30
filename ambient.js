/* Фоновая музыка: генеративный эмбиент в фа мажоре. Без файлов, бесконечный, не повторяется.
   AmbientEngine(ctx, out) строит граф в любом AudioContext (в т.ч. OfflineAudioContext для проверки)
   и отдаёт schedule(until) — дописать события до момента until (в секундах ctx.currentTime). */
(function () {
  'use strict';
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // аккорды: Fmaj9 → Dm9 → B♭maj9 → Am7(add11)
  const CHORDS = [
    { bass: 41, notes: [53, 57, 60, 64, 67] },
    { bass: 38, notes: [50, 57, 60, 64, 65] },
    { bass: 34, notes: [46, 53, 57, 60, 62] },
    { bass: 33, notes: [45, 52, 55, 60, 62] },
  ];
  const BELLS = [72, 74, 77, 79, 81, 84]; // фа-мажорная пентатоника сверху
  const CHORD_LEN = 10;

  function impulse(ctx, sec, decay) {
    const len = Math.floor(ctx.sampleRate * sec);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  window.AmbientEngine = function (ctx, out, rnd) {
    rnd = rnd || Math.random;
    // общий хвост
    const verb = ctx.createConvolver();
    verb.buffer = impulse(ctx, 4.2, 2.8);
    const wet = ctx.createGain(); wet.gain.value = 0.75;
    verb.connect(wet).connect(out);

    // пэд: мягкий фильтр, который медленно дышит
    const padBus = ctx.createGain(); padBus.gain.value = 1;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 950; lp.Q.value = 0.4;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.045;
    const lfoAmt = ctx.createGain(); lfoAmt.gain.value = 320;
    lfo.connect(lfoAmt).connect(lp.frequency); lfo.start();
    const padDry = ctx.createGain(); padDry.gain.value = 0.55;
    padBus.connect(lp); lp.connect(padDry).connect(out); lp.connect(verb);

    // колокольчики: задержка с затуханием
    const bellBus = ctx.createGain(); bellBus.gain.value = 1;
    const dl = ctx.createDelay(2); dl.delayTime.value = 0.43;
    const fb = ctx.createGain(); fb.gain.value = 0.32;
    const dlLp = ctx.createBiquadFilter(); dlLp.type = 'lowpass'; dlLp.frequency.value = 2400;
    bellBus.connect(out); bellBus.connect(verb); bellBus.connect(dl);
    dl.connect(dlLp).connect(fb).connect(dl); dlLp.connect(verb);
    const dlOut = ctx.createGain(); dlOut.gain.value = 0.5; dlLp.connect(dlOut).connect(out);

    // воздух: еле слышный шум
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = rnd() * 2 - 1;
    const noise = ctx.createBufferSource(); noise.buffer = noiseBuf; noise.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 0.7;
    const air = ctx.createGain(); air.gain.value = 0.0035;
    noise.connect(bp).connect(air).connect(out); noise.start();

    const pan = (v) => { if (!ctx.createStereoPanner) return null; const p = ctx.createStereoPanner(); p.pan.value = v; return p; };

    function padNote(m, t, dur, peak) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + 3.5);
      g.gain.setValueAtTime(peak, t + dur);
      g.gain.linearRampToValueAtTime(0, t + dur + 5);
      const p = pan((rnd() - 0.5) * 0.7);
      if (p) g.connect(p).connect(padBus); else g.connect(padBus);
      [['triangle', 0], ['sine', 7], ['sine', -5]].forEach(([type, cents], k) => {
        const o = ctx.createOscillator();
        o.type = type; o.frequency.value = mtof(m); o.detune.value = cents;
        const og = ctx.createGain(); og.gain.value = k === 0 ? 0.6 : 0.4;
        o.connect(og).connect(g);
        o.start(t); o.stop(t + dur + 5.2);
      });
    }

    function bass(m, t, dur) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = mtof(m);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.09, t + 4);
      g.gain.setValueAtTime(0.09, t + dur);
      g.gain.linearRampToValueAtTime(0, t + dur + 4);
      o.connect(g).connect(out);
      o.start(t); o.stop(t + dur + 4.2);
    }

    function bell(m, t, peak) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 3.2);
      const p = pan((rnd() - 0.5) * 1.2);
      if (p) g.connect(p).connect(bellBus); else g.connect(bellBus);
      [[1, 1], [2, 0.18], [3.01, 0.05]].forEach(([mul, amp]) => {
        const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = mtof(m) * mul;
        const og = ctx.createGain(); og.gain.value = amp;
        o.connect(og).connect(g);
        o.start(t); o.stop(t + 3.3);
      });
    }

    let next = ctx.currentTime + 0.05, idx = 0;
    return {
      schedule(until) {
        if (next < ctx.currentTime) next = ctx.currentTime + 0.05; // вкладка спала — не играем пропущенное разом
        while (next < until) {
          const c = CHORDS[idx % CHORDS.length];
          const per = 0.05 / c.notes.length * 2.2;
          c.notes.forEach((m) => padNote(m, next, CHORD_LEN, per));
          bass(c.bass + 12, next, CHORD_LEN);
          const n = 1 + Math.floor(rnd() * 3);
          let bt = next + 1.5 + rnd() * 2;
          for (let i = 0; i < n && bt < next + CHORD_LEN; i++) {
            bell(BELLS[Math.floor(rnd() * BELLS.length)], bt, 0.03 + rnd() * 0.025);
            bt += 1.8 + rnd() * 3.2;
          }
          next += CHORD_LEN;
          idx++;
        }
      },
    };
  };
})();
