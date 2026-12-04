/* СКВОЗНЯК issue export. No database or network access. */
(function(){
'use strict';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const months=['ЯНВАРЬ','ФЕВРАЛЬ','МАРТ','АПРЕЛЬ','МАЙ','ИЮНЬ','ИЮЛЬ','АВГУСТ','СЕНТЯБРЬ','ОКТЯБРЬ','НОЯБРЬ','ДЕКАБРЬ'];
function openIssue(issue){
 if(!issue||issue.status!=='published')throw new Error('발행 완료된 호를 선택하세요.');
 let data=issue.snapshot;
 if(typeof data==='string'){try{data=JSON.parse(data);}catch(e){throw new Error('snapshot JSON이 올바르지 않습니다.');}}
 if(!data||!Array.isArray(data.manuscripts))throw new Error('출력 가능한 발행 snapshot이 없습니다.');
 const year=data.issue_year??issue.issue_year,month=Number(data.issue_month??issue.issue_month);
 if(!Number.isInteger(month)||month<1||month>12)throw new Error('월 정보가 올바르지 않습니다.');
 const title=String(data.title??issue.title??''), ms=data.manuscripts;
 const index=new Map(ms.map((m,i)=>[String(m.id),i]));
 const anchor=m=>'work-'+index.get(String(m.id));
 function noteMarkup(notes){
  if(!Array.isArray(notes)||!notes.length)return '';
  const ids=new Set(notes.map(n=>String(n.id))),done=new Set();
  function item(n,depth){if(done.has(n))return '';done.add(n);
   const label=n.note_type==='question'?'질문':n.note_type==='answer'?'답변':'노트';
   let s='<div class="note-item" style="margin-left:'+Math.min(depth,5)*10+'px"><div class="note-meta">'+label+' · '+esc(n.pen_name)+'</div><div class="text">'+esc(n.content)+'</div></div>';
   if(n.id!=null)for(const child of notes)if(child.parent_id!=null&&String(child.parent_id)===String(n.id))s+=item(child,depth+1);
   return s;
  }
  let s='';for(const n of notes)if(n.parent_id==null||!ids.has(String(n.parent_id)))s+=item(n,0);
  for(const n of notes)s+=item(n,0);
  return '<aside class="notes"><h3>НА ПОЛЯХ / 여백 노트</h3>'+s+'</aside>';
 }
 const css=`*{box-sizing:border-box}body{margin:0;background:#343330;color:#22201c;font-family:Georgia,"Times New Roman","Noto Serif KR",serif;line-height:1.75}.tools{background:#242421;color:#eee8d8;padding:14px 20px;font:13px/1.6 Arial,sans-serif;position:sticky;top:0;z-index:5;display:flex;gap:15px;justify-content:space-between}.tools button{padding:9px 14px;cursor:pointer}.sheet{width:148mm;min-height:210mm;margin:25px auto;padding:17mm 15mm;background:#eee8d8;box-shadow:0 6px 26px #0005}.cover{height:210mm;position:relative}.masthead,.running{display:flex;justify-content:space-between;font:10px Arial,sans-serif;letter-spacing:1px;border-bottom:1px solid;padding-bottom:10px}.brand{font:900 57px/1.05 Arial,sans-serif;letter-spacing:-2.5px;margin:22px 0 16px;white-space:nowrap}.date{font:12px Arial,sans-serif;letter-spacing:2px}.cover-main{border-left:7px solid #8c2922;margin-top:45px;padding-left:25px}.label,.eyebrow{font:10px Arial,sans-serif;letter-spacing:2px;color:#8c2922}.cover h1{font:900 46px/1.1 Arial,sans-serif;overflow-wrap:anywhere;white-space:pre-wrap;margin:20px 0 28px}.tagline{font-size:16px}.cover-foot{position:absolute;bottom:18mm;left:15mm;right:15mm;border-top:1px solid;padding-top:13px;font:11px/1.8 Arial,sans-serif}.red{color:#8c2922;margin-top:9px}.running{border-color:#2224;margin-bottom:32px}.eyebrow{margin-bottom:20px}h2{font-size:29px;font-weight:normal;line-height:1.4;margin:0 0 12px;overflow-wrap:anywhere;break-after:avoid}h3{font-size:13px;break-after:avoid}.author{font-size:13px;margin:0 0 28px;break-after:avoid}.text{white-space:pre-wrap;overflow-wrap:anywhere;font-size:15px;orphans:3;widows:3}.relation{font-size:12px;color:#8c2922;margin-bottom:22px}.toc{padding-left:22px}.toc li{padding:14px 0;border-bottom:1px solid #2224;break-inside:avoid}.toc a{color:inherit;text-decoration:none}.toc small{display:block;color:#686156}.notes{border-left:3px solid #8c2922;padding-left:16px;margin-top:35px}.notes h3{color:#8c2922}.note-item{margin-top:16px}.note-meta{font-size:11px;color:#686156;break-after:avoid}.notes .text{font-size:13px}.end{border-top:1px solid #2224;padding-top:9px;font:10px Arial;margin-top:40px}@page{size:A5;margin:17mm 15mm}@page cover{size:A5;margin:0}@media print{body{background:#eee8d8}.tools{display:none}.sheet{width:auto;min-height:0;margin:0;padding:0;box-shadow:none;break-before:page}.cover{page:cover;width:148mm;height:210mm;padding:17mm 15mm;break-before:auto;overflow:hidden}.brand{font-size:57px}.sheet:not(.cover){background:transparent}a{text-decoration:none}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}@media screen and (max-width:600px){.sheet{width:calc(100% - 24px);padding:35px 25px}.brand{font-size:clamp(30px,8.5vw,57px)}.cover h1{font-size:38px}.cover-foot{left:25px;right:25px}}`;
 const running='<div class="running"><span>СКВОЗНЯК</span><span>'+esc(year)+' / '+String(month).padStart(2,'0')+'</span></div>';
 let content='<section class="sheet cover"><div class="masthead"><span>ЛИТЕРАТУРНЫЙ ЖУРНАЛ</span><span>'+esc(year)+' / '+String(month).padStart(2,'0')+'</span></div><div class="brand" lang="ru">СКВОЗНЯК</div><div class="date" lang="ru">'+months[month-1]+' / МОСКВА</div><div class="cover-main"><p class="label">ТЕМА НОМЕРА</p><h1>'+esc(title)+'</h1><p class="tagline" lang="ru">Стихи. Проза.<br>Разговоры на полях.</p></div><div class="cover-foot">САМИЗДАТ · '+esc(year)+'<div class="red">Я ПИШУ САМИЗДАТ!</div></div></section>';
 if(data.introduction)content+='<section class="sheet">'+running+'<div class="eyebrow">ВСТУПЛЕНИЕ / 여는 글</div><h2>'+esc(title)+'</h2><div class="text">'+esc(data.introduction)+'</div></section>';
 content+='<section class="sheet">'+running+'<div class="eyebrow">СОДЕРЖАНИЕ / 목차</div><h2>'+esc(title)+'</h2><ol class="toc">'+ms.map(m=>'<li><a href="#'+anchor(m)+'">'+esc(m.title)+'<small>'+esc(m.pen_name)+(m.response_to?' · 응답 원고':'')+'</small></a></li>').join('')+'</ol></section>';
 for(const m of ms){const parent=ms.find(p=>String(p.id)===String(m.response_to));
 content+='<article class="sheet" id="'+anchor(m)+'">'+running+'<div class="eyebrow">'+(m.response_to?'ОТКЛИК / 응답 원고':'ТЕКСТ / 원고')+'</div><h2>'+esc(m.title)+'</h2><p class="author">'+esc(m.pen_name)+'</p>'+(m.response_to?'<p class="relation">↳ '+(parent?'「'+esc(parent.title)+'」 · '+esc(parent.pen_name)+'에 대한 응답':'다른 원고에 대한 응답')+'</p>':'')+'<div class="text">'+esc(m.content)+'</div>'+noteMarkup(m.notes)+'<div class="end">'+esc(year)+'년 '+month+'월호 · СКВОЗНЯК</div></article>';
 }
 if(data.monthly_record)content+='<section class="sheet">'+running+'<div class="eyebrow">ХРОНИКА / 월간 기록</div><div class="text">'+esc(data.monthly_record)+'</div></section>';
 const w=window.open('','_blank');if(!w)throw new Error('팝업을 허용한 뒤 다시 눌러 주세요.');
 w.document.open();w.document.write('<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc('СКВОЗНЯК '+year+'-'+String(month).padStart(2,'0')+' '+title)+'</title><style>'+css+'</style></head><body><div class="tools"><span>PDF 저장: A5 · 배율 100% · 머리글/바닥글 끄기 · 배경 그래픽 켜기<br>쪽수 없는 목차 / 발행 snapshot 순서 유지</span><button id="print">인쇄 / PDF 저장</button></div>'+content+'</body></html>');w.document.close();w.opener=null;
 const button=w.document.getElementById('print');button.onclick=async()=>{button.disabled=true;try{if(w.document.fonts)await w.document.fonts.ready;w.focus();w.print();}finally{button.disabled=false;}};
}
window.SDPrint=Object.freeze({openIssue});
})();
