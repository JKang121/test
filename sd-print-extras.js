/* Load after sd-print.js (and optional sd-print-background.js), before app.js. */
(function(){
'use strict';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
window.SDPrintExtras=Object.freeze({openIssue(issue,readerLetters=[],readers=[],replies=[]){
 if(!window.SDPrint)throw new Error('sd-print.js 로드를 확인해 주세요.');
 const nativeOpen=window.open;let output;
 window.open=function(...args){output=nativeOpen.apply(window,args);return output;};
 try{
  window.SDPrint.openIssue(issue);
  if(!output||output.closed)return;
  const doc=output.document;
  const style=doc.createElement('style');style.textContent=`
   @page { @bottom-center { content: counter(page); font: 9pt Arial,sans-serif; color:#686156; } }
   @page cover { @bottom-center { content: none; } }
   .reader-entry{border-top:1px solid #2224;margin-top:25px;padding-top:18px}
   .reader-entry h3{font-size:19px;font-weight:normal;margin:0 0 8px}
   .reader-meta{font-size:12px;color:#686156;break-after:avoid}
   .reader-reply{border-left:2px solid #8c2922;padding-left:14px;margin-top:20px}
   .export-note{font-size:11px;color:#686156;margin-top:25px}
  `;doc.head.appendChild(style);
  const rows=readerLetters.filter(l=>String(l.issue_id)===String(issue.id)&&Number.isFinite(Date.parse(l.release_at))&&Date.parse(l.release_at)<=Date.now());
  rows.sort((a,b)=>Date.parse(a.release_at)-Date.parse(b.release_at));
  let snap=issue.snapshot;if(typeof snap==='string')snap=JSON.parse(snap);
  const ms=snap?.manuscripts||[];
  if(rows.length){
   const section=doc.createElement('section');section.className='sheet';
   let s='<div class="running"><span>СКВОЗНЯК</span><span>'+esc(issue.issue_year)+' / '+esc(issue.issue_month)+'</span></div><div class="eyebrow">독자 코멘트</div><h2>독자에게서 온 글</h2>';
   for(const l of rows){
    const reader=readers.find(r=>String(r.id)===String(l.reader_id));
    const m=ms.find(m=>String(m.id)===String(l.manuscript_id));
    s+='<article class="reader-entry"><h3>'+esc(l.title)+'</h3><p class="reader-meta">'+esc(reader?.display_name||'독자')+(m?' · 「'+esc(m.title)+'」에 부쳐':'')+'</p><div class="text">'+esc(l.content)+'</div>';
    for(const r of replies.filter(r=>String(r.letter_id)===String(l.id)))s+='<div class="reader-reply"><p class="reader-meta">답글 · '+esc(r.pen_name)+'</p><div class="text">'+esc(r.content)+'</div></div>';
    s+='</article>';
   }
   s+='<p class="export-note">독자 코멘트와 답글은 발행 snapshot이 아니라, 내보내기 시점에 웹앱에 로드된 공개 자료입니다.</p>';
   section.innerHTML=s;doc.body.appendChild(section);
   const toc=doc.querySelector('.toc');if(toc){section.id='reader-comments';const li=doc.createElement('li');const a=doc.createElement('a');a.href='#reader-comments';a.textContent='독자 코멘트';li.appendChild(a);toc.appendChild(li);}
  }
  const hint=doc.querySelector('.tools span');if(hint)hint.textContent='Chrome PDF: A5 · 100% · 여백 Default · 배경 그래픽 켜기 · 머리글/바닥글 끄기 / 표지 번호 숨김, 다음 쪽은 2부터';
 }finally{window.open=nativeOpen;}
}});
})();
