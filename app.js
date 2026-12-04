(async function() {
  // ★ 아래 두 줄에 본인의 Supabase URL과 공개 키(anon/publishable)를 넣으세요!
  const SUPABASE_URL = "https://bcgqkllreqgeugjvtina.supabase.co";
  const SUPABASE_ANON_KEY = "sb_publishable_zD-iNKpmvh8w4k0c4f8m7w_UvSiWgkw";
  
  const SESSION_KEY = "sd_sb_session_v1";
  let currentSession = (() => {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch (_) { return null; }
  })();

  const ACTIVE_KEY = SESSION_KEY + "_last_active";
  const IDLE_MS = 86400000;
  let refreshing = null;
  function saveSession(sess) {
    currentSession = sess;
    if (sess) localStorage.setItem(SESSION_KEY, JSON.stringify(sess));
    else { localStorage.removeItem(SESSION_KEY); localStorage.removeItem(ACTIVE_KEY); }
  }
  function storedSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch (_) { return null; } }
  function idleExpired() { const n=Number(localStorage.getItem(ACTIVE_KEY)); return n>0 && Date.now()-n>=IDLE_MS; }
  function expireSession() {
    saveSession(null); state.user=null; state.isAdmin=false;
    const a=document.getElementById("view-auth"), b=document.getElementById("app-shell");
    if(a) a.style.display="flex"; if(b) b.style.display="none";
    document.querySelectorAll("dialog[open]").forEach(d=>d.close());
  }
  function noteActivity() {
    if (!currentSession) return;
    if (idleExpired()) return expireSession();
    localStorage.setItem(ACTIVE_KEY,String(Date.now()));
  }
  function expiry(sess) {
    try {
      let p=sess.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
      return Number(JSON.parse(atob(p.padEnd(Math.ceil(p.length/4)*4,'='))).exp)||0;
    } catch (_) { return Number(sess?.expires_at)||0; }
  }
  async function ensureValidSession(force=false) {
    if(idleExpired()) { expireSession(); return null; }
    if(refreshing) return refreshing;
    const run=async()=>{
      currentSession=storedSession();
      if(!currentSession?.access_token) { expireSession(); return null; }
      if(!force && expiry(currentSession)>Date.now()/1000+60) { state.user=currentSession.user; return currentSession; }
      const old=currentSession;
      if(!old.refresh_token) { expireSession(); return null; }
      const res=await fetch(SUPABASE_URL+'/auth/v1/token?grant_type=refresh_token',{
        method:'POST',headers:{apikey:SUPABASE_ANON_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({refresh_token:old.refresh_token})
      });
      const data=await res.json().catch(()=>({})), latest=storedSession();
      if(!latest || latest.user?.id!==old.user?.id) return null;
      if(!res.ok) {
        if(latest.refresh_token!==old.refresh_token && expiry(latest)>Date.now()/1000+10) { currentSession=latest;state.user=latest.user;return latest; }
        if([400,401,403].includes(res.status)) { expireSession(); return null; }
        throw new Error(data.msg||data.message||'인증 서버 연결 오류');
      }
      saveSession(data);state.user=data.user;return data;
    };
    refreshing=navigator.locks ? navigator.locks.request(SESSION_KEY+'_refresh',run) : run();
    try{return await refreshing;}finally{refreshing=null;}
  }
  async function authFetch(url, options={}) {
    let sess=await ensureValidSession(); if(!sess) throw new Error('다시 로그인해 주세요.');
    const send=x=>{const h=new Headers(options.headers||{});h.set('apikey',SUPABASE_ANON_KEY);h.set('Authorization','Bearer '+x.access_token);return fetch(url,{...options,headers:h});};
    let res=await send(sess);
    if(res.status===401) {sess=await ensureValidSession(true);if(!sess)throw new Error('다시 로그인해 주세요.');res=await send(sess);}
    return res;
  }
  async function api(path, options={}) {
    const res=await authFetch(SUPABASE_URL+'/rest/v1/'+path,{
      ...options,headers:{'Content-Type':'application/json',Prefer:'return=representation',...(options.headers||{})}
    });
    const text=await res.text();let data;
    try{data=text?JSON.parse(text):null;}catch(_){throw new Error('서버 응답 형식 오류 ('+res.status+')');}
    if(!res.ok) {const err=new Error([res.status,data?.code,data?.message||text].filter(Boolean).join(' / '));err.status=res.status;throw err;}
    return data;
  }
  async function rpc(name,args) {return api('rpc/'+name,{method:'POST',body:JSON.stringify(args)});}
  async function write(table, method, body, filters='') {
    const data=await api(table+(filters?'?'+filters:''),{method,body:body===undefined?undefined:JSON.stringify(body)});
    if(!Array.isArray(data)||!data.length) throw new Error('변경된 항목이 없습니다. 권한과 대상 항목을 확인하세요.');
    return data;
  }

  async function sbAuthReq(path, body) {
    const res = await fetch(SUPABASE_URL + "/auth/v1" + path, {
      method: "POST",
      headers: { "apikey": SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) return { data: null, error: { message: data.error_description || data.msg || data.message || "인증 오류" } };
    if (data.access_token) { saveSession(data); localStorage.setItem(ACTIVE_KEY,String(Date.now())); }
    return { data, error: null };
  }

  function sbFrom(table) {
    let query = [], method = "GET", payload = null, singleMode = false;
    const builder = {
      select(cols = "*") { query.push("select=" + encodeURIComponent(cols)); return builder; },
      eq(col, val) { query.push(encodeURIComponent(col) + "=eq." + encodeURIComponent(val)); return builder; },
      order(col, opt = {}) { query.push("order=" + encodeURIComponent(col) + "." + (opt.ascending === false ? "desc" : "asc")); return builder; },
      single() { singleMode = true; return builder; },
      maybeSingle() { singleMode = true; return builder; },
      insert(obj) { method = "POST"; payload = obj; return builder; },
      update(obj) { method = "PATCH"; payload = obj; return builder; },
      delete() { method = "DELETE"; return builder; },
      then(resolve,reject) {
        return (async()=>{
          try {
            const data=await api(table+(query.length?'?'+query.join('&'):''),{
              method,body:payload?JSON.stringify(payload):undefined
            });
            return {data:singleMode?(Array.isArray(data)?data[0]||null:data):data,error:null};
          } catch(err) {return {data:null,error:{message:err.message,status:err.status}};}
        })().then(resolve,reject);
      }
    };
    return builder;
  }

  // PT2
  const sb = {
    from: sbFrom,
    auth: {
      signInWithPassword: ({ email, password }) => sbAuthReq("/token?grant_type=password", { email, password }),
      signUp: ({ email, password }) => sbAuthReq("/signup", { email, password }),
      signOut: async () => { saveSession(null); location.reload(); }
    }
  };

  const ASYNC_INTERVAL = 10;
  const TICKET_CHANCE = 0.4;
  const BASE_INTRUSION_CHANCE = 0.25;
  const MAX_INTRUSION_CHANCE = 0.65;
  const SUPPLY_COOLDOWN_MS = 12 * 60 * 60 * 1000;

  const ASYNC_HOOKS = [
    "단파 라디오 잡음 사이로 BBC 러시아어 방송의 짧은 소식이 스쳐 지나간다.",
    "창밖 눈보라가 거세지며 난방 파이프가 삐걱거립니다. 주방 공기가 차가워진다.",
    "시내 문구점과 인쇄소 주변의 분위기가 예전 같지 않다는 소문이 들린다.",
    "밤바람에 실려 온 소문인지, 다른 도시 사미즈다트 소식인지 모를 이야기가 남는다.",
    "복도 끝 전등이 한 번 깜빡이더니 다시 켜진다. 오래된 건물의 낡은 배선 소음일까?"
  ];

  const SYNC_EVENTS = [
    "복도 끝에서 무거운 발소리가 가까워진다. 옆집 문고리가 달칵인다.",
    "먹지 한 장이 구겨지며 글씨가 겹쳐 찍힌다. 손끝에 보라색 잉크가 번진다.",
    "창밖 골목에서 자동차 헤드라이트 불빛이 벽면을 스치며 멈춘다.",
    "문장의 수위가 높아진다. 이대로 먹지 4장에 남길 것인지 결단이 필요하다.",
    "계단참에서 기침 소리가 들렸다가 잦아든다."
  ];

  const SUPPLY_ROUTES = {
    직장: { rate: 0.7, min: 40, max: 60, ok: "비품 대장을 피해 소련제 리본을 챙겼다.", fail: "비품 수량 차이 이야기가 돈다." },
    암시장: { rate: 0.6, min: 30, max: 85, ok: "벼룩시장 뒷골목에서 은어로 리본을 구했다.", fail: "주변 시선이 느껴져 빈손으로 돌아왔다." },
    외교: { rate: 0.85, min: 90, max: 100, ok: "서방 조력자 루트로 선명한 외국산 리본과 역정보 보호막을 확보했다.", fail: "접선 장소 검문이 강화되어 물러났다." }
  };

  let state = {
    user: currentSession ? currentSession.user : null,
    isAdmin: false, penName: "무명 동지",
    myChars: [], allChars: [], currentCharId: null,
    memos: [], notices: [], notifications: [],
    rooms: [], currentRoomId: null, messages: [],
    manuscripts: [], letters: [], worldEvent: null,
    hudExpanded: false, dmExpanded: false, formMode: "edit", tempPhoto: ""
  };

 //PT3
   function getWorldDateKST() {
    const now = new Date();
    const utcMs = now.getTime();
    const kst = new Date(utcMs + (9 * 3600000));
    return (kst.getUTCFullYear() - 60) + "년 " + (kst.getUTCMonth() + 1) + "월 " + kst.getUTCDate() + "일";
  }
function getWorldYearKST() {
    const now = new Date();
    const utcMs = now.getTime();
    const kst = new Date(utcMs + (9 * 3600000));
    return kst.getUTCFullYear() - 60;
  }

  function calcKoreanAge(birthYear) {
    const y = parseInt(birthYear, 10);
    if (!y || y < 1850 || y > 2000) return "연령 미상";
    const age = getWorldYearKST() - y + 1;
    return y + "년생 " + age + "세";
  }
  
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(k => {
        if (k === "style") node.style.cssText = attrs[k];
        else if (k === "className") node.className = attrs[k];
        else if (k === "text") node.textContent = attrs[k];
        else if (k.startsWith("data-")) node.setAttribute(k, attrs[k]);
        else node[k] = attrs[k];
      });
    }
    if (children) {
      (Array.isArray(children) ? children : [children]).forEach(c => {
        if (typeof c === "string") node.appendChild(document.createTextNode(c));
        else if (c) node.appendChild(c);
      });
    }
    return node;
  }

  function injectStyles() {
    const css = [
      ":root { --bg-main:#120d0b; --bg-card:#1a1412; --bg-input:#0e0a08; --border-red:#991b1b; --border-sub:#3f2e26; --accent-gold:#fcd34d; --text-main:#f5ebd6; --text-sub:#a8a29e; }",
      "* { box-sizing:border-box; margin:0; padding:0; }",
      "body { background:var(--bg-main); color:var(--text-main); font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo',sans-serif; font-size:14px; line-height:1.5; padding-bottom:84px; }",
      ".top-bar { position:sticky; top:0; z-index:200; background:#1a1412; border-bottom:2px solid var(--border-red); padding:10px 14px; display:grid; grid-template-columns:44px 1fr 44px; align-items:center; }",
      ".icon-btn { background:none; border:none; color:#f5ebd6; font-size:20px; cursor:pointer; display:flex; align-items:center; justify-content:center; position:relative; padding:4px; }",
      ".world-date-box { text-align:center; } .world-date-main { font-weight:800; color:var(--accent-gold); font-size:13.5px; } .world-date-sub { font-size:10px; color:#ef4444; font-weight:700; letter-spacing:1px; }",
      ".noti-pill { position:absolute; top:0; right:0; background:#dc2626; color:#fff; font-size:10px; font-weight:800; padding:1px 5px; border-radius:10px; }",
      "#drawer-backdrop, #modal-backdrop { position:fixed; inset:0; background:rgba(0,0,0,0.75); z-index:300; display:none; }",
      "#side-drawer { position:fixed; top:0; left:-270px; width:260px; height:100%; background:#1a1412; border-right:2px solid var(--border-red); z-index:301; transition:left 0.2s ease; padding:14px; display:flex; flex-direction:column; gap:7px; overflow-y:auto; }",
      "#side-drawer.open { left:0; }",
      ".drawer-item { background:#241b18; border:1px solid #3f2e26; color:#f5ebd6; padding:9px 11px; border-radius:5px; text-align:left; font-weight:700; font-size:12.5px; cursor:pointer; }",
      ".drawer-item.active { border-color:#ef4444; color:var(--accent-gold); }",
      "#prof2-modal { position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); width:calc(100% - 28px); max-width:480px; max-height:80vh; overflow-y:auto; background:#1a1412; border:2px solid var(--border-red); border-radius:8px; padding:16px; z-index:302; display:none; }",
      "#toast-banner { position:fixed; top:58px; left:50%; transform:translateX(-50%); width:calc(100% - 24px); max-width:460px; z-index:9999; background:#2b0d0d; color:#fef2f2; border:1px solid #ef4444; border-left:5px solid #dc2626; border-radius:4px; padding:10px 12px; display:none; font-size:12.5px; }",
      "#toast-banner strong { color:var(--accent-gold); display:block; margin-bottom:2px; }"
    ].join("\n");
    document.head.appendChild(el("style", { text: css }));
  }

 //PT4
   function injectMoreStyles() {
    const css2 = [
      ".container { max-width:540px; margin:0 auto; padding:14px; }",
      ".view-page { display:none; } .view-page.active { display:block; }",
      ".id-card { background:linear-gradient(145deg, #1f1714, #140f0d); border:1.5px solid var(--border-red); border-radius:8px; padding:14px; margin-bottom:14px; }",
      ".id-card-top { display:flex; gap:12px; align-items:flex-start; margin-top:4px; }",
      ".id-photo { width:76px; height:94px; border-radius:4px; border:1px solid #92400e; background:#0e0a08; object-fit:cover; flex-shrink:0; display:flex; align-items:center; justify-content:center; color:#57534e; font-size:11px; text-align:center; white-space:pre-line; }",
      ".id-info { flex:1; overflow:hidden; } .id-stamp { font-size:10px; color:#ef4444; font-weight:800; letter-spacing:0.8px; }",
      ".id-name { font-size:17px; font-weight:800; color:var(--accent-gold); margin-bottom:3px; } .id-meta-row { font-size:12px; color:#d6d3d1; margin-bottom:2px; }",
      ".id-bio { font-size:12px; color:#a8a29e; border-top:1px dashed #3f2e26; padding-top:8px; margin-top:10px; white-space:pre-line; }",
      ".card { background:var(--bg-card); border:1px solid var(--border-sub); border-radius:6px; padding:14px; margin-bottom:12px; }",
      ".card-red { border-color:var(--border-red); }",
      ".card-title { font-size:14px; font-weight:700; color:#ef4444; margin-bottom:8px; padding-bottom:6px; border-bottom:1px solid #3f2e26; display:flex; justify-content:space-between; align-items:center; }",
      ".btn { padding:7px 10px; border-radius:4px; font-size:12px; font-weight:700; cursor:pointer; border:1px solid transparent; text-align:center; }",
      ".btn-red { background:#991b1b; color:#f5ebd6; border-color:#7f1d1d; } .btn-gold { background:#291d18; color:#fcd34d; border-color:#92400e; }",
      ".btn-green { background:#1c241e; color:#86efac; border-color:#166534; } .btn-supply { background:#2a1210; color:#d6a39c; border-color:#63171b; flex:1; }",
      ".btn-dark { background:#292524; color:#e7e5e4; border-color:#57534e; } .btn-row { display:flex; gap:5px; margin-bottom:6px; flex-wrap:wrap; }",
      "label.field-lbl { display:block; font-size:11.5px; color:#a8a29e; margin-bottom:3px; font-weight:600; }",
      "input, textarea, select { width:100%; background:var(--bg-input); color:var(--text-main); border:1px solid #57534e; border-radius:4px; padding:8px; font-size:13px; margin-bottom:8px; outline:none; font-family:inherit; }",
      "textarea { resize:vertical; min-height:76px; }",
      ".log-item { background:#120d0b; border:1px solid #2e221c; border-radius:4px; padding:9px 10px; margin-bottom:8px; }",
      ".log-meta { font-size:11px; color:var(--text-sub); margin-bottom:3px; display:flex; justify-content:space-between; } .log-tag { color:var(--accent-gold); font-weight:700; }",
      ".unread-dot { display:inline-block; width:7px; height:7px; background:#ef4444; border-radius:50%; margin-right:4px; }",
      "#floating-hud { position:fixed; left:12px; bottom:14px; z-index:250; background:#1a1412; border:2px solid #b91c1c; border-radius:6px; box-shadow:0 6px 20px rgba(0,0,0,0.85); font-size:12px; }",
      ".hud-banner { background:#0e0a08; border-left:3px solid #dc2626; padding:7px 8px; margin:6px 0; border-radius:2px; color:#ede0c8; font-size:11.5px; }",
      ".badge { padding:1px 5px; border-radius:3px; font-size:10px; font-weight:700; } .badge-work { background:#dc2626; color:#fff; } .badge-idle { background:#292524; color:#a8a29e; }",
      ".chat-box { background:#0e0a08; border:1px solid #2e221c; border-radius:6px; padding:10px; height:360px; overflow-y:auto; display:flex; flex-direction:column; gap:10px; margin-bottom:8px; }",
      ".msg-row { display:flex; gap:8px; align-items:flex-start; max-width:86%; }",
      ".msg-row.mine { align-self:flex-end; flex-direction:row-reverse; }",
      ".msg-avatar { width:34px; height:34px; border-radius:50%; object-fit:cover; border:1px solid #92400e; background:#1a1412; flex-shrink:0; display:flex; align-items:center; justify-content:center; font-size:11px; color:#a8a29e; }",
      ".msg-body { display:flex; flex-direction:column; }",
      ".msg-name { font-size:11px; color:#a8a29e; margin-bottom:2px; }",
      ".msg-row.mine .msg-name { text-align:right; color:#fcd34d; }",
      ".msg-bubble { background:#241b18; border:1px solid #3f2e26; color:#f5ebd6; padding:7px 10px; border-radius:10px; border-top-left-radius:2px; font-size:13px; word-break:break-word; white-space:pre-wrap; }",
      ".msg-row.mine .msg-bubble { background:#5c1414; border-color:#991b1b; border-top-left-radius:10px; border-top-right-radius:2px; }",
      ".msg-time { font-size:10px; color:#78716c; margin-top:2px; }",
      ".msg-row.mine .msg-time { text-align:right; }",
      "#kgb-alert-bar { background:#7f1d1d; border-bottom:2px solid #fca5a5; color:#fff; padding:8px 12px; font-size:12px; font-weight:700; display:none; justify-content:space-between; align-items:center; }"
    ].join("\n");
    document.head.appendChild(el("style", { text: css2 }));
  }

 //PT5
   function buildUI() {
    document.body.textContent = "";

    const viewAuth = el("div", { id: "view-auth", className: "container", style: "max-width:400px; margin-top:34px; display:none;" }, [
      el("div", { className: "card card-red" }, [
        el("div", { className: "card-title" }, [el("span", { text: "★ 1966 사미즈다트 검문소" })]),
        el("p", { style: "font-size:12px; color:#a8a29e; margin-bottom:10px;", text: "지하 출판 기록소 접속을 위해 동지 계정을 인증하십시오." }),
        el("label", { className: "field-lbl", text: "동지 아이디 (영문/숫자)" }),
        el("input", { id: "auth-email", type: "text", placeholder: "예: arkady1966" }),
        el("label", { className: "field-lbl", text: "비밀번호 (6자 이상)" }),
        el("input", { id: "auth-pw", type: "password", placeholder: "••••••" }),
        el("div", { className: "btn-row" }, [
          el("button", { id: "btn-login", className: "btn btn-red", style: "flex:1;", text: "접속(로그인)" }),
          el("button", { id: "btn-signup", className: "btn btn-gold", style: "flex:1;", text: "신규 동지 등록" })
        ])
      ])
    ]);

    const appShell = el("div", { id: "app-shell", style: "display:none;" });

    const kgbBar = el("div", { id: "kgb-alert-bar" }, [
      el("span", { id: "kgb-alert-text", text: "KGB 야간 불시 수색!" }),
      el("button", { id: "btn-kgb-defend", className: "btn btn-gold", style: "padding:3px 8px; font-size:11px;", text: "원고 은닉(잉크-15%)" })
    ]);

    const header = el("header", { className: "top-bar" }, [
      el("button", { id: "btn-open-drawer", className: "icon-btn", text: "≡" }),
      el("div", { className: "world-date-box" }, [
        el("div", { className: "world-date-sub", text: "★ SAMIZDAT ARCHIVE" }),
        el("div", { id: "world-date-display", className: "world-date-main", text: getWorldDateKST() })
      ]),
      el("button", { id: "btn-open-noti", className: "icon-btn" }, [
        el("span", { text: "🔔", style: "font-size:17px;" }),
        el("span", { id: "top-noti-badge", className: "noti-pill", text: "0" })
      ])
    ]);

  //PT6
      const backdrop = el("div", { id: "drawer-backdrop" });
    const modalBackdrop = el("div", { id: "modal-backdrop" });
    const prof2Modal = el("div", { id: "prof2-modal" }, [
      el("div", { className: "card-title" }, [
        el("span", { id: "prof2-modal-title", text: "서사 기록 (프로필 2)" }),
        el("button", { id: "btn-close-prof2", className: "btn btn-dark", style: "padding:2px 8px; font-size:11px;", text: "닫기" })
      ]),
      el("div", { id: "prof2-modal-body", style: "font-size:13px; color:#ede0c8; white-space:pre-line; line-height:1.7;" })
    ]);

        const drawer = el("aside", { id: "side-drawer" }, [
      el("div", { style: "font-weight:800; color:#ef4444; font-size:15px; padding-bottom:6px; border-bottom:1px solid #3f2e26;", text: "★ 1966 사미즈다트 메뉴" }),
      el("div", { style: "font-size:11px; color:#a8a29e;", text: "활동 중인 내 캐릭터" }),
      el("select", { id: "charSwitcher", style: "margin-bottom:2px; background:#291d18; color:#fcd34d; border-color:#92400e; font-weight:700;" }),
      el("button", { id: "btn-start-create-char", className: "btn btn-gold", style: "margin-bottom:4px;", text: "+ 새 캐릭터 추가 (양식 작성)" }),
      el("button", { className: "drawer-item active", "data-view": "main", text: "🪪 전체 동지 명부" }),
      el("button", { className: "drawer-item", "data-view": "my-secret", text: "🔒 내 프로필 & 비밀 메모" }),
      el("button", { className: "drawer-item", "data-view": "chat", text: "💬 지하 접선 채팅 (단체 · 1:1)" }),
      el("button", { className: "drawer-item", "data-view": "manuscript", text: "📜 사미즈다트 원고 게시판" }),
      el("button", { className: "drawer-item", "data-view": "profile", text: "📝 현재 캐릭터 프로필 수정/삭제" }),
      el("button", { className: "drawer-item", "data-view": "notice", text: "📢 운영 공지사항" }),
      el("button", { className: "drawer-item", "data-view": "noti", text: "🔔 수신함 (전보/알림)" }),
      el("button", { id: "btn-logout", className: "btn btn-dark", style: "margin-top:auto;", text: "로그아웃" }),
      el("button", { id: "btn-close-drawer", className: "btn btn-dark", text: "메뉴 닫기" })
    ]);

    const toast = el("div", { id: "toast-banner" }, [
      el("strong", { id: "toast-title", text: "[전보 수신]" }),
      el("span", { id: "toast-body" })
    ]);

    // 1) 메인 뷰: 모든 동지들의 캐릭터 카드 목록 (누구나 프로필2 열람 가능)
    const viewMain = el("section", { id: "view-main", className: "view-page active" }, [
      el("div", { style: "display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;" }, [
        el("span", { style: "font-weight:800; color:#ef4444; font-size:15px;", text: "★ 디시덴트 비공식 명부" }),
        el("span", { id: "total-char-count", style: "font-size:12px; color:#fcd34d;", text: "" })
      ]),
      el("div", { id: "all-chars-grid" })
    ]);

    // 1-2) 내 캐릭터 카드 & 비밀 메모장 전용 뷰
    const viewMySecret = el("section", { id: "view-my-secret", className: "view-page" }, [
      el("div", { className: "id-card" }, [
        el("div", { style: "display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;" }, [
          el("span", { className: "id-stamp", text: "MY ACTIVE DOSSIER · 1966" }),
          el("button", { id: "btn-view-prof2", className: "btn btn-gold", style: "padding:3px 8px; font-size:11px;", text: "📖 서사" })
        ]),
        el("div", { className: "id-card-top" }, [
          el("div", { id: "card-photo-wrap" }),
          el("div", { className: "id-info" }, [
            el("div", { id: "card-name", className: "id-name" }),
            el("div", { id: "card-age", className: "id-meta-row" }),
            el("div", { id: "card-role", className: "id-meta-row" }),
            el("div", { id: "card-keywords", className: "id-meta-row" }),
            el("div", { id: "card-items", className: "id-meta-row" })
          ])
        ]),
        el("div", { id: "card-bio", className: "id-bio" })
      ]),
      el("div", { className: "card card-red" }, [
        el("div", { className: "card-title" }, [
          el("span", { id: "memo-header-title", text: "비밀 메모장" }),
          el("span", { style: "font-size:11px; color:#a8a29e;", text: "본인/운영진 열람 전용" })
        ]),
        el("div", { style: "display:flex; gap:6px; margin-bottom:10px;" }, [
          el("input", { id: "memo-comment-input", type: "text", placeholder: "비밀 메모에 직접 로그 남기기...", style: "margin:0;" }),
          el("button", { id: "btn-add-memo", className: "btn btn-red", style: "white-space:nowrap;", text: "등록" })
        ]),
        el("div", { id: "memo-log-list" })
      ])
    ]);


  //PT7
        // 모바일 + PC 우측 고정 채팅 목록(카톡 스타일) 반응형 스타일
        document.head.appendChild(el("style", { text: [
      "html, body { max-width:100vw; overflow-x:hidden; -webkit-text-size-adjust:100%; }",
      "body { padding-bottom:calc(88px + env(safe-area-inset-bottom)); }",
      "input, textarea, select { font-size:16px !important; }",
      "#view-auth { min-height:100vh; display:flex; align-items:center; justify-content:center; padding:16px; margin:0 auto !important; }",
      "#floating-hud { bottom:calc(12px + env(safe-area-inset-bottom)); max-width:calc(100vw - 24px); }",
      ".chat-box { height:min(52vh, 380px); }",
      ".room-chip { padding:6px 10px; border-radius:16px; font-size:12px; font-weight:700; border:1px solid #57534e; background:#1a1412; color:#d6d3d1; cursor:pointer; white-space:nowrap; }",
      ".room-chip.active { background:#991b1b; border-color:#ef4444; color:#fcd34d; }",
      "#pc-chat-sidebar { display:none; }",
      "@media (min-width: 960px) {",
      "  .main-stage { width: calc(100vw - 310px); display: flex; justify-content: center; }",
      "  .container { width: 100%; max-width: 620px; margin: 0 auto; }",
      "  #pc-chat-sidebar { display:flex; flex-direction:column; position:fixed; top:54px; right:0; width:310px; height:calc(100vh - 54px); background:#181210; border-left:2px solid #991b1b; padding:12px; z-index:190; overflow-y:auto; }",
      "  .pc-room-item { display:flex; align-items:center; gap:10px; padding:9px 10px; border-radius:8px; background:#221916; border:1px solid #3f2e26; margin-bottom:7px; cursor:pointer; transition:0.15s; }",
      "  .pc-room-item:hover, .pc-room-item.active { border-color:#ef4444; background:#2e1614; }",
      "  .pc-room-icon { width:36px; height:36px; border-radius:12px; background:#3b1815; border:1px solid #92400e; display:flex; align-items:center; justify-content:center; font-size:15px; flex-shrink:0; object-fit:cover; }",
      "}"
    ].join("\n") }));


    // 2) 캐릭터 양식 (필명 수정/작성 칸 포함 + 키워드 + 사상 필수 + 프로필2 + 삭제)
    const viewProfile = el("section", { id: "view-profile", className: "view-page" }, [
      el("div", { className: "card card-red" }, [
        el("div", { className: "card-title" }, [
          el("span", { id: "prof-form-title", text: "동지 기본 양식 작성" }),
          el("span", { style: "font-size:11px; color:#fcd34d;", text: "필수 등록부" })
        ]),
        el("label", { className: "field-lbl", text: "초상화 사진 첨부" }),
        el("div", { style: "display:flex; gap:8px; align-items:center; margin-bottom:8px;" }, [
          el("input", { id: "prof-photo-input", type: "file", accept: "image/*", style: "margin:0; flex:1;" }),
          el("button", { id: "btn-clear-photo", className: "btn btn-dark", text: "사진 삭제" })
        ]),
        el("label", { className: "field-lbl", style: "color:#fcd34d;", text: "• 지하 출판 필명 (원고 게시판 전용 · 프로필 카드 비공개) *" }),
        el("input", { id: "prof-penname", type: "text", placeholder: "예: 까마귀, 북방의 시인" }),
        el("label", { className: "field-lbl", text: "• 이름" }),
        el("input", { id: "prof-name", type: "text", placeholder: "예: 아르카디" }),
        el("label", { className: "field-lbl", text: "• 출생연도 (4자리 숫자 · 한국식 나이 자동 계산)" }),
        el("input", { id: "prof-birth-year", type: "number", placeholder: "예: 1938 (1966년 기준 29세로 자동 표기)" }),

        el("label", { className: "field-lbl", text: "• 표면적 직업" }),
        el("input", { id: "prof-role", type: "text", placeholder: "예: 국립 인쇄소 야간 식자공" }),
        el("label", { className: "field-lbl", text: "• 캐릭터 키워드" }),
        el("input", { id: "prof-keywords", type: "text", placeholder: "예: #이상주의자 #불면증 #타자기수리공" }),
        el("label", { className: "field-lbl", text: "• 소지품 (타자기 기종 등)" }),
        el("input", { id: "prof-items", type: "text", placeholder: "예: 에리카(Erika) 휴대용 타자기, 보라색 먹지" }),
        el("label", { className: "field-lbl", style: "color:#fca5a5;", text: "• 기타 설정 (사상 필수 작성) *" }),
        el("textarea", { id: "prof-bio", placeholder: "캐릭터의 정치적·철학적 사상을 반드시 포함하여 자유롭게 기재해 주세요." }),
        el("div", { style: "border-top:1px solid #451a1a; margin:12px 0 8px; padding-top:10px;" }, [
          el("label", { className: "field-lbl", style: "color:#fcd34d; font-size:12.5px;", text: "서사 (소설식 서사 프로필 — 카드 우상단 버튼으로 열람)" }),
          el("textarea", { id: "prof-profile2", style: "min-height:130px;", placeholder: "소설 문체로 작성한 캐릭터의 서사, 독백, 과거 장면 등을 자유롭게 기록하세요." })
        ]),
        el("button", { id: "btn-save-prof", className: "btn btn-red", style: "width:100%; padding:10px; margin-bottom:8px;", text: "양식 저장 및 등록 완료" }),
        el("button", { id: "btn-delete-char", className: "btn btn-dark", style: "width:100%; color:#f87171; border-color:#7f1d1d;", text: "🗑️ 이 캐릭터 영구 삭제" })
      ])
    ]);

  //PT8
      // 3) 지하 접선 채팅 뷰 (단체방 + 1:1 밀담방, 카톡 UI)
        // 3) 지하 접선 채팅 뷰 (단체방 + 1:1 밀담방, PC/모바일 공통 원클릭 개설)
    const viewChat = el("section", { id: "view-chat", className: "view-page" }, [
      el("div", { className: "card card-red" }, [
        el("div", { className: "card-title" }, [
          el("span", { text: "지하 접선 대화 채널" }),
          el("span", { style: "font-size:11px; color:#8C1D18;", text: "대화 시 활동 자동 연동" })
        ]),
        el("div", { id: "chat-room-tabs", style: "display:flex; gap:6px; overflow-x:auto; padding-bottom:8px; margin-bottom:8px;" }),
        el("div", { id: "chat-room-title", style: "font-size:12px; font-weight:700; color:#181818; margin-bottom:2px;" }),
        el("div", { id: "chat-room-bg", style: "font-size:11.5px; color:#2E2B26; background:#E3DDD0; border-left:2px solid #8C1D18; padding:4px 8px; margin-bottom:6px; display:none;" }),
        el("div", { id: "chat-msg-box", className: "chat-box" }),
        el("div", { style: "display:flex; gap:6px; margin-bottom:10px;" }, [
          el("input", { id: "chat-msg-input", type: "text", placeholder: "캐릭터로 발언하기...", style: "margin:0; flex:1;" }),
          el("button", { id: "btn-send-chat", className: "btn btn-red", style: "white-space:nowrap;", text: "전송" })
        ]),
        el("div", { id: "chat-new-dm-area", style: "border-top:1px dashed #8C1D18; padding-top:8px;" })
      ])
    ]);

    // 4) 사미즈다트 원고 게시판 뷰 (작성자 자동 필명 표기)
    const viewManuscript = el("section", { id: "view-manuscript", className: "view-page" }, [
      el("div", { className: "card card-red" }, [
        el("div", { className: "card-title" }, [
          el("span", { text: "📜 사미즈다트 지하 원고 게시판" }),
          el("button", { id: "btn-toggle-ms-form", className: "btn btn-gold", style: "padding:3px 8px; font-size:11px;", text: "+ 원고 게재" })
        ]),
        el("div", { id: "ms-write-box", style: "display:none; border-bottom:1px solid #3f2e26; padding-bottom:10px; margin-bottom:10px;" }, [
          el("div", { id: "ms-penname-preview", style: "font-size:11.5px; color:#fcd34d; margin-bottom:6px;" }),
          el("input", { id: "ms-title-input", type: "text", placeholder: "원고 제목 입력" }),
          el("textarea", { id: "ms-content-input", style: "min-height:110px;", placeholder: "등사판에 새길 지하 출판 원고를 작성하세요..." }),
          el("button", { id: "btn-submit-ms", className: "btn btn-red", style: "width:100%;", text: "원고 배포 (활동 판정 자동 반영)" })
        ]),
        el("div", { id: "ms-list" })
      ])
    ]);

    // 5) 공지사항 뷰 (KGB 이벤트 제거, 공지 전용)
    const viewNotice = el("section", { id: "view-notice", className: "view-page" }, [
      el("div", { className: "card card-red" }, [
        el("div", { className: "card-title" }, [
          el("span", { text: "1966 사미즈다트 공지사항" }),
          el("button", { id: "btn-toggle-notice-form", className: "btn btn-gold", style: "display:none; padding:3px 8px; font-size:11px;", text: "+ 공지 작성" })
        ]),
        el("div", { id: "notice-write-box", style: "display:none; border-bottom:1px solid #3f2e26; padding-bottom:10px; margin-bottom:10px;" }, [
          el("input", { id: "notice-title-input", type: "text", placeholder: "공지 제목 입력" }),
          el("textarea", { id: "notice-content-input", placeholder: "공지 내용을 입력하세요..." }),
          el("button", { id: "btn-submit-notice", className: "btn btn-red", style: "width:100%;", text: "공지 게시" })
        ]),
        el("div", { id: "notice-list" })
      ])
    ]);

        // 6) 알림함 & 도착한 비밀 밀서함 뷰
    const viewNoti = el("section", { id: "view-noti", className: "view-page" }, [
      el("div", { className: "card card-red" }, [
        el("div", { className: "card-title" }, [
          el("span", { text: "원고 틈에 끼워 온 밀서함" }),
          el("span", { style: "font-size:11px; color:#8C1D18;", text: "발송 후 5~10시간 뒤 도착" })
        ]),
        el("div", { id: "secret-letter-list" })
      ]),
      el("div", { className: "card card-red" }, [
        el("div", { className: "card-title" }, [
          el("span", { text: "수신된 전보 및 전체 알림" }),
          el("button", { id: "btn-read-all", className: "btn btn-dark", style: "padding:3px 8px; font-size:11px;", text: "모두 읽음" })
        ]),
        el("div", { id: "noti-list" })
      ])
    ]);


       // PC 전용 우측 고정 카카오톡 스타일 채팅 목록 사이드바
        // PC 전용 우측 고정 카카오톡 스타일 채팅 목록 사이드바 (드롭다운 제거, 전체 채널 쭉 나열)
    const pcChatSidebar = el("aside", { id: "pc-chat-sidebar" }, [
      el("div", { style: "font-weight:800; color:#ef4444; font-size:14px; padding-bottom:8px; margin-bottom:10px; border-bottom:1px solid #3f2e26; display:flex; justify-content:space-between; align-items:center;" }, [
        el("span", { text: "접선 채팅 채널" }),
        el("span", { style: "font-size:11px; color:#a8a29e;", text: "클릭하여 입장" })
      ]),
      el("div", { id: "pc-chat-room-list" })
    ]);

    const container = el("div", { className: "container" }, [viewMain, viewMySecret, viewProfile, viewChat, viewManuscript, viewNotice, viewNoti]);
    const mainStage = el("div", { className: "main-stage" }, [container]);
    const floatingHud = el("div", { id: "floating-hud" });
         // 1:1 밀담방 개설 시 장소·시간 배경 입력 모달
        // 밀서 전달 작성 모달
    const letterModal = el("div", { id: "letter-create-modal", style: "position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); width:calc(100% - 28px); max-width:420px; background:#F6F3EB; border:2px solid #8C1D18; border-radius:8px; padding:16px; z-index:304; display:none; color:#181818;" }, [
      el("div", { className: "card-title" }, [
        el("span", { id: "letter-modal-title", text: "원고 사이 밀서 전달" }),
        el("button", { id: "btn-close-letter-modal", className: "btn btn-dark", style: "padding:2px 8px; font-size:11px;", text: "닫기" })
      ]),
      el("div", { style: "font-size:11.5px; color:#8C1D18; margin-bottom:8px; font-weight:700;", text: "※ 등사 원고 사이에 몰래 끼워 보냅니다. 리얼타임 5~10시간 뒤 도착합니다. KGB의 감시를 조심하세요." }),
      el("textarea", { id: "letter-content-input", style: "min-height:120px;", placeholder: "은밀히 전달할 서사, 접선 지령, 암호문을 작성하세요..." }),
      el("button", { id: "btn-confirm-letter", className: "btn btn-red", style: "width:100%;", text: "원고 틈에 끼워 발송 (난입 확률 +10%)" })
    ]);

    appShell.append(header, backdrop, modalBackdrop, prof2Modal, drawer, toast, mainStage, pcChatSidebar, dmModal, letterModal, floatingHud);
    document.body.append(viewAuth, appShell);
  }

    // 1:1 밀담방 개설 시 장소·시간 배경 입력 모달
    const dmModal = el("div", { id: "dm-create-modal", style: "position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); width:calc(100% - 28px); max-width:400px; background:#F6F3EB; border:2px solid #8C1D18; border-radius:8px; padding:16px; z-index:303; display:none; color:#181818;" }, [
      el("div", { className: "card-title" }, [
        el("span", { id: "dm-modal-title", text: "🔒 1:1 밀담 채널 개설" }),
        el("button", { id: "btn-close-dm-modal", className: "btn btn-dark", style: "padding:2px 8px; font-size:11px;", text: "닫기" })
      ]),
      el("label", { className: "field-lbl", text: "장소 및 시간 배경 (선택 입력)" }),
      el("input", { id: "dm-scene-input", type: "text", placeholder: "예: 자정 무렵, 레닌그라드 역 대합실 구석" }),
      el("button", { id: "btn-confirm-dm", className: "btn btn-red", style: "width:100%;", text: "밀담방 열기" })
    ]);

 //PT9
   function getCurChar() {
    if (!state.myChars || state.myChars.length === 0) return null;
    return state.myChars.find(c => c.id === state.currentCharId) || state.myChars[0];
  }

  function showToast(title, body) {
    const box = document.getElementById("toast-banner");
    document.getElementById("toast-title").textContent = title;
    document.getElementById("toast-body").textContent = body;
    box.style.display = "block";
    clearTimeout(window._toastTimer);
    window._toastTimer = setTimeout(() => { box.style.display = "none"; }, 4000);
  }

  function makeBar(ink) {
    const c = Math.max(0, Math.min(100, ink));
    const f = Math.round(c / 10);
    return "[" + "█".repeat(f) + "░".repeat(10 - f) + "] " + c + "%";
  }

  function getChance(c) {
    return Math.min(MAX_INTRUSION_CHANCE, Math.max(0.05, BASE_INTRUSION_CHANCE * Number(c.risk_mult || 1)));
  }

  function fmtDate(iso) {
    if (!iso) return "";
    return new Date(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  let syncing=null;
  async function syncAllData() {
    const predecessor=syncing;
    const task=(async()=>{
      if(predecessor)try{await predecessor;}catch(_){}
      try{await loadData();}catch(err){console.error(err);if(state.user)showToast('[불러오기 실패]',err.message);}
    })();
    syncing=task;
    try{await task;}finally{if(syncing===task)syncing=null;}
  }
  async function loadData() {
    const sess=await ensureValidSession(); if(!sess)return;
    const uid=sess.user.id, oldRoom=state.currentRoomId,oldChar=state.currentCharId;
    const [profiles,chars,rooms,ms,notices,notis,letters]=await Promise.all([
      api('profiles?select=is_admin,pen_name&id=eq.'+uid),api('characters?select=*&order=created_at.asc'),
      api('chat_rooms?select=*&order=created_at.asc'),api('manuscripts?select=*&order=created_at.desc'),
      api('notices?select=*&order=created_at.desc'),api('notifications?select=*&user_id=eq.'+uid+'&order=created_at.desc'),
      api('secret_letters?select=*&receiver_user_id=eq.'+uid+'&order=deliver_at.desc')
    ]);
    if(!profiles.length){
      await rpc('sd_ensure_profile',{});
      profiles.push({is_admin:false,pen_name:'무명 동지'});
    }
    const mine=chars.filter(c=>c.user_id===uid);
    const cur=mine.find(c=>String(c.id)===String(oldChar))||mine[0];
    const visibleRooms=rooms.filter(r=>r.room_type!=='dm'||(cur&&[r.char1_id,r.char2_id].includes(cur.id)));
    const room=visibleRooms.find(r=>String(r.id)===String(oldRoom))||visibleRooms[0];
    const [memos,msgs]=await Promise.all([
      cur?api('secret_memos?select=*&character_id=eq.'+cur.id+'&order=created_at.desc'):[],
      room?api('chat_messages?select=*&room_id=eq.'+room.id+'&order=created_at.asc'):[]
    ]);
    let publication;
    try {
      const [issues,notes,readers,readerLetters,replies]=await Promise.all([
        api('sd_issues?select=*&order=issue_year.desc,issue_month.desc'),
        api('sd_editorial_notes?select=*&order=created_at.asc'),api('sd_readers?select=*&order=created_at.asc'),
        api('sd_reader_letters?select=*&order=release_at.asc'),api('sd_letter_replies?select=*&order=created_at.asc')
      ]);
      publication={issues,notes,readers,readerLetters,replies,error:null};
    } catch(err) {publication={...pub,error:err.message};}
    if(!state.user||state.user.id!==uid||state.currentCharId!==oldChar||state.currentRoomId!==oldRoom)return;
    state.isAdmin=!!profiles[0]?.is_admin;state.penName=profiles[0]?.pen_name||'무명 동지';
    state.allChars=chars;state.myChars=mine;state.currentCharId=cur?.id||null;
    state.rooms=visibleRooms;state.currentRoomId=room?.id||null;
    state.memos=memos;state.messages=msgs;state.manuscripts=ms;state.notices=notices;
    state.letters=letters.filter(l=>Date.parse(l.deliver_at)<=Date.now()&&l.receiver_char_id===cur?.id);
    state.notifications=notis.filter(n=>!(n.char_name&&n.char_name===cur?.name)&&
      !(n.target_view==='chat'&&n.target_id&&!visibleRooms.some(r=>r.id===n.target_id)));
    pub={...pub,...publication};
    const unread=state.notifications.filter(n=>!n.is_read).length+state.letters.filter(l=>!l.is_opened).length;
    if(unread>0&&unread!==lastUnread)try{triggerDeviceAlert('1966 사미즈다트','확인하지 않은 전보 또는 밀서가 있습니다.',unread);}catch(err){console.warn(err);}
    if(!unread&&'clearAppBadge' in navigator)navigator.clearAppBadge().catch(()=>{});
    lastUnread=unread;
    if(!mine.length&&!(state.formMode==='create'&&document.getElementById('view-profile').classList.contains('active')))openCharForm('create');
    renderAll();
  }

  // 개인 비밀메모 + 개인 알림함 기록 (떡밥, 티켓, 난입/잉크소실용)
  async function pushLogAndNotify(char, tag, text) {
    await write('secret_memos','POST',{character_id:char.id,user_id:char.user_id,tag,content:text});
    await sb.from("notifications").insert({ user_id: char.user_id, char_name: char.name, tag: tag, content: text });
    showToast("[" + char.name + " · " + tag + "]", text);
    await syncAllData();
  }

  // 전체 동지 알림함 발송 (채팅 발언, 새 원고 게재용)
  async function notifyEveryone(senderName,tag,text,targetView='',targetId='') {
    try {await rpc('broadcast_notification',{p_char_name:senderName,p_tag:tag,p_content:text,p_target_view:targetView,p_target_id:targetId});}
    catch(err){console.error(err);showToast('[알림 전송 실패]','본문은 저장됐지만 알림 발송은 실패했습니다.');}
  }


  async function updateCharField(char, patch) {
    await write('characters','PATCH',patch,'id=eq.'+char.id);
    Object.assign(char,patch);renderFloatingHud();
  }

 //PT10
   function openCharForm(mode) {
    state.formMode = mode;
    const c = mode === "edit" ? getCurChar() : null;
    document.getElementById("prof-form-title").textContent = mode === "create" ? "신규 동지 기본 양식 등록" : "현재 캐릭터 프로필 수정";
    document.getElementById("btn-delete-char").style.display = mode === "edit" ? "block" : "none";
    document.getElementById("prof-photo-input").value = "";
    state.tempPhoto = c ? (c.photo || "") : "";
    document.getElementById("prof-name").value = c ? (c.name || "") : "";
    document.getElementById("prof-birth-year").value = c && c.birth_year ? c.birth_year : "";
    document.getElementById("prof-role").value = c ? (c.role || "") : "";
    document.getElementById("prof-penname").value = c ? (c.pen_name || "") : "";
    document.getElementById("prof-keywords").value = c ? (c.keywords || "") : "";
    document.getElementById("prof-items").value = c ? (c.items || "") : "";
    document.getElementById("prof-bio").value = c ? (c.bio || "") : "";
    document.getElementById("prof-profile2").value = c ? (c.profile2 || "") : "";
    switchView("profile");
  }

  function renderFloatingHud() {
    const hud = document.getElementById("floating-hud");
    const c = getCurChar();
    if (!c) { hud.style.display = "none"; return; }
    hud.style.display = "block";
    hud.textContent = "";

    if (!state.hudExpanded) {
      hud.style.width = "auto";
      hud.style.padding = "6px 10px";
      hud.appendChild(el("div", { style: "display:flex; align-items:center; gap:8px; white-space:nowrap;" }, [
        el("strong", { style: "color:#ef4444;", text: "★ HUD" }),
        el("span", { style: "font-size:11px; color:#ede0c8;", text: "잉크 " + c.ink + "% · 티켓 " + c.tickets }),
        el("span", { className: "badge " + (c.work_active ? "badge-work" : "badge-idle"), text: c.work_active ? "집필중" : "잠복" }),
        el("button", { className: "btn btn-red", style: "padding:2px 7px; font-size:11px;", text: "＋", onclick: () => { state.hudExpanded = true; renderFloatingHud(); } })
      ]));
      return;
    }

    hud.style.width = "min(330px, calc(100vw - 24px))";
    hud.style.padding = "11px";
    const head = el("div", { style: "display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; padding-bottom:5px; border-bottom:1px solid #451a1a;" }, [
      el("strong", { style: "color:#ef4444;", text: "★ " + c.name + " 타자기" }),
      el("div", { style: "display:flex; gap:4px; align-items:center;" }, [
        el("span", { className: "badge " + (c.work_active ? "badge-work" : "badge-idle"), text: c.work_active ? "집필중" : "잠복" }),
        el("button", { className: "btn btn-dark", style: "padding:1px 6px; font-size:11px;", text: "－", onclick: () => { state.hudExpanded = false; renderFloatingHud(); } })
      ])
    ]);
    const chanceTxt = c.intrusion_shield ? "0% (면제)" : Math.round(getChance(c) * 100) + "% (x" + Number(c.risk_mult).toFixed(1) + ")";
    const stats = el("div", { style: "font-size:11.5px;" }, [
      el("div", {}, ["잉크: ", el("strong", { style: "color:#ef4444;", text: makeBar(c.ink) })]),
      el("div", {}, ["티켓: ", el("strong", { style: "color:#fcd34d;", text: c.tickets + "장" }), " | 감시: ", el("strong", { style: "color:#f87171;", text: chanceTxt })])
    ]);
    const banner = el("div", { className: "hud-banner", text: c.last_banner });
    const row1 = el("div", { className: "btn-row" }, [
      el("button", { className: "btn btn-red", style: "flex:1; padding:5px;", text: c.work_active ? "작업중단" : "원고집필", onclick: () => toggleWork(c) }),
      el("button", { className: "btn btn-gold", style: "padding:5px;", text: "리본뒤집기", onclick: () => flipRibbon(c) }),
      el("button", { className: "btn btn-green", style: "padding:5px;", text: "잠복위장", onclick: () => useCamo(c) })
    ]);
    const row2 = el("div", { className: "btn-row", style: "margin-bottom:0;" }, ["직장", "암시장", "외교"].map(rt =>
      el("button", { className: "btn btn-supply", style: "padding:4px; font-size:11px;", text: "조달:" + rt, onclick: () => doSupply(c, rt) })
    ));
    hud.append(head, stats, banner, row1, row2);
  }

  function renderLegacy() {
    document.getElementById("world-date-display").textContent = getWorldDateKST();
    const c = getCurChar();
    const sel = document.getElementById("charSwitcher");
    sel.textContent = "";
    state.myChars.forEach(ch => sel.appendChild(el("option", { value: ch.id, selected: c && ch.id === c.id, text: ch.name })));

        // 1) 메인 전체 동지 카드 목록 렌더링
    document.getElementById("total-char-count").textContent = "등록 동지 " + state.allChars.length + "명";
    const allGrid = document.getElementById("all-chars-grid");
    allGrid.textContent = "";
    state.allChars.forEach(ch => {
      const pWrap = ch.photo
        ? el("img", { src: ch.photo, className: "id-photo" })
        : el("div", { className: "id-photo", text: "사진\n미등록" });
      const isMine = ch.user_id === state.user.id;
      allGrid.appendChild(el("div", { className: "id-card", style: isMine ? "border-color:#fcd34d;" : "" }, [
                el("div", { style: "display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; gap:4px;" }, [
          el("span", { className: "id-stamp", text: isMine ? "★ MY COMRADE · 1966" : "MOSCOW PRESS · 1966" }),
          el("div", { style: "display:flex; gap:4px;" }, [
            !isMine ? el("button", {
              className: "btn btn-red", style: "padding:3px 7px; font-size:11px;", text: "밀서 전달",
              onclick: () => openLetterModal(ch)
            }) : null,
            el("button", {
              className: "btn btn-gold", style: "padding:3px 7px; font-size:11px;", text: "서사",
              onclick: () => {
                document.getElementById("prof2-modal-title").textContent = "📖 " + ch.name + " — 서사";
                document.getElementById("prof2-modal-body").textContent = ch.profile2 || "아직 작성된 소설식 프로필이 없습니다.";
                document.getElementById("modal-backdrop").style.display = "block";
                document.getElementById("prof2-modal").style.display = "block";
              }
            })
          ])
        ]),

        el("div", { className: "id-card-top" }, [
          pWrap,
          el("div", { className: "id-info" }, [
            el("div", { className: "id-name", text: ch.name }),
            el("div", { className: "id-meta-row", text: "생년 나이: " + calcKoreanAge(ch.birth_year) }),
            el("div", { className: "id-meta-row", text: "직업: " + (ch.role || "미기재") }),
            el("div", { className: "id-meta-row", text: "키워드: " + (ch.keywords || "미기재") }),
            el("div", { className: "id-meta-row", text: "소지품: " + (ch.items || "미기재") })
          ])
        ]),
        el("div", { className: "id-bio", text: ch.bio || "등록된 세부 설정 및 사상이 없습니다." })
      ]));
    });

    // 2) 내 캐릭터 & 비밀 메모장 전용 뷰 렌더링
    if (c) {
      const photoWrap = document.getElementById("card-photo-wrap");
      photoWrap.textContent = "";
      if (c.photo) photoWrap.appendChild(el("img", { src: c.photo, className: "id-photo" }));
      else photoWrap.appendChild(el("div", { className: "id-photo", text: "사진\n미등록" }));

      document.getElementById("card-name").textContent = c.name;
      document.getElementById("card-age").textContent = "생년 나이: " + calcKoreanAge(c.birth_year);
      document.getElementById("card-role").textContent = "직업: " + (c.role || "미기재");
      document.getElementById("card-keywords").textContent = "키워드: " + (c.keywords || "미기재");
      document.getElementById("card-items").textContent = "소지품: " + (c.items || "미기재");
      document.getElementById("card-bio").textContent = c.bio || "등록된 세부 설정 및 사상이 없습니다.";
      document.getElementById("memo-header-title").textContent = c.name + "의 비밀 메모장";
    }


    const memoList = document.getElementById("memo-log-list");
    memoList.textContent = "";
    state.memos.forEach(m => {
      memoList.appendChild(el("div", { className: "log-item" }, [
        el("div", { className: "log-meta" }, [el("span", { className: "log-tag", text: "[" + m.tag + "]" }), el("span", { text: fmtDate(m.created_at) })]),
        el("div", { style: "font-size:13px; white-space:pre-line;", text: m.content })
      ]));
    });

        // 단체방 최상단 고정 + 최신 밀담방 정렬
    const groupRooms = state.rooms.filter(r => r.room_type !== "dm");
    const dmRooms = state.rooms.filter(r => r.room_type === "dm").slice().reverse();
    const visibleDms = state.dmExpanded ? dmRooms : dmRooms.slice(0, 10);
    const orderedRooms = [...groupRooms, ...visibleDms];

    // 모바일 채팅방 칩 렌더링
    const roomTabs = document.getElementById("chat-room-tabs");
    roomTabs.textContent = "";
    orderedRooms.forEach(r => {
      roomTabs.appendChild(el("button", {
        className: "room-chip" + (r.id === state.currentRoomId ? " active" : ""),
        text: (r.room_type === "dm" ? "🔒 " : "📢 ") + r.title,
        onclick: async () => { state.currentRoomId = r.id; await syncAllData(); }
      }));
    });
    if (dmRooms.length > 10) {
      roomTabs.appendChild(el("button", {
        className: "room-chip",
        style: "border-color:#fcd34d; color:#fcd34d;",
        text: state.dmExpanded ? "▲ 접기" : ("▼ 이전 밀담 +" + (dmRooms.length - 10) + "개"),
        onclick: () => { state.dmExpanded = !state.dmExpanded; renderAll(); }
      }));
    }
        // 채팅 탭 하단: 모바일/PC 공통 1:1 새 밀담 개설 버튼 목록
    const chatNewDmArea = document.getElementById("chat-new-dm-area");
    if (chatNewDmArea) {
      chatNewDmArea.textContent = "";
      const others = state.allChars.filter(ch => !c || ch.id !== c.id);
      if (others.length > 0) {
        chatNewDmArea.appendChild(el("div", { style: "font-size:11.5px; font-weight:700; color:#57524A; margin-bottom:6px;", text: "캐릭터를 선택하여 새 1:1 밀담 개설:" }));
        const chipWrap = el("div", { style: "display:flex; flex-wrap:wrap; gap:6px;" });
        others.forEach(ch => {
          chipWrap.appendChild(el("button", {
            className: "btn btn-dark",
            style: "padding:4px 9px; font-size:11.5px;",
            text: "+ " + ch.name,
            onclick: () => openDmModal(ch)
          }));
        });
        chatNewDmArea.appendChild(chipWrap);
      }
    }


    // PC 우측 고정 채팅 목록 (단체방 최상단 고정 + 밀담방 개설 세계관 일자 + 10개 초과 접기)
    const pcRoomList = document.getElementById("pc-chat-room-list");
    if (pcRoomList) {
      pcRoomList.textContent = "";
      orderedRooms.forEach(r => {
        const isAct = r.id === state.currentRoomId;
        const subTxt = r.room_type === "dm"
          ? ("개설일: " + (r.world_date || "1966년 기록"))
          : "단체 채널";
        pcRoomList.appendChild(el("div", {
          className: "pc-room-item" + (isAct ? " active" : ""),
          onclick: async () => { state.currentRoomId = r.id; switchView("chat"); await syncAllData(); }
        }, [
          el("div", { className: "pc-room-icon", text: r.room_type === "dm" ? "🔒" : "📢" }),
          el("div", { style: "flex:1; overflow:hidden;" }, [
            el("div", { style: "font-weight:700; font-size:13px; color:#f5ebd6; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;", text: r.title }),
            el("div", { style: "font-size:11px; color:#a8a29e;", text: subTxt })
          ])
        ]));
      });

      if (dmRooms.length > 10) {
        pcRoomList.appendChild(el("button", {
          className: "btn btn-dark",
          style: "width:100%; margin-bottom:8px; font-size:11.5px; color:#fcd34d;",
          text: state.dmExpanded ? "▲ 밀담방 목록 접기 (최신 10개만 보기)" : ("▼ 이전 밀담방 " + (dmRooms.length - 10) + "개 더보기"),
          onclick: () => { state.dmExpanded = !state.dmExpanded; renderAll(); }
        }));
      }

            // PC 사이드바 하단: 다른 캐릭터 클릭 시 장소·시간 배경 설정 모달 열기
      const others = state.allChars.filter(ch => !c || ch.id !== c.id);
      if (others.length > 0) {
        pcRoomList.appendChild(el("div", { style: "font-size:11px; color:#a8a29e; margin:10px 0 6px; padding-top:8px; border-top:1px dashed #3f2e26;", text: "동지 선택하여 새 1:1 밀담 시작" }));
        others.forEach(ch => {
          const icon = ch.photo
            ? el("img", { src: ch.photo, className: "pc-room-icon" })
            : el("div", { className: "pc-room-icon", text: ch.name.slice(0, 1) });
          pcRoomList.appendChild(el("div", {
            className: "pc-room-item",
            onclick: () => openDmModal(ch)
          }, [
            icon,
            el("div", { style: "flex:1; overflow:hidden;" }, [
              el("div", { style: "font-weight:700; font-size:13px; color:#fcd34d;", text: ch.name }),
              el("div", { style: "font-size:11px; color:#a8a29e;", text: (ch.role || "동지") + " · 1:1 대화 열기" })
            ])
          ]));
        });
      }
    }

    const curRoom = state.rooms.find(r => r.id === state.currentRoomId);
    document.getElementById("chat-room-title").textContent = curRoom ? ("현재 채널: " + curRoom.title) : "";
    const bgBox = document.getElementById("chat-room-bg");
    if (curRoom && (curRoom.scene_bg || curRoom.world_date)) {
      bgBox.style.display = "block";
      bgBox.textContent = "배경: " + (curRoom.scene_bg || "지정된 장소 없음") + (curRoom.world_date ? (" (" + curRoom.world_date + ")") : "");
    } else {
      bgBox.style.display = "none";
    }


    const msgBox = document.getElementById("chat-msg-box");
    const oldScroll=msgBox.scrollTop,nearBottom=msgBox.scrollHeight-msgBox.scrollTop-msgBox.clientHeight<60;
    const changedRoom=msgBox.dataset.roomId!==String(state.currentRoomId);
    msgBox.dataset.roomId=String(state.currentRoomId);msgBox.textContent = "";
    state.messages.forEach(m => {
      const isMine = c && m.sender_char_id === c.id;
      const avatar = m.sender_photo
        ? el("img", { src: m.sender_photo, className: "msg-avatar" })
        : el("div", { className: "msg-avatar", text: String(m.sender_name||"?").slice(0,1) });
      const body = el("div", { className: "msg-body" }, [
        el("div", { className: "msg-name", text: m.sender_name }),
        el("div", { className: "msg-bubble", text: m.content }),
        el("div", { className: "msg-time", text: fmtDate(m.created_at) }),
        contentEditButton("chat_messages",m)
      ]);
      msgBox.appendChild(el("div", { className: "msg-row" + (isMine ? " mine" : "") }, [avatar, body]));
    });
    msgBox.scrollTop=(nearBottom||changedRoom)?msgBox.scrollHeight:oldScroll;

    // 원고 게시판 렌더링
    document.getElementById("ms-penname-preview").textContent = "게시 필명 (" + (c ? c.name : "미선택") + "): " + (c && c.pen_name ? c.pen_name : "무명 동지");
    const msList = document.getElementById("ms-list");
    msList.textContent = "";
    if (state.manuscripts.length === 0) {
      msList.appendChild(el("div", { style: "color:#a8a29e; font-size:12.5px;", text: "아직 게재된 원고가 없습니다." }));
    } else {
      state.manuscripts.forEach(ms => {
        msList.appendChild(el("div", { className: "log-item" }, [
          el("div", { className: "log-meta" }, [
            el("strong", { style: "color:#fcd34d;", text: ms.title }),
            el("span", { text: "필명: " + ms.pen_name + " · " + fmtDate(ms.created_at) })
          ]),
          el("div", { style: "font-size:13px; white-space:pre-line; margin-top:4px;", text: ms.content })
        ]));
      });
    }

    // 공지사항 & 알림함 렌더링
    document.getElementById("btn-toggle-notice-form").style.display = state.isAdmin ? "inline-block" : "none";
    const noticeList = document.getElementById("notice-list");
    noticeList.textContent = "";
    state.notices.forEach(nt => {
      noticeList.appendChild(el("div", { className: "log-item" }, [
        el("div", { className: "log-meta" }, [el("strong", { style: "color:#fcd34d;", text: nt.title }), el("span", { text: fmtDate(nt.created_at) })]),
        el("div", { style: "font-size:13px; white-space:pre-line;", text: nt.content }),
        contentEditButton("notices",nt)
      ]));
    });

        // 도착한 비밀 밀서함 렌더링 (최초 개봉 시 확률적 먹줄 검열 후 영구 고정)
    const letterList = document.getElementById("secret-letter-list");
    if (letterList) {
      letterList.textContent = "";
      if (state.letters.length === 0) {
        letterList.appendChild(el("div", { style: "color:#57524A; font-size:12.5px;", text: "도착한 비밀 밀서가 없습니다." }));
      } else {
        state.letters.forEach(lt => {
          const itemBox = el("div", { className: "log-item", style: lt.is_opened ? "opacity:0.85;" : "border-width:2px;" }, [
            el("div", { className: "log-meta" }, [
              el("strong", { style: "color:#8C1D18;", text: "발신: " + lt.sender_name + " → 수신: " + lt.receiver_name }),
              el("span", { text: fmtDate(lt.deliver_at) + " 도착" })
            ])
          ]);
          if (!lt.is_opened) {
            itemBox.appendChild(el("button", {
              className: "btn btn-red", style: "width:100%; margin-top:4px;", text: "밀서 봉인 해제 및 열람",
              onclick: async () => {
                const censored = censorTextOnce(lt.original_content);
                try{await write('secret_letters','PATCH',{is_opened:true,censored_content:censored},'id=eq.'+lt.id);}catch(err){alert(err.message);return;}
                await syncAllData();
              }
            }));
          } else {
            itemBox.appendChild(el("div", {
              style: "font-size:13px; white-space:pre-line; margin-top:6px; line-height:1.65; background:#FFFFFF; padding:8px; border:1px dashed #8C1D18;",
              text: lt.censored_content || lt.original_content
            }));
          }
          letterList.appendChild(itemBox);
        });
      }
    }

    const unread = state.notifications.filter(n => !n.is_read).length + state.letters.filter(lt => !lt.is_opened).length;
    const topBadge = document.getElementById("top-noti-badge");
    topBadge.textContent = unread;
    topBadge.style.display = unread > 0 ? "inline-block" : "none";


        const notiList = document.getElementById("noti-list");
    notiList.textContent = "";
    if (state.notifications.length === 0) {
      notiList.appendChild(el("div", { style: "color:#a8a29e; font-size:12.5px;", text: "수신된 알림이 없습니다." }));
    } else {
      state.notifications.forEach(n => {
        const left = el("span");
        if (!n.is_read) left.appendChild(el("span", { className: "unread-dot" }));
        left.appendChild(el("strong", { style: "color:#fca5a5;", text: n.char_name }));
        left.appendChild(document.createTextNode(" · "));
        left.appendChild(el("span", { className: "log-tag", text: n.tag }));

        const hasLink = n.target_view === "chat" || n.target_view === "manuscript";
        if (hasLink) {
          left.appendChild(el("span", { style: "margin-left:6px; font-size:10.5px; color:#fcd34d;", text: "[클릭하여 이동 →]" }));
        }

        notiList.appendChild(el("div", {
          className: "log-item",
          style: (n.is_read ? "opacity:0.75;" : "border-color:#991b1b;") + (hasLink ? "cursor:pointer;" : ""),
          onclick: async () => {
            if (!hasLink) return;
            await sb.from("notifications").update({ is_read: true }).eq("id", n.id);
            if (n.target_view === "chat" && n.target_id) state.currentRoomId = n.target_id;
            switchView(n.target_view);
            await syncAllData();
          }
        }, [
          el("div", { className: "log-meta" }, [left, el("span", { text: fmtDate(n.created_at) })]),
          el("div", { style: "font-size:12.5px;", text: n.content })
        ]));
      });
    }
    renderFloatingHud();
  }

 //PT11
   async function toggleWork(c) {
    if (!c.work_active && c.ink <= 0) await updateCharField(c, { last_banner: "잉크가 0%입니다. 조달하거나 리본뒤집기를 하세요." });
    else {
      const next = !c.work_active;
      await updateCharField(c, { work_active: next, flipped_in_session: false, last_banner: next ? "원고 작업 세션 시작!" : "작업 세션 종료. 잠복 모드로 전환." });
    }
  }
  async function flipRibbon(c) {
    if (c.ink > 0 || c.flipped_in_session) await updateCharField(c, { last_banner: "리본뒤집기는 잉크 0%일 때 세션당 1회만 가능합니다." });
    else await updateCharField(c, { ink: 15, flipped_in_session: true, last_banner: "리본을 뒤집어 +15% 임시 확보" });
  }
  async function useCamo(c) {
    if (c.tickets <= 0) await updateCharField(c, { last_banner: "조달 티켓(1장)이 없습니다." });
    else if (Number(c.risk_mult) <= 0.5) await updateCharField(c, { last_banner: "이미 잠복위장 상태입니다." });
    else await updateCharField(c, { tickets: c.tickets - 1, risk_mult: 0.5, last_banner: "[잠복위장 완료] 난입 확률 12.5%로 감소" });
  }
  async function doSupply(c, route) {
    const info = SUPPLY_ROUTES[route]; const now = Date.now();
    if (c.tickets <= 0) return updateCharField(c, { last_banner: "조달 티켓이 없습니다." });
    if (now - Number(c.last_supply_at || 0) < SUPPLY_COOLDOWN_MS) return updateCharField(c, { last_banner: "조달 쿨타임 중입니다." });
    if (Math.random() < info.rate) {
      const gain = Math.floor(Math.random() * (info.max - info.min + 1)) + info.min;
      await updateCharField(c, { tickets: c.tickets - 1, last_supply_at: now, ink: Math.min(100, c.ink + gain), risk_mult: 1.0, intrusion_shield: route === "외교" ? true : c.intrusion_shield, last_banner: "[" + route + " 성공 +" + gain + "%] " + info.ok });
    } else {
      const nextMult = Math.min(3.2, Number((Number(c.risk_mult) * 1.8).toFixed(2)));
      await updateCharField(c, { tickets: c.tickets - 1, last_supply_at: now, risk_mult: nextMult, last_banner: "[" + route + " 실패] " + info.fail + " (난입 배수 x" + nextMult + ")" });
    }
  }

  async function recordActivity(c, count) {
    if (!c) return;
    if (c.work_active) {
      if (Math.random() < getChance(c)) {
        let msg = ""; let patch = {};
        if (c.intrusion_shield) { patch.intrusion_shield = false; msg = "[외교 역정보 발동] 서방 조력자가 흘린 가짜 정보 덕분에 KGB 검문망을 무사히 따돌렸다."; }
        else if (Math.random() < 0.3) {
          if (Math.random() < 0.5) {
            if (c.tickets > 0) { patch.tickets = c.tickets - 1; msg = "[KGB 불시 검문] 접선 암호표를 급히 파기했다. (조달 티켓 -1장 몰수)"; }
            else { patch.ink = Math.max(0, c.ink - 18); msg = "[KGB 불시 검문 -18%] 몰수될 보급표 대신 먹지 뭉치를 난로에 태웠다."; }
          } else {
            const heavyDrop = Math.floor(Math.random() * 11) + 20;
            patch.ink = Math.max(0, c.ink - heavyDrop);
            msg = "[KGB 급습 경보 -" + heavyDrop + "%] 발자국 소리에 먹지와 인쇄 원고를 아궁이에 급히 태웠다.";
          }
        } else {
          const drop = Math.floor(Math.random() * 11) + 6;
          patch.ink = Math.max(0, c.ink - drop);
          msg = "[작업 난입: 잉크 -" + drop + "%] " + SYNC_EVENTS[Math.floor(Math.random() * SYNC_EVENTS.length)];
        }
        patch.last_banner = msg;
        await updateCharField(c, patch);
        await pushLogAndNotify(c, "난입/잉크소실", msg);
      } else {
        await updateCharField(c, { last_banner: "타자기 소리가 방 안을 채운다. 외부 이상 징후 없음." });
      }
    } else {
      const prevSteps = Math.floor(c.async_count / ASYNC_INTERVAL);
      const nextCount = c.async_count + count;
      const earned = Math.floor(nextCount / ASYNC_INTERVAL) - prevSteps;
      if (earned > 0) {
        let gainedTickets = 0;
        for (let i = 0; i < earned; i++) { if (Math.random() < TICKET_CHANCE) gainedTickets += 1; }
        const finalMsg = ASYNC_HOOKS[Math.floor(Math.random() * ASYNC_HOOKS.length)] + (gainedTickets > 0 ? " [조달 티켓 +" + gainedTickets + "!]" : "");
        await updateCharField(c, { async_count: nextCount, tickets: c.tickets + gainedTickets, last_banner: finalMsg });
        await pushLogAndNotify(c, "떡밥/티켓", finalMsg);
      } else {
        await updateCharField(c, { async_count: nextCount, last_banner: "[+" + count + "회 활동 반영] 다음 떡밥까지 " + (ASYNC_INTERVAL - (nextCount % ASYNC_INTERVAL)) + "회 남음." });
      }
    }
  }

  function switchView(viewName) {
    document.querySelectorAll(".view-page").forEach(p => p.classList.remove("active"));
    document.getElementById("view-" + viewName).classList.add("active");
    document.querySelectorAll(".drawer-item").forEach(b => b.classList.toggle("active", b.dataset.view === viewName));
    setDrawer(false);
    if (viewName === "noti" && state.user) sb.from("notifications").update({ is_read: true }).eq("user_id", state.user.id).then(() => syncAllData());
  }

  function setDrawer(open) {
    document.getElementById("side-drawer").classList.toggle("open", open);
    document.getElementById("drawer-backdrop").style.display = open ? "block" : "none";
  }

  function formatLoginId(raw) {
    const clean = raw.trim().toLowerCase();
    return clean.includes("@") ? clean : clean + "@samizdat.local";
  }

  function bindEvents() {
    document.getElementById("btn-login").onclick = async () => {
      requestPushPermission();
      const { data, error } = await sb.auth.signInWithPassword({ email: formatLoginId(document.getElementById("auth-email").value), password: document.getElementById("auth-pw").value });
      if (error) return alert("로그인 실패: " + error.message);
      state.user = data.user;
      document.getElementById("view-auth").style.display = "none";
      document.getElementById("app-shell").style.display = "block";
      await syncAllData();
    };
        document.getElementById("btn-signup").onclick = async () => {
          requestPushPermission();
      const { data, error } = await sb.auth.signUp({ email: formatLoginId(document.getElementById("auth-email").value), password: document.getElementById("auth-pw").value });
      if (error) return alert("가입 실패: " + error.message);
      if (data && data.user && data.access_token) {
        state.user = data.user;
        document.getElementById("view-auth").style.display = "none";
        document.getElementById("app-shell").style.display = "block";
        showToast("[동지 등록 완료]", "캐릭터 기본 양식과 필명을 등록하세요.");
        await syncAllData();
      } else alert("가입 완료! 로그인 버튼을 눌러 접속하세요.");
    };

    document.getElementById("btn-logout").onclick = () => sb.auth.signOut();
    document.getElementById("btn-open-drawer").onclick = () => setDrawer(true);
    document.getElementById("btn-close-drawer").onclick = () => setDrawer(false);
    document.getElementById("drawer-backdrop").onclick = () => setDrawer(false);
        document.getElementById("btn-open-noti").onclick = () => {
      requestPushPermission();
      switchView("noti");
    };


    document.getElementById("btn-view-prof2").onclick = () => {
      const c = getCurChar(); if (!c) return;
      document.getElementById("prof2-modal-title").textContent = "📖 " + c.name + " — 서사";
      document.getElementById("prof2-modal-body").textContent = c.profile2 || "아직 작성된 소설식 프로필이 없습니다.";
      document.getElementById("modal-backdrop").style.display = "block";
      document.getElementById("prof2-modal").style.display = "block";
    };
    const closeProf2 = () => { document.getElementById("modal-backdrop").style.display = "none"; document.getElementById("prof2-modal").style.display = "none"; };
    document.getElementById("btn-close-prof2").onclick = closeProf2;
    document.getElementById("modal-backdrop").onclick = () => {
      closeProf2();
      ['dm-create-modal','letter-create-modal'].forEach(id=>document.getElementById(id).style.display='none');
    };

    document.getElementById("btn-start-create-char").onclick = () => openCharForm("create");
    document.querySelectorAll(".drawer-item").forEach(btn => {
      btn.onclick = () => { if (btn.dataset.view === "profile") openCharForm("edit"); else switchView(btn.dataset.view); };
    });
    document.getElementById("charSwitcher").onchange = async (e) => { state.currentCharId = e.target.value; await syncAllData(); };

    document.getElementById("btn-add-memo").onclick = async () => {
      const c = getCurChar(); const inp = document.getElementById("memo-comment-input"); const txt = inp.value.trim();
      if (!c || !txt) return;
      await pushLogAndNotify(c,"직접 메모",txt);if(inp.value.trim()===txt)inp.value="";
    };

    document.getElementById("prof-photo-input").onchange = (e) => {
      const file = e.target.files[0]; if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement("canvas"); const scale = Math.min(1, 280 / img.width);
          canvas.width = img.width * scale; canvas.height = img.height * scale;
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          state.tempPhoto = canvas.toDataURL("image/jpeg", 0.8);
          showToast("[사진 준비됨]", "저장 버튼을 누르면 반영됩니다.");
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    };
    document.getElementById("btn-clear-photo").onclick = () => { state.tempPhoto = ""; showToast("[사진 제거됨]", "저장 버튼을 누르면 반영됩니다."); };

    document.getElementById("btn-save-prof").onclick = async () => {
      if(!await ensureValidSession())return;
      const penName = document.getElementById("prof-penname").value.trim();
      const name = document.getElementById("prof-name").value.trim();
      const bio = document.getElementById("prof-bio").value.trim();
      if (!penName) return alert("이 캐릭터의 지하 출판 필명을 입력하세요.");
      if (!name) return alert("이름 / 암호명을 입력하세요.");
      if (!bio) return alert("기타 설정(사상 포함)을 반드시 작성하세요.");
      const birthRaw = document.getElementById("prof-birth-year").value.trim();
      const payload = {
        pen_name: penName, name: name, birth_year: birthRaw ? parseInt(birthRaw, 10) : null, role: document.getElementById("prof-role").value.trim(),
        keywords: document.getElementById("prof-keywords").value.trim(), items: document.getElementById("prof-items").value.trim(),
        bio: bio, profile2: document.getElementById("prof-profile2").value.trim(), photo: state.tempPhoto
      };
      if (state.formMode === "create") {
        payload.user_id = state.user.id;
        const { data: created, error } = await sb.from("characters").insert(payload).select().single();
        if (error) return alert("등록 오류: " + error.message);
        state.currentCharId = created.id;
        await sb.from("secret_memos").insert({ character_id: created.id, user_id: state.user.id, tag: "시스템", content: created.name + " 동지의 비밀 메모장이 개설되었습니다." });
      } else {
        const c = getCurChar(); if (!c) return;
        await write('characters','PATCH',payload,'id=eq.'+c.id);
      }
      await syncAllData(); switchView("main");
    };

document.getElementById("btn-delete-char").onclick = async () => {
const c = getCurChar(); if (!c) return;
if (!confirm("정말로 [" + c.name + "] 캐릭터와 모든 비밀 메모를 영구 삭제하시겠습니까?")) return;
await write('characters','DELETE',undefined,'id=eq.'+c.id);
state.currentCharId = null;
showToast("[캐릭터 삭제 완료]", c.name + " 기록이 말소되었습니다.");
await syncAllData(); switchView("main");
};

    let pendingDmTarget = null;
    window.openDmModal = (targetChar) => {
      const c = getCurChar();
      if (!c || !targetChar) return alert("대화할 상대 캐릭터를 선택하세요.");
      pendingDmTarget = targetChar;
      document.getElementById("dm-modal-title").textContent = "🔒 " + c.name + " ↔ " + targetChar.name;
      document.getElementById("dm-scene-input").value = "";
      document.getElementById("modal-backdrop").style.display = "block";
      document.getElementById("dm-create-modal").style.display = "block";
    };

    const closeDmModal = () => {
      document.getElementById("modal-backdrop").style.display = "none";
      document.getElementById("dm-create-modal").style.display = "none";
      pendingDmTarget = null;
    };
    document.getElementById("btn-close-dm-modal").onclick = closeDmModal;

   // document.getElementById("btn-create-dm").onclick = () => {
    //  const targetId = document.getElementById("dm-target-select").value;
    //  const target = state.allChars.find(ch => ch.id === targetId);
    //  openDmModal(target);
   // };

    document.getElementById("btn-confirm-dm").onclick = async () => {
      const c = getCurChar();
      if (!c || !pendingDmTarget) return;
      const sceneBg = document.getElementById("dm-scene-input").value.trim();
      const title = c.name + " ↔ " + pendingDmTarget.name + " 밀담";
      const { data: room, error: roomError } = await sb.from("chat_rooms").insert({
        room_type: "dm", title: title, char1_id: c.id, char2_id: pendingDmTarget.id,
        world_date: getWorldDateKST(), scene_bg: sceneBg
      }).select().single();
      if(roomError)throw new Error(roomError.message);
      closeDmModal();
      if (room) { state.currentRoomId = room.id; switchView("chat"); await syncAllData(); }
    };


    document.getElementById("btn-send-chat").onclick=async()=>{
      const c=getCurChar(),inp=document.getElementById('chat-msg-input'),txt=inp.value.trim();
      if(!txt)return;
      const room=state.rooms.find(r=>String(r.id)===String(state.currentRoomId));
      if(!c||!room)throw new Error('캐릭터와 채팅방을 선택하세요.');
      const sent=await write('chat_messages','POST',{room_id:room.id,sender_char_id:c.id,sender_name:c.name,sender_photo:c.photo||'',content:txt});
      if(inp.value.trim()===txt)inp.value='';
      try{await rpc('sd_notify_chat',{p_message:sent[0].id});}catch(err){showToast('[알림 전송 실패]','채팅은 저장되었습니다. '+err.message);}
      await afterPost(c,null);
    };

// 원고 게시판 작성 (필명 자동 표기 + 전체 알림함 발송 + 활동 1회 자동 연동)
document.getElementById("btn-toggle-ms-form").onclick = () => {
const box = document.getElementById("ms-write-box");
box.style.display = box.style.display === "none" ? "block" : "none";
};
    document.getElementById('btn-submit-ms').onclick=async()=>{
      const sess=await ensureValidSession();if(!sess)return;
      const c=getCurChar();if(!c)throw new Error('캐릭터를 선택하세요.');
      const titleEl=document.getElementById('ms-title-input'),bodyEl=document.getElementById('ms-content-input');
      const title=titleEl.value.trim(),content=bodyEl.value.trim(),issueId=document.getElementById('ms-issue').value;
      if(!title||!content||!issueId)throw new Error('월호·제목·내용을 입력하세요.');
      await write('manuscripts','POST',{user_id:sess.user.id,character_id:c.id,pen_name:c.pen_name||'무명 동지',title,content,issue_id:issueId});
      if(titleEl.value.trim()===title)titleEl.value='';if(bodyEl.value.trim()===content)bodyEl.value='';
      if(!titleEl.value&&!bodyEl.value)document.getElementById('ms-write-box').style.display='none';
      await afterPost(c,[c.pen_name||'무명 동지','새 원고 게재','「'+title+'」 원고가 배포되었습니다.','manuscript','']);
    };

    document.getElementById("btn-toggle-notice-form").onclick = () => {
      const box = document.getElementById("notice-write-box");
      box.style.display = box.style.display === "none" ? "block" : "none";
    };

    document.getElementById("btn-submit-notice").onclick = async () => {
      const title = document.getElementById("notice-title-input").value.trim();
      const content = document.getElementById("notice-content-input").value.trim();
      if (!title || !content) return alert("제목과 내용을 입력하세요.");
      if(!state.isAdmin)throw new Error('운영진만 공지를 게시할 수 있습니다.');
      await write('notices','POST',{author_id:state.user.id,title,content});
      document.getElementById("notice-title-input").value = "";
      document.getElementById("notice-content-input").value = "";
      document.getElementById("notice-write-box").style.display = "none";
      await syncAllData();
    };
    let pendingLetterTarget = null;
    window.openLetterModal = (targetChar) => {
      const c = getCurChar();
      if (!c) return alert("먼저 내 캐릭터를 선택하세요.");
      pendingLetterTarget = targetChar;
      document.getElementById("letter-modal-title").textContent = "✉️ " + c.name + " → " + targetChar.name + " 밀서";
      document.getElementById("letter-content-input").value = "";
      document.getElementById("modal-backdrop").style.display = "block";
      document.getElementById("letter-create-modal").style.display = "block";
    };

    const closeLetterModal = () => {
      document.getElementById("modal-backdrop").style.display = "none";
      document.getElementById("letter-create-modal").style.display = "none";
      pendingLetterTarget = null;
    };
    document.getElementById("btn-close-letter-modal").onclick = closeLetterModal;

    document.getElementById("btn-confirm-letter").onclick = async () => {
      const c = getCurChar();
      const content = document.getElementById("letter-content-input").value.trim();
      if (!c || !pendingLetterTarget || !content) return alert("밀서 내용을 입력하세요.");

      // 5시간 ~ 10시간 사이 랜덤 지연 시각 계산
      const delayHours = 5 + Math.random() * 5;
      const deliverAt = new Date(Date.now() + delayHours * 3600000).toISOString();

      const { error } = await sb.from("secret_letters").insert({
        sender_user_id: state.user.id, sender_char_id: c.id, sender_name: c.name,
        receiver_user_id: pendingLetterTarget.user_id, receiver_char_id: pendingLetterTarget.id, receiver_name: pendingLetterTarget.name,
        original_content: content, deliver_at: deliverAt
      });
      if (error) return alert("밀서 발송 오류: " + error.message);

      // 발송 캐릭터 KGB 난입 확률 +10% 증가 (BASE 0.25 기준 risk_mult +0.4)
      const nextMult = Math.min(3.2, Number((Number(c.risk_mult || 1) + 0.4).toFixed(2)));
      await updateCharField(c, { risk_mult: nextMult, last_banner: "[밀서 발송 완료] KGB 감시망 난입 확률이 +10% 상승했다." });
      await pushLogAndNotify(c, "밀서 발송", pendingLetterTarget.name + "에게 원고 틈에 밀서를 끼워 보냈다. (약 " + delayHours.toFixed(1) + "시간 뒤 도착 예정 / 난입 확률 +10% 증가)");

      closeLetterModal();
      await syncAllData();
    };

    document.getElementById("btn-read-all").onclick = async () => {
      if (!state.user) return;
      await sb.from("notifications").update({ is_read: true }).eq("user_id", state.user.id);
      await syncAllData();
    };
  }

    function censorTextOnce(rawText) {
    return rawText.split(/(\s+)/).map(token => {
      if (!token.trim()) return token;
      if (Math.random() < 0.28) return "█".repeat(Math.max(2, token.length));
      return token;
    }).join("");
  }

  async function requestPushPermission() {
    if ("Notification" in window && Notification.permission === "default") {
      try { await Notification.requestPermission(); } catch (_) {}
    }
  }

  function triggerDeviceAlert(title, body, unreadCount) {
    if ("setAppBadge" in navigator) {
      if (unreadCount > 0) navigator.setAppBadge(unreadCount).catch(() => {});
      else navigator.clearAppBadge().catch(() => {});
    }
    if ("Notification" in window && Notification.permission === "granted") {
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.ready.then(reg => {
          return reg.showNotification(title, { body: body, icon: "icon-192.png", badge: "icon-192.png" });
        }).catch(console.warn);
      } else {
        try{new Notification(title, { body: body, icon: "icon-192.png" });}catch(err){console.warn(err);}
      }
    }
  }

      function injectPosterTheme() {
    const posterCss = [
      ":root { --bg-main:#EDE8DC; --bg-card:#F6F3EB; --bg-input:#FFFFFF; --border-red:#8C1D18; --border-sub:#C4BBAE; --accent-gold:#8C1D18; --text-main:#181818; --text-sub:#57524A; }",
      "body { background:var(--bg-main) !important; color:var(--text-main) !important; }",
      ".top-bar { background:#181818 !important; border-bottom:3px solid #8C1D18 !important; }",
      ".icon-btn, .world-date-main { color:#EDE8DC !important; } .world-date-sub { color:#D9534F !important; }",
      "#side-drawer { background:#181818 !important; color:#EDE8DC !important; border-right:3px solid #8C1D18 !important; }",
      ".drawer-item { background:#242424 !important; border-color:#3D3D3D !important; color:#EDE8DC !important; }",
      ".drawer-item.active { background:#8C1D18 !important; border-color:#EDE8DC !important; color:#FFFFFF !important; }",
      ".id-card { background:#F6F3EB !important; border:2px solid #181818 !important; box-shadow:4px 4px 0px #8C1D18 !important; }",
      ".id-stamp { color:#8C1D18 !important; font-weight:900 !important; }",
      ".id-name { color:#181818 !important; border-bottom:1.5px solid #8C1D18; display:inline-block; padding-bottom:1px; }",
      ".id-meta-row { color:#2E2B26 !important; } .id-bio { color:#3D3932 !important; border-top-color:#B8AFA2 !important; }",
      ".card { background:#F6F3EB !important; border:1.5px solid #181818 !important; box-shadow:3px 3px 0px #181818 !important; }",
      ".card-red { border-color:#8C1D18 !important; box-shadow:3px 3px 0px #8C1D18 !important; }",
      ".card-title { color:#8C1D18 !important; border-bottom:1.5px solid #181818 !important; }",
      ".btn-red { background:#8C1D18 !important; color:#EDE8DC !important; border:1.5px solid #181818 !important; }",
      ".btn-gold { background:#181818 !important; color:#EDE8DC !important; border:1.5px solid #181818 !important; }",
      ".btn-dark { background:#DCD5C7 !important; color:#181818 !important; border:1.5px solid #181818 !important; }",
      "input, textarea, select { background:#FFFFFF !important; color:#181818 !important; border:1.5px solid #181818 !important; }",
      ".log-item { background:#EDE8DC !important; border:1px solid #8C1D18 !important; color:#181818 !important; }",
      ".log-tag { color:#8C1D18 !important; }",
      ".chat-box { background:#E3DDD0 !important; border:1.5px solid #181818 !important; }",
      ".msg-name { color:#57524A !important; } .msg-row.mine .msg-name { color:#8C1D18 !important; font-weight:700 !important; }",
      ".msg-bubble { background:#FFFFFF !important; color:#181818 !important; border:1.5px solid #181818 !important; }",
      ".msg-row.mine .msg-bubble { background:#8C1D18 !important; color:#EDE8DC !important; border:1.5px solid #181818 !important; }",
      "#floating-hud { background:#181818 !important; color:#EDE8DC !important; border:2px solid #8C1D18 !important; }",
      ".hud-banner { background:#262626 !important; color:#EDE8DC !important; border-left:3px solid #8C1D18 !important; }",
      "#pc-chat-sidebar { background:#E5DFD2 !important; border-left:2px solid #181818 !important; }",
      ".pc-room-item { background:#F6F3EB !important; border:1.5px solid #181818 !important; color:#181818 !important; }",
      ".pc-room-item.active { background:#8C1D18 !important; color:#EDE8DC !important; }",
      "[style*='#fcd34d'], [style*='252, 211, 77'], #total-char-count, #chat-room-title, .log-meta strong, .pc-room-item div { color:#181818 !important; }",
      "#side-drawer [style*='#fcd34d'], #side-drawer [style*='252, 211, 77'], #floating-hud [style*='#fcd34d'], #floating-hud [style*='252, 211, 77'] { color:#EDE8DC !important; }",
      ".btn-gold, .btn-red, .room-chip.active, .pc-room-item.active, .pc-room-item.active div, .pc-room-item.active [style*='252, 211, 77'] { color:#EDE8DC !important; }"
    ].join("\n");
    document.head.appendChild(el("style", { text: posterCss }));
  }


  // Monthly publishing module. SQL: 01_install.sql.
  let pub={issues:[],notes:[],readers:[],readerLetters:[],replies:[],error:null};
  let lastUnread=-1;
  let issueFilter='all',shelfFilter='',letterFilter='all';
  const issueOrders=new Map();
  let modalBusy=false;
  const $=id=>document.getElementById(id);
  const same=(a,b)=>String(a)===String(b);
  function issueLabel(i){return `${i.issue_year}년 ${i.issue_month}월호 · ${i.title}`;}
  function issueFor(m){return pub.issues.find(i=>i.id===m.issue_id);}
  function editorialOpen(i){return !!i&&i.status==='draft'&&Date.now()>Date.parse(i.submission_deadline)&&Date.now()<=Date.parse(i.edit_deadline);}
  function issuePhase(i){return i.status==='published'?'발행 완료':Date.now()<=Date.parse(i.submission_deadline)?'원고 접수':editorialOpen(i)?'편집 기간':'발행 대기';}
  function when(v){return new Date(v).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',hour12:false})+' KST';}
  function textBlock(text){return el('div',{text:text||'',style:'white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.75;margin:8px 0;'});}
  function button(text,action,style='btn btn-dark'){
    const b=el('button',{className:style,text});
    let busy=false;
    b.onclick=async()=>{if(busy)return;busy=true;b.disabled=true;try{await action();}catch(err){console.error(err);alert(err.message);}finally{busy=false;b.disabled=false;}};
    return b;
  }
  function card(title,children=[]){return el('div',{className:'card'},[el('h3',{text:title,style:'font-size:15px;margin-bottom:8px;'}),...children]);}
  function selectNode(options,value=''){
    const node=el('select');options.forEach(([v,t])=>node.appendChild(el('option',{value:v,text:t,selected:same(v,value)})));return node;
  }
  function field(label,value='',type='text'){
    const n=type==='textarea'?el('textarea',{value,style:'min-height:110px;'}):el('input',{type,value});
    return {node:el('div',null,[el('label',{className:'field-lbl',text:label}),n]),input:n};
  }
  function selectField(label,node){return el('div',null,[el('label',{className:'field-lbl',text:label}),node]);}
  function openDialog(title,children,save,saveLabel='저장'){
    if(modalBusy)return;
    const d=$('sd-dialog');if(d.open)d.close();d.textContent='';
    const error=el('p',{style:'color:#991b1b;white-space:pre-wrap;',role:'alert'});
    const cancel=button('닫기',()=>d.close());
    const buttons=el('div',{className:'btn-row'},[cancel]);
    if(save)buttons.prepend(button(saveLabel,async()=>{
      modalBusy=true;cancel.disabled=true;error.textContent='';
      try{await save();d.close();await syncAllData();}catch(err){error.textContent=err.message;}
      finally{modalBusy=false;cancel.disabled=false;}
    },'btn btn-red'));
    d.append(el('h2',{text:title,style:'font-size:18px;margin-bottom:12px;'}),...children,error,buttons);
    d.showModal();
  }
  async function afterPost(c,args){
    await syncAllData();if(args)await notifyEveryone(...args);
    if(c)try{await recordActivity(c,1);}catch(err){showToast('[활동 반영 실패]','본문은 저장되었습니다. '+err.message);}
    await syncAllData();
  }
  function ownContent(table,row){
    if(!state.user)return false;
    if(table==='chat_messages')return state.myChars.some(c=>same(c.id,row.sender_char_id));
    if(table==='manuscripts')return row.user_id===state.user.id;
    if(table==='notices'||table==='sd_reader_letters')return state.isAdmin;
    return row.user_id===state.user.id;
  }
  function contentEditButton(table,row){
    if(!ownContent(table,row))return null;
    return button('수정',()=>{
      const title=('title' in row)?field('제목',row.title):null;
      const content=field('내용',row.content,'textarea');
      openDialog('게시 내용 수정',[...(title?[title.node]:[]),content.node,textBlock('수정으로 활동 횟수가 추가되거나 전체 알림이 다시 발송되지 않습니다.')],async()=>{
        if(!await ensureValidSession())throw new Error('다시 로그인해 주세요.');
        if(!ownContent(table,row))throw new Error('수정 권한이 없습니다.');
        const body={content:content.input.value.trim()};if(title)body.title=title.input.value.trim();
        if(!body.content||(title&&!body.title))throw new Error('제목과 내용을 확인하세요.');
        await write(table,'PATCH',body,'id=eq.'+row.id);
      });
    });
  }
  function noteView(notes,interactiveMs=null){
    const root=el('div');
    const top=notes.filter(n=>!n.parent_id);
    const show=n=>{
      const box=el('div',{style:'border-left:2px solid #8C1D18;padding:6px 10px;margin:6px 0;background:#ede8dc;'},[
        el('div',{text:`${n.pen_name} · ${{question:'질문',opinion:'이견',suggestion:'제안',answer:'저자 답변'}[n.note_type]||n.note_type}`,style:'font-size:12px;'}),textBlock(n.content)
      ]);
      if(interactiveMs&&editorialOpen(issueFor(interactiveMs))){
        const edit=contentEditButton('sd_editorial_notes',n);if(edit)box.append(edit);
        if(!n.parent_id&&interactiveMs.user_id===state.user?.id)box.append(button('저자 답변',()=>noteForm(interactiveMs,n)));
      }
      return box;
    };
    top.forEach(n=>{const box=show(n);notes.filter(a=>a.parent_id===n.id).forEach(a=>{const sub=show(a);sub.style.marginLeft='16px';box.append(sub);});root.append(box);});
    if(!notes.length)root.append(textBlock('수록된 편집 쪽지가 없습니다.'));
    return root;
  }
  function noteForm(m,parent=null){
    const c=getCurChar();if(!c)throw new Error('캐릭터를 선택하세요.');
    const type=selectNode([['question','질문'],['opinion','이견'],['suggestion','제안']]);
    const body=field(parent?'저자 답변':'편집 쪽지','','textarea');
    openDialog(parent?'저자 답변':'편집 쪽지 작성',[
      textBlock('이 쪽지와 저자 답변은 다른 참여자가 읽을 수 있으며, 발행본에도 함께 수록됩니다.'),
      ...(!parent?[selectField('종류',type)]:[]),body.node
    ],async()=>{
      if(!body.input.value.trim())throw new Error('내용을 입력하세요.');
      await write('sd_editorial_notes','POST',{manuscript_id:m.id,user_id:state.user.id,character_id:c.id,pen_name:c.pen_name||c.name,note_type:parent?'answer':type.value,parent_id:parent?.id||null,content:body.input.value.trim()});
    });
  }
  function responseForm(m){
    const list=state.manuscripts.filter(x=>x.user_id===state.user.id&&x.issue_id===m.issue_id&&x.id!==m.id);
    if(!list.length)throw new Error('같은 호에 먼저 제출한 본인 원고가 필요합니다. 새 원고 제출이 아니라 기존 원고를 연결하는 기능입니다.');
    const pick=selectNode(list.map(x=>[x.id,x.title]));
    openDialog('응답 원고 연결',[textBlock('선택한 원고가 「'+m.title+'」에 대한 응답이 됩니다. 원고는 목차에 한 번만 수록됩니다.'),selectField('응답으로 연결할 내 원고',pick)],async()=>{
      await write('manuscripts','PATCH',{response_to:m.id},'id=eq.'+pick.value);
    });
  }
  function assignForm(m){
    const options=[['','미배정'],...pub.issues.filter(i=>i.status==='draft').map(i=>[i.id,issueLabel(i)])];
    const pick=selectNode(options,m.issue_id||'');
    const author=selectNode([['','캐릭터 미지정'],...state.allChars.filter(c=>c.user_id===m.user_id).map(c=>[c.id,c.name])],m.character_id||'');
    openDialog('기존 원고 월호 배정',[textBlock('쪽지나 응답 원고가 연결된 글은 다른 호로 옮길 수 없습니다. 기존 작성 날짜로 월호를 자동 추정하지 않습니다.'),selectField('대상 월호',pick),selectField('원고 작성 캐릭터 — 해당 계정 소유 캐릭터만',author)],async()=>{
      await write('manuscripts','PATCH',{issue_id:pick.value||null,character_id:author.value||null},'id=eq.'+m.id);
    });
  }
  function manuscriptCard(m){
    const i=issueFor(m),parent=state.manuscripts.find(x=>x.id===m.response_to);
    const content=el('details',null,[el('summary',{text:'원고 본문 펼치기',style:'cursor:pointer;'}),textBlock(m.content)]);
    const details=el('details',null,[el('summary',{text:'편집 쪽지와 답변',style:'cursor:pointer;'}),noteView(pub.notes.filter(n=>n.manuscript_id===m.id),m)]);
    const box=card(m.title,[textBlock(m.pen_name+' · '+(i?issueLabel(i)+' / '+issuePhase(i):'월호 미배정')),content]);
    const edit=contentEditButton('manuscripts',m);if(edit)box.append(edit);
    if(state.isAdmin&&(!i||i.status==='draft'))box.append(button('월호 배정',()=>assignForm(m)));
    if(parent)box.append(textBlock('응답 대상: '+parent.title));
    state.manuscripts.filter(x=>x.response_to===m.id).forEach(x=>box.append(textBlock('연결된 응답 원고: '+x.title+' — '+x.pen_name)));
    box.append(details);
    if(editorialOpen(i)){
      box.append(button('편집 쪽지',()=>noteForm(m)),button('내 원고를 응답으로 연결',()=>responseForm(m)));
      if(m.response_to&&m.user_id===state.user.id)box.append(button('응답 연결 해제',async()=>{await write('manuscripts','PATCH',{response_to:null},'id=eq.'+m.id);await syncAllData();}));
    }
    if(i?.status==='published')box.append(button('수록된 발행호 보기',()=>{shelfFilter=i.id;switchView('issues');renderPublishing();}));
    return box;
  }
  function renderAll(){
    if(!state.user)return;
    renderLegacy();renderPublishing();
  }
  function updateIssueSelector(){
    const node=$('ms-issue'),old=node.value;
    node.textContent='';node.append(el('option',{value:'',text:'월호를 선택하세요'}));
    pub.issues.filter(i=>i.status==='draft'&&(Date.now()<=Date.parse(i.submission_deadline)||state.isAdmin)).forEach(i=>node.append(el('option',{value:i.id,text:issueLabel(i)})));
    node.value=[...node.options].some(o=>o.value===old)?old:'';
  }
  function renderPublishing(){
    if(!$('sd-issues-page'))return;
    updateIssueSelector();
    const area=$('ms-list');area.textContent='';
    if(pub.error)area.append(card('월간 시스템 연결 오류',[textBlock('설치 SQL 실행 여부를 확인하세요. '+pub.error)]));
    const filter=selectNode([['all','모든 원고'],['unassigned','월호 미배정'],...pub.issues.map(i=>[i.id,issueLabel(i)])],issueFilter);
    filter.onchange=()=>{issueFilter=filter.value;renderPublishing();};area.append(selectField('월호별 보기',filter));
    const rows=state.manuscripts.filter(m=>issueFilter==='all'||(issueFilter==='unassigned'?!m.issue_id:m.issue_id===issueFilter));
    rows.forEach(m=>area.append(manuscriptCard(m)));if(!rows.length)area.append(textBlock('표시할 원고가 없습니다.'));
    renderShelf();renderLetters();
  }
  function orderedManuscripts(i){
    const ms=state.manuscripts.filter(m=>m.issue_id===i.id);
    const stored=issueOrders.get(i.id)||[];
    const ids=[...stored.filter(id=>ms.some(m=>m.id===id)),...ms.filter(m=>!stored.includes(m.id)).map(m=>m.id)];
    issueOrders.set(i.id,ids);return ids.map(id=>ms.find(m=>m.id===id));
  }
  function snapshotPreview(i){return {...i,manuscripts:orderedManuscripts(i).map(m=>({...m,notes:pub.notes.filter(n=>n.manuscript_id===m.id)}))};}
  function editionContents(data){
    const box=el('div'),ms=data.manuscripts||[];
    box.append(textBlock(data.introduction),el('h3',{text:'목차'}));
    const toc=el('ol',{style:'padding-left:24px;margin:10px 0;'});
    ms.forEach(m=>toc.append(el('li',{text:m.title+' — '+m.pen_name})));box.append(toc);
    ms.forEach(m=>{
      const article=el('article',{style:'border-top:2px solid #8C1D18;margin-top:20px;padding-top:12px;'},[
        el('h3',{text:m.title}),textBlock('필명: '+m.pen_name),textBlock(m.content)
      ]);
      if(m.response_to){const p=ms.find(x=>x.id===m.response_to);article.append(textBlock('응답 대상: '+(p?.title||'연결된 원고')));}
      article.append(el('h4',{text:'편집 쪽지와 저자 답변'}),noteView(m.notes||[]));
      ms.filter(x=>x.response_to===m.id).forEach(x=>article.append(el('details',null,[el('summary',{text:'응답 원고: '+x.title+' — '+x.pen_name}),textBlock(x.content)])));
      box.append(article);
    });
    box.append(el('h3',{text:'이번 호의 기록',style:'margin-top:20px;'}),textBlock(data.monthly_record||'별도 기록 없음'));
    return box;
  }
  function renderShelf(){
    const root=$('sd-issues-page');root.textContent='';
    root.append(el('h2',{text:'발행호 서가'}));
    if(state.isAdmin)root.append(button('월호 만들기',()=>issueForm()));
    const issues=pub.issues.filter(i=>state.isAdmin||i.status==='published');
    if(!issues.length){root.append(textBlock('아직 발행된 호가 없습니다.'));return;}
    if(!issues.some(i=>i.id===shelfFilter))shelfFilter=issues[0].id;
    const pick=selectNode(issues.map(i=>[i.id,issueLabel(i)+' / '+issuePhase(i)]),shelfFilter);
    pick.onchange=()=>{shelfFilter=pick.value;renderShelf();};root.append(pick);
    const i=issues.find(x=>x.id===shelfFilter);
    if (i && i.status === 'published') {
  root.append(button('PDF 내보내기', () => {
    if (!window.SDPrint) {
      throw new Error('sd-print.js 로드를 확인해 주세요.');
    }

    window.SDPrintExtras.openIssue(i, pub.readerLetters,
      pub.readers,
      pub.replies);
  }));
}

    root.append(textBlock('원고 마감: '+when(i.submission_deadline)+'\n편집 마감: '+when(i.edit_deadline)));
    if(i.status==='published'){
      root.append(textBlock('발행: '+when(i.published_at)+' · 본문과 편집 기록은 발행 당시 판본입니다.'),editionContents(i.snapshot));
      root.append(el('h3',{text:'독자의 편지',style:'margin-top:20px;'}));
      const letters=pub.readerLetters.filter(l=>l.issue_id===i.id);
      letters.forEach(l=>root.append(letterCard(l)));if(!letters.length)root.append(textBlock('아직 도착한 편지가 없습니다.'));
    } else if(state.isAdmin){
      root.append(button('월호 설정·기록 수정',()=>issueForm(i)),textBlock('모든 배정 원고를 빠짐없이 수록합니다. 화살표로 목차 순서를 바꾼 뒤 미리보기에서 발행하세요.'));
      const ms=orderedManuscripts(i);
      const submitted=new Set(ms.map(m=>m.character_id).filter(Boolean));
      const missing=state.allChars.filter(c=>!submitted.has(c.id));
      root.append(textBlock('원고 '+ms.length+'편 · 작성 캐릭터 지정 '+submitted.size+'명 / 현재 등록 '+state.allChars.length+'명'+(missing.length?'\n미제출 또는 캐릭터 미지정: '+missing.map(c=>c.name).join(', '):'\n현재 등록 캐릭터 전원 제출')));
      ms.forEach((m,index)=>root.append(card(`${index+1}. ${m.title} — ${m.pen_name}`,[
        button('위로',()=>{if(index){const ids=issueOrders.get(i.id);[ids[index-1],ids[index]]=[ids[index],ids[index-1]];renderShelf();}}),
        button('아래로',()=>{const ids=issueOrders.get(i.id);if(index<ids.length-1){[ids[index],ids[index+1]]=[ids[index+1],ids[index]];renderShelf();}})
      ])));
      root.append(button('발행 미리보기',()=>{
        const preview=snapshotPreview(i);
        openDialog('배포판 미리보기 · '+issueLabel(i),[textBlock('발행하면 이 시점의 원고와 편집 기록이 고정됩니다. 발행 확정은 편집 마감 이후에 가능합니다.'),editionContents(preview)],async()=>{
          if(!confirm('이 호를 발행할까요? 발행 후 일반 화면에서는 판본을 변경할 수 없습니다.'))throw new Error('발행을 취소했습니다.');
          const latest=await api('manuscripts?select=*&issue_id=eq.'+i.id);
          const before=orderedManuscripts(i);
          if(latest.length!==before.length||latest.some(m=>!before.some(x=>x.id===m.id&&x.title===m.title&&x.content===m.content&&x.pen_name===m.pen_name&&x.response_to===m.response_to)))throw new Error('미리보기 이후 원고가 바뀌었습니다. 창을 닫고 새로고침한 뒤 다시 확인하세요.');
          await rpc('sd_publish_issue',{p_issue:i.id,p_order:before.map(m=>m.id)});
        },'발행 확정');
      },'btn btn-red'));
    }
  }
  function kstLocal(v){return new Date(Date.parse(v)+9*3600000).toISOString().slice(0,16);}
  function toISO(v){if(!v)throw new Error('날짜와 시각을 입력하세요.');const d=new Date(v+':00+09:00');if(!Number.isFinite(d.getTime()))throw new Error('날짜가 올바르지 않습니다.');return d.toISOString();}
  function defaultDeadlines(year,month){
    const actual=Number(year)+60,m=Number(month);
    return {submission:new Date(Date.UTC(actual,m,1)-9*3600000-1).toISOString(),editing:new Date(Date.UTC(actual,m,8)-9*3600000-1).toISOString()};
  }
  function issueForm(i=null){
    const now=new Date(Date.now()+9*3600000),y=field('세계관 연도',i?.issue_year||now.getUTCFullYear()-60,'number'),m=field('월',i?.issue_month||now.getUTCMonth()+1,'number');
    const defaults=defaultDeadlines(y.input.value,m.input.value);
    const title=field('호 제목',i?.title||''),intro=field('호 소개',i?.introduction||'','textarea'),record=field('이번 호의 기록',i?.monthly_record||'','textarea');
    const sub=field('원고 마감 — 실제 달력, KST',kstLocal(i?.submission_deadline||defaults.submission),'datetime-local');
    const edit=field('편집 마감 — 실제 달력, KST',kstLocal(i?.edit_deadline||defaults.editing),'datetime-local');
    if(i){y.input.disabled=true;m.input.disabled=true;}
    const auto=button('월말 마감·다음 달 7일 편집 마감 자동 입력',()=>{const d=defaultDeadlines(y.input.value,m.input.value);sub.input.value=kstLocal(d.submission);edit.input.value=kstLocal(d.editing);});
    openDialog(i?'월호 설정':'월호 만들기',[y.node,m.node,title.node,intro.node,record.node,auto,textBlock('현재 세계관 날짜 규칙은 실제 연도 -60년입니다. 일정 입력은 실제 달력의 한국 시간입니다.'),sub.node,edit.node],async()=>{
      const body={title:title.input.value.trim(),introduction:intro.input.value,monthly_record:record.input.value,submission_deadline:new Date(Date.parse(toISO(sub.input.value))+59999).toISOString(),edit_deadline:new Date(Date.parse(toISO(edit.input.value))+59999).toISOString()};
      if(!i){body.issue_year=Number(y.input.value);body.issue_month=Number(m.input.value);}
      if(!body.title)throw new Error('호 제목을 입력하세요.');
      if(Date.parse(body.edit_deadline)<=Date.parse(body.submission_deadline))throw new Error('편집 마감은 원고 마감 이후여야 합니다.');
      await write('sd_issues',i?'PATCH':'POST',body,i?'id=eq.'+i.id:'');
    });
  }
  function letterCard(l){
    const reader=pub.readers.find(r=>r.id===l.reader_id),i=pub.issues.find(x=>x.id===l.issue_id),m=state.manuscripts.find(x=>x.id===l.manuscript_id);
    const scheduled=Date.parse(l.release_at)>Date.now();
    const box=card(l.title,[textBlock('발신: '+(reader?.display_name||'독자')+'\n'+(i?issueLabel(i):'')+(m?' · 「'+m.title+'」':'')+'\n'+(scheduled?'예약 공개: ':'도착: ')+when(l.release_at)),textBlock(l.content)]);
    if(reader?.public_bio)box.append(el('small',{text:reader.public_bio}));
    if(state.isAdmin)box.append(button('회신 수정·예약 변경',()=>letterForm(l)));
    const replies=pub.replies.filter(r=>r.letter_id===l.id);
    replies.forEach(r=>{
      const block=card('답신 · '+r.pen_name,[textBlock(r.content)]),edit=contentEditButton('sd_letter_replies',r);if(edit)block.append(edit);box.append(block);
    });
    if(!scheduled)box.append(button('답신 쓰기',()=>{
      const c=getCurChar();if(!c)throw new Error('캐릭터를 선택하세요.');
      const body=field('답신 내용','','textarea');
      openDialog('독자에게 답신',[textBlock('이 답신은 해당 호와 편지 아래에 공개됩니다. 답신은 선택 참여이며 활동 보상은 중복 지급하지 않습니다.'),body.node],async()=>{
        await write('sd_letter_replies','POST',{letter_id:l.id,user_id:state.user.id,character_id:c.id,pen_name:c.pen_name||c.name,content:body.input.value.trim()});
      });
    }));
    return box;
  }
  function renderLetters(){
    const root=$('sd-reader-page');root.textContent='';root.append(el('h2',{text:'독자의 편지'}));
    root.append(textBlock('공개 시각은 KST로 표시합니다. 예약 편지는 운영진에게만 미리 보이며, 일반 참여자는 공개 후 다음 화면 갱신부터 읽을 수 있습니다.'));
    if(state.isAdmin)root.append(button('독자 등록',()=>readerForm()),button('독자 명부 관리',()=>readerManagement()),button('독자 회신 작성·예약',()=>letterForm()));
    const pick=selectNode([['all','모든 호'],...pub.issues.map(i=>[i.id,issueLabel(i)])],letterFilter);
    pick.onchange=()=>{letterFilter=pick.value;renderLetters();};root.append(pick);
    const rows=pub.readerLetters.filter(l=>letterFilter==='all'||l.issue_id===letterFilter);
    rows.forEach(l=>root.append(letterCard(l)));if(!rows.length)root.append(textBlock('아직 도착한 편지가 없습니다.'));
  }
  function readerManagement(){
    openDialog('독자 명부',pub.readers.map(r=>card(r.display_name,[textBlock(r.public_bio),button('독자 설정 수정',()=>readerForm(r))])));
  }
  async function readerForm(r=null){
    let privateText='';
    if(r){const rows=await api('sd_reader_private?select=notes&reader_id=eq.'+r.id);privateText=rows[0]?.notes||'';}
    const name=field('독자 표시명',r?.display_name||''),bio=field('공개 소개',r?.public_bio||'','textarea'),notes=field('운영진 전용 설정·말투·관심사',privateText,'textarea');
    let savedId=r?.id||null;
    openDialog('독자 설정',[name.node,bio.node,notes.node],async()=>{
      const body={display_name:name.input.value.trim(),public_bio:bio.input.value};
      if(!body.display_name)throw new Error('독자 표시명을 입력하세요.');
      const rows=await write('sd_readers',savedId?'PATCH':'POST',body,savedId?'id=eq.'+savedId:'');savedId=rows[0].id;
      await api('sd_reader_private?on_conflict=reader_id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify({reader_id:savedId,notes:notes.input.value})});
    });
  }
  function letterForm(l=null){
    const issues=pub.issues.filter(i=>i.status==='published');
    if(!issues.length)throw new Error('먼저 발행한 호가 있어야 합니다.');
    if(!pub.readers.length)throw new Error('먼저 독자를 등록하세요.');
    const issue=selectNode(issues.map(i=>[i.id,issueLabel(i)]),l?.issue_id||issues[0].id);
    const manuscript=selectNode([]),reader=selectNode(pub.readers.map(r=>[r.id,r.display_name]),l?.reader_id||pub.readers[0].id);
    const setMs=()=>{manuscript.textContent='';manuscript.append(el('option',{value:'',text:'호 전체에 대한 편지'}));state.manuscripts.filter(m=>m.issue_id===issue.value).forEach(m=>manuscript.append(el('option',{value:m.id,text:m.title})));};
    setMs();manuscript.value=l?.manuscript_id||'';issue.onchange=setMs;
    const title=field('편지 제목',l?.title||''),content=field('편지 내용',l?.content||'','textarea');
    const release=field('공개 시각 — 실제 달력, KST',kstLocal(l?.release_at||new Date(Date.now()+3600000).toISOString()),'datetime-local');
    const defaultTime=button('선택한 호의 다음 달 15일 20시로 설정',()=>{const i=issues.find(x=>x.id===issue.value);release.input.value=kstLocal(new Date(Date.UTC(i.issue_year+60,i.issue_month,15,11)).toISOString());});
    openDialog('독자 회신 작성·예약',[
      selectField('대상 호',issue),selectField('대상 원고',manuscript),selectField('발신 독자',reader),title.node,content.node,defaultTime,release.node,
      textBlock('실제 작성 운영진 계정은 기록되지만 화면의 발신자는 선택한 독자로 표시됩니다. 예약은 본문 공개이며 오프라인 푸시는 포함하지 않습니다.')
    ],async()=>{
      const body={issue_id:issue.value,manuscript_id:manuscript.value||null,reader_id:reader.value,title:title.input.value.trim(),content:content.input.value.trim(),release_at:toISO(release.input.value)};
      if(!body.title||!body.content)throw new Error('제목과 내용을 입력하세요.');
      await write('sd_reader_letters',l?'PATCH':'POST',body,l?'id=eq.'+l.id:'');
    });
  }
  function installPublishingUI(){
    document.head.append(el('style',{text:'dialog::backdrop{background:rgba(0,0,0,.7)} #sd-dialog{margin:auto;width:calc(100% - 24px);max-width:720px;max-height:88vh;overflow:auto;padding:18px;background:#F6F3EB;color:#181818;border:2px solid #8C1D18} .card .btn{margin:3px} summary{padding:6px 0}'}));
    const modal=el('dialog',{id:'sd-dialog'});modal.addEventListener('cancel',e=>{if(modalBusy)e.preventDefault();});document.body.append(modal);
    const container=$('view-main').parentElement;
    container.append(el('section',{id:'view-issues',className:'view-page'},el('div',{id:'sd-issues-page'})),el('section',{id:'view-readers',className:'view-page'},el('div',{id:'sd-reader-page'})));
    const drawer=$('side-drawer');
    [['issues','발행호 서가'],['readers','독자의 편지']].forEach(([view,label])=>{const b=button(label,()=>{switchView(view);renderPublishing();},'drawer-item');b.dataset.view=view;drawer.insertBefore(b,$('btn-logout'));});
    const select=selectNode([]);select.id='ms-issue';$('ms-write-box').insertBefore(selectField('수록 월호',select),$('ms-title-input'));
    $('ms-write-box').insertBefore(textBlock('편집 기간에는 기존 원고를 응답으로 연결할 수 있습니다. 편집 쪽지는 발행본에 함께 수록됩니다.'),$('ms-title-input'));
  }
  function guardButtons(){
    ['btn-login','btn-signup','btn-save-prof','btn-delete-char','btn-send-chat','btn-submit-ms','btn-submit-notice','btn-confirm-dm','btn-confirm-letter','btn-add-memo','btn-read-all'].forEach(id=>{
      const b=$(id),fn=b.onclick;let busy=false;
      b.onclick=async e=>{if(busy)return;busy=true;b.disabled=true;try{await fn.call(b,e);}catch(err){console.error(err);alert('처리 실패: '+err.message);}finally{busy=false;b.disabled=false;}};
    });
  }

  injectStyles();injectMoreStyles();injectPosterTheme();buildUI();bindEvents();installPublishingUI();guardButtons();
  if(currentSession&&!localStorage.getItem(ACTIVE_KEY))localStorage.setItem(ACTIVE_KEY,String(Date.now()));
  ['pointerdown','keydown','touchstart','wheel'].forEach(t=>document.addEventListener(t,noteActivity,{passive:true,capture:true}));
  let resuming=null;
  function resumeApp(){
    if(resuming)return resuming;
    resuming=(async()=>{
      try{
        const sess=await ensureValidSession();if(!sess)return;
        noteActivity();$('view-auth').style.display='none';$('app-shell').style.display='block';await syncAllData();
      }catch(err){if(currentSession){$('view-auth').style.display='none';$('app-shell').style.display='block';}showToast('[연결 오류]','로그인 정보를 유지했습니다. '+err.message);}
    })().finally(()=>resuming=null);return resuming;
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)resumeApp();});
  window.addEventListener('online',resumeApp);window.addEventListener('pageshow',resumeApp);
  window.addEventListener('storage',e=>{if(e.key===SESSION_KEY){const latest=storedSession();if(!latest)expireSession();else if(latest.user?.id!==state.user?.id)location.reload();else currentSession=latest;}});
  setInterval(()=>{if(currentSession&&idleExpired())expireSession();},60000);
  setInterval(()=>{if(!document.hidden&&state.user&&!syncing&&!$('sd-dialog').open)syncAllData();},20000);
  await resumeApp();
})();
