/* Load after sd-print.js and before app.js. No DB access. */
(function () {
  'use strict';
  const original = window.SDPrint;
  if (!original || typeof original.openIssue !== 'function') {
    console.error('sd-print-background.js: sd-print.js must load first.');
    return;
  }
  const css = `
    @page { background: #eee8d8; }
    @media print {
      html { background: #eee8d8 !important; }
      body { background: transparent !important; isolation: isolate; }
      body::before {
        content: "";
        display: block;
        position: fixed;
        top: -30mm; right: -30mm; bottom: -30mm; left: -30mm;
        background: #eee8d8;
        z-index: -1;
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
        if (output && !output.closed) {
          const style = output.document.createElement('style');
          style.textContent = css;
          output.document.head.appendChild(style);
          const hint = output.document.querySelector('.tools span');
          if (hint) hint.textContent = 'PDF 저장: A5 · 배율 100% · 여백 Default · 머리글/바닥글 끄기 · 배경 그래픽 켜기';
        }
      } finally {
        window.open = nativeOpen;
      }
    }
  });
})();
