/* Load after sd-print.js, before sd-print-extras.js and app.js. */
(function () {
  'use strict';

  const original = window.SDPrint;

  if (!original || typeof original.openIssue !== 'function') {
    console.error(
      'sd-print-background.js: sd-print.js must load first.'
    );
    return;
  }

  const paperColor = '#eee8d8';

  // 숫자를 높이면 효과가 진해짐. 권장 범위: 0.5 ~ 1.5
  const strength = 1;

  const texture = `
    radial-gradient(
      ellipse at 16% 24%,
      rgba(137, 95, 38, ${0.055 * strength}) 0%,
      transparent 48%
    ),
    radial-gradient(
      ellipse at 83% 76%,
      rgba(137, 95, 38, ${0.045 * strength}) 0%,
      transparent 45%
    ),
    radial-gradient(
      circle,
      rgba(105, 75, 35, ${0.12 * strength}) 0 0.12mm,
      transparent 0.24mm
    ),
    radial-gradient(
      circle,
      rgba(105, 75, 35, ${0.075 * strength}) 0 0.1mm,
      transparent 0.22mm
    ),
    repeating-linear-gradient(
      0deg,
      rgba(100, 75, 40, ${0.025 * strength}) 0,
      rgba(100, 75, 40, ${0.025 * strength}) 0.12mm,
      transparent 0.12mm,
      transparent 0.85mm
    ),
    repeating-linear-gradient(
      93deg,
      rgba(255, 255, 255, ${0.10 * strength}) 0,
      rgba(255, 255, 255, ${0.10 * strength}) 0.1mm,
      transparent 0.1mm,
      transparent 1.15mm
    )
  `;

  const css = `
    @page {
      background: ${paperColor};
    }

    /* 画面のプレビューと表紙 */
    .sheet {
      background-color: ${paperColor};
      background-image: ${texture};
      background-size:
        100% 100%,
        100% 100%,
        19mm 23mm,
        31mm 17mm,
        auto,
        auto;
      background-position:
        center,
        center,
        2mm 3mm,
        11mm 8mm,
        center,
        center;
    }

    @media print {
      html {
        background: ${paperColor} !important;
      }

      body {
        background: transparent !important;
        isolation: isolate;
      }

      /* 기존 배경 보정과 같은 방식으로 인쇄 면을 채움 */
      body::before {
        content: "";
        display: block;
        position: fixed;
        top: -30mm;
        right: -30mm;
        bottom: -30mm;
        left: -30mm;
        z-index: -1;
        pointer-events: none;

        background-color: ${paperColor};
        background-image: ${texture};
        background-size:
          148mm 210mm,
          148mm 210mm,
          19mm 23mm,
          31mm 17mm,
          auto,
          auto;
        background-position:
          center,
          center,
          2mm 3mm,
          11mm 8mm,
          center,
          center;

        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }

      .sheet:not(.cover) {
        background: transparent !important;
      }

      .cover {
        background-color: ${paperColor} !important;
        background-image: ${texture} !important;
      }

      * {
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
    }
  `;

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
        const style = doc.createElement('style');

        style.id = 'sd-aged-paper';
        // 고정된 무늬: 다시 출력해도 마모 위치가 바뀌지 않음.
function makeWearMask(seed, count, size) {
  let state = seed >>> 0;

  function random() {
    state = (
      Math.imul(1664525, state) + 1013904223
    ) >>> 0;

    return state / 4294967296;
  }

  const width = 240;
  const height = 160;

  let path = `M0 0H${width}V${height}H0Z`;

  for (let n = 0; n < count; n++) {
    const x = 3 + random() * (width - 10);
    const y = 3 + random() * (height - 10);

    const w = size * (0.4 + random() * 1.8);
    const h = size * (0.3 + random() * 0.9);

    path +=
      `M${x.toFixed(2)} ${y.toFixed(2)}` +
      `h${w.toFixed(2)}` +
      `v${h.toFixed(2)}` +
      `h-${w.toFixed(2)}Z`;
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" ` +
    `width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}">` +
    `<path fill="white" fill-rule="evenodd" ` +
    `d="${path}"/></svg>`;

  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

// 大きい文字はやや強く、小さい文字は控えめに。
const titleWear = makeWearMask(1966, 190, 2.1);
const smallWear = makeWearMask(1123, 95, 1.25);
const ruleWear = makeWearMask(6612, 220, 2.4);

const wearCss = `
  /* 大きな雑誌名・号タイトル */
  .cover .brand,
  .cover h1 {
    -webkit-mask-image: ${titleWear};
    mask-image: ${titleWear};
    -webkit-mask-size: 120px 80px;
    mask-size: 120px 80px;
    -webkit-mask-repeat: repeat;
    mask-repeat: repeat;
    mask-mode: alpha;
  }

  /* 表紙の小さな文字と上下の細線 */
  .cover .masthead,
  .cover .date,
  .cover .label,
  .cover .tagline,
  .cover .cover-foot {
    -webkit-mask-image: ${smallWear};
    mask-image: ${smallWear};
    -webkit-mask-size: 120px 80px;
    mask-size: 120px 80px;
    -webkit-mask-repeat: repeat;
    mask-repeat: repeat;
    mask-mode: alpha;
  }

  /*
   * 赤い縦線だけを独立させる。
   * 幅と余白は元の表紙と同じに保つ。
   */
  .cover .cover-main {
    position: relative;
    border-left-color: transparent;
  }

  .cover .cover-main::before {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: -7px;
    width: 7px;
    background: #8c2922;
    pointer-events: none;

    -webkit-mask-image: ${ruleWear};
    mask-image: ${ruleWear};
    -webkit-mask-size: 60px 80px;
    mask-size: 60px 80px;
    -webkit-mask-repeat: repeat;
    mask-repeat: repeat;
    mask-mode: alpha;
  }
`;

style.textContent = css + wearCss;
doc.head.appendChild(style);


        const hint = doc.querySelector('.tools span');

        if (hint) {
          hint.textContent =
            'PDF 저장: A5 · 100% · 여백 Default · ' +
            '배경 그래픽 켜기 · 머리글/바닥글 끄기';
        }
      } finally {
        window.open = nativeOpen;
      }
    }
  });
})();
