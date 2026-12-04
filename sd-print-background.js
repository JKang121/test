/* sd-print.js 다음, sd-print-extras.js 이전에 로드합니다. */
(function () {
  'use strict';
  const original = window.SDPrint;
  if (!original || typeof original.openIssue !== 'function') {
    console.error('sd-print-background.js: sd-print.js를 먼저 로드하세요.');
    return;
  }
  const PAPER = '#eee8d8';
  const PAPER_STRENGTH = 1;
  const WEAR_STRENGTH = 1;
  let cached;

  function assets() {
    if (cached) return cached;
    let seed = 196611;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 768;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('종이 질감을 생성하지 못했습니다.');
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, 768, 768);
    const image = ctx.getImageData(0, 0, 768, 768);
    for (let i = 0; i < image.data.length; i += 4) {
      const noise = (random() + random() + random() - 1.5) * 13 * PAPER_STRENGTH;
      image.data[i] += noise;
      image.data[i + 1] += noise;
      image.data[i + 2] += noise;
    }
    ctx.putImageData(image, 0, 0);
    for (let i = 0; i < 22000; i++) {
      const x = random() * 768, y = random() * 768;
      ctx.strokeStyle = random() < 0.6
        ? `rgba(99,75,43,${0.025 * PAPER_STRENGTH})`
        : `rgba(255,255,255,${0.1 * PAPER_STRENGTH})`;
      ctx.lineWidth = 0.3 + random() * 0.5;
      ctx.beginPath(); ctx.moveTo(x, y);
      ctx.lineTo(x + (random() - 0.5) * 7, y + random() * 2);
      ctx.stroke();
    }
    const paper = canvas.toDataURL('image/png');
    ctx.clearRect(0, 0, 768, 768);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 768, 768);
    ctx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 13000 * WEAR_STRENGTH; i++) {
      const x = random() * 768, y = random() * 768;
      const radius = 0.25 + Math.pow(random(), 3) * 2.2;
      ctx.fillStyle = `rgba(0,0,0,${0.15 + random() * 0.7})`;
      ctx.beginPath();
      ctx.ellipse(x, y, radius, radius * (0.25 + random() * 0.65), random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 550; i++) {
      const x = random() * 768, y = random() * 768;
      ctx.strokeStyle = `rgba(0,0,0,${0.12 + random() * 0.35})`;
      ctx.lineWidth = 0.3 + random() * 0.7;
      ctx.beginPath(); ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 2, y - 0.6, x + 2 + random() * 6, y + random());
      ctx.stroke();
    }
    const wear = canvas.toDataURL('image/png');
    cached = {paper, wear};
    return cached;
  }

  window.SDPrint = Object.freeze({
    ...original,
    openIssue(issue) {
      const nativeOpen = window.open;
      let output;
      window.open = function (...args) {
        output = nativeOpen.apply(window, args);
        return output;
      };
      try {
        original.openIssue(issue);
        if (!output || output.closed) return;
        const doc = output.document;
        const {paper, wear} = assets();
        const style = doc.createElement('style');
        style.id = 'sd-natural-paper';
        style.textContent = `
          @page { background: ${PAPER}; }
          .sheet {
            background-color: ${PAPER} !important;
            background-image: url("${paper}") !important;
            background-size: 90mm 90mm !important;
            background-repeat: repeat !important;
          }
          .cover {
            box-shadow: inset 0 0 12mm rgba(128,88,34,.10), 0 6px 26px #0005;
          }
          .cover .brand, .cover h1, .cover .masthead,
          .cover .date, .cover .label, .cover .tagline,
          .cover .cover-foot, .cover .cover-main::before {
            -webkit-mask-image: url("${wear}");
            mask-image: url("${wear}");
            -webkit-mask-size: 96mm 96mm;
            mask-size: 96mm 96mm;
            -webkit-mask-repeat: repeat;
            mask-repeat: repeat;
            mask-mode: alpha;
          }
          .cover .cover-main {
            position: relative;
            border-left-color: transparent;
          }
          .cover .cover-main::before {
            content: "";
            position: absolute;
            left: -7px; top: 0; bottom: 0; width: 7px;
            background: #8c2922;
            pointer-events: none;
          }
          @media print {
            html {
  background-color: ${PAPER} !important;
  background-image: url("${paper}") !important;
  background-repeat: repeat !important;
  background-size: 90mm 90mm !important;
  background-position: 0 0 !important;

  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
            body { background: transparent !important; isolation: isolate; }
            body::before {
              content: ""; display: block; position: fixed;
              top: -30mm; right: -30mm; bottom: -30mm; left: -30mm;
              z-index: -1; pointer-events: none;
              background: ${PAPER} url("${paper}") repeat;
              background-size: 90mm 90mm;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .sheet:not(.cover) { background: transparent !important; }
            .cover { box-shadow: inset 0 0 12mm rgba(128,88,34,.10) !important; }
            * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          }
        `;
        doc.head.appendChild(style);
        const ready = Promise.all([paper, wear].map(src => new Promise(resolve => {
          const img = new output.Image();
          img.onload = resolve;
          img.onerror = resolve;
          img.src = src;
        })));
        const button = doc.getElementById('print');
        if (button && button.onclick) {
          const print = button.onclick;
          button.onclick = async function (event) {
            button.disabled = true;
            try {
              await ready;
              await new Promise(resolve => output.requestAnimationFrame(() => output.requestAnimationFrame(resolve)));
              return await print.call(this, event);
            } finally { button.disabled = false; }
          };
        }
      } finally { window.open = nativeOpen; }
    }
  });
})();
